import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js'
import { TorchLighting } from './torchLighting.js'
import { Flames } from './flames.js'

/**
 * TorchLights：火把的火焰與燈光
 * - 火焰：程式畫的火焰與火星（flames.js）；給 flameUrl（火焰動畫 GLB）就改用它，每支火把複製一份、動畫錯開播
 * - 燈光：每支點著的火把都一直亮著，遠處的也是（做法見 torchLighting.js），只有靠近火的地方會輕微閃動（營火比火把明顯）；材質要先用 applyTo 接上
 */
const IGNITE = 1.4 // 點燃：火從 0 長到原本的大小要幾秒
const DOUSE = 0.45 // 熄滅：火縮到 0 要幾秒（比點燃快）
const DOUSE_BIG = 0.9 // 篝火、火盆比較大，縮得慢一點

export class TorchLights {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      color: 0xff8a3c,
      intensity: 9, // 火把燈光的亮度
      distance: 12, // 照多遠（公尺）
      decay: 1.6,
      flameUrl: null, // 火焰動畫 GLB（null = 程式畫的火焰）
      flameScale: 1, // 火焰大小（程式畫的火焰、火焰動畫都套用）
      visibleCells: null, // (x, z, fogDensity) → 看得到的圖塊 Set（dungeonBuilder.visibleCells）：火光穿過洞口照到更遠的圖塊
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
    this.lighting = new TorchLighting()
    this.lighting.see = this.visibleCells
    this.torches = [] // { position, normal, phase, flame, halo, mixer }；isMoving = 拿在手上、掉在地上的
    this.time = 0
    this.dim = 1 // 全部的火一起變暗（setDim）
    this.flameModel = null // 載入好的火焰動畫 { scene, animations }

    // 5. init
    this.init()
  }

  init() {
    this.scene.add(this.group)
    this.flames = new Flames(this.group)
    this.haloMaterial = new THREE.SpriteMaterial({ map: makeHaloTexture(), blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.35 })
    this.blueHaloMaterial = new THREE.SpriteMaterial({ map: makeHaloTexture(true), blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.4 }) // 出口的藍火
    // 光暈是疊加上去的：霧要讓它變暗，而不是混成霧的顏色（不然遠處黑霧裡還是一團光）
    ;[this.haloMaterial, this.blueHaloMaterial].forEach(m => (m.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', '#ifdef USE_FOG\n  #ifdef FOG_EXP2\n    gl_FragColor.rgb *= fogLight();\n  #else\n    gl_FragColor.rgb *= 1.0 - smoothstep( fogNear, fogFar, vFogDepth );\n  #endif\n#endif')
    }))
    if (this.flameUrl) this._loadFlame()
  }

  // public

  /**
   * 改設定（設定面板用）：color、intensity、distance、decay、flameScale
   */
  configure(options) {
    Object.keys(options).forEach(k => {
      if (options[k] !== undefined && k in this) this[k] = options[k]
    })
    const { torchRange } = this.lighting.uniforms
    this.setDim(this.dim)
    torchRange.value.set(this.distance, this.decay)
    this.torches.forEach(torch => {
      torch.flame?.scale.setScalar(this.flameScale * torch.size)
    })
  }

  /** 全部的火一起變暗（0 ~ 1；進入地下城的過場動畫）：只改顏色，不用重算火光 */
  setDim(dim) {
    this.dim = dim
    const { torchColor, torchBlue } = this.lighting.uniforms
    this.blue ??= torchBlue.value.clone()
    torchColor.value.set(this.color).multiplyScalar(dim)
    torchBlue.value.copy(this.blue).multiplyScalar(dim)
    this.haloMaterial.opacity = 0.35 * dim
    this.blueHaloMaterial.opacity = 0.4 * dim
  }

  /** 低、中畫質：固定的火光先算好（lightVolume.js）；step = 每格幾公尺，0 = 每個像素即時算 */
  setVolume(step) {
    this.lighting.setVolume(step)
  }

  /** 每個畫面，畫之前：重算一部分先算好的火光；isAll = 全部算完（載入時） */
  bake(renderer, isAll = false) {
    this.lighting.volume.update(renderer, isAll)
  }

  /** 這些材質會被火把照亮 */
  applyTo(materials) {
    Object.values(materials).forEach(material => this.lighting.applyTo(material))
  }

  /** 換一組火把（地下城重新產生時）；layout = generateLayout() 的結果 */
  setTorches(all, layout) {
    const list = all.filter(t => t.isLit !== false && !t.isTaken) // 沒點的、被拿走的火把：沒有火焰、沒有燈光
    const moving = this.torches.filter(torch => torch.isMoving) // 換畫質時，手上、地上的還在
    this.torches.filter(torch => !torch.isMoving).forEach(torch => this._removeFlame(torch))
    const fixed = list.map(t => this._fixed(t))
    this.torches = [...fixed, ...moving]
    this.flames.set(this.torches)
    this.lighting.setTorches(fixed, layout)
  }

  /** 遊戲中才產生好的房間：加上那裡的火，從 0 慢慢變大（遠遠看得到的話不會突然亮起來） */
  addTorches(all) {
    const list = all.filter(t => t.isLit !== false && !t.isTaken).map(t => this._fixed(t, 0))
    if (!list.length) return
    this.torches.push(...list)
    this.flames.set(this.torches)
    list.forEach(torch => this.lighting.addTorch(torch))
  }

  /** 地下城固定的一支火（dungeon.torches 的一筆） */
  _fixed(t, grow = 1) {
    return this._create({ position: t.position, normal: t.normal, size: t.size ?? 1, power: t.power ?? 1, cell: t.cell, isBlue: !!t.isBlue, wicks: t.wicks, source: t, grow })
  }

  /** 營火被點燃：加上火焰與燈光，火從 0 慢慢變大（IGNITE 秒）；source = dungeon.torches 的一筆 */
  lightFire(source) {
    const fading = this.torches.find(t => t.source === source) // 還在熄滅的途中又點燃：從現在的大小長回去
    if (fading) {
      fading.goal = 1
      fading.isLeaving = false
      return
    }
    const torch = this._create({ position: source.position, normal: source.normal, size: source.size ?? 1, power: source.power ?? 1, cell: source.cell, wicks: source.wicks, source, grow: 0 })
    this.torches.push(torch)
    this.flames.set(this.torches)
    this.lighting.addTorch(torch)
  }

  /** 篝火、火盆、燈座熄滅：跟火把一樣慢慢縮到 0（update），再拿掉；陷阱已經慢慢變暗的（goal 已經是 0）馬上拿掉 */
  putOutFire(source) {
    const torch = this.torches.find(t => t.source === source)
    if (!torch) return
    if (torch.grow <= 0) return this.takeTorch(source)
    torch.goal = 0
    torch.isLeaving = true
    if (torch.size > 1) torch.douse ??= DOUSE_BIG
  }

  /** 牆上的火把被拿走：火焰、燈光拿掉；source = setTorches 給的那一筆 */
  takeTorch(source) {
    const torch = this.torches.find(t => t.source === source)
    if (!torch) return
    this.remove(torch)
    this.lighting.removeTorch(torch)
  }

  /** 載入時先編譯 shader 用（main.js 的 _loadGame）：光暈 */
  createSamples() {
    return [this.haloMaterial, this.blueHaloMaterial].map(material => new THREE.Sprite(material))
  }

  /**
   * 加一支會動的火把（遊戲物件）；之後直接改回傳值的 position（火焰底部）、light（光的位置）、cell、size
   * @param {object} cell 所在的圖塊
   */
  addMoving(cell, isIgniting = false) {
    const torch = this._create({ position: new THREE.Vector3(), light: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), size: 1, power: 1, cell, isMoving: true, grow: isIgniting ? 0 : 1 })
    this.torches.push(torch)
    this.flames.set(this.torches)
    return torch
  }

  /** 拿掉一支火把的火焰（addMoving 加的：燈光也一起不見） */
  remove(torch) {
    this._removeFlame(torch)
    this.torches = this.torches.filter(t => t !== torch)
    this.flames.set(this.torches)
  }

  /** 每個畫面：火焰與燈光閃動；isVisible(cell) = 圖塊看不看得到（看不到的不畫火焰） */
  update(delta, isVisible = () => true) {
    this.time += delta
    const t = this.time
    ;[...this.torches].forEach(torch => {
      // 點燃、熄滅：火焰、光暈、燈光一起慢慢變大（IGNITE 秒）、變小（DOUSE 秒，比較快）
      if (torch.grow !== torch.goal) {
        torch.grow = torch.goal > torch.grow ? Math.min(torch.goal, torch.grow + delta / IGNITE) : Math.max(torch.goal, torch.grow - delta / (torch.douse ?? DOUSE)) // douse = 這支火自己的熄滅秒數（陷阱：慢慢變暗）
        torch.level = THREE.MathUtils.smoothstep(torch.grow, 0, 1)
        torch.halo.scale.setScalar(1.1 * torch.size * (torch.size < 1 ? 0.5 : 1) * torch.level)
        torch.flame?.scale.setScalar(this.flameScale * torch.size * torch.level)
        this.lighting.isDirty = true
        this._cool(torch)
        if (torch.grow <= 0 && torch.isLeaving) {
          this.takeTorch(torch.source)
          return
        }
      }
      const isShown = isVisible(torch.cell)
      if (torch.isMoving) this._place(torch)
      torch.halo.visible = isShown
      if (torch.flame) torch.flame.visible = isShown
      const amount = (torch.size > 1 ? 0.2 : 0.12) * 1.25 // 火焰本身的明暗：營火晃得比火把大
      torch.flicker = 0.9 + amount * (0.6 * Math.sin(t * 3.1 + torch.phase) + 0.4 * Math.sin(t * 7.3 + torch.phase * 1.7))
      torch.mixer?.update(delta)
    })
    this.flames.update(t, this.flameModel ? 0 : this.flameScale * Math.min(1, this.dim * 1.5), isVisible)
    this.lighting.update(this.intensity, t, this.torches.filter(torch => torch.isMoving))
  }

  // internal

  /** size / power：火焰大小、燈光強度的倍數（火盆比牆上的火把大） */
  _create(options) {
    const torch = { flicker: 1, phase: Math.random() * 100, flame: null, halo: new THREE.Sprite(options.isBlue ? this.blueHaloMaterial : this.haloMaterial), mixer: null, grow: 1, ...options }
    torch.goal = 1 // grow 往 goal 走（熄滅 = 把 goal 設成 0，等 grow 到 0 再拿掉）
    torch.level = THREE.MathUtils.smoothstep(torch.grow, 0, 1) // 火的大小、亮度倍率
    this._place(torch)
    this.group.add(torch.halo)
    this._addFlame(torch)
    return torch
  }

  /** 篝火、火盆的炭跟著火變亮、變暗（合併在圖塊裡的幾何：改那一段的頂點顏色）；熄滅後留一點點暗紅 */
  _cool({ source, level }) {
    source?.embers?.forEach(piece => {
      const color = piece.mesh.geometry.getAttribute('color')
      const [from, size] = [piece.start * color.itemSize, piece.count * color.itemSize]
      piece.hot ??= color.array.slice(from, from + size)
      const heat = 0.04 + 0.96 * level
      for (let k = 0; k < size; k++) color.array[from + k] = piece.hot[k] * heat
      color.addUpdateRange(from, size)
      color.needsUpdate = true
    })
  }

  /** 光暈、火焰動畫放到火把的位置；拿在手上的光暈小一點，才不會整片橘色蓋在眼前 */
  _place(torch) {
    torch.halo.position.copy(torch.position).y += 0.1 * torch.size
    torch.halo.scale.setScalar(1.1 * torch.size * (torch.size < 1 ? 0.5 : 1) * torch.level)
    torch.flame?.position.copy(torch.position)
    torch.flame?.scale.setScalar(this.flameScale * torch.size * torch.level)
  }

  _removeFlame(torch) {
    this.group.remove(torch.halo)
    if (torch.flame) this.group.remove(torch.flame)
    torch.mixer?.stopAllAction()
  }

  /** 有火焰動畫（GLB）時：每支火把放一份 */
  _addFlame(torch) {
    if (!this.flameModel) return
    const flame = SkeletonUtils.clone(this.flameModel.scene)
    flame.position.copy(torch.position)
    flame.scale.setScalar(this.flameScale * torch.size)
    if (this.flameModel.animations.length) {
      torch.mixer = new THREE.AnimationMixer(flame)
      this.flameModel.animations.forEach(clip => torch.mixer.clipAction(clip).play())
      torch.mixer.setTime(Math.random() * 5) // 每支火把錯開
    }
    torch.flame = flame
    this.group.add(torch.flame)
  }

  async _loadFlame() {
    try {
      this.flameModel = await new GLTFLoader().loadAsync(this.flameUrl)
      // 已經放好的火把：換成火焰動畫
      this.torches.forEach(torch => this._addFlame(torch))
    } catch (err) {
      console.warn(`[TorchLights] ${this.flameUrl} 載入失敗，改用程式畫的火焰`, err)
    }
  }
}

/** 火焰周圍的光暈 */
function makeHaloTexture(isBlue = false) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  const [a, b, c] = isBlue ? ['120, 200, 255', '60, 150, 255', '30, 110, 255'] : ['255, 150, 60', '255, 110, 30', '255, 80, 0']
  g.addColorStop(0, `rgba(${a}, .8)`)
  g.addColorStop(0.4, `rgba(${b}, .25)`)
  g.addColorStop(1, `rgba(${c}, 0)`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
