import * as THREE from 'three'

const BACK = 10 // 沿著走過的路回去幾公尺
const LENGTH = 0.5 // 花幾秒
const FADE = 0.9 // 到了之後，路上的光幾秒淡掉
const STEP = 0.15 // 每走幾公尺記一個腳印
const KEEP = 60 // 記得最近走過的幾公尺
const JUMP = 1.5 // 一個畫面移動超過幾公尺 = 瞬間移動（新的地下城、測試用），之前的路不算
const LEAST = 0.5 // 走過的路不到這麼長：沒有地方可以回去
const ZOOM = 16 // 途中視野最多放寬幾度
const DENSITY = 45 // 每公尺幾顆光點

/**
 * Rewind：時間回溯（Z）：沿著自己走過的路倒退 BACK 公尺，路上留下一道光
 * - 每個畫面 record() 記下走過的路；play() 時往回找，碰到過不去的地方（柵欄、後來擺上去的東西）就停在前面
 * - 走過的路不夠長 = 回到起點；回溯過的那一段就忘掉，再用一次會回到更早的地方
 */
export class Rewind {
  constructor({ scene, camera, player, overlayEl, uniforms, getFov }) {
    Object.assign(this, { scene, camera, player, getFov })
    this.overlayEl = document.querySelector(overlayEl) // 畫面四周的光（index.css 的 index_rewind）
    this.trail = [] // 走過的路：[{ x, y, z }]，最後一個最新
    this.route = null // 正在走的路：從現在的位置往回 [{ x, y, z, d（離起點多遠） }]
    this.time = 0
    this.material = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, head: { value: 0 }, fade: { value: 1 }, scale: uniforms.scale },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  }

  // public

  get isPlaying() {
    return !!this.route && this.time < LENGTH
  }

  /** 走路時每個畫面：記下走到哪裡 */
  record() {
    const { trail } = this
    const { x, y, z } = this.player.position
    const last = trail.at(-1)
    const moved = last ? Math.hypot(x - last.x, y - last.y, z - last.z) : Infinity
    if (moved > JUMP) trail.length = 0
    if (moved < STEP) return
    trail.push({ x, y, z })
    if (trail.length > KEEP / STEP) trail.shift()
  }

  /** 開始；回傳有沒有地方可以回去 */
  play() {
    if (this.route) this._end()
    const { trail, player } = this
    const { x, y, z } = player.position
    const route = [{ x, y, z, d: 0 }]
    let left = trail.length
    while (left > 0) {
      const last = route.at(-1)
      const to = trail[left - 1]
      const step = Math.hypot(to.x - last.x, to.y - last.y, to.z - last.z)
      if (last.d >= BACK || player.isBlockedAt(to)) break // 走得到的最後一個腳印：停在那裡
      if (step > 1e-3) route.push({ ...to, d: last.d + step })
      left--
    }
    if (route.at(-1).d < LEAST) return false
    trail.length = left
    Object.assign(this, { route, time: 0 })
    this._addLight()
    this.overlayEl.classList.add('is_on')
    return true
  }

  stop() {
    this.trail.length = 0
    this._end()
  }

  update(delta) {
    const { route, camera, material: { uniforms } } = this
    if (!route) return
    const before = this.time
    this.time += delta
    const t = Math.min(1, this.time / LENGTH)
    const total = route.at(-1).d
    const at = THREE.MathUtils.smoothstep(t, 0, 1) * total
    if (before < LENGTH) {
      const k = Math.max(1, route.findIndex(p => p.d >= at - 1e-6))
      const [a, b] = [route[k - 1], route[k]]
      const ratio = (at - a.d) / (b.d - a.d)
      this.player.moveTo(...['x', 'y', 'z'].map(key => THREE.MathUtils.lerp(a[key], b[key], ratio)))
      if (t >= 1) this.overlayEl.classList.remove('is_on')
    }
    const after = Math.max(0, this.time - LENGTH) / FADE
    uniforms.time.value = this.time
    uniforms.head.value = at
    uniforms.fade.value = 1 - Math.min(1, after)
    camera.fov = this.getFov() + ZOOM * (t < 1 ? Math.sin(t * Math.PI * 0.5) : Math.max(0, 1 - after * 3) ** 2)
    camera.updateProjectionMatrix()
    if (after >= 1) this._end()
  }

  // internal

  /** 走過的路上一道光：繞著路線的光點 */
  _addLight() {
    const { route } = this
    const total = route.at(-1).d
    const count = Math.ceil(total * DENSITY)
    const [positions, seeds, along] = [new Float32Array(count * 3), new Float32Array(count), new Float32Array(count)]
    let k = 1
    for (let n = 0; n < count; n++) {
      const d = (n / count) * total
      while (route[k].d < d) k++
      const [a, b] = [route[k - 1], route[k]]
      const ratio = (d - a.d) / (b.d - a.d)
      positions.set(['x', 'y', 'z'].map(key => THREE.MathUtils.lerp(a[key], b[key], ratio)), n * 3)
      seeds[n] = Math.random()
      along[n] = d
    }
    const geometry = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.BufferAttribute(positions, 3))
      .setAttribute('seed', new THREE.BufferAttribute(seeds, 1))
      .setAttribute('along', new THREE.BufferAttribute(along, 1))
    this.light = new THREE.Points(geometry, this.material)
    this.light.frustumCulled = false
    this.scene.add(this.light)
  }

  _end() {
    if (!this.route) return
    this.route = null
    this.light.removeFromParent()
    this.light.geometry.dispose()
    this.overlayEl.classList.remove('is_on')
    this.camera.fov = this.getFov()
    this.camera.updateProjectionMatrix()
  }
}

// head = 人已經退到多遠：還沒經過的路先淡淡亮著，經過的那一刻最亮
const VERTEX = `
uniform float time;
uniform float head;
uniform float fade;
uniform float scale;
attribute float seed;
attribute float along;
varying float vAlpha;
varying vec3 vTint;
void main() {
  float turn = along * 2.4 - time * 9.0 + floor( seed * 3.0 ) * 2.094;
  float wide = 0.34 + 0.1 * sin( along * 1.7 );
  vec3 p = position;
  p += vec3( cos( turn ) * wide, 0.85 + sin( turn * 0.5 + seed * 6.0 ) * 0.6, sin( turn ) * wide );
  p.y += ( 1.0 - fade ) * ( 0.2 + seed * 0.5 );
  float near = exp( - abs( along - head ) * 1.1 );
  vAlpha = ( 0.35 + near * 0.9 ) * fade;
  vTint = mix( vec3( 0.12, 0.5, 1.0 ), vec3( 0.5, 0.18, 1.0 ), fract( seed * 7.0 ) );
  vec4 view = modelViewMatrix * vec4( p, 1.0 );
  vAlpha *= smoothstep( 0.35, 1.0, - view.z ); // 貼著鏡頭的不畫
  gl_Position = projectionMatrix * view;
  gl_PointSize = projectionMatrix[1][1] * scale * ( 0.05 + 0.08 * fract( seed * 5.1 ) ) / max( 0.35, - view.z );
}`
const FRAGMENT = `
varying float vAlpha;
varying vec3 vTint;
void main() {
  float d = length( gl_PointCoord - 0.5 ) * 2.0;
  float glow = pow( max( 0.0, 1.0 - d ), 2.0 ) + smoothstep( 0.35, 0.0, d ) * 0.7;
  gl_FragColor = vec4( mix( vTint, vec3( 1.0 ), smoothstep( 0.3, 0.0, d ) * 0.3 ) * 1.1, glow * vAlpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
