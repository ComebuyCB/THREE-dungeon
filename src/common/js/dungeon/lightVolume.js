import * as THREE from 'three'

const STEP_Y = 0.7 // 垂直每格幾公尺
const LAYERS = 14 // 垂直幾層（14 × 0.7 = 9.8 m，蓋得到中央大廳與出口的樓梯）
const BUDGET = 30000 // 每個畫面最多重算幾格（HD 530 約 3 ms）
const MOVING = 4 // 同時最多幾支會動的火把即時算（離鏡頭最近的）

/**
 * LightVolume：低、中畫質用的火光。固定的火把先算好存在一張 3D 貼圖，每個像素查一次就好，不用一支一支算
 * - 每一格存「光從哪個方向來 × 多亮」的總和（xyz）與總亮度（w）；上半疊是一般的火，下半疊是出口的藍火
 * - 牆、洞口擋光的算法跟原本一樣（torchLighting.js 的 torchThroughPath），只是改成算一次
 * - 火點燃、熄滅、拿走：只重算那支火照得到的範圍，分好幾個畫面做（BUDGET）
 * - 拿在手上、飛在空中的火把每個像素即時算（不檢查牆：光跟眼睛幾乎在同一個位置，照不到的地方本來就看不到）；掉在地上停住的也存進貼圖
 */
export class LightVolume {
  /** @param {object} uniforms TorchLighting 的 uniforms；pars = 擋光的 GLSL 函式；firstLight = 燈光從第幾格開始 */
  constructor({ uniforms, pars, firstLight }) {
    this.step = 0 // 水平每格幾公尺（畫質決定）；0 = 沒有用
    this.target = null
    this.baked = new Map() // 已經算進貼圖的火：light → { x, y, z, power }
    this.dirty = null // 還沒開始重算的範圍 [x0, z0, x1, z1]（世界座標）
    this.job = null // 重算到一半的範圍：{ box（格子）, layer }
    this.uniforms = {
      torchVolume: { value: new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1) },
      torchVolumeOn: { value: 0 },
      torchVolumeSize: { value: new THREE.Vector4(1, 1, 1, 0) }, // 1 / 世界大小（x、y、z）、貼圖從圖塊邊緣開始的位移
      torchVolumeLift: { value: 0 }, // 查貼圖時往表面外面移幾公尺
      torchBlueBox: { value: new THREE.Vector4(1, 1, -1, -1) }, // 藍火照得到的範圍（x0, z0, x1, z1）；沒有 = 空的
      torchMoving: { value: Array.from({ length: MOVING }, () => new THREE.Vector4()) },
      torchMovingCount: { value: 0 },
    }
    this.uniforms.torchVolume.value.needsUpdate = true
    this.layerUniforms = { layerY: { value: 0 }, isBlueLayer: { value: 0 }, gridOrigin: { value: new THREE.Vector4() } }
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...uniforms, ...this.layerUniforms },
      vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: bakeShader(pars, firstLight),
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    })
    this.scene = new THREE.Scene()
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
    this.camera = new THREE.Camera()
  }

  // public

  get isOn() {
    return this.step > 0
  }

  /** 換格子大小（換畫質）；0 = 不用，把貼圖丟掉 */
  setStep(step) {
    this.step = step
    this.uniforms.torchVolumeOn.value = step ? 1 : 0
    this.uniforms.torchVolumeLift.value = step * 0.7 // 格子對角線的一半
    if (step) this.reset()
    else this.dispose()
  }

  /** 換一座地下城：貼圖大小跟著圖塊，全部重算 */
  setLayout({ size, tileSize }) {
    this.layout = { size, tileSize }
    this.reset()
  }

  /** 全部重算（換地圖、換畫質、改了火光的設定） */
  reset() {
    this.baked.clear()
    this.job = null
    this.dirty = null
    this.uniforms.torchBlueBox.value.set(1, 1, -1, -1)
    this.isFresh = true // 下一次先整張清成黑的
    if (!this.layout || !this.isOn) return
    const { size, tileSize } = this.layout
    this.span = size * tileSize
    // 世界座標 x = -格子的 i × 圖塊大小、z = j × 圖塊大小（圖塊中心）
    this.origin = [tileSize / 2 - this.span, -tileSize / 2]
    this.cells = Math.ceil(this.span / this.step)
    this.uniforms.torchVolumeSize.value.set(this.origin[0], this.origin[1], 1 / this.span, 1 / (LAYERS * STEP_Y))
    this.layerUniforms.gridOrigin.value.set(this.origin[0], this.origin[1], this.span / this.cells, 0)
  }

  /**
   * 記下現在的火：跟貼圖裡的不同就排隊重算
   * @param {{ light: object, x: number, y: number, z: number, power: number, isBlue: boolean }[]} fixed 固定的火
   * @param {{ x: number, y: number, z: number, power: number }[]} moving 會動的火把
   */
  setLights(fixed, moving, range) {
    const old = this.baked
    this.baked = new Map()
    fixed.forEach(({ light, x, y, z, power, isBlue }) => {
      const was = old.get(light)
      old.delete(light)
      this.baked.set(light, { x, y, z, power, isBlue })
      if (was && was.x === x && was.y === y && was.z === z && was.power === power) return
      if (was) this._mark(was, range)
      this._mark({ x, z }, range)
      if (isBlue) this._growBlue(x, z, range)
    })
    old.forEach(was => this._mark(was, range)) // 被拿走、熄滅的
    const list = this.uniforms.torchMoving.value
    this.uniforms.torchMovingCount.value = Math.min(MOVING, moving.length)
    moving.slice(0, MOVING).forEach(({ x, y, z, power }, k) => list[k].set(x, y, z, power))
  }

  /** 每個畫面：重算一部分；isAll = 一次全部算完（載入時） */
  update(renderer, isAll = false) {
    if (!this.isOn || !this.layout || (!this.dirty && !this.job)) return
    const old = { target: renderer.getRenderTarget(), autoClear: renderer.autoClear }
    this._ensureTarget()
    renderer.autoClear = false
    if (this.isFresh) this._clear(renderer)
    let budget = isAll ? Infinity : BUDGET
    while (budget > 0 && (this.job || this._startJob())) {
      const { box } = this.job
      this._bakeLayer(renderer)
      budget -= box[2] * box[3]
    }
    renderer.setRenderTarget(old.target)
    renderer.autoClear = old.autoClear
  }

  dispose() {
    this.target?.dispose()
    this.target = null
    this.uniforms.torchVolume.value = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1)
    this.uniforms.torchVolume.value.needsUpdate = true
  }

  // internal

  _mark({ x, z }, range) {
    const box = [x - range, z - range, x + range, z + range]
    this.dirty = this.dirty ? [Math.min(this.dirty[0], box[0]), Math.min(this.dirty[1], box[1]), Math.max(this.dirty[2], box[2]), Math.max(this.dirty[3], box[3])] : box
  }

  _growBlue(x, z, range) {
    const b = this.uniforms.torchBlueBox.value
    if (b.x > b.z) b.set(x - range, z - range, x + range, z + range)
    else b.set(Math.min(b.x, x - range), Math.min(b.y, z - range), Math.max(b.z, x + range), Math.max(b.w, z + range))
  }

  _ensureTarget() {
    if (this.target?.width === this.cells) return
    this.target?.dispose()
    this.target = new THREE.WebGL3DRenderTarget(this.cells, this.cells, LAYERS * 2, { depthBuffer: false })
    Object.assign(this.target.texture, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false })
    this.target.scissorTest = true
    this.uniforms.torchVolume.value = this.target.texture
    this.isFresh = true
  }

  _clear(renderer) {
    this.isFresh = false
    const color = renderer.getClearColor(new THREE.Color())
    const alpha = renderer.getClearAlpha()
    renderer.setClearColor(0x000000, 0)
    this.target.scissor.set(0, 0, this.cells, this.cells)
    for (let k = 0; k < LAYERS * 2; k++) {
      renderer.setRenderTarget(this.target, k)
      renderer.clear(true, false, false)
    }
    renderer.setClearColor(color, alpha)
  }

  /** 排隊的範圍換成格子，開始重算 */
  _startJob() {
    if (!this.dirty) return false
    const scale = this.cells / this.span
    const clamp = v => THREE.MathUtils.clamp(v, 0, this.cells)
    const [x0, z0, x1, z1] = this.dirty
    const [i0, j0] = [clamp(Math.floor((x0 - this.origin[0]) * scale)), clamp(Math.floor((z0 - this.origin[1]) * scale))]
    const [i1, j1] = [clamp(Math.ceil((x1 - this.origin[0]) * scale)), clamp(Math.ceil((z1 - this.origin[1]) * scale))]
    const b = this.uniforms.torchBlueBox.value
    this.dirty = null
    if (i1 <= i0 || j1 <= j0) return false
    this.job = { box: [i0, j0, i1 - i0, j1 - j0], layer: 0, count: x0 < b.z && x1 > b.x && z0 < b.w && z1 > b.y ? LAYERS * 2 : LAYERS } // 附近沒有藍火：下半疊不用算
    return true
  }

  _bakeLayer(renderer) {
    const { box, layer, count } = this.job
    this.layerUniforms.layerY.value = ((layer % LAYERS) + 0.5) * STEP_Y
    this.layerUniforms.isBlueLayer.value = layer >= LAYERS ? 1 : 0
    this.target.scissor.set(...box)
    renderer.setRenderTarget(this.target, layer)
    renderer.render(this.scene, this.camera)
    if (++this.job.layer >= count) this.job = null
  }
}

const bakeShader = (pars, firstLight) => `
${pars}
uniform float layerY;
uniform float isBlueLayer;
uniform vec4 gridOrigin;

void main() {
  vec3 at = vec3( gridOrigin.x + gl_FragCoord.x * gridOrigin.z, layerY, gridOrigin.y + gl_FragCoord.y * gridOrigin.z );
  vec2 cell = clamp( floor( vec2( -at.x, at.z ) / torchGrid.y + 0.5 ), vec2( 0.0 ), vec2( torchGrid.x - 1.0 ) );
  int row = int( cell.y * torchGrid.x + cell.x );
  vec3 p = at - vec3( -cell.x, 0.0, cell.y ) * torchGrid.y;
  vec4 insets = mix( vec4( torchInset ), vec4( torchThin ), step( vec4( 6500.0 ), texelFetch( torchMap, ivec2( 1, row ), 0 ) ) );
  float torchHalf = torchGrid.y * 0.5;
  bool isInWall = abs( p.x ) > torchHalf - ( p.x < 0.0 ? insets.x : insets.y ) || abs( p.z ) > torchHalf - ( p.z < 0.0 ? insets.z : insets.w );
  vec4 head = texelFetch( torchMap, ivec2( 0, row ), 0 );
  vec4 sum = vec4( 0.0 );
  for ( int i = 0; i < int( head.x ); i ++ ) {
    vec4 torch = texelFetch( torchMap, ivec2( i + ${firstLight}, row ), 0 );
    if ( torch.y > 50.0 ) continue; // 會動的：即時算
    bool isBlue = torch.w > 500.0;
    if ( isBlue != ( isBlueLayer > 0.5 ) ) continue;
    if ( isBlue ) torch.w -= 1000.0;
    vec3 toLight = torch.xyz - at;
    float dist = max( length( toLight ), 0.4 ); // 火的正中央不要亮到爆掉
    if ( dist >= torchRange.x ) continue;
    float strength = abs( torch.w ) * torchFalloff( dist );
    if ( i >= int( head.z ) || head.w > 0.5 || isInWall ) strength *= torchThroughPath( torch.xyz, at );
    sum += vec4( toLight / dist, 1.0 ) * strength;
  }
  gl_FragColor = sum;
}
`

/** 每個像素：查 3D 貼圖（固定的火）+ 會動的火把。接在 torchLighting.js 的 LIGHTS 前面，torchVolumeOn = 1 時用這一段 */
export const VOLUME_PARS = `
uniform highp sampler3D torchVolume;
uniform float torchVolumeOn;
uniform vec4 torchVolumeSize;
uniform float torchVolumeLift;
uniform vec4 torchBlueBox;
uniform vec4 torchMoving[ ${MOVING} ];
uniform int torchMovingCount;

vec4 torchVolumeAt( vec3 at, float half0 ) {
  vec3 uvw = vec3( ( at.xz - torchVolumeSize.xy ) * torchVolumeSize.z, clamp( at.y * torchVolumeSize.w, ${(0.5 / LAYERS).toFixed(4)}, ${(1 - 0.5 / LAYERS).toFixed(4)} ) * 0.5 + half0 );
  vec2 beyond = max( abs( uvw.xy - 0.5 ) - 0.5, 0.0 ) / torchVolumeSize.z; // 地圖外面（起點背後的樓梯）：越遠越暗
  return textureLod( torchVolume, uvw, 0.0 ) * exp( - 0.6 * ( beyond.x + beyond.y ) );
}
`

export const VOLUME_LIGHTS = `
  #ifdef USE_FACE_NORMAL
  vec3 facing = normalize( vFaceNormal );
  #else
  vec3 facing = nonPerturbedNormal;
  #endif
  // 往表面外面移一點再查：貼著牆查會混到牆裡面（黑的）
  vec3 at = vTorchWorld + ( vec4( facing, 0.0 ) * viewMatrix ).xyz * torchVolumeLift;
  vec4 warm = torchVolumeAt( at, 0.0 );
  // 閃動：越亮（越靠近火）越明顯
  float flicker = 0.1 * smoothstep( 4.0, 14.0, warm.w ) * ( 0.6 * sin( torchTime * 2.3 + dot( vTorchWorld.xz, vec2( 0.31, 0.23 ) ) ) + 0.4 * sin( torchTime * 5.1 + dot( vTorchWorld.xz, vec2( 0.17, 0.41 ) ) ) );
  warm *= 1.0 + flicker;
  for ( int k = 0; k < 2; k ++ ) {
    vec4 light = warm;
    if ( k == 1 ) {
      if ( at.x < torchBlueBox.x || at.z < torchBlueBox.y || at.x > torchBlueBox.z || at.z > torchBlueBox.w ) break;
      light = torchVolumeAt( at, 0.5 );
    }
    float power = length( light.xyz );
    if ( light.w < 0.001 ) continue;
    vec3 color = k == 0 ? torchColor : torchBlue;
    directLight.direction = normalize( ( viewMatrix * vec4( light.xyz / max( power, 0.0001 ), 0.0 ) ).xyz );
    directLight.color = color * power * smoothstep( 0.0, 0.1, dot( facing, directLight.direction ) );
    directLight.visible = true;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    // 好幾支火從不同方向照過來：互相抵消掉的部分當成四周來的光，正對、背對主要方向的面多一點（兩支火面對面時，背面照得到另一支）；金屬沒有漫反射，用反光的顏色
    // 主要方向的光也留一點點（0.06）：遠處的小火被近的大火蓋過去了，背光面才不會全黑
    float along = dot( geometryNormal, directLight.direction );
    reflectedLight.directDiffuse += color * ( ( light.w - power ) * ( 0.27 + 0.2 * along * along ) + power * 0.06 ) * BRDF_Lambert( material.diffuseColor + material.specularColor * 0.5 );
  }
  for ( int k = 0; k < torchMovingCount; k ++ ) {
    vec3 toLight = torchMoving[ k ].xyz - vTorchWorld;
    float dist = length( toLight );
    if ( dist >= torchRange.x ) continue;
    directLight.direction = normalize( ( viewMatrix * vec4( toLight, 0.0 ) ).xyz );
    directLight.color = torchColor * torchMoving[ k ].w * torchFalloff( dist ) * smoothstep( 0.0, 0.1, dot( facing, directLight.direction ) );
    directLight.visible = true;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
`
