import * as THREE from 'three'

const TIME = { rise: 0.7, burn: 2.1, all: 3.4 } // 秒：浮起來、燒完、火星也散光
const LIFT = 0.28 // 浮多高（公尺）
const SPARKS = 130

/**
 * BookBurn：學會技能的那本書燒掉消失：打開著浮起來，從邊緣開始燒成灰（邊緣發出紫色到金色的光），火星與紫色的微粒往上捲
 * 材質 = 書原本的材質再加一段「燒掉」（每一種只做一次）；同一時間只燒一本
 */
export class BookBurn {
  constructor({ scene, uniforms }) {
    this.scene = scene
    this.uniforms = { scale: uniforms.scale, burn: { value: 0 }, sparkTime: { value: 0 } } // scale = 畫面高度的一半（像素）
    this.materials = new Map() // 原本的材質 → 會燒掉的
    this.group = null
    this.time = 0
  }

  /** object = 打開著的書（magicBook.js）；用它現在的位置做一本一樣的來燒，原本的可以直接拿掉 */
  play(object) {
    this.stop()
    object.updateMatrixWorld(true)
    const group = new THREE.Group()
    object.matrixWorld.decompose(group.position, group.quaternion, group.scale)
    object.userData.opened?.children.forEach(({ geometry, material, position }) => {
      const mesh = new THREE.Mesh(geometry.clone(), this._burning(material))
      mesh.position.copy(position)
      group.add(mesh)
    })
    const sparks = new THREE.Points(sparkGeometry(), this._sparkMaterial)
    sparks.frustumCulled = false
    sparks.position.copy(group.position)
    this.scene.add(group, sparks)
    Object.assign(this, { group, sparks, time: 0, from: group.position.y })
    this.update(0)
  }

  stop() {
    if (!this.group) return
    ;[...this.group.children, this.sparks].forEach(mesh => mesh.geometry.dispose())
    this.scene.remove(this.group, this.sparks)
    this.group = null
  }

  update(delta) {
    const { group, uniforms } = this
    if (!group) return
    this.time += delta
    const { time: t } = this
    if (t > TIME.all) return this.stop()
    const { smoothstep } = THREE.MathUtils
    group.position.y = this.from + LIFT * smoothstep(t, 0, TIME.rise * 1.6) + Math.sin(t * 5) * 0.008
    uniforms.burn.value = smoothstep(t, TIME.rise * 0.5, TIME.burn)
    uniforms.sparkTime.value = t
    group.visible = t < TIME.burn + 0.05
  }

  /** 載入時先編譯 shader 用：火星、燒掉的樣子；opened = 打開的書（magicBook.js 的 bookSamples） */
  createSamples(opened) {
    return [new THREE.Points(sparkGeometry(), this._sparkMaterial), ...opened.children.map(mesh => new THREE.Mesh(mesh.geometry, this._burning(mesh.material)))]
  }

  // internal

  _burning(material) {
    if (this.materials.has(material)) return this.materials.get(material)
    const made = material.clone()
    const key = material.customProgramCacheKey.call(material)
    made.customProgramCacheKey = () => `${key}-burn`
    made.onBeforeCompile = (shader, renderer) => {
      material.onBeforeCompile.call(made, shader, renderer) // 火把的燈光
      shader.uniforms.burn = this.uniforms.burn
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBurnAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBurnAt = position;')
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${BURN_PARS}`).replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${BURN}`)
    }
    this.materials.set(material, made)
    return made
  }

  get _sparkMaterial() {
    return (this.sparkMaterial ??= new THREE.ShaderMaterial({
      uniforms: { time: this.uniforms.sparkTime, scale: this.uniforms.scale },
      vertexShader: SPARK_VERTEX,
      fragmentShader: SPARK_FRAGMENT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }))
  }
}

/** 火星：position = 從書上哪裡飄出來、seed = 每一顆不一樣的亂數 */
function sparkGeometry() {
  const positions = new Float32Array(SPARKS * 3).map((_, k) => (Math.random() - 0.5) * [0.46, 0.02, 0.31][k % 3])
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.BufferAttribute(positions, 3))
    .setAttribute('seed', new THREE.BufferAttribute(new Float32Array(SPARKS).map(Math.random), 1))
}

const BURN_PARS = `
uniform float burn;
varying vec3 vBurnAt;
float burnHash( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
float burnNoise( vec3 p ) {
  vec3 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( mix( burnHash( i ), burnHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( burnHash( i + vec3( 0, 1, 0 ) ), burnHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
    mix( mix( burnHash( i + vec3( 0, 0, 1 ) ), burnHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( burnHash( i + vec3( 0, 1, 1 ) ), burnHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}`
// 外側先燒：離中心越遠越早；快燒到的地方先焦黑，邊緣一圈光
const BURN = `
float burnAt = burnNoise( vBurnAt * 26.0 ) * 0.45 + burnNoise( vBurnAt * 70.0 ) * 0.15 + 0.5 - min( 0.45, length( vBurnAt.xz ) * 1.9 );
float burnEdge = burnAt - burn * 1.25 + 0.08;
if ( burnEdge < 0.0 ) discard;
float burnOn = smoothstep( 0.0, 0.04, burn );
gl_FragColor.rgb *= mix( 1.0, smoothstep( 0.02, 0.2, burnEdge ), burnOn );
gl_FragColor.rgb += burnOn * ( vec3( 1.1, 0.34, 0.03 ) * smoothstep( 0.03, 0.0, burnEdge ) + vec3( 0.16, 0.03, 0.42 ) * smoothstep( 0.11, 0.03, burnEdge ) );`

const SPARK_VERTEX = `
uniform float time;
uniform float scale;
attribute float seed;
varying float vAlpha;
varying vec3 vTint;
void main() {
  float start = 0.35 + 1.6 * fract( seed * 13.7 );
  float life = ( time - start ) / ( 0.7 + 0.7 * fract( seed * 5.3 ) );
  float t = clamp( life, 0.0, 1.0 );
  float turn = t * ( 3.0 + 4.0 * fract( seed * 3.1 ) ) + seed * 40.0;
  vec3 p = position;
  p.y += 0.2 + t * ( 0.5 + 0.9 * fract( seed * 7.9 ) );
  p.xz += vec2( cos( turn ), sin( turn ) ) * t * 0.22;
  vAlpha = life > 0.0 && life < 1.0 ? smoothstep( 0.0, 0.1, t ) * ( 1.0 - t ) : 0.0;
  vTint = mix( vec3( 1.0, 0.42, 0.08 ), vec3( 0.42, 0.16, 1.0 ), step( 0.45, fract( seed * 9.1 ) ) );
  vec4 view = modelViewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * view;
  gl_PointSize = projectionMatrix[1][1] * scale * ( 0.02 + 0.03 * fract( seed * 5.1 ) ) / max( 0.2, - view.z );
}`
const SPARK_FRAGMENT = `
varying float vAlpha;
varying vec3 vTint;
void main() {
  float d = length( gl_PointCoord - 0.5 ) * 2.0;
  gl_FragColor = vec4( mix( vTint, vec3( 1.0 ), smoothstep( 0.3, 0.0, d ) * 0.25 ) * 0.9, pow( max( 0.0, 1.0 - d ), 1.6 ) * vAlpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
