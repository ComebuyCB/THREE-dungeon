import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { gateParts, LECTERN_SLOTS, BOOK_POSE } from '../dungeon/shrines.js'
import { chestInside, chestLid, CHEST_SCALE, CHEST_KINDS } from '../dungeon/chest.js'
import { SHRINE_FRONT } from '../dungeon/monuments.js'
import { ITEM_TYPES } from '../items/itemTypes.js'
import { bookSamples } from '../items/magicBook.js'
import { chestOutline, poolOutline, soilOutline, bookOutline, meshOutline } from '../items/targetOutline.js'
import { surfaceOf } from '../items/physics.js'
import { SKILLS, isRecipe } from '../skills/skills.js'
import { BookBurn } from '../skills/bookBurn.js'
import { createMotes } from './motes.js'
import { EXIT_LINTEL, EXIT_PAD } from '../dungeon/openings.js'
import { DIRS, roomOf } from '../dungeon/layout.js'
import { createRandom, mixSeed } from '../dungeon/random.js'
import { solid } from '../dungeon/parts.js'
import { KNOWLEDGE, COMMON, skillPage } from './knowledge.js'
import { ENTRY_METHODS } from './entryMethods.js'
import { drawing } from './knowledgeDrawings.js'

const FILL_TIME = 2.5 // 裝聖水、土要按住幾秒
const ENTRY_UP = 3.1 // 起點房背後的柵欄：拉起來時尖刺離地多高（跟標題畫面一樣）
const GATE_TIME = 1 // 教學：開鐵柵欄要按住幾秒
const LOOK_TIME = 0.8 // 查看鐵柵欄上的痕跡要按住幾秒
const SOIL_TIME = 60 // 生命土壤被裝走後幾秒長回來
const CHECK_TIME = 0.25 // 每幾秒看一次開門的條件達成了沒
const HINT_TIME = 120 // 幾秒後還沒有入口的線索：地圖標出圖書館
const SUPPLY_TIME = 30 // 開門要用的東西用光了（needs）：幾秒後在書台桌旁邊出現
const PAD = { ...EXIT_PAD, h: 0.07, reach: 0.95 } // 柵欄兩側的石座：h = 多高、reach = 石頭離中心多近算放好
const PAD_COLORS = { on: 0xffc46b, off: 0x4a3b28 }
const ENTRY_BOOKS = 2 // 幾本書寫著下一層的入口（圖書館的優先）
/** 下一層入口：每種方法的見聞（書裡寫的）、柵欄上看到的痕跡；做一次就好（書頁的材質認這個物件） */
const ENTRIES = Object.fromEntries(Object.entries(ENTRY_METHODS).map(([id, { lines, foot, fact, draw, trace }]) => [id, {
  entry: { category: '入口', title: '下一層入口', lines, foot, fact, draw },
  trace: { category: '入口', title: '柵欄的痕跡', lines: [], foot: '', fact: trace, draw: drawing.gate },
}]))
const CHEST_TIME = 3 // 打開寶箱要按住幾秒
const CHEST_SWING = { length: 1.1, angle: 1.85 } // 蓋子打開花幾秒、往後翻幾度（弧度）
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
/**
 * 寶箱裡有什麼：大寶箱 = 鐵劍；華麗的 = 聖水、土壤、紅藥水其中一瓶，25% 有兩瓶（可能不同）；
 * 一般的 = 75% 紅藥水，其他一半是空的、一半是空瓶
 */
const rollChest = (kind, rng) => {
  if (kind === 'big') return ['ironSword']
  if (kind === 'ornate') return Array.from({ length: rng.chance(0.25) ? 2 : 1 }, () => rng.pick(FILLED))
  return rng.chance(0.75) ? ['redPotion'] : rng.chance(0.5) ? ['emptyBottle'] : []
}
const MAGIC_MOTES = { color: '#c08cff', radius: 0.16, height: 0.85, count: 20 } // 華麗書本：微粒往上飄
const BOOK_COLORS = { common: '#c08cff', skill: '#6fc0ff', entry: '#ffab4a' } // 微粒的顏色：跟封面發光的顏色一樣

/**
 * QuestManager：整張地圖的機關（東西放在哪裡由 questPlan.js 決定，擺設由 tileBuilder.js 做，這裡負責會動、可以互動的部分）
 * - 目標：找到通往下一層的方法。method = 這座地下城怎麼打開出口的鐵柵欄（entryMethods.js，種子決定），達成就自動打開，只有一次
 * - 見聞（knowledge.js）：pages = 每一本華麗書本寫什麼（種子決定，至少 2 本寫入口的方法）；讀了就記到 known；寫一樣的書都不再發光
 * - slots：可以放東西的位置（騎士的手、書台桌），放上去的物件 item.slot = 那個位置
 * - sources：用空瓶按 E 裝的東西（聖水可以一直裝；土裝一次光點就沒了，過一陣子長回來）
 * - gate：出口的鐵柵欄，按 E = 查看痕跡（教學 = 直接打開）；走上樓梯 = 逃出去
 */
export class QuestManager {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      dungeon: null, // DungeonBuilder
      player: null, // FirstPersonController
      itemManager: null, // ItemManager
      sounds: null, // ItemSounds
      onProgress: null, // ({ text, hint, progress, isDone }) → 右邊的目標變了；null = 這張地圖沒有
      onKnow: null, // (見聞, isQuiet) → 得到新的見聞
      onGateOpen: null, // () → 找到方法、鐵柵欄要打開了；回傳幾秒後才開始動（鏡頭先移過去）
      getStones: null, // () → 變成石頭、放在地上的史萊姆 [{ x, z }]
      onEscape: null, // () → 走上出口的樓梯
      onLearn: null, // (id, slot) → 學會技能（SKILLS 的編號）；slot = 在哪張書台桌（放書的位置；測試用的沒有）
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
    this.lecterns = [] // 每張書台桌：{ slots（放瓶子的）, bookSlot（放書的）, front, motes }
    this.sources = [] // { type, title, name, position, motes, isUsed, cell }
    this.motes = [] // { points, cell }
    this.entry = null // 起點房背後的柵欄 { mesh, feature, time }：走進來之後關上，打不開；time = 放下來幾秒了（null = 還沒關）
    this.campDoor = null // 安全房通往下一層的柵欄：出發時拉起來（liftCampDoor）
    this.gate = null // { mesh, feature, isOpen, time }
    this.chests = [] // { lid, feature, target, isOpen, time, contents, sword }
    this.traps = [] // { mesh, feature, inverse, isPressed, time }
    this.magicBooks = [] // { item, motes }
    this.isEscaped = false
    this.known = new Set() // 得到的見聞（編號，照得到的順序）：KNOWLEDGE 的、'entry'（下一層入口）、'trace'（柵欄的痕跡）
    this.pages = new Map() // 華麗書本（item.id）→ 寫的是哪一篇（編號）
    this.method = null // 怎麼打開柵欄（ENTRY_METHODS 的編號；教學 = null）
    this.pads = [] // 柵欄兩側的石座：{ position, ring, isOn, slot（放核心的）}
    this.exitCells = [] // 出口房、緊鄰的一格走廊
    this.goal = ''
    this.skills = new Set() // 這座地下城自己學會的技能（SKILLS 的編號；多人時每個人各自的）
    this.recipes = {} // 這座地下城每個技能的配方：編號 → 兩瓶的種類
    this.burn = new BookBurn({ scene: this.scene, uniforms: this.uniforms })
  }

  // public

  /** 新的地下城：清掉舊的；東西隨著房間產生（addFeatures），物件都放好之後 begin */
  setup() {
    this.group.traverse(obj => {
      obj.geometry?.dispose()
      if (obj.isPoints || obj.name === 'outline') obj.material.dispose()
    })
    this.group.clear()
    this.burn.stop()
    Object.assign(this, { slots: [], lecterns: [], sources: [], motes: [], gate: null, entry: null, campDoor: null, chests: [], traps: [], magicBooks: [], isEscaped: false, skills: new Set(), recipes: {}, known: new Set(), pages: new Map(), method: null, pads: [], exitCells: [], goal: '', time: 0, checkTime: 0, supplyTime: 0, count: 0 })
    this._render()
  }

  /** 房間產生好、物件放好之後：建立那裡的任務的東西 */
  addFeatures(features) {
    features.forEach(feature => {
      const { kind } = feature
      if (kind === 'gate') this._addGate(feature)
      if (kind === 'entryGate') this._addEntry(feature)
      if (kind === 'campDoor') this.campDoor = this._gateMesh(feature)
      if (kind === 'chest') this._addChest(feature)
      if (kind === 'trap') this._addTrap(feature)
      if (SOURCES[kind]) this._addSource(feature, SOURCES[kind])
      if (kind === 'scholar') this._addLectern(feature)
      if (kind === 'swordKnight' || kind === 'ironKnight') this._addHand(feature)
    })
  }

  /**
   * 物件、任務的東西都放好了：決定開門的方法、每一本書寫什麼
   * @param {{ floor: number, isMultiplayer: boolean, isTutorial: boolean, known: string[] }} state known = 之前幾層得到的見聞（技能的不算：配方換了，要再找書）
   */
  begin({ floor = 1, isMultiplayer = false, isTutorial = false, known = [] }) {
    const { seed } = this.dungeon.layout
    Object.assign(this, { isMultiplayer, isTutorial, known: new Set(known.filter(id => COMMON.includes(id))) })
    this.recipes = this._rollRecipes(createRandom(mixSeed(seed, 8401 + floor)))
    if (this.gate && !isTutorial) {
      this.exitCells = this._exitArea()
      const list = createRandom(mixSeed(seed, 8101)).shuffle(Object.keys(ENTRY_METHODS)).filter(id => this._isPossible(id))
      this.setMethod(list[(floor - 1) % list.length])
    }
    this._writeBooks(createRandom(mixSeed(seed, 8201 + floor)), floor)
    const rng = createRandom(mixSeed(seed, 8301 + floor)) // 寶箱裡的東西：同一個種子、同一層都一樣（多人每一台也一樣）
    const placeOf = ({ feature: { position: p } }) => p.x * 1000 + p.z
    ;[...this.chests].sort((a, b) => placeOf(a) - placeOf(b)).forEach(chest => (chest.contents = rollChest(chest.feature.chestKind ?? 'iron', rng)))
    this._render()
  }

  /** 換成哪一種開門的方法（begin；設定面板測試用：柵欄關上，重新開始看） */
  setMethod(id) {
    this.method = id
    this.pads.forEach(({ group, slot }) => {
      group.removeFromParent()
      group.traverse(obj => obj.geometry?.dispose())
      if (!slot) return
      slot.ghost.removeFromParent()
      if (slot.item) this.itemManager.land(Object.assign(slot.item, { slot: null }))
      this.slots = this.slots.filter(s => s !== slot)
    })
    this.pads = []
    this.gate.isSolved = false
    ;['entry', 'trace'].forEach(key => this.known.delete(key))
    const { pad } = ENTRY_METHODS[id]
    if (pad) this.pads = [-1, 1].map(side => this._addPad(side, pad))
  }

  /** 這張地圖做得到的方法 */
  get methods() {
    return Object.keys(ENTRY_METHODS).filter(id => this._isPossible(id))
  }

  _isPossible(id) {
    return ENTRY_METHODS[id].isPossible(this)
  }

  /** 全部見聞的編號（多人同步用） */
  get pageIds() {
    return [...Object.keys(KNOWLEDGE), ...(this.method ? ['entry', 'trace'] : [])]
  }

  /** 編號 → 見聞（knowledge.js 的一筆） */
  entryOf(id) {
    if (this.recipes[id]) return skillPage(id, this.recipes[id])
    return KNOWLEDGE[id] ?? ENTRIES[this.method]?.[id]
  }

  /** 這本華麗書本寫的是哪一篇；地圖上沒有登記的（上一層帶來的、測試用給的）：挑一篇一般的，之後都一樣 */
  pageOf(item) {
    if (item.page) return item.page
    const page = this.pages.get(item.id)
    if (page) return (item.page = page)
    if (this.isMultiplayer) return item.id ? (item.page = COMMON[[...item.id].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) % COMMON.length]) : COMMON[0] // 每一台都要一樣：照編號（馬上就會有）
    const fresh = COMMON.filter(id => !this.known.has(id))
    const list = fresh.length ? fresh : COMMON
    return (item.page = list[Math.floor(Math.random() * list.length)])
  }

  contentOf(item) {
    return this.entryOf(this.pageOf(item)) ?? KNOWLEDGE.light
  }

  isKnown(item) {
    return this.known.has(this.pageOf(item))
  }

  /** 書的外觀（magicBook.js 的 KINDS）：不用打開就看得出是技能的書、還是寫著下一層入口的書 */
  bookKind(item) {
    return { 技能: 'skill', 入口: 'entry' }[this.contentOf(item).category] ?? 'common'
  }

  /** 書的名字：沒讀過的寫（未讀），讀過的寫內容；不是書 = null */
  bookName(item) {
    if (item.type !== 'magicBook') return null
    return `${ITEM_TYPES.magicBook.name}${this.isKnown(item) ? `：${this.contentOf(item).title}` : '（未讀）'}`
  }

  /** 得到一篇見聞（讀書、查看柵欄、多人時別人讀到） */
  learn(id, isQuiet = false) {
    if (this.known.has(id) || !this.entryOf(id)) return
    this.known.add(id)
    this.onKnow?.(this.entryOf(id), isQuiet)
    this._render()
  }

  /** 這張書台桌現在可以學哪個技能：那本書在中間、兩瓶照著配方、還沒學過；沒有 = null */
  skillAt({ bookSlot, slots }) {
    const id = bookSlot.item && this.pageOf(bookSlot.item)
    return SKILLS[id] && !this.skills.has(id) && isRecipe(this.recipes[id], slots.flatMap(s => s.item?.type ?? [])) ? id : null
  }

  /** 每個技能的配方：一瓶固定（SKILLS 的 bottle），另一瓶隨機（可能一樣）；這張地圖裝不到的不會出現 */
  _rollRecipes(rng) {
    const list = FILLED.filter(type => type === 'redPotion' || this.sources.some(source => source.type === type))
    return Object.fromEntries(Object.entries(SKILLS).map(([id, { bottle }]) => [id, [list.includes(bottle) ? bottle : 'redPotion', rng.pick(list)]]))
  }

  /** 學會技能；lectern = 在哪張書台桌學的：兩瓶變成空瓶，書燒掉（多人：途中書被別人學走了 = 沒有學到） */
  learnSkill(id, lectern = null) {
    if (this.skills.has(id) || (lectern && this.skillAt(lectern) !== id)) return
    this.skills.add(id)
    this.learn(id, true)
    this.onLearn?.(id, lectern?.bookSlot ?? null)
    if (!lectern) return
    lectern.slots.forEach(s => this.itemManager.changeItem(s.item, 'emptyBottle'))
    this.burnBook(lectern.bookSlot)
  }

  /** 書台桌上的書燒掉（自己學會、多人時別人學會） */
  burnBook({ item, position, cell }) {
    if (!item) return
    this.burn.play(item.object)
    this.sounds?.ignite([{ position, cell }])
    this.itemManager.erase(item)
  }

  /** 出口房、緊鄰的一格走廊裡全部的火：牆上的、插著的、掉在地上的火把，篝火、火盆；固定的藍火、拿在手上的不算 */
  get exitFires() {
    const { dungeon, itemManager, exitCells } = this
    const fixed = dungeon.torches.filter(torch => exitCells.includes(torch.cell) && !torch.isFixed)
    const loose = itemManager.items.filter(item => item.type === 'torch' && item.body && exitCells.includes(dungeon.getCell(item.object.position.x, item.object.position.z)))
    return [...fixed.map(torch => ({ isLit: itemManager.isTorchLit(torch) !== false })), ...loose.map(() => ({ isLit: true }))]
  }

  /** 還沒有入口的線索、找了一陣子：大地圖標出圖書館在哪裡 */
  get libraryHint() {
    if (!this.method || this.gate.isOpen || this.known.has('entry') || (this.time < HINT_TIME && !this.known.has('trace'))) return null
    return this.lecterns[0]?.slots[0].position ?? null
  }

  /** 載入時先編譯 shader 用（main.js 的 _loadGame）：光點 */
  createSamples() {
    const [, glow] = bookSamples(this.itemManager._materialsOf('magicBook'), this.itemManager._lightPage)
    return [createMotes({ ...MAGIC_MOTES, uniforms: this.uniforms }), ...this.burn.createSamples(glow)]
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
    if (this.gate) this.gate.target.use = this.isTutorial ? this.gate.pull : this.known.has('trace') || this.known.has('entry') ? null : this.gate.look
    const extra = this.getExtraTargets?.(held) ?? [] // 史萊姆（main.js 接上）：拿著聖水瓶可以灑
    return [...slots, ...sources, ...chests, ...(this.gate && !this.gate.isOpen ? [this.gate.target] : []), ...extra]
  }

  /** 每個畫面：光點、柵欄、有沒有逃出去、進度；isVisible(cell) = 圖塊看不看得到 */
  update(delta, isVisible) {
    this.uniforms.time.value += delta
    this.time += delta
    this.burn.update(delta)
    const { reading, readAmount } = this.itemManager
    if (reading && readAmount > 0.6) this.learn(this.pageOf(reading))
    this._updateSources(delta)
    if (this.method) this._updateMethod(delta)
    // 華麗書本：微粒往上飄，跟著書走；讀過的內容、拿在手上、收進背包、打開在書台桌上就沒有
    this.itemManager.items.forEach(item => {
      if (item.type === 'magicBook' && !this.magicBooks.some(b => b.item === item)) this.magicBooks.push({ item, motes: this._addMotes({ ...MAGIC_MOTES, color: BOOK_COLORS[this.bookKind(item)] }, item.object.position, null) })
    })
    this.lecterns.forEach(lectern => (lectern.motes.isHidden = !this.skillAt(lectern)))
    this.magicBooks.forEach(({ item, motes }) => {
      const isOut = !!(item.body || item.isLoose || item.isSwallowed) && this.itemManager.items.includes(item) && !this.isKnown(item)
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
      if (gate.feature.escape && gate.isPassable && !this.isEscaped && !this.player.isNoclip && this._isAtTop(gate)) {
        this.isEscaped = true
        this.onEscape?.()
      }
    }
  }

  // internal

  /** 出口房（柵欄前面那一間）與緊鄰的一格走廊 */
  _exitArea() {
    const { cells, size } = this.dungeon.layout
    const around = cell => DIRS.filter(d => cell.mask & d.bit).map(d => cells[(cell.j + d.dj) * size + cell.i + d.di])
    const front = around(this.gate.feature.cell).find(cell => cell && !cell.isStairsPart && cell.room !== this.gate.feature.cell.room)
    const room = front ? roomOf(front) : []
    return [...new Set([...room, ...room.flatMap(around).filter(cell => cell?.room?.kind === 'corridor')])]
  }

  /** 每一本書寫什麼：圖書館的先寫入口（2 本）、兩種技能，外面的書堆先寫另外兩種技能，剩下的技能再從圖書館開始排，其他寫一般的、盡量不重複；每一層從不同的地方開始 */
  _writeBooks(rng, floor) {
    const books = this.itemManager.items.filter(item => item.type === 'magicBook' && item.id).sort((a, b) => (a.id < b.id ? -1 : 1))
    const isIn = item => this.dungeon.getCell(item.object.position.x, item.object.position.z)?.isLibrary
    const [inside, outside] = [rng.shuffle(books.filter(isIn)), rng.shuffle(books.filter(item => !isIn(item)))]
    const list = [...inside.slice(0, 4), ...outside.slice(0, 2), ...inside.slice(4), ...outside.slice(2)]
    const common = createRandom(mixSeed(this.dungeon.layout.seed, 8203)).shuffle([...COMMON])
    const first = [...(this.method ? Array(ENTRY_BOOKS).fill('entry') : []), ...(this.isTutorial ? ['light'] : rng.shuffle(Object.keys(SKILLS)))]
    if (list.length < first.length && this.method) first.shift() // 書不夠多：入口少寫一本，每種技能都要有
    list.forEach((item, k) => this.pages.set(item.id, first[k] ?? common[((floor - 1) * 5 + k - first.length) % common.length]))
  }

  /** 柵欄旁邊的石座：圓形的石板，外圈的紋路放好了會亮；'core' = 中間有凹洞，可以放史萊姆核心 */
  _addPad(side, kind) {
    const { feature } = this.gate
    const group = new THREE.Group()
    group.position.set(side * PAD.x, 0, -PAD.z).applyMatrix4(feature.matrix).setY(0)
    const { r: R, h } = PAD
    const slab = solid(new THREE.CylinderGeometry(R, R + 0.05, h + 0.1, 40).translate(0, h / 2 - 0.05, 0), { tone: 0.9 })
    group.add(new THREE.Mesh(slab, this.dungeon.materials.statue))
    const ring = new THREE.Mesh(mergeGeometries([[0.84, 0.9], [0.66, 0.69]].map(([a, b]) => new THREE.RingGeometry(R * a, R * b, 48).rotateX(-Math.PI / 2)).concat(Array.from({ length: 12 }, (_, k) => new THREE.PlaneGeometry(0.02, R * 0.13).rotateX(-Math.PI / 2).translate(0, 0, R * 0.765).rotateY((k / 12) * Math.PI * 2)))), new THREE.MeshBasicMaterial({ color: PAD_COLORS.off }))
    ring.position.y = h + 0.004
    group.add(ring)
    const pad = { group, ring, position: group.position, cell: this.dungeon.getCell(group.position.x, group.position.z), isOn: false, slot: null }
    if (kind === 'core') {
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.13, 28).rotateX(-Math.PI / 2).translate(0, h + 0.005, 0), new THREE.MeshBasicMaterial({ color: 0x0c0906 }))
      group.add(hole)
      const matrix = new THREE.Matrix4().makeTranslation(group.position.x, h + ITEM_TYPES.slimeCore.bottom - 0.05, group.position.z)
      pad.slot = this._addSlot({ kind: 'pad', type: 'slimeCore', matrix, cell: pad.cell, name: '放到石座上', aim: 0.5, cover: 0.5 })
    }
    this.group.add(group)
    return pad
  }

  /** 生命土壤：裝走後過一陣子長回來（不然灑錯地方就再也打不開門了） */
  _updateSources(delta) {
    this.sources.forEach(source => {
      if (!source.isUsed) return
      source.rest -= delta
      if (source.rest <= 0) source.restore()
    })
  }

  /** 石座亮不亮、開門的條件達成了沒（打開過就不再看） */
  _updateMethod(delta) {
    this.checkTime -= delta
    if (this.checkTime > 0) return
    this.checkTime = CHECK_TIME
    const method = ENTRY_METHODS[this.method]
    const stones = method.pad === 'stone' ? this.getStones?.() ?? [] : []
    this.pads.forEach(pad => {
      pad.isOn = pad.slot ? !!pad.slot.item : stones.some(({ x, z }) => Math.hypot(x - pad.position.x, z - pad.position.z) < PAD.reach)
      pad.ring.material.color.set(pad.isOn ? PAD_COLORS.on : PAD_COLORS.off)
    })
    const total = this._total
    const count = this.gate.isSolved ? total : method.count(this)
    if (count > this.count && this.known.has('entry') && !this.gate.isSolved) this.sounds?.chime()
    this.count = count
    if (!this.gate.isSolved && count >= total) this.openGate()
    if (method.needs && !this.gate.isSolved) this._supply(method.needs)
    this._render()
  }

  get _total() {
    const { total } = ENTRY_METHODS[this.method]
    return typeof total === 'function' ? total(this) : total
  }

  /** 開門要用的東西整張地圖都不夠了（喝光、寶箱也開完了）：過一下在書台桌旁邊出現一瓶；多人 = 房主放，會自己同步 */
  _supply(type) {
    const isEnough = this.itemManager.items.filter(item => item.type === type).length >= this._total || this.chests.some(chest => !chest.isOpen && chest.contents.includes(type))
    this.supplyTime = isEnough ? 0 : this.supplyTime + CHECK_TIME
    if (this.supplyTime < SUPPLY_TIME || (this.isMultiplayer && !this.isHost?.())) return
    this.supplyTime = 0
    const lectern = this.lecterns.find(({ slots }) => !slots.some(s => s.item?.type === type)) ?? this.lecterns[0]
    this.itemManager.add(type, lectern.front.clone())
  }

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
    const source = { type, title: name, name, position, cell, isUsed: false, rest: 0, fills: 0, aim: 0.55, cover: 0.7, motes: this._addMotes(motes, position, cell) }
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
      source.rest = SOIL_TIME
      source.motes.isHidden = true
    }
    source.restore = () => {
      source.isUsed = false
      source.motes.isHidden = false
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
    const lectern = { slots, front: new THREE.Vector3(0, 0, 0.9).applyMatrix4(front).setY(0.02), motes }
    // 技能的書、配方的兩瓶都放好，書才發光，按 E 讀條 LEARN_TIME 秒學會；其他時候按 E = 拿下來
    const use = id => ({ name: `學習${SKILLS[id].name}`, time: LEARN_TIME, run: () => this.learnSkill(id, lectern) })
    lectern.bookSlot = this._addSlot({
      kind: 'scholarBook',
      type: 'magicBook',
      accepts: ['magicBook'],
      matrix: front.clone().multiply(BOOK_POSE),
      cell,
      name: '華麗書本',
      aim: 0.3,
      cover: 0.4,
      getLook: () => (this.skillAt(lectern) ? 'glow' : 'open'),
      getUse: () => {
        const id = this.skillAt(lectern)
        return id && use(id)
      },
      getOutline: () => bookOutline(front, BOOK_POSE),
    })
    this.itemManager.addToSlot(lectern.bookSlot, `s${cell.n}b`)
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

  /** 安全房通往下一層的柵欄：拉起來多少（0 ~ 1） */
  liftCampDoor(t) {
    if (this.campDoor) this.campDoor.position.y = ENTRY_UP * t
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
    const gate = { mesh, feature, inverse: feature.matrix.clone().invert(), isOpen: false, isPassable: false, isSolved: false, time: 0 }
    // wait = 幾秒後才開始（鏡頭先移過去）
    const open = (wait = 0) => {
      gate.isOpen = true
      const { delay, length } = GATE_RISE
      gate.time = -Math.max(0, delay) - wait // 延遲 > 0：聲音先響，柵欄晚一點才動
      // 聲音從柵欄上面（門頂的天花板裡，柵欄拉上去的地方）傳出來：越遠越小聲，牆會擋住
      const place = { position: gate.feature.position.clone().setY(EXIT_LINTEL + 0.4), cell: gate.feature.cell }
      const late = Math.max(0, -delay) + wait // 延遲 < 0：柵欄先動，聲音晚一點才響
      if (late) setTimeout(() => this.sounds?.gate(length, place), late * 1000)
      else this.sounds?.gate(length, place)
    }
    gate.target = { name: '鐵柵欄', position: feature.position, aim: 1.7, cover: 2, range: 3.2, getOutline: () => meshOutline(mesh), use: null }
    gate.pull = { name: '打開', time: GATE_TIME, run: () => open() } // 教學
    gate.look = { name: '查看', time: LOOK_TIME, run: () => this.learn('trace') }
    gate.open = open
    this.gate = gate
  }

  /** 沒有物理形狀的東西（鐵柵欄、寶箱蓋子）有沒有被 origin 往 direction 的射線打到（用外框算）：最近的 { distance, surface }，沒有 = null */
  hitMoving(origin, direction, max) {
    const { gate } = this
    const list = this.chests.map(({ lid, feature }) => ({ object: lid, surface: surfaceOf((feature.chestKind ?? 'iron') === 'iron' ? 'iron' : 'timber') })) // 華麗的寶箱是木頭的
    ;[gate?.mesh, this.entry?.mesh, this.campDoor].forEach(object => object && list.push({ object, surface: 'metal' }))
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

  /** 條件達成、多人時別人打開了（設定面板也可以直接開）：打開柵欄，之後不再看條件 */
  openGate() {
    const { gate } = this
    if (!gate || gate.isOpen) return
    gate.isSolved = true
    gate.open(this.onGateOpen?.() ?? 0)
    this._render()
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
    const chest = { lid, hinge, feature, isOpen: false, time: 0, contents: [], sword: null, angle: this._lidAngle(lid, feature.lidRoom ?? 9) }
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
    chest.open = (isQuiet = false) => {
      chest.isOpen = true
      this._fillChest(chest) // 蓋子還關著的時候就放進去：打開時東西已經在裡面，不會看到它突然冒出來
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
    this.itemManager?.physics?.sink(trap.feature.cell, trap.feature.box, drop)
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

  /** 右邊的目標：內容變了才更新 */
  _render() {
    const goal = this._goal()
    const text = JSON.stringify(goal)
    if (text === this.goal) return
    this.goal = text
    this.onProgress?.(goal)
  }

  /** 完成幾個：1／2；要熄滅的火：剩 3 */
  _progress() {
    const [count, total] = [this.count, this._total]
    return ENTRY_METHODS[this.method].isLeft ? `剩 ${total - count}` : `${Math.min(count, total)}／${total}`
  }

  /** 知道得越多，寫得越清楚 */
  _goal() {
    if (!this.method) return null
    const text = '找尋通往下一層的方法'
    if (this.gate.isOpen) return { text: '前往下一層', hint: this.gate.feature.escape ? '鐵柵欄已經打開' : '到柵欄後面的安全房，在篝火旁坐下', isDone: true }
    if (this.known.has('entry')) return { text, hint: ENTRY_METHODS[this.method].goal, progress: this._progress() }
    if (this.known.has('trace')) return { text, hint: '柵欄上有痕跡，圖書館也許有答案' }
    if (this.libraryHint) return { text, hint: '圖書館裡的書也許寫著答案' }
    return { text, hint: '找找發光的書，讀讀看' }
  }
}
