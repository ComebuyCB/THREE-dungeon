import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { gateParts, LECTERN_SLOTS, BOOK_POSE } from '../dungeon/shrines.js'
import { chestInside, chestLid, CHEST_SCALE, CHEST_KINDS } from '../dungeon/chest.js'
import { SHRINE_FRONT } from '../dungeon/monuments.js'
import { ITEM_TYPES } from '../items/itemTypes.js'
import { chestOutline, poolOutline, soilOutline, bookOutline, meshOutline } from '../items/targetOutline.js'
import { surfaceOf } from '../items/physics.js'
import { createMotes } from './motes.js'
import { EXIT_LINTEL } from '../dungeon/openings.js'

const FILL_TIME = 2.5 // 裝聖水、土要按住幾秒
const ENTRY_UP = 3.1 // 起點房背後的柵欄：拉起來時尖刺離地多高（跟標題畫面一樣）
const GATE_TIME = 1 // 開鐵柵欄要按住幾秒（測試用，以後會改成完成任務才能開）
const CHEST_TIME = 3 // 打開寶箱要按住幾秒
const CHEST_SWING = { length: 1.1, angle: 1.85 } // 蓋子打開花幾秒、往後翻幾度（弧度）
const CHEST_EMPTY = 0.2 // 一般的寶箱有幾成是空的（同一個玩家不會連續開到兩個空的）
// 華麗的寶箱裡的鐵劍（1.53 m，比箱子長）：斜斜靠著，劍尖露出箱緣；from = 劍柄尾端、along = 劍尖的方向（箱子的座標）
// 蓋子關著時縮成 small 倍才不會穿出來，蓋子翻開的前 grow 秒變回原本的大小
const CHEST_SWORD = { from: [-0.5, 0.22, -0.24], along: [1, 0.47, 0.49], tail: 0.19, small: 0.82, grow: 0.6 }
const TRAP_SINK = 1.6 // 陷阱石塊踩下去，花幾秒陷到底
const TRAP_DELAY = 2 // 踩到陷阱後幾秒，房間的火開始熄滅
const TRAP_FADE = 1 // 陷阱的聲音結束後，房間的火花幾秒慢慢變暗、熄滅
export const TRAP_REACH = { side: 0.05, height: 0.35 } // 踩到陷阱的範圍：比石塊大多少、腳離地多高以下（除錯的線也用這組）
export const GATE_RISE = { length: 3.6, height: 3.6, delay: 0 } // 柵欄拉上去花幾秒、多高；delay = 開門的聲音先響，過多久柵欄才開始升起（設定面板「出口鐵柵欄（測試）」可調）

/** 可以裝進空瓶的東西：雕像的種類 → 裝成哪一種物件、光點 */
const SOURCES = {
  fountain: { type: 'holyWater', name: '聖水', motes: { color: '#58b8ff', radius: 0.4, height: 1.3, count: 30 } },
  lifeSoil: { type: 'lifeSoil', name: '有生命氣息的土壤', motes: { color: '#8ce04a', radius: 0.45, height: 1.2, count: 30 } },
}
const BOOK_MOTES = { color: '#8a7bff', radius: 0.2, height: 0.9, count: 22 }
const FILLED = ['redPotion', 'holyWater', 'lifeSoil'] // 有裝東西的瓶子：書台桌左右兩邊都可以放
const LEARN_TIME = 5 // 書本：按 E 讀條幾秒學會技能
/** 一張書台桌放了土壤瓶、聖水瓶（左右哪一邊都可以）；讀過書（瓶子變空了）也算 */
const isOffered = lectern => lectern.isRead || ['lifeSoil', 'holyWater'].every(type => lectern.slots.some(s => s.item?.type === type))
/** 可以學技能：兩瓶都放好、書在書台桌上、還沒讀過 */
const isReady = lectern => !lectern.isRead && isOffered(lectern) && !!lectern.bookSlot.item
const MAGIC_MOTES = { color: '#c08cff', radius: 0.16, height: 0.85, count: 20 } // 華麗書本：微粒往上飄

/** 左邊的任務清單；count(quests) = 目前完成幾個（即時算，東西拿走就會變少） */
export const QUESTS = [
  { id: 'sword', text: '將鐵劍放到對的雕像手上', total: 1, count: q => q.slots.filter(s => s.kind === 'ironKnight' && s.item).length },
  { id: 'lifeSoil', text: '取得「生命土壤」', total: 1, count: q => Math.min(1, q.sources.filter(s => s.type === 'lifeSoil' && s.isUsed).length) },
  { id: 'holyWater', text: '取得「聖水」', total: 1, count: q => Math.min(1, q.sources.filter(s => s.type === 'holyWater').reduce((sum, s) => sum + s.fills, 0)) }, // 聖水池可以重複裝：算裝了幾瓶
  { id: 'offer', text: '將土壤瓶、聖水瓶放到書台桌上', total: 1, count: q => Math.min(1, q.lecterns.filter(isOffered).length) }, // 兩張書台桌，放好其中一張就算完成
]

/**
 * QuestManager：整張地圖的任務（東西放在哪裡由 questPlan.js 決定，擺設由 tileBuilder.js 做，這裡負責會動、可以互動的部分）
 * - slots：可以放東西的位置（騎士的手、書台桌），放上去的物件 item.slot = 那個位置
 * - sources：用空瓶按 E 裝的東西（聖水、土），每處只能裝一次，裝完光點就沒了
 * - gate：出口的鐵柵欄，按 E 讀條由下往上拉開；走上樓梯 = 逃出去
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
      onLearn: null, // () → 讀了書台桌上的書，學會技能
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
    this.lecterns = [] // 每張書台桌：{ slots（放瓶子的）, bookSlot（放書的）, book, motes, isRead }
    this.sources = [] // { type, title, name, position, motes, isUsed, cell }
    this.motes = [] // { points, cell }
    this.entry = null // 起點房背後的柵欄 { mesh, feature, time }：走進來之後關上，打不開；time = 放下來幾秒了（null = 還沒關）
    this.gate = null // { mesh, feature, isOpen, time }
    this.chests = [] // { lid, feature, target, isOpen, isEmpty, time, contents, sword }
    this.isLastEmpty = false // 自己上一個打開的寶箱是空的（換地下城也記得）
    this.traps = [] // { mesh, feature, inverse, isPressed, time }
    this.magicBooks = [] // { item, motes }
    this.isEscaped = false
    this.counts = ''
  }

  // public

  /** 新的地下城：清掉舊的；東西隨著房間產生（addFeatures） */
  setup() {
    this.group.traverse(obj => {
      obj.geometry?.dispose()
      if (obj.isPoints || obj.name === 'outline') obj.material.dispose()
    })
    this.group.clear()
    Object.assign(this, { slots: [], lecterns: [], sources: [], motes: [], gate: null, entry: null, chests: [], traps: [], magicBooks: [], isEscaped: false, isLearned: false, counts: '' })
    this.hasGate = !!this.dungeon.layout.exit // 有出口才有任務清單（柵欄可能還沒產生）
    this._render(true)
  }

  /** 房間產生好、物件放好之後：建立那裡的任務的東西 */
  addFeatures(features) {
    features.forEach(feature => {
      const { kind } = feature
      if (kind === 'gate') this._addGate(feature)
      if (kind === 'entryGate') this._addEntry(feature)
      if (kind === 'chest') this._addChest(feature)
      if (kind === 'trap') this._addTrap(feature)
      if (SOURCES[kind]) this._addSource(feature, SOURCES[kind])
      if (kind === 'scholar') this._addLectern(feature)
      if (kind === 'swordKnight' || kind === 'ironKnight') this._addHand(feature)
    })
  }

  /** 載入時先編譯 shader 用（main.js 的 _loadGame）：光點 */
  createSamples() {
    return [createMotes({ ...MAGIC_MOTES, uniforms: this.uniforms })]
  }

  /** 地下城用別的畫質重建：位置都一樣，換成新的火把、碰撞 */
  refresh() {
    const { features } = this.dungeon
    if (!this.gate) return
    this.gate.feature = features.find(f => f.kind === 'gate')
    if (this.gate.isPassable) this._unblock()
  }

  /** 可以互動的地方（itemManager.js 用，跟物件一起找對準的是哪一個）；held = 手上物件的種類 */
  getTargets(held) {
    const slots = this.slots.filter(s => !s.item && (s.accepts ?? [s.type]).includes(held))
    slots.forEach(s => s.accepts && (s.name = ITEM_TYPES[held].name))
    const sources = this.sources.filter(s => !s.isUsed)
    sources.forEach(s => {
      s.use = held === 'emptyBottle' ? s.fill : null
      s.name = s.title // 不寫要拿什麼（教學、自己探索）：能用的時候名字會亮起來
    })
    const chests = this.chests.filter(c => !c.isOpen).map(c => c.target)
    const extra = this.getExtraTargets?.(held) ?? [] // 史萊姆（main.js 接上）：拿著聖水瓶可以灑
    return [...slots, ...sources, ...chests, ...(this.gate && !this.gate.isOpen ? [this.gate.target] : []), ...extra]
  }

  /** 每個畫面：光點、柵欄、有沒有逃出去、進度；isVisible(cell) = 圖塊看不看得到 */
  update(delta, isVisible) {
    this.uniforms.time.value += delta
    // 華麗書本：微粒往上飄，跟著書走；拿在手上、收進背包、打開在書台桌上就沒有
    this.itemManager.items.forEach(item => {
      if (item.type === 'magicBook' && !this.magicBooks.some(b => b.item === item)) this.magicBooks.push({ item, motes: this._addMotes(MAGIC_MOTES, item.object.position, null) })
    })
    this.lecterns.forEach(lectern => (lectern.motes.isHidden = !isReady(lectern)))
    this.magicBooks.forEach(({ item, motes }) => {
      const isOut = !!(item.body || item.isLoose || item.isSwallowed) && this.itemManager.items.includes(item)
      motes.cell = isOut ? this.dungeon.getCell(item.object.position.x, item.object.position.z) : null
      motes.isHidden = !isOut
      if (isOut) motes.points.position.copy(item.object.position).y -= 0.03
    })
    this.motes.forEach(motes => (motes.points.visible = !motes.isHidden && (!motes.cell || isVisible(motes.cell))))
    this.chests.forEach(chest => {
      chest.lid.visible = isVisible(chest.feature.cell)
      if (chest.isOpen && chest.time < CHEST_SWING.length) this._swingLid(chest, delta)
    })
    this.traps.forEach(trap => {
      trap.mesh.visible = isVisible(trap.feature.cell)
      if (!trap.isPressed) this._checkTrap(trap)
      else if (trap.time < TRAP_SINK) this._sink(trap, delta)
    })
    const { gate, entry } = this
    if (entry) {
      entry.mesh.visible = isVisible(entry.feature.cell)
      if (entry.time !== null && entry.time < GATE_RISE.length) this._lowerEntry(delta)
    }
    if (gate) {
      gate.mesh.visible = isVisible(gate.feature.cell)
      if (gate.isOpen && gate.time < GATE_RISE.length) this._raise(delta)
      if (gate.isPassable && !this.isEscaped && !this.player.isNoclip && this._isAtTop(gate)) {
        this.isEscaped = true
        this.onEscape?.()
      }
    }
    if (delta) this._render()
  }

  // internal

  /** 爬到出口的樓梯頂才算逃出去：前後、左右、高度都要在樓梯頂那一段裡（出口後面可能還有別的房間） */
  _isAtTop({ feature, inverse }) {
    const [min, max] = feature.escape.box
    const p = (this._local ??= new THREE.Vector3()).copy(this.player.position).applyMatrix4(inverse)
    return ['x', 'y', 'z'].every((axis, k) => p[axis] > min[k] && p[axis] < max[k])
  }

  _addMotes(options, position, cell) {
    const points = createMotes({ ...options, uniforms: this.uniforms })
    points.position.copy(position)
    this.group.add(points)
    const motes = { points, cell }
    this.motes.push(motes)
    return motes
  }

  _addSource({ position, cell, matrix }, { type, name, motes }) {
    const source = { type, title: name, name, position, cell, isUsed: false, fills: 0, aim: 0.55, cover: 0.7, motes: this._addMotes(motes, position, cell) }
    const isWater = type === 'holyWater'
    source.getOutline = () => (isWater ? poolOutline(matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, SHRINE_FRONT))) : soilOutline(position))
    source.fill = {
      name: isWater ? '裝聖水' : '裝土壤',
      time: FILL_TIME,
      onStart: () => this.sounds?.fill(isWater), // 裝水、挖土的音檔
      onTick: () => this.sounds?.scoop(isWater), // 音檔還沒載入好時：合成的水聲、沙沙聲
      run: () => {
        source.fills++
        if (!isWater) source.finish() // 土壤：裝一次就沒了；聖水池可以一直裝
        this.itemManager.changeHeld(type)
        this.sounds?.done()
        if (isWater) this.itemManager.onAction?.('fill') // 教學：裝聖水
      },
    }
    source.finish = () => {
      source.isUsed = true
      source.motes.points.visible = false
      this.motes = this.motes.filter(m => m !== source.motes)
    }
    this.sources.push(source)
  }

  /** 騎士的手：劍尖朝下插著 */
  _addHand({ kind, matrix, position, cell }) {
    const pose = matrix.clone().setPosition(position).multiply(new THREE.Matrix4().makeRotationZ(Math.PI))
    const slot = this._addSlot({ kind, type: 'ironSword', matrix: pose, cell, name: kind === 'ironKnight' ? '放到鐵甲騎士手上' : '放回石像手上', aim: 0.6, cover: 0.9 })
    if (kind === 'swordKnight') this.itemManager.addToSlot(slot, `s${cell.n}`)
  }

  /** 書台桌：左右各放一瓶，中間放華麗書本（一開始就有一本，打開著；可以拿走、放回去，哪一本都行） */
  _addLectern({ matrix, position, cell }) {
    const motes = this._addMotes(BOOK_MOTES, position, cell)
    const front = matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, SHRINE_FRONT))
    const slots = Object.entries(LECTERN_SLOTS).map(([type, at]) => {
      const pose = front.clone().multiply(new THREE.Matrix4().makeTranslation(at.x, at.y + 0.008 + ITEM_TYPES[type].bottom, at.z))
      return this._addSlot({ kind: 'scholar', type, accepts: FILLED, matrix: pose, cell, name: `放上${ITEM_TYPES[type].name}`, aim: 0.3, cover: 0.35 })
    })
    const lectern = { slots, book: { position: position.clone(), cell }, motes, isRead: false }
    // 土壤瓶、聖水瓶都放上去之後，書才發光，按 E 讀條 LEARN_TIME 秒學會技能（暫時：體力無限、X 點亮火把）；其他時候按 E = 拿下來
    const use = { name: '學習技能', time: LEARN_TIME, run: () => lectern.read() }
    lectern.bookSlot = this._addSlot({
      kind: 'scholarBook',
      type: 'magicBook',
      accepts: ['magicBook'],
      matrix: front.clone().multiply(BOOK_POSE),
      cell,
      name: '華麗書本',
      aim: 0.3,
      cover: 0.4,
      getLook: () => (isReady(lectern) ? 'glow' : 'open'),
      getUse: () => (isReady(lectern) ? use : null),
      getOutline: () => bookOutline(front, BOOK_POSE),
    })
    this.itemManager.addToSlot(lectern.bookSlot, `s${cell.n}b`)
    // 讀完：兩邊的瓶子變成空瓶、書不再發光、微粒消失
    lectern.read = () => {
      lectern.isRead = true
      this.isLearned = true
      slots.forEach(s => s.item && this.itemManager.changeItem(s.item, 'emptyBottle'))
      motes.points.visible = false
      this.motes = this.motes.filter(m => m !== motes)
      this.onLearn?.()
    }
    this.lecterns.push(lectern)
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

  /** 起點房背後的柵欄：一開始拉起來 */
  _addEntry(feature) {
    this.entry = { mesh: this._gateMesh(feature), feature, time: null }
    this.entry.mesh.position.y = ENTRY_UP
  }

  /** 走進起點房：背後的柵欄放下來關上（跟出口打開時一樣的聲音、一樣久）；isInstant = 直接關著（跳過開場動畫） */
  closeEntry(isInstant = false) {
    const { entry } = this
    if (!entry || entry.time !== null) return
    entry.time = 0
    if (isInstant) return this._lowerEntry(GATE_RISE.length)
    this.sounds?.gate(GATE_RISE.length, { position: entry.feature.position, cell: entry.feature.cell })
  }

  _lowerEntry(delta) {
    const { entry } = this
    entry.time = Math.min(GATE_RISE.length, entry.time + delta)
    entry.mesh.position.y = ENTRY_UP * (1 - THREE.MathUtils.smoothstep(entry.time / GATE_RISE.length, 0, 1))
  }

  _gateMesh(feature) {
    const list = gateParts(feature)
    const mesh = new THREE.Mesh(mergeGeometries(list), this.dungeon.materials.iron)
    list.forEach(g => g.dispose())
    mesh.position.setFromMatrixPosition(feature.matrix)
    mesh.quaternion.setFromRotationMatrix(feature.matrix)
    mesh.rotateY(Math.PI) // 鎖的那一面朝向房間
    this.group.add(mesh)
    return mesh
  }

  _addGate(feature) {
    const mesh = this._gateMesh(feature)
    const gate = { mesh, feature, inverse: feature.matrix.clone().invert(), isOpen: false, isPassable: false, time: 0 }
    const open = () => {
      gate.isOpen = true
      const { delay, length } = GATE_RISE
      gate.time = -Math.max(0, delay) // 延遲 > 0：聲音先響，柵欄晚一點才動
      // 聲音從柵欄上面（門頂的天花板裡，柵欄拉上去的地方）傳出來：越遠越小聲，牆會擋住
      const place = { position: gate.feature.position.clone().setY(EXIT_LINTEL + 0.4), cell: gate.feature.cell }
      if (delay >= 0) this.sounds?.gate(length, place)
      else setTimeout(() => this.sounds?.gate(length, place), -delay * 1000) // 延遲 < 0：柵欄先動，聲音晚一點才響
    }
    gate.target = { name: '鐵柵欄', position: feature.position, aim: 1.7, cover: 2, range: 3.2, getOutline: () => meshOutline(mesh), use: { name: '打開', time: GATE_TIME, run: open } }
    gate.open = open
    this.gate = gate
  }

  /** 會動的東西（鐵柵欄、寶箱蓋子）有沒有被 origin 往 direction 的射線打到（用外框算）：最近的 { distance, surface }，沒有 = null */
  hitMoving(origin, direction, max) {
    const { gate } = this
    const list = this.chests.map(({ lid, feature }) => ({ object: lid, surface: surfaceOf((feature.chestKind ?? 'iron') === 'iron' ? 'iron' : 'timber') })) // 華麗的寶箱是木頭的
    ;[gate, this.entry].forEach(g => g && list.push({ object: g.mesh, surface: 'metal' }))
    let nearest = null
    list.forEach(({ object, surface }) => {
      if (!object.visible) return
      const ray = new THREE.Ray(origin.clone(), direction.clone()).applyMatrix4(object.matrixWorld.clone().invert())
      ;(object.isMesh ? [object] : object.children).forEach(({ geometry }) => {
        if (!geometry.boundingBox) geometry.computeBoundingBox()
        const at = ray.intersectBox(geometry.boundingBox, new THREE.Vector3())
        const distance = at?.applyMatrix4(object.matrixWorld).distanceTo(origin)
        if (at && distance < (nearest?.distance ?? max)) nearest = { distance, surface }
      })
    })
    return nearest
  }

  /** 測試用（設定面板）：直接打開柵欄（有聲音），不用讀條 */
  openGate() {
    if (!this.gate || this.gate.isOpen) return
    this.gate.open()
  }

  /** 測試用（設定面板）：柵欄放回地上、關上（擋住路） */
  closeGate() {
    const { gate } = this
    if (!gate) return
    Object.assign(gate, { isOpen: false, time: 0 })
    gate.mesh.position.y = 0
    if (gate.isPassable) this.dungeon.addCollider(gate.feature.cell, gate.feature.collider)
    gate.isPassable = false
  }

  /** 寶箱：蓋子是會動的（箱身已經合併在圖塊裡）；按 E 讀條 3 秒打開，蓋子往後翻開，裡面的東西出現 */
  _addChest(feature) {
    const groups = {}
    feature.lid.forEach(([key, g]) => (groups[key] ??= []).push(g.clone()))
    const lid = new THREE.Group()
    Object.entries(groups).forEach(([key, list]) => {
      lid.add(new THREE.Mesh(mergeGeometries(list), this.dungeon.materials[key]))
      list.forEach(g => g.dispose())
    })
    lid.matrixAutoUpdate = false
    const kind = feature.chestKind ?? 'iron'
    const hinge = feature.matrix.clone().multiply(chestLid(kind))
    lid.matrix.copy(hinge)
    this.group.add(lid)
    const chest = { lid, hinge, feature, isOpen: false, isEmpty: false, time: 0, contents: feature.contents ?? [], sword: null, angle: this._lidAngle(lid, feature.lidRoom ?? 9) }
    chest.target = {
      name: { iron: '寶箱', ornate: '華麗的寶箱', big: '大寶箱' }[kind],
      position: feature.position,
      aim: 0.55 * CHEST_SCALE * 0.8 * CHEST_KINDS[kind].stretch[0],
      cover: 0.6 * CHEST_SCALE * CHEST_KINDS[kind].stretch[0],
      range: 3.5,
      getOutline: () => chestOutline(kind, feature.matrix),
      use: {
        name: '打開寶箱',
        time: CHEST_TIME,
        onStart: () => this.sounds?.unlock(), // 開鎖的聲音
        run: () => chest.open(),
      },
    }
    // isEmpty = 別人打開的（多人）：是不是空的由打開的人決定
    chest.open = (isQuiet = false, isEmpty = this._rollEmpty(chest)) => {
      chest.isOpen = true
      chest.isEmpty = isEmpty
      if (!isEmpty) this._fillChest(chest) // 蓋子還關著的時候就放進去：打開時東西已經在裡面，不會看到它突然冒出來
      if (!isQuiet) this.sounds?.chest()
    }
    this.chests.push(chest)
  }

  /** 陷阱石塊：會動的一塊地板（tileBuilder.js 的 _buildTrap），踩到就慢慢陷下去（目前只有陷下去，還沒有機關） */
  _addTrap(feature) {
    const mesh = new THREE.Mesh(feature.geometry.clone(), this.dungeon.materials.trap)
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(feature.matrix)
    this.group.add(mesh)
    this.traps.push({ mesh, feature, inverse: feature.matrix.clone().invert(), isPressed: false, time: 0 })
  }

  /** 玩家的腳踩在石塊上（站在地上、不是飛行除錯）就觸發 */
  _checkTrap(trap) {
    const { player } = this
    if (player.isNoclip || player.position.y > TRAP_REACH.height) return
    const p = (this._trapLocal ??= new THREE.Vector3()).copy(player.position).applyMatrix4(trap.inverse)
    const [w, d] = trap.feature.size
    if (Math.abs(p.x) > w / 2 + TRAP_REACH.side || Math.abs(p.z) > d / 2 + TRAP_REACH.side) return
    this.pressTrap(trap)
  }

  pressTrap(trap) {
    trap.isPressed = true
    this.sounds?.trap?.(TRAP_SINK)
    this.itemManager?.dimCell(trap.feature.cell, TRAP_DELAY, TRAP_FADE) // 2 秒後，整個房間的火變暗、熄滅
  }

  /** 慢慢陷下去：起步、停下都慢一點 */
  _sink(trap, delta) {
    trap.time = Math.min(TRAP_SINK, trap.time + delta)
    const drop = THREE.MathUtils.smoothstep(trap.time / TRAP_SINK, 0, 1) * trap.feature.drop
    trap.mesh.matrix.copy(trap.feature.matrix).multiply(new THREE.Matrix4().makeTranslation(0, -drop, 0))
  }

  /** 自己打開的寶箱是不是空的：只有一般的寶箱會，而且上一個是空的，這一個就一定有東西 */
  _rollEmpty({ feature }) {
    const isEmpty = (feature.chestKind ?? 'iron') === 'iron' && !this.isLastEmpty && Math.random() < CHEST_EMPTY
    this.isLastEmpty = isEmpty
    return isEmpty
  }

  /** 寶箱裡的東西：放在箱底，橫著排開；鐵劍斜斜靠著 */
  _fillChest(chest) {
    chest.contents.forEach((type, k) => {
      const p = chestInside(chest.feature.chestKind).add(new THREE.Vector3((k - (chest.contents.length - 1) / 2) * 0.22 * CHEST_SCALE, 0, 0)).applyMatrix4(chest.feature.matrix)
      this.itemManager.add(type, p, Math.random() * Math.PI * 2).id = `c${chest.feature.cell.n}_${Math.round(chest.feature.position.x * 10)}_${Math.round(chest.feature.position.z * 10)}-${k}`
      if (type === 'ironSword') this._leanSword(chest, this.itemManager.items.at(-1))
    })
  }

  /** 鐵劍擺成斜斜靠在箱子裡；先睡著，碰到、拿起來之前都不會動 */
  _leanSword(chest, item) {
    const { from, along, tail } = CHEST_SWORD
    const { matrix } = chest.feature
    const y = new THREE.Vector3(...along).normalize()
    const x = new THREE.Vector3().crossVectors(y, THREE.Object3D.DEFAULT_UP).normalize() // 劍身的寬是水平的
    const turn = new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y))
    const { object, body } = item
    object.position.set(...from).addScaledVector(y, tail).applyMatrix4(matrix)
    object.quaternion.setFromRotationMatrix(turn).premultiply(new THREE.Quaternion().setFromRotationMatrix(matrix))
    body.setTranslation(object.position, false)
    body.setRotation(object.quaternion, false)
    body.sleep()
    chest.sword = { item, body, tip: y.clone().transformDirection(matrix), at: object.position.clone() }
    this._growSword(chest)
  }

  /** 蓋子翻開時，劍從劍柄尾端往劍尖變回原本的大小；已經被拿走、碰到了 = 直接是原本的大小 */
  _growSword(chest) {
    const { item, body, tip, at } = chest.sword
    const isStill = item.body === body && body.isSleeping()
    const size = isStill ? THREE.MathUtils.lerp(CHEST_SWORD.small, 1, THREE.MathUtils.smoothstep(chest.time, 0, CHEST_SWORD.grow)) : 1
    if (item.body === body) item.object.scale.setScalar(size)
    if (isStill) item.object.position.copy(at).addScaledVector(tip, (size - 1) * CHEST_SWORD.tail)
    if (size === 1) chest.sword = null
  }

  /** 蓋子最多翻幾度：翻開後最往後的那一點不能超過 room（轉軸到牆面的距離，留 4 cm）；最少翻到約 70 度 */
  _lidAngle(lid, room) {
    const points = []
    lid.children.forEach(mesh => {
      const pos = mesh.geometry.getAttribute('position')
      for (let i = 0; i < pos.count; i += 3) points.push([pos.getY(i), pos.getZ(i)])
    })
    const back = a => Math.max(...points.map(([y, z]) => y * Math.sin(a) - z * Math.cos(a))) // 繞 x 轉 -a 之後往後（-z）多遠
    for (let a = CHEST_SWING.angle; a > 1.22; a -= 0.03) if (back(a) * 1.04 < room - 0.04) return a
    return 1.22
  }

  /** 蓋子往後翻（先快後慢，最後輕輕彈一下） */
  _swingLid(chest, delta) {
    chest.time = Math.min(CHEST_SWING.length, chest.time + delta)
    if (chest.sword) this._growSword(chest)
    const t = chest.time / CHEST_SWING.length
    const ease = 1 - (1 - t) ** 3 + Math.sin(t * Math.PI) * 0.04
    chest.lid.matrix.copy(chest.hinge).multiply(new THREE.Matrix4().makeRotationX(-ease * chest.angle))
  }

  /** 柵欄往上拉：順順的，起步、停下時慢一點；高過頭頂就可以通過 */
  _raise(delta) {
    const { gate } = this
    gate.time = Math.min(GATE_RISE.length, gate.time + delta)
    const t = Math.max(0, gate.time) / GATE_RISE.length
    const ratio = THREE.MathUtils.smoothstep(t, 0, 1)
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
    const list = this.hasGate ? QUESTS.map(({ id, text, total, count }) => ({ id, text, total, count: Math.min(total, count(this)) })) : []
    const counts = list.map(q => q.count).join()
    if (!isNew && counts === this.counts) return
    const before = this.counts.split(',')
    if (!isNew && list.some((q, k) => q.count > Number(before[k]))) this.sounds?.chime()
    this.counts = counts
    this.onProgress?.(list)
  }
}
