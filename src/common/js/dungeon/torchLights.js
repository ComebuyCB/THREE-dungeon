import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js'

/**
 * TorchLights：火把的火焰與燈光
 * - 火焰：暫用程式畫的火焰（兩層發光的貼片，會閃動）；給 flameUrl（火焰動畫 GLB）就改用它，每支火把複製一份、動畫錯開播
 * - 燈光：火把很多（約 100 支），只有離鏡頭最近的 count 支有真的點光源
 *   點光源數量固定（不會重新編譯 shader）；快要被換掉的燈光先漸漸變暗，換的時候不會突然跳
 */
export class TorchLights {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      count: 8, // 同時亮著的點光源數
      color: 0xff8a3c,
      intensity: 9, // 點光源亮度
      distance: 12, // 點光源照多遠（公尺）
      decay: 1.6,
      fade: 6, // 淡入距離（公尺）：快要被換掉的燈光（排在第 count 名附近）在這段距離內漸漸變暗；越大，走近火把時越不會突然變亮
      flameUrl: null, // 火焰動畫 GLB（null = 程式畫的火焰）
      flameScale: 1, // 火焰大小（程式畫的火焰、火焰動畫都套用）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.group = new THREE.Group()
    this.group.name = 'torchFlames'
    this.lights = []
    this.torches = [] // { position, normal, phase, flame, halo, mixer }
    this.time = 0
    this.flameModel = null // 載入好的火焰動畫 { scene, animations }
    this._order = []

    // 5. init
    this.init()
  }

  init() {
    this.scene.add(this.group)
    this._createLights()
    this.flameMaterial = new THREE.SpriteMaterial({ map: makeFlameTexture(), blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    this.haloMaterial = new THREE.SpriteMaterial({ map: makeHaloTexture(), blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.35 })
    if (this.flameUrl) this._loadFlame()
  }

  // public

  /**
   * 改設定（設定面板用）：color、intensity、distance、decay、fade、count（點光源數，改了會重建燈光）、flameScale
   */
  configure(options) {
    const isCountChanged = options.count !== undefined && options.count !== this.count
    Object.keys(options).forEach(k => {
      if (options[k] !== undefined && k in this) this[k] = options[k]
    })
    if (isCountChanged) this._createLights()
    this.lights.forEach(light => {
      light.color.set(this.color)
      light.distance = this.distance
      light.decay = this.decay
    })
    this.torches.forEach(torch => {
      if (torch.flame && !torch.flame.isSprite) torch.flame.scale.setScalar(this.flameScale * torch.size)
    })
  }

  /** 換一組火把（地下城重新產生時） */
  setTorches(all) {
    const list = all.filter(t => t.isLit !== false) // 沒點的火把：沒有火焰、沒有燈光
    this._clearFlames()
    this.torches = list.map(t => {
      // size / power：火焰大小、燈光強度的倍數（火盆比牆上的火把大）
      const torch = { position: t.position, normal: t.normal, size: t.size ?? 1, power: t.power ?? 1, phase: Math.random() * 100, flame: null, halo: null, mixer: null }
      torch.halo = new THREE.Sprite(this.haloMaterial)
      torch.halo.position.copy(t.position).y += 0.1 * torch.size
      torch.halo.scale.setScalar(1.1 * torch.size)
      this.group.add(torch.halo)
      this._addFlame(torch)
      return torch
    })
  }

  /** 每個畫面：火焰閃動、燈光分配給離鏡頭最近的火把 */
  update(delta, cameraPos) {
    this.time += delta
    const t = this.time
    this.torches.forEach(torch => {
      torch.flicker = 0.82 + 0.1 * Math.sin(t * 11 + torch.phase) + 0.08 * Math.sin(t * 23.3 + torch.phase * 1.7)
      torch.mixer?.update(delta)
      const size = this.flameScale * torch.size
      if (torch.flame?.isSprite) torch.flame.scale.set(0.22 * size * (0.9 + torch.flicker * 0.12), 0.42 * size * torch.flicker, 1)
    })

    // 依離鏡頭的距離排序，前 count 名有燈光；越接近第 count + 1 名的距離越暗
    const order = this._order
    order.length = 0
    this.torches.forEach(torch => {
      torch.dist = torch.position.distanceTo(cameraPos)
      order.push(torch)
    })
    order.sort((a, b) => a.dist - b.dist)
    const cutoff = order[this.count]?.dist ?? Infinity
    this.lights.forEach((light, k) => {
      const torch = order[k]
      if (!torch) {
        light.intensity = 0
        return
      }
      const fade = Math.min(1, Math.max(0, (cutoff - torch.dist) / this.fade))
      light.position.copy(torch.position).addScaledVector(torch.normal, 0.15)
      light.position.y += 0.08
      light.intensity = this.intensity * torch.power * torch.flicker * fade
    })
  }

  // internal

  /** 建立 count 個點光源（先拿掉舊的） */
  _createLights() {
    this.lights.forEach(light => {
      this.scene.remove(light)
      light.dispose()
    })
    this.lights = Array.from({ length: this.count }, () => {
      const light = new THREE.PointLight(this.color, 0, this.distance, this.decay)
      this.scene.add(light)
      return light
    })
  }

  _addFlame(torch) {
    if (this.flameModel) {
      const flame = SkeletonUtils.clone(this.flameModel.scene)
      flame.position.copy(torch.position)
      flame.scale.setScalar(this.flameScale * torch.size)
      if (this.flameModel.animations.length) {
        torch.mixer = new THREE.AnimationMixer(flame)
        this.flameModel.animations.forEach(clip => torch.mixer.clipAction(clip).play())
        torch.mixer.setTime(Math.random() * 5) // 每支火把錯開
      }
      torch.flame = flame
    } else {
      const flame = new THREE.Sprite(this.flameMaterial)
      flame.center.set(0.5, 0.12) // 貼片的底部對準火焰底部
      flame.position.copy(torch.position)
      torch.flame = flame
    }
    this.group.add(torch.flame)
  }

  async _loadFlame() {
    try {
      this.flameModel = await new GLTFLoader().loadAsync(this.flameUrl)
      // 已經放好的火把：換成火焰動畫
      this.torches.forEach(torch => {
        this.group.remove(torch.flame)
        this._addFlame(torch)
      })
    } catch (err) {
      console.warn(`[TorchLights] ${this.flameUrl} 載入失敗，改用程式畫的火焰`, err)
    }
  }

  _clearFlames() {
    this.torches.forEach(torch => {
      this.group.remove(torch.flame, torch.halo)
      torch.mixer?.stopAllAction()
    })
    this.torches = []
  }
}

/** 火焰：下寬上尖的發光水滴（白黃 → 橘 → 透明） */
function makeFlameTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.translate(32, 92)
  ctx.scale(1, 2.2)
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 30)
  g.addColorStop(0, 'rgba(255, 248, 220, 1)')
  g.addColorStop(0.25, 'rgba(255, 205, 110, .95)')
  g.addColorStop(0.6, 'rgba(255, 110, 25, .45)')
  g.addColorStop(1, 'rgba(255, 60, 0, 0)')
  ctx.fillStyle = g
  ctx.fillRect(-32, -42, 64, 60)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/** 火焰周圍的光暈 */
function makeHaloTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255, 150, 60, .8)')
  g.addColorStop(0.4, 'rgba(255, 110, 30, .25)')
  g.addColorStop(1, 'rgba(255, 80, 0, 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
