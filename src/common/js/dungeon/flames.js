import * as THREE from 'three'

/**
 * Flames：程式畫的火焰與火星（shader），全部火把一起畫（2 次繪製），不用貼圖
 * - 火焰：直立的貼片永遠轉向鏡頭，用往上流動的雜訊把水滴形扭曲、撕開；小火 2 片、大火 5 片錯開
 * - 火星：每支火把幾顆，位置完全由時間算出來
 */
export class Flames {
  constructor(scene) {
    this.uniforms = { time: { value: 0 }, ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog) }
    // fog：遠處的火被霧蓋掉（疊加的光，所以是變暗，不是混成霧的顏色）
    const options = { uniforms: this.uniforms, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true }
    this.materials = [
      new THREE.ShaderMaterial({ ...options, vertexShader: FLAME_VERTEX, fragmentShader: FLAME_FRAGMENT }),
      new THREE.ShaderMaterial({ ...options, vertexShader: SPARK_VERTEX, fragmentShader: SPARK_FRAGMENT }),
    ]
    this.meshes = this.materials.map(material => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
      mesh.frustumCulled = false // 位置在 shader 裡算
      mesh.renderOrder = 1
      scene.add(mesh)
      return mesh
    })
    this.torches = []
  }

  /** 換一組火把：{ position, size, phase, flicker, isMoving?, wicks? }[]；wicks = 燭台每根蠟燭 { offset, scale }；isMoving = 每個畫面都照 position 更新 */
  set(torches) {
    this.torches = torches
    const flames = []
    const sparks = []
    torches.forEach((torch, index) => {
      const { position: p, size, phase } = torch
      if (torch.wicks) {
        // 燭台：每根蠟燭一朵小火，沒有火星
        torch.wicks.forEach(({ offset, scale }, k) => flames.push({ index, base: [p.x + offset.x, p.y + offset.y, p.z + offset.z], seed: phase + k * 17.3, scale, blue: 0 }))
        return
      }
      const isBig = size > 1
      const count = isBig ? 5 : 2
      for (let k = 0; k < count; k++) {
        const a = phase + (k / count) * Math.PI * 2
        const d = isBig && k ? 0.13 : 0
        flames.push({ index, base: [p.x + Math.cos(a) * d, p.y, p.z + Math.sin(a) * d], seed: phase + k * 17.3, scale: k ? (isBig ? 0.72 : 0.8) : 1, blue: torch.isBlue ? 1 : 0 })
      }
      for (let k = isBig ? 14 : 5; k > 0; k--) sparks.push({ index, base: p.toArray(), seed: (phase * 7.1 + k * 3.71) % 97, scale: 1, blue: torch.isBlue ? 1 : 0 })
    })
    ;[flames, sparks].forEach((list, n) => {
      const g = new THREE.InstancedBufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3))
      g.setIndex([0, 1, 2, 0, 2, 3])
      g.setAttribute('base', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(f => f.base)), 3))
      g.setAttribute('info', new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3)) // 大小、亂數、亮度
      g.setAttribute('blue', new THREE.InstancedBufferAttribute(new Float32Array(list.map(f => f.blue)), 1)) // 1 = 藍火
      g.instanceCount = list.length
      this.meshes[n].geometry.dispose()
      this.meshes[n].geometry = g
      this.meshes[n].userData.list = list
    })
  }

  /** flameScale = 大小倍率（0 = 不畫）；isVisible(cell) = 圖塊看不看得到 */
  update(time, flameScale, isVisible) {
    this.uniforms.time.value = time
    const sizes = this.torches.map(torch => (isVisible(torch.cell) ? torch.size * flameScale * (torch.level ?? 1) : 0)) // level = 點燃、熄滅時慢慢變大、變小
    this.meshes.forEach(mesh => {
      const { info, base } = mesh.geometry.attributes
      mesh.userData.list?.forEach((f, k) => {
        const torch = this.torches[f.index]
        info.setXYZ(k, sizes[f.index] * f.scale, f.seed, torch.flicker)
        if (!torch.isMoving) return
        base.setXYZ(k, ...torch.position)
        base.needsUpdate = true
      })
      if (info) info.needsUpdate = true
      mesh.visible = flameScale > 0 && this.torches.length > 0
    })
  }
}

const FOG_FADE = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    gl_FragColor.rgb *= exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    gl_FragColor.rgb *= 1.0 - smoothstep( fogNear, fogFar, vFogDepth );
  #endif
#endif`

const FLAME_VERTEX = `
#include <fog_pars_vertex>
attribute vec3 base;
attribute vec3 info;
attribute float blue;
varying vec2 vPoint;
varying float vSeed;
varying float vPower;
varying float vBlue;
void main() {
  vPoint = position.xy;
  vBlue = blue;
  vSeed = info.y;
  vPower = info.z;
  vec3 toCamera = cameraPosition - base;
  vec3 right = normalize( vec3( toCamera.z, 0.0, -toCamera.x ) + vec3( 1e-5, 0.0, 0.0 ) );
  vec3 up = normalize( vec3( 0.0, 1.0, 0.0 ) + 0.5 * vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] ) ); // 從上面看的時候往後躺，才不會變成一條線
  vec3 p = base + ( right * position.x * 0.17 + up * ( position.y * 0.56 - 0.05 ) ) * info.x;
  vec4 view = viewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * view;
  #ifdef USE_FOG
    vFogDepth = - view.z;
  #endif
}`

const FLAME_FRAGMENT = `
#include <fog_pars_fragment>
uniform float time;
varying vec2 vPoint;
varying float vSeed;
varying float vPower;
varying float vBlue;
float hash( vec2 p ) { p = fract( p * vec2( 123.34, 345.45 ) ); p += dot( p, p + 34.345 ); return fract( p.x * p.y ); }
float noise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), f.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + vec2( 1, 1 ) ), f.x ), f.y );
}
float fbm( vec2 p ) { return noise( p ) * 0.55 + noise( p * 2.1 + 7.3 ) * 0.3 + noise( p * 4.3 + 1.7 ) * 0.15; }
void main() {
  float y = vPoint.y;
  float t = time * 1.5 + vSeed;
  float sway = ( fbm( vec2( vSeed, y * 1.4 - t * 1.1 ) ) - 0.5 ) * 1.5 * y; // 整條左右擺，越高擺越多
  float x = vPoint.x + sway;
  float n = fbm( vec2( x * 1.7 + vSeed * 3.1, y * 2.6 - t * 1.9 ) );
  float width = 0.62 * smoothstep( -0.04, 0.2, y ) * pow( max( 0.0, 1.0 - y ), 0.75 ); // 底部圓、頂端尖
  float body = 1.0 - abs( x ) / max( 0.001, width );
  float heat = body - ( n - 0.25 ) * ( 0.5 + y * 1.6 ); // 雜訊把上半部撕開
  float alpha = smoothstep( 0.0, 0.35, heat ) * smoothstep( 0.0, 0.06, y );
  if ( alpha < 0.01 ) discard;
  float core = clamp( heat * 1.25 - y * 0.35, 0.0, 1.0 );
  vec3 color = mix( vec3( 0.5, 0.04, 0.003 ), vec3( 0.95, 0.24, 0.02 ), smoothstep( 0.0, 0.4, core ) );
  color = mix( color, vec3( 1.25, 0.66, 0.18 ), smoothstep( 0.45, 0.95, core ) );
  // 藍火：外圈深藍、中間天藍、芯偏白
  vec3 blueColor = mix( vec3( 0.01, 0.06, 0.45 ), vec3( 0.08, 0.45, 1.1 ), smoothstep( 0.0, 0.4, core ) );
  blueColor = mix( blueColor, vec3( 0.55, 0.9, 1.3 ), smoothstep( 0.45, 0.95, core ) );
  color = mix( color, blueColor, vBlue );
  gl_FragColor = vec4( color * ( 0.55 + 0.45 * vPower ), alpha * 0.75 );
  ${FOG_FADE}
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

const SPARK_VERTEX = `
#include <fog_pars_vertex>
uniform float time;
attribute vec3 base;
attribute vec3 info;
attribute float blue;
varying vec2 vPoint;
varying float vLife;
varying float vBlue;
void main() {
  vPoint = vec2( position.x, position.y * 2.0 - 1.0 );
  vBlue = blue;
  float rate = 0.35 + fract( info.y * 1.37 ) * 0.35;
  float run = time * rate + info.y;
  vLife = fract( run );
  float seed = floor( run ) * 12.9 + info.y * 78.2; // 每次重新飛起來路線都不同
  float big = max( 0.0, info.x );
  vec2 drift = vec2( fract( sin( seed ) * 4375.5 ), fract( sin( seed + 1.7 ) * 2357.1 ) ) - 0.5;
  vec3 p = base;
  p.xz += drift * ( 0.12 + vLife * 0.5 ) * big + 0.03 * big * sin( vLife * 9.0 + seed );
  p.y += ( 0.1 + vLife * ( 0.5 + fract( seed ) * 0.5 ) ) * big;
  vec4 view = viewMatrix * vec4( p, 1.0 );
  view.xy += vPoint * 0.006 * step( 0.001, big ) * ( 1.0 - vLife * 0.6 );
  gl_Position = projectionMatrix * view;
  #ifdef USE_FOG
    vFogDepth = - view.z;
  #endif
}`

const SPARK_FRAGMENT = `
#include <fog_pars_fragment>
varying vec2 vPoint;
varying float vLife;
varying float vBlue;
void main() {
  float alpha = smoothstep( 1.0, 0.2, length( vPoint ) ) * ( 1.0 - vLife ) * smoothstep( 0.0, 0.08, vLife );
  gl_FragColor = vec4( mix( vec3( 2.2, 0.75, 0.14 ), vec3( 0.4, 1.1, 2.4 ), vBlue ), alpha );
  ${FOG_FADE}
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
