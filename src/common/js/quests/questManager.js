import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { gateParts, LECTERN_SLOTS } from '../dungeon/shrines.js'
import { SHRINE_FRONT } from '../dungeon/monuments.js'
import { ITEM_TYPES } from '../items/itemTypes.js'
import { createMotes } from './motes.js'

const FILL_TIME = 5 // 裝聖水、土要按住幾秒
const GATE_TIME = 1 // 開鐵柵欄要按住幾秒（測試用，以後會改成完成任務才能開）
const GATE_RISE = { length: 3.4, height: 4.1 } // 柵欄拉上去花幾秒、多高
const STAIRS_AT = 2.2 // 過了柵欄往裡面走多遠算逃出去了（公尺，已經踩在樓梯上）
const LIT_SHRINES = ['ironKnight', 'fountain', 'scholar'] // 旁邊要點亮的雕像

/** 可以裝進空瓶的東西：雕像的種類 → 裝成哪一種物件、光點 */
const SOURCES = {
  fountain: { type: 'holyWater', name: '聖水', motes: { color: '#58b8ff', radius: 0.4, height: 1.3, count: 30 } },
  lifeSoil: { type: 'lifeSoil', name: '有生命氣息的土壤', motes: { color: '#8ce04a', radius: 0.45, height: 1.2, count: 30 } },
}
const BOOK_MOTES = { color: '#8a7bff', radius: 0.2, height: 0.9, count: 22 }

/** 左邊的任務清單；count(quests) = 目前完成幾個（即時算，東西拿走就會變少） */
export const QUESTS = [
  { id: 'sword', text: '將鐵劍放到對的雕像手上', total: 1, count: q => q.slots.filter(s => s.kind === 'ironKnight' && s.item).length },
  { id: 'lifeSoil', text: '取得「生命土壤瓶」', total: 2, count: q => q.sources.filter(s => s.type === 'lifeSoil' && s.isUsed).length },
  { id: 'holyWater', text: '取得「聖水瓶」', total: 2, count: q => q.sources.filter(s => s.type === 'holyWater' && s.isUsed).length },
  { id: 'offer', text: '將土壤瓶、聖水瓶放到書台桌上', total: 2, count: q => q.lecterns.filter(slots => slots.every(s => s.item)).length },
  { id: 'light', text: '點亮特殊雕像旁的火把', total: 5, count: q => q.shrines.filter(f => f.torches.every(t => q.itemManager.isTorchLit(t))).length },
]

/**
 * QuestManager：整張地圖的任務（東西放在哪裡由 questPlan.js 決定，擺設由 tileBuilder.js 做，這裡負責會動、可以互動的部分）
 * - slots：可以放東西的位置（騎士的手、書台桌），放上去的物件 item.slot = 那個位置
 * - sources：用空瓶按住右鍵裝的東西（聖水、土），每處只能裝一次，裝完光點就沒了
 * - gate：出口的鐵柵欄，按住右鍵由下往上拉開；走上樓梯 = 逃出去
 */
export class QuestManager {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      dungeon: null, // DungeonBuilder
      player: null, // FirstPersonController
      itemManager: null, // ItemManager
      sounds: null, // ItemSounds
      onProgress: null, // ([{ id, text, total, count }]) → 進度變了；空陣列 = 這張地圖沒有任務
      onEscape: null, // () → 走上出口的樓梯
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.group = new THREE.Group()
    this.group.name = 'quests'
    this.scene.add(this.group)
    this.uniforms = { time: { value: 0 }, scale: { value: 500 } } // 光點用：時間、畫面高度的一半（像素）
    this.slots = [] // { kind, type（放哪一種）, matrix, position, name, ghost, item, cell }
    this.lecterns = [] // 每張書台桌的 slots
    this.sources = [] // { type, title, name, position, motes, isUsed, cell }
    this.shrines = [] // 旁邊要點亮的雕像（dungeon.features）
    this.motes = [] // { points, cell }
    this.gate = null // { mesh, feature, isOpen, time }
    this.isEscaped = false
    this.counts = ''
  }

  // public

  /** 新的地下城（物件都放好之後呼叫）：建立全部任務的東西 */
  setup() {
    this.group.traverse(obj => {
      obj.geometry?.dispose()
      if (obj.isPoints || obj.name === 'outline') obj.material.dispose()
    })
    this.group.clear()
    Object.assign(this, { slots: [], lecterns: [], sources: [], motes: [], gate: null, isEscaped: false, counts: '' })
    const { features } = this.dungeon
    features.forEach(feature => {
      const { kind } = feature
      if (kind === 'gate') this._addGate(feature)
      if (SOURCES[kind]) this._addSource(feature, SOURCES[kind])
      if (kind === 'scholar') this._addLectern(feature)
      if (kind === 'swordKnight' || kind === 'ironKnight') this._addHand(feature)
    })
    this.shrines = features.filter(f => LIT_SHRINES.includes(f.kind))
    this._render(true)
  }

  /** 地下城用別的畫質重建：位置都一樣，換成新的火把、碰撞 */
  refresh() {
    const { features } = this.dungeon
    this.shrines = features.filter(f => LIT_SHRINES.includes(f.kind))
    if (!this.gate) return
    this.gate.feature = features.find(f => f.kind === 'gate')
    if (this.gate.isPassable) this._unblock()
  }

  /** 可以互動的地方（itemManager.js 用，跟物件一起找對準的是哪一個）；held = 手上物件的種類 */
  getTargets(held) {
    const slots = this.slots.filter(s => !s.item && s.type === held)
    const sources = this.sources.filter(s => !s.isUsed)
    sources.forEach(s => {
      s.use = held === 'emptyBottle' ? s.fill : null
      s.name = s.use ? s.title : `${s.title}（手上要拿空瓶）`
    })
    return [...slots, ...sources, ...(this.gate && !this.gate.isOpen ? [this.gate.target] : [])]
  }

  /** 每個畫面：光點、柵欄、有沒有逃出去、進度；isVisible(cell) = 圖塊看不看得到 */
  update(delta, isVisible) {
    this.uniforms.time.value += delta
    this.motes.forEach(({ points, cell }) => (points.visible = isVisible(cell)))
    const { gate } = this
    if (gate) {
      gate.mesh.visible = isVisible(gate.feature.cell)
      if (gate.isOpen && gate.time < GATE_RISE.length) this._raise(delta)
      const p = this._local ??= new THREE.Vector3()
      p.copy(this.player.position).applyMatrix4(gate.inverse)
      if (gate.isPassable && !this.isEscaped && p.z > STAIRS_AT && Math.abs(p.x) < 3) {
        this.isEscaped = true
        this.onEscape?.()
      }
    }
    if (delta) this._render()
  }

  // internal

  _addMotes(options, position, cell) {
    const points = createMotes({ ...options, uniforms: this.uniforms })
    points.position.copy(position)
    this.group.add(points)
    const motes = { points, cell }
    this.motes.push(motes)
    return motes
  }

  _addSource({ position, cell }, { type, name, motes }) {
    const source = { type, title: name, name, position, cell, isUsed: false, aim: 0.55, cover: 0.7, motes: this._addMotes(motes, position, cell) }
    const isWater = type === 'holyWater'
    source.fill = {
      name: isWater ? '裝聖水' : '裝土壤',
      time: FILL_TIME,
      onTick: () => this.sounds?.scoop(isWater),
      run: () => {
        source.isUsed = true
        source.motes.points.visible = false
        this.motes = this.motes.filter(m => m !== source.motes)
        this.itemManager.changeHeld(type)
      },
    }
    this.sources.push(source)
  }

  /** 騎士的手：劍尖朝下插著 */
  _addHand({ kind, matrix, position, cell }) {
    const pose = matrix.clone().setPosition(position).multiply(new THREE.Matrix4().makeRotationZ(Math.PI))
    const slot = this._addSlot({ kind, type: 'ironSword', matrix: pose, cell, name: kind === 'ironKnight' ? '放到鐵甲騎士手上' : '放回石像手上', aim: 0.6, cover: 0.9 })
    if (kind === 'swordKnight') this.itemManager.addToSlot(slot)
  }

  _addLectern({ matrix, position, cell }) {
    this._addMotes(BOOK_MOTES, position, cell)
    this.lecterns.push(Object.entries(LECTERN_SLOTS).map(([type, at]) => {
      const pose = matrix.clone().multiply(new THREE.Matrix4().makeTranslation(at.x, at.y + 0.008 + ITEM_TYPES[type].bottom, at.z + SHRINE_FRONT))
      return this._addSlot({ kind: 'scholar', type, matrix: pose, cell, name: `放上${ITEM_TYPES[type].name}`, aim: 0.3, cover: 0.35 })
    }))
  }

  /** ghost = 對準時半透明的形狀，表示可以放這裡 */
  _addSlot(slot) {
    slot.position = new THREE.Vector3().setFromMatrixPosition(slot.matrix)
    slot.item = null
    slot.ghost = ITEM_TYPES[slot.type].ghost()
    slot.ghost.matrixAutoUpdate = false
    slot.ghost.matrix.copy(slot.matrix).multiply(new THREE.Matrix4().makeScale(...slot.ghost.scale))
    this.group.add(slot.ghost)
    this.slots.push(slot)
    return slot
  }

  _addGate(feature) {
    const list = gateParts(feature)
    const mesh = new THREE.Mesh(mergeGeometries(list), this.dungeon.materials.iron)
    list.forEach(g => g.dispose())
    mesh.position.setFromMatrixPosition(feature.matrix)
    mesh.quaternion.setFromRotationMatrix(feature.matrix)
    mesh.rotateY(Math.PI) // 鎖的那一面朝向房間
    this.group.add(mesh)
    const gate = { mesh, feature, inverse: feature.matrix.clone().invert(), isOpen: false, isPassable: false, time: 0 }
    const open = () => {
      gate.isOpen = true
      this.sounds?.gate(GATE_RISE.length)
    }
    gate.target = { name: '鐵柵欄', position: feature.position, aim: 1.7, cover: 2, range: 3.2, use: { name: '打開', time: GATE_TIME, run: open } }
    this.gate = gate
  }

  /** 柵欄往上拉：一格一格，稍微頓挫；高過頭頂就可以通過 */
  _raise(delta) {
    const { gate } = this
    gate.time = Math.min(GATE_RISE.length, gate.time + delta)
    const t = gate.time / GATE_RISE.length
    const step = t * 24
    const ratio = (Math.floor(step) + THREE.MathUtils.smoothstep(step % 1, 0, 0.7)) / 24
    gate.mesh.position.y = ratio * GATE_RISE.height
    if (gate.isPassable || gate.mesh.position.y < 2.1) return
    gate.isPassable = true
    this._unblock()
  }

  _unblock() {
    this.dungeon.removeCollider(this.gate.feature.cell, this.gate.feature.collider)
  }

  /** 進度變了才更新清單；多完成一項就響一聲 */
  _render(isNew = false) {
    const list = this.gate ? QUESTS.map(({ id, text, total, count }) => ({ id, text, total, count: Math.min(total, count(this)) })) : []
    const counts = list.map(q => q.count).join()
    if (!isNew && counts === this.counts) return
    const before = this.counts.split(',')
    if (!isNew && list.some((q, k) => q.count > Number(before[k]))) this.sounds?.chime()
    this.counts = counts
    this.onProgress?.(list)
  }
}
