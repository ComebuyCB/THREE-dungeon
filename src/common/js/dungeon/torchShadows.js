import * as THREE from 'three'

/**
 * TorchShadows：手上的火把、最後丟出去的火把投下真的影子（牆上的火把、營火沒有）
 * 火把的光是自己算的（torchLighting.js），所以這裡另外放幾個「不發光、只做影子」的 PointLight：
 * - 每個 PointLight 放在被選中的那支火的光的位置，three.js 幫它畫影子貼圖（立方體，6 個方向）
 * - 火把光的 shader 用位置對出是哪一支火，乘上那張影子貼圖（torchShadowPars / torchShadowCall）
 * - 換火的時候影子先淡出、再淡入，不會突然跳
 * 影子貼圖很花效能：數量 = 0 時整個關掉（材質會重新編譯一次）
 */
export class TorchShadows {
  constructor(options) {
    const def = {
      scene: null,
      renderer: null,
      range: 16, // 影子算多遠（= 火光照多遠）
      near: 0.35, // 離火這麼近的東西不擋光（火把頭、鐵架本身）
      count: 2, // 幾支火有影子（0 = 關掉）
      mapSize: 512, // 影子貼圖解析度（每個方向）
      radius: 2.5, // 影子邊緣多柔
      strength: 0.55, // 影子多深：被擋住的地方擋掉多少火光（1 = 全擋，0 = 沒有影子）
      bias: -0.004,
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. internal state
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.group = new THREE.Group()
    this.group.name = 'torchShadows'
    this.scene.add(this.group)
    this.slots = [] // { light, source, next, fade }
    this.frame = 0
    this._applyCount()
  }

  // public

  /** 改設定：數量變了會重建 PointLight（材質重新編譯）；解析度、柔和度立刻生效 */
  configure({ count = this.count, mapSize = this.mapSize, radius = this.radius, range = this.range, strength = this.strength } = {}) {
    const isCountChanged = count !== this.count
    Object.assign(this, { count, mapSize, radius, range, strength })
    if (isCountChanged) this._applyCount()
    this.slots.forEach(({ light }) => this._setupShadow(light))
  }

  /** 標記會擋光、會接影子的東西：不透明的網格（透明的火焰、水、天空不擋） */
  mark(root) {
    root.traverse(obj => {
      if (!obj.isMesh) return
      const material = Array.isArray(obj.material) ? obj.material[0] : obj.material
      obj.receiveShadow = true
      obj.castShadow = !obj.userData.noShadow && !material.transparent && !material.isShaderMaterial && !material.isMeshBasicMaterial
    })
  }

  /**
   * 每個畫面：要有影子的火（依優先順序，超過 count 的不算），PointLight 移過去
   * @param {{ light: THREE.Vector3 }[]} fires 會動的火（torchLights.addMoving 的），light = 光的位置（跟火把光的 shader 一樣）
   */
  update(delta, fires) {
    if (!this.slots.length) return
    this.frame++
    const wanted = fires.slice(0, this.slots.length).map(fire => ({ key: fire, x: fire.light.x, y: fire.light.y, z: fire.light.z, isMoving: true }))
    const wantedKeys = new Set(wanted.map(c => c.key))
    // 還在名單裡的繼續用同一個 slot；空出來的 slot 給新的
    const free = this.slots.filter(slot => !slot.source || !wantedKeys.has(slot.source.key))
    const taken = new Set(this.slots.filter(slot => slot.source && wantedKeys.has(slot.source.key)).map(slot => slot.source.key))
    this.slots.forEach(slot => {
      if (slot.source && wantedKeys.has(slot.source.key)) slot.next = wanted.find(c => c.key === slot.source.key)
    })
    wanted.filter(c => !taken.has(c.key)).forEach(c => {
      const slot = free.shift()
      if (slot) slot.next = c
    })
    free.forEach(slot => (slot.next = null))

    this.slots.forEach((slot, k) => {
      const isSame = slot.next && slot.source && slot.next.key === slot.source.key
      if (!isSame) {
        // 換火：先淡出，淡完再搬
        slot.fade = Math.max(0, slot.fade - delta * 5)
        if (slot.fade > 0 && slot.source) return this._place(slot, k)
        slot.source = slot.next
        if (!slot.source) return this._park(slot)
      } else {
        slot.source = slot.next
      }
      slot.fade = Math.min(1, slot.fade + delta * 3)
      this._place(slot, k)
    })
  }

  // internal

  _place(slot, k) {
    const { light, source } = slot
    light.position.set(source.x, source.y, source.z)
    light.shadow.intensity = slot.fade * this.strength
    light.shadow.autoUpdate = false
    // 拿在手上的每個畫面重畫；丟在地上的不會動，錯開幾個畫面重畫一次就好（東西被搬動時影子跟得上）
    const isStill = light.userData.key === source.key && light.position.distanceToSquared(light.userData.last ?? light.position) < 1e-6
    light.shadow.needsUpdate = !isStill || (this.frame + k) % 4 === 0
    light.userData.last = light.position.clone()
    light.userData.key = source.key
  }

  _park(slot) {
    slot.fade = 0
    slot.light.position.set(0, -1000, 0)
    slot.light.shadow.intensity = 0
    slot.light.shadow.autoUpdate = false
    slot.light.userData.key = null
  }

  _applyCount() {
    this.slots.forEach(({ light }) => {
      light.shadow.dispose()
      this.group.remove(light)
    })
    this.slots = []
    for (let k = 0; k < this.count; k++) {
      const light = new THREE.PointLight(0xffffff, 0)
      light.castShadow = true
      // distance 很小：three.js 自己的燈光迴圈在每個像素都判斷為「照不到」，不會白白算一次影子（火把光的 shader 才用影子）
      light.distance = 0.001
      const update = light.shadow.updateMatrices.bind(light.shadow)
      light.shadow.updateMatrices = (l, index) => {
        l.distance = 0 // 畫影子貼圖時，用 shadow.camera.far 當距離
        update(l, index)
        l.distance = 0.001
      }
      this._setupShadow(light)
      this.group.add(light)
      const slot = { light, source: null, next: null, fade: 0 }
      this._park(slot)
      this.slots.push(slot)
    }
    this.renderer.shadowMap.enabled = this.count > 0
    this.renderer.shadowMap.needsUpdate = true
  }

  _setupShadow(light) {
    const { shadow } = light
    if (shadow.mapSize.x !== this.mapSize) {
      shadow.mapSize.set(this.mapSize, this.mapSize)
      shadow.map?.dispose()
      shadow.map = null
    }
    shadow.camera.near = this.near
    shadow.camera.far = this.range
    shadow.camera.updateProjectionMatrix()
    shadow.radius = this.radius
    shadow.bias = this.bias
    shadow.needsUpdate = true
  }
}

/** 火把光的 shader 用：放在 shadowmap_pars_fragment 後面；lightView = 光在鏡頭座標的位置，對到哪個 PointLight 就用它的影子 */
export const TORCH_SHADOW_PARS = `
#if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0
float torchShadow( vec3 lightView ) {
  float shadow = 1.0;
  if ( ! receiveShadow ) return shadow;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
    if ( distance( pointLights[ i ].position, lightView ) < 0.03 ) shadow = getPointShadow( pointShadowMap[ i ], pointLightShadows[ i ].shadowMapSize, pointLightShadows[ i ].shadowIntensity, pointLightShadows[ i ].shadowBias, pointLightShadows[ i ].shadowRadius, vPointShadowCoord[ i ], pointLightShadows[ i ].shadowCameraNear, pointLightShadows[ i ].shadowCameraFar );
  }
  #pragma unroll_loop_end
  return shadow;
}
#else
float torchShadow( vec3 lightView ) { return 1.0; }
#endif
`
