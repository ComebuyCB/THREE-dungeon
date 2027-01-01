import * as THREE from 'three'
import { Room } from './room.js'
import { Track, Clock } from './track.js'
import { RemotePlayer, PLAYER_COLORS } from './remotePlayer.js'
import { ITEM_TYPES } from '../items/itemTypes.js'
import { SKILLS } from '../skills/skills.js'

const RATE = 1 / 30 // 每隔幾秒送一次位置
const DELAY = 0.09 // 別人丟的東西晚幾秒播放（跟人物一樣，才會從手上飛出去）
const FRIENDLY = 0.2 // 玩家打到玩家：傷害只剩幾成
const HIT = { angle: 0.5, up: 0.25 } // 揮擊打得到隊友：左右偏多少以內（弧度）、準心比頭頂高 / 比腳底低多少以內（公尺）
const BODY = { r: 0.32, head: 0.15, lie: 1.4, side: 0.15, deep: 0.2 } // side、deep = 打擊點：最多偏離身體正中間多遠、身體表面離中心多遠（公尺）； 投擲的劍、打倒地的人用的身體：多粗、眼睛上面還有多高、趴著時從頭到腳多長（公尺）
const HELP = { time: 5, range: 2.4 } // 扶倒地的隊友：按 E 讀條幾秒、多近（公尺）
const DROP = { r: 0.35, up: 0.5 } // 斷線的人身上的東西：掉在他腳邊多遠一圈、多高（公尺）
const LOOT = { time: 0.8, range: 2.4 } // 拿死掉的隊友身上的東西：讀條幾秒、多近（公尺）
const SLIMES = 0.1 // 房主每隔幾秒送一次史萊姆
const CLOCK = 0.5 // 房主每隔幾秒送一次倒數
const AWAY = 'away' // 在別人的背包裡、消失了

/**
 * Multiplayer：多人合作（試做）：同一個種子碼 = 每台自己產生一樣的地下城，只傳「改變了什麼」
 * - 玩家：每秒 30 次位置、方向、手上的東西與動作 → 別台用 RemotePlayer 顯示
 * - 物品：每個物品有編號（item.id，每台一樣）。每次送之前比對狀態（在地上、別人身上、火把台、任務的位置、種類），變了才送；
 *   誰丟的、踢到的，就由誰的電腦算物理，飛的途中一直送位置，停下來送最後的位置；別台照著播放，不自己算
 * - 機關：寶箱、柵欄、陷阱、土壤、篝火、見聞：狀態變了才送，別台做一樣的事
 * - 地圖共用：大家的位置本來就知道，每台自己算「那個人看過哪裡」（main.js 的 _shareMap）；晚一點載入好的人再跟大家要一次（map?）
 * - 標記（dungeon/marks.js）：放的、拿掉的都送（mark、unmark）
 * - 技能：誰學的就只有他會；別台只看到書燒掉（learn）
 * - 倒地的隊友：對著他按 E 扶起來（getTargets、rescue）；死掉的：一件一件拿走身上的東西（take → give，由他那一台交出來）
 * - 史萊姆（monsters/slimes.js）：只有房主那一台在算，每秒送 10 次全部的樣子（slimes）；其他人打到、灑到、搬、推、發出聲音都請房主做（ask），咬到誰就由誰自己扣生命（bite）；
 *   被吞進去的東西：物品的狀態是 eaten，key = 哪一隻
 * - 打擊的火花：打的人送出位置、大小（spark）
 * - 倒數、安全房的倒數：房主算，每秒送 2 次（clock）；腳步聲不用送：照人物的步伐在每一台播放（remotePlayer.js）
 * - 有人斷線：身上的東西掉在原地（bag = 每個人身上有什麼，變了才送；由房主放，房主斷線 = 每台各自放）
 * - 一起換層：房主再送一次 start，每一次的編號（round）加 1，上一層還在路上的訊息不理
 * - 玩家之間：會互相擋住（bodies，每台只推自己）；揮擊打得到（strike），由打的人判斷、被打的人自己扣生命、往後退；丟的東西會撞到人彈開（people，由丟的人算）
 * - 兩個人同時拿同一個：編號小的拿到（房主 = 0）
 * - 自己的地下城還沒做完時，收到的先排隊
 */
export class Multiplayer {
  constructor(options) {
    const def = {
      game: null, // DungeonGame
      onPlayers: null, // (list) → 等待中，房間裡有誰
      onStart: null, // ({ seed, floor }) → 房主按了開始
      onNote: null, // (text) → 給玩家看的訊息
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.isPlaying = false // 房主按了開始
    this.players = new Map() // 編號 → RemotePlayer
    this.clocks = new Map() // 編號 → Clock
    this.bags = new Map() // 編號 → 身上的東西 [{ id, type }]
    this.bagText = '' // 上次送出去的
    this.round = 0 // 第幾次開始
    this.members = new Map() // 編號 → { seat, name }（開始之後就不變）
    this.queue = [] // 還沒處理的訊息
    this.known = new Map() // 物品編號 → 上次的狀態（_stateOf）
    this.flags = new Map() // 機關 → 上次的狀態
    this.time = 0
    this.count = 0 // 自己多做出來的物品編號
    this.room = new Room({
      onPlayers: list => this.onPlayers?.(list),
      onMessage: message => this._receive(message),
      onLeave: index => this._removePlayer(index),
      onClose: reason => {
        const { isPlaying } = this
        if (isPlaying) [...this.players.keys()].forEach(index => this._dropBag(index))
        this.leave()
        if (isPlaying) this._landAll()
        this.onNote?.(isPlaying ? `${reason}，接下來只有你一個人` : reason)
        this.onPlayers?.([])
      },
    })
  }

  // public

  get isOn() {
    return this.room.isOn && this.isPlaying
  }

  /** 加入別人的房間（種子碼、樓層由房主決定；進度每個人各自記） */
  get isGuest() {
    return this.room.isOn && !this.room.isHost
  }

  /** 房主：大家一起開始 */
  start(seed, floor) {
    if (!this.room.isHost) return
    this.room.isLocked = true
    const message = { t: 'start', seed, floor, n: this.round + 1 }
    this.room.send(message)
    this._begin(message)
  }

  leave() {
    ;[...this.players.keys()].forEach(index => this._removePlayer(index, true))
    this.isPlaying = false
    this.queue = []
    this.game.avatar?.setSeat(null)
    this.room.close()
  }

  /** 房間裡其他人：isOut = 走出去了、isDown = 倒地或死亡（還在載入的都不是） */
  get others() {
    return this.room.players.filter(({ index }) => index !== this.room.index).map(({ index }) => {
      const { state, body } = this.players.get(index) ?? {}
      return { index, isOut: !!state?.x, isDown: !!state?.z, isDead: state?.z === 2, hasMoved: !!state?.m, isSeated: !!state?.y, position: body?.position }
    })
  }

  /** 史萊姆看得到、追得到的其他玩家（slimes.js 的 people） */
  get prey() {
    if (!this.isOn) return []
    return [...this.players].filter(([, other]) => other.isPresent).map(([id, { body, noise, state }]) => ({ id, body, noise, isIgnored: !!state.z || this.game.camp.has(body.position) }))
  }

  /** 現在播放到房主的什麼時間（史萊姆的位置用） */
  hostTime() {
    return this.clocks.get(0)?.at(performance.now() / 1000) ?? null
  }

  /** 史萊姆：請房主做（slimes.js 的 answer） */
  ask(message) {
    if (this.isOn) this._send({ t: 'ask', to: 0, ...message })
  }

  /** 房主：史萊姆咬到 index 那個人 */
  bite(index, { attack, knock, x, z }) {
    if (this.isOn) this._send({ t: 'bite', to: index, attack, knock, x: round(x), z: round(z) })
  }

  /** 觀戰：還活著、沒有走出去的玩家 [[編號, RemotePlayer]] */
  get living() {
    return this.isOn ? [...this.players].filter(([, other]) => other.state && other.state.z !== 2 && !other.isHidden && !other.isArriving) : []
  }

  /** 安全房：別人坐走的座位（第幾個，從 0 開始） */
  get seats() {
    return [...this.players.values()].filter(other => other.state?.y).map(other => other.state.y - 1)
  }

  /** 可以扶起來的隊友（倒地、還沒死），跟物件一起找對準的是哪一個 */
  getTargets() {
    if (!this.isOn) return []
    return [...this._lootTargets(), ...[...this.players].filter(([, other]) => other.isLying && other.state.z === 1).map(([index, other]) => {
      const target = (other.target ??= { name: `${this._nameOf(index)}（倒下了）`, position: other.body.position.clone(), aim: 0.8, cover: 0.9, range: HELP.range, use: { name: '扶起來', time: HELP.time, run: () => this._send({ t: 'rescue', to: index }) } })
      target.position.copy(other.body.position).y += 0.25
      return target
    })]
  }

  /** 死掉的隊友：身上還有東西就可以拿，一次一件（背包的順序） */
  _lootTargets() {
    return [...this.players].filter(([index, other]) => other.isLying && other.state.z === 2 && this.bags.get(index)?.length).map(([index, other]) => {
      const [{ id, type }] = this.bags.get(index)
      const target = (other.loot ??= { name: `${this._nameOf(index)}（死亡）`, position: other.body.position.clone(), aim: 0.8, cover: 0.9, range: LOOT.range })
      target.use = { name: `拿走${ITEM_TYPES[type]?.name ?? '東西'}`, time: LOOT.time, run: () => this._send({ t: 'take', to: index, id }) }
      target.position.copy(other.body.position).y += 0.25
      return target
    })
  }

  /** 自己死了，隊友拿走身上的 id 這一件（已經被別人拿走 = 沒有） */
  _giveLoot(id, to) {
    const item = this._find(id)
    if (this.game.vitals.state !== 'dead' || !item || this._placeOf(item) !== 'bag') return
    const { type } = item
    this.known.set(id, AWAY) // 不用再說它消失了
    this.game.itemManager.erase(item)
    this._send({ t: 'give', to, id, type })
    this._scanBag()
  }

  /** 自己學會技能：別台的書也燒掉；slot = 放書的位置 */
  sendLearn(id, slot) {
    if (this.isOn && slot) this._send({ t: 'learn', id, key: keyOf(slot) })
  }

  /** 別人手上的火（聲音用） */
  get fires() {
    return [...this.players.values()].flatMap(player => player.fires)
  }

  /** 小地圖上的點 */
  get dots() {
    return [...this.players].filter(([, p]) => p.state && !p.isHidden && !p.isArriving).map(([id, { body, seat }]) => ({ id, x: body.position.x, z: body.position.z, yaw: body.yaw, color: PLAYER_COLORS[seat] }))
  }

  /** 自己的顏色（標記用）；一個人玩 = null */
  get color() {
    return this.isOn ? PLAYER_COLORS[this.room.seatOf()] : null
  }

  sendMark({ id, color, position: { x, y, z } }) {
    if (this.isOn) this._send({ t: 'mark', id, x: round(x), y: round(y), z: round(z), color })
  }

  sendUnmark({ id }) {
    if (this.isOn) this._send({ t: 'unmark', id })
  }

  /** 會擋路的其他玩家（自己的碰撞用）：推不動，自己退開；每台都一樣，所以擠在一起會互相讓開 */
  get bodies() {
    const { player } = this.game
    if (!this.game.hasMoved) return [] // 自己還沒走動：跟大家都不碰撞
    return [...this.players.values()].filter(other => other.isSolid && other.body.position.y < player.position.y + player.eye).map(other => {
      const { x, y, z } = other.body.position
      return { x, z, r: player.radius, top: y + other.eye, push: () => 0 }
    })
  }

  /** 丟的東西撞得到的其他玩家（physics.js 的 movePeople） */
  get people() {
    if (!this.game.hasMoved) return []
    return [...this.players].filter(([, other]) => other.isPresent).map(([id, { body, eye }]) => {
      const { x, y, z } = body.position
      return { id, x, y, z, yaw: body.yaw, eye, isDown: body.isDown }
    })
  }

  /** 現在揮過去會打到的那個人：{ distance, at = 準心指著身體的哪裡 }，沒有 = null（揮擊時手、武器對準用） */
  aimAt(origin, forward, reach) {
    const hit = this._findHit(origin, forward, reach)
    return hit && { distance: hit.distance, at: this._pointOn(hit, origin, forward) }
  }

  /** 揮擊：打準心前面最近的玩家，對方往後退 knock 公尺；isCombo = 連砍的第二下；倒地的也打得到（死亡的打不到）；回傳 { distance, surface }，沒打到 = null */
  strike(origin, forward, reach, attack, knock, isCombo = false) {
    const hit = this._findHit(origin, forward, reach)
    if (!hit) return null
    this._send({ t: 'hit', to: hit.index, attack, knock, x: hit.x, z: hit.z, isCombo })
    return { distance: hit.distance, surface: 'person', at: this._pointOn(hit, origin, forward) }
  }

  _findHit(origin, forward, reach) {
    if (!this.isOn || !this.game.hasMoved) return null
    const flat = Math.hypot(forward.x, forward.z) || 1e-6
    const { slimes, player } = this.game
    const isOpen = (point, to) => !slimes.canSee || slimes.canSee(point, to)
    const [hit] = [...this.players].filter(([, other]) => other.isAlive).map(([index, other]) => {
      const { x, y, z } = other.body.position
      if (other.body.isDown) {
        // 趴在地上：準心那條線碰到身體
        const far = touchAt(other, origin, origin.clone().addScaledVector(forward, reach + 0.3), 0.12)
        return far !== null && isOpen(origin, other.body.position.clone().setY(y + 0.3)) ? { index, distance: far, x: round(forward.x), z: round(forward.z) } : null
      }
      const [dx, dz] = [x - origin.x, z - origin.z]
      const far = Math.hypot(dx, dz)
      const off = Math.acos(Math.min(1, Math.max(-1, (dx * forward.x + dz * forward.z) / (Math.max(far, 1e-6) * flat))))
      const distance = Math.max(0, far - player.radius)
      const aim = origin.y + (forward.y / flat) * distance // 準心那條線到他身上時多高
      const isHit = distance < reach && off < HIT.angle && aim > y - HIT.up && aim < y + other.eye + HIT.up
      return isHit && isOpen(origin, other.body.position.clone().setY(y + other.eye * 0.7)) ? { index, distance, x: round(dx), z: round(dz) } : null
    }).filter(Boolean).sort((a, b) => a.distance - b.distance)
    return hit ?? null
  }

  /** 打在身體的哪裡：準心指著的地方（畫面正中央），稍微偏出去就拉回身體上；origin、forward = 打的人的眼睛、看的方向 */
  _pointOn({ index, distance }, origin, forward) {
    const { body, eye } = this.players.get(index)
    if (body.isDown) return origin.clone().addScaledVector(forward, distance)
    const { x, y, z } = body.position
    const flat = new THREE.Vector3(forward.x, 0, forward.z)
    const slope = forward.y / (flat.length() || 1e-6)
    flat.normalize()
    const away = new THREE.Vector3(x - origin.x, 0, z - origin.z)
    const far = away.dot(flat)
    const side = flat.clone().multiplyScalar(far).sub(away).clampLength(0, BODY.side) // 準心往旁邊偏多少
    const deep = Math.max(0.1, far - BODY.deep)
    return new THREE.Vector3(x, 0, z).add(side).addScaledVector(flat, deep - far).setY(THREE.MathUtils.clamp(origin.y + slope * deep, y + 0.1, y + eye + 0.08))
  }

  /** 打到東西的火花：別台也看得到 */
  sendSpark(at, back, ...rest) {
    if (this.isOn) this._send({ t: 'spark', at: at.toArray().map(round), back: back.toArray().map(round), rest })
  }

  /** 打到東西的聲音 [from, to, power]：別台從打到的地方播放 */
  sendHit(at, sound) {
    if (this.isOn) this._send({ t: 'strike', at: at.toArray().map(round), sound })
  }

  /** 投擲的劍：劍尖從 from 劃到 to 有沒有刺到玩家；id = 已經撞到他了；回傳同 strike */
  pierce(from, to, attack, knock, id = null) {
    if (!this.isOn || !this.game.hasMoved) return null
    const [hit] = [...this.players].filter(([index, other]) => other.isAlive && (id === null || id === index)).map(([index, other]) => ({ index, distance: id === null ? touchAt(other, from, to, 0.1) : 0 })).filter(({ distance }) => distance !== null).sort((a, b) => a.distance - b.distance)
    if (!hit) return null
    this._send({ t: 'hit', to: hit.index, attack, knock, x: round(to.x - from.x), z: round(to.z - from.z) })
    return { distance: hit.distance, surface: 'person' }
  }

  /** 自己丟的東西打到 index 那個人；(x, z) = 往他的方向 */
  bump(index, { x, z }) {
    if (this.isOn) this._send({ t: 'bump', to: index, x: round(x), z: round(z) })
  }

  /** 每個畫面（遊戲中）；isVisible(cell) = 圖塊看不看得到 */
  update(delta, isVisible) {
    if (!this.isOn) return
    const { game } = this
    const now = performance.now() / 1000
    this.queue.splice(0).forEach(message => this._apply(message))
    if (!this.isMapAsked) this._send({ t: 'map?' }) // 自己剛載入好：問大家已經看過哪裡
    this.isMapAsked = true
    this._play(now)
    this.time += delta
    if (this.time >= RATE) {
      this.time %= RATE
      this._sendPlayer(now)
      this._scanItems()
      this._scanBag()
      this._scanFlags()
      this._sendMoves(now)
    }
    if (this.room.isHost) this._lead(delta, now)
    this.players.forEach(player => player.update(delta, now, (x, z) => {
      const cell = game.dungeon.getCell(x, z)
      return !cell || isVisible(cell)
    }))
  }

  /** 自己丟的東西撞到地上、牆上的聲音：別台在同一個地方播放 */
  sendDrop(item, [from, to, power, , level]) {
    if (this.isOn && item.net?.isMine) this._send({ t: 'drop', id: item.id, sound: [from, to, round(power)], level })
  }

  // internal

  /** 房主：史萊姆、倒數 */
  _lead(delta, now) {
    const { slimes, camp, timeLeft, timeTotal, isTimerStarted } = this.game
    this.slimeTime = (this.slimeTime ?? 0) + delta
    if (this.slimeTime >= SLIMES) {
      this.slimeTime %= SLIMES
      this._send({ t: 'slimes', s: now, list: slimes.pack() })
    }
    this.clockTime = (this.clockTime ?? 0) + delta
    if (this.clockTime < CLOCK && (camp.left === null) === this.wasWaiting) return
    this.clockTime = 0
    this.wasWaiting = camp.left === null
    this._send({ t: 'clock', left: round(timeLeft), total: timeTotal, isOn: isTimerStarted, camp: camp.left === null ? null : round(camp.left) })
  }

  _send(message) {
    this.room.send({ ...message, n: this.round })
  }

  _begin({ seed, floor, n }) {
    ;[...this.players.keys()].forEach(index => this._removePlayer(index, true)) // 上一層的
    this.isPlaying = true
    this.round = n
    this.bags.clear()
    this.bagText = ''
    this.isMapAsked = false
    this.members = new Map(this.room.players.map(player => [player.index, { seat: player.seat, name: this.room.nameOf(player) }]))
    this.game.avatar.setSeat(this.room.seatOf()) // 自己的人物（第三人稱、低頭看得到的腰繩）
    this.known.clear()
    this.flags.clear()
    this.queue = []
    this.count = 0
    this.onStart?.({ seed, floor })
  }

  _receive(message) {
    const now = performance.now() / 1000
    if (message.t === 'start') return this._begin(message)
    if (!this.isPlaying || message.n !== this.round) return
    const { from } = message
    if (message.s !== undefined) {
      if (!this.clocks.has(from)) this.clocks.set(from, new Clock(DELAY))
      this.clocks.get(from).receive(message.s, now)
    }
    if (message.to !== undefined && message.to !== this.room.index) return
    if (message.t === 'hit') return this.game.hurtByPlayer(message, FRIENDLY) // 跟地下城做好了沒有無關，馬上算
    if (message.t === 'rescue') return this.game.helpUp(this._nameOf(from))
    if (message.t === 'bag') return this.bags.set(from, message.list)
    if (message.t === 'bump') return this.game.bumpByItem(message)
    if (message.t === 'bite') return this.game.hurtBySlime(message)
    if (message.t === 'take') return this._giveLoot(message.id, from)
    if (['slimes', 'ask', 'clock'].includes(message.t)) {
      if (this.game.isLoading || this.game.isTitle) return
      if (message.t === 'slimes') this.game.slimes.receive(message.list, message.s, this.room.index)
      else if (message.t === 'clock') this.game.setClock(message)
      else this.game.slimes.answer(message, from, { noise: this.players.get(from)?.noise ?? { walk: 0, run: 0 }, findItem: id => this._find(id) })
      return
    }
    if (message.t !== 'player') return this.queue.push(message)
    if (this.game.isLoading || this.game.isTitle) return // 還在載入：之後再顯示
    if (!this.players.has(from)) this.players.set(from, new RemotePlayer({ ...(this.members.get(from) ?? { seat: from, name: this._nameOf(from) }), game: this.game }))
    this.players.get(from).receive(message, now)
  }

  _removePlayer(index, isQuiet = false) {
    const isDropped = !isQuiet && this.isPlaying && this.room.isHost && this._dropBag(index)
    this.players.get(index)?.dispose()
    this.players.delete(index)
    this.bags.delete(index)
    this.clocks.delete(index)
    // 他丟到一半的：從現在的位置落下
    this.game.itemManager.items.forEach(item => item.net?.by === index && item.isLoose && (item.net.rest = { time: -Infinity, isAwake: true }))
    if (!isQuiet && this.isPlaying) this.onNote?.(`${this._nameOf(index)} 離開了${isDropped || this.isGuest ? '，身上的東西掉在原地' : ''}`)
  }

  /** 斷線的人身上的東西掉在他最後的位置；已經走出去、還沒走進來的不會掉。回傳有沒有 */
  _dropBag(index) {
    const other = this.players.get(index)
    const bag = this.bags.get(index) ?? []
    const { itemManager } = this.game
    if (!other?.state || other.isHidden || other.isArriving || !bag.length || this.game.isLoading || this.game.isTitle) return false
    const { x, y, z } = other.body.position
    const isReady = itemManager.physics.isReadyAt(x, z)
    bag.forEach(({ id, type }, k) => {
      if (!ITEM_TYPES[type] || this._find(id)) return
      const angle = (k / bag.length) * Math.PI * 2
      const at = other.body.position.clone().set(x + Math.sin(angle) * DROP.r, y + (isReady ? DROP.up : 0), z + Math.cos(angle) * DROP.r)
      const item = itemManager.add(type, at, angle)
      item.id = id
      this.known.set(id, AWAY) // 讓 _scanItems 送給大家
      if (isReady) return
      // 離得遠，那裡的地板還沒有物理：走近了才變回有物理的
      itemManager.detach(item)
      const track = new Track()
      track.push(0, poseOf(item))
      Object.assign(item, { isLoose: true, net: { by: -1, track, rest: { time: -Infinity } } })
    })
    return true
  }

  _nameOf(index) {
    return this.members.get(index)?.name ?? `玩家 ${index + 1}`
  }

  _sendPlayer(now) {
    const { player, itemManager: hands, castHand, escapeTime, isResult, vitals } = this.game
    const { position: p, velocity: v, bobPhase } = player
    const { yaw, pitch } = this.game.spectate?.pose ?? player // 觀戰時轉的是鏡頭，不是躺在地上的自己
    const { swing, holding, drinking } = hands
    this._send({
      t: 'player',
      s: now,
      v: [p.x, p.y, p.z, yaw, pitch, v.x, v.z, bobPhase].map(round),
      a: +player.isAirborne,
      k: +player.isCrouch,
      z: { up: 0, down: 1 }[vitals.state] ?? 2, // 1 = 倒地、2 = 死亡
      y: this.game.camp.seatNumber, // 安全房：坐在第幾個座位（從 1 開始），0 = 沒有坐著
      b: player.hurt ? [player.hurt.time, player.hurt.x, player.hurt.z].map(round) : 0, // 被打到的反應
      p: +!!hands.carrying, // 搬著石頭史萊姆
      h: hands.held?.type ?? null,
      o: hands.offhand?.type ?? null,
      w: swing ? [round(swing.time), swing.length, +swing.isWeapon, swing.kind ?? 0, round(swing.charge ?? 0), ...(swing.aim ?? []).map(round)] : 0, // 最後三個 = 往哪裡打（眼睛的座標）
      c: holding && !holding.run && !holding.isToss ? round(holding.time) : 0, // 蓄力：投擲，或下劈（j）
      j: +!!holding?.isChop,
      q: +hands.isBlocking, // 格擋
      d: drinking ? round(drinking.time) : 0,
      u: round(hands.pourTilt),
      r: hands.reading && hands.reading === hands.held ? (hands.reading.pageTo ?? 0) + 1 : 0, // 正在讀書：第幾頁 + 1
      g: hands.held?.type === 'magicBook' ? this.game.quests.pageOf(hands.held) : 0, // 拿著的書寫什麼（quests/knowledge.js 的編號）
      l: round(castHand.lift),
      f: round(hands.followTime),
      m: +this.game.hasMoved, // 走動過了：開始有碰撞、會受傷
      e: +this.game.isArriving, // 還在跑下樓梯：先不顯示
      x: +((escapeTime > 0 || !!isResult) && vitals.state !== 'dead'), // 逃出去了：人物消失（死亡的躺在原地）
    })
  }

  // 物品

  _find(id) {
    return this.game.itemManager.items.find(item => item.id === id)
  }

  /** 在哪裡：bag、slot、torch（插在火把台）、eaten（在史萊姆肚子裡）、ground */
  _placeOf(item) {
    const { slots, left, cursor } = this.game.inventory
    if (slots.includes(item) || left === item || cursor === item) return 'bag'
    return item.isSwallowed ? 'eaten' : item.slot ? 'slot' : item.bracket ? 'torch' : 'ground'
  }

  _stateOf(item) {
    const place = this._placeOf(item)
    return place === 'bag' ? 'bag' : [place, item.type, item.isSwallowed ? item.eater : item.slot ? keyOf(item.slot) : item.bracket?.key ?? ''].join()
  }

  /** 物品的狀態變了（自己拿起、放下、點燃…）就送出去 */
  _scanItems() {
    const { items } = this.game.itemManager
    const seen = new Set()
    items.forEach(item => {
      item.id ??= `x${this.room.index}-${this.count++}` // 這一台自己多出來的（一開始背包裡的、測試用給的）
      item.net ??= {}
      seen.add(item.id)
      const state = this._stateOf(item)
      const before = this.known.get(item.id)
      if (state === before) return
      this.known.set(item.id, state)
      const place = this._placeOf(item)
      // 第一次看到：還在原本的地方 = 每台都一樣，不用送
      if (before === undefined && { p: 'ground', c: 'ground', s: 'slot', x: 'bag' }[item.id[0]] === place) return
      this._sendItem(item, place)
    })
    this.known.forEach((state, id) => {
      if (state === AWAY || seen.has(id)) return
      this.known.set(id, AWAY)
      this._send({ t: 'item', id, place: 'bag' }) // 消失了：跟被拿走一樣
    })
  }

  /** 身上的東西變了：告訴大家（斷線時才知道要掉什麼） */
  _scanBag() {
    const { slots, left, cursor } = this.game.inventory
    const list = [...slots, left, cursor].filter(Boolean).map(({ id, type }) => ({ id, type }))
    const text = JSON.stringify(list)
    if (text === this.bagText) return
    this.bagText = text
    this._send({ t: 'bag', list })
  }

  _sendItem(item, place) {
    const message = { t: 'item', id: item.id, type: item.type, place }
    if (place === 'slot') message.key = keyOf(item.slot)
    if (place === 'torch') message.key = item.bracket.key
    if (place === 'eaten') message.key = item.eater
    if (place === 'ground') {
      const isStill = item.body ? isResting(item.body) : !!item.isLoose
      Object.assign(message, { s: performance.now() / 1000, v: poseOf(item), isStill })
      item.net.isMine = !isStill
    }
    this._send(message)
  }

  /** 自己這邊在動的東西（丟出去、踢到、打到、被別的東西撞到）：一直送位置，停下來送最後的 */
  _sendMoves(now) {
    const moves = []
    const rests = []
    this.game.itemManager.items.forEach(item => {
      const { body, net } = item
      if (!body || !net) return
      if (isResting(body)) {
        if (net.isMine) rests.push([item.id, ...poseOf(item)])
        net.isMine = false
        net.isSettled = true // 剛產生、落到地上的那一下每台都會自己算，停過之後再動才是有人碰的
      } else if (net.isMine || net.isSettled) {
        net.isMine = true
        moves.push([item.id, ...poseOf(item)])
      }
    })
    if (moves.length || rests.length) this._send({ t: 'move', s: now, moves, rests })
  }

  /** 別人的東西飛的途中：照收到的位置播放；停下來之後，走近了才變回有物理的（可以撿） */
  _play(now) {
    const { itemManager } = this.game
    itemManager.items.forEach(item => {
      if (!item.isLoose) return
      const { track, rest, by } = item.net
      const time = this.clocks.get(by)?.at(now) ?? Infinity
      const values = track.sample(time)
      if (!values) return
      item.object.position.fromArray(values)
      item.object.quaternion.fromArray(values, 3).normalize()
      if (!rest || time < rest.time) return
      const { x, z } = item.object.position
      if (!rest.isAwake && !itemManager.physics.isReadyAt(x, z)) return // 那一塊的形狀還沒建（離得遠）
      itemManager.land(item, !rest.isAwake)
      item.net = { isSettled: true, isMine: !!rest.isAwake }
    })
  }

  /** 連線斷了：飛到一半、還沒走近的，全部交給自己這邊的物理 */
  _landAll() {
    this.game.itemManager.items.forEach(item => item.isLoose && (item.net.rest = { time: -Infinity, isAwake: true }))
    this._play(0)
  }

  _apply(message) {
    if (message.t === 'item') this._applyItem(message)
    else if (message.t === 'flag') this._applyFlag(message)
    else if (message.t === 'drop') this._applyDrop(message)
    else if (message.t === 'learn') this._applyLearn(message)
    else if (message.t === 'give') this._applyGive(message)
    else if (message.t === 'spark') this.game.showSpark(message)
    else if (message.t === 'strike') this.game.playHit(message)
    else if (message.t === 'mark') this.game.addMark(message)
    else if (message.t === 'unmark') this.game.marks.remove(this.game.marks.find(message.id))
    else if (message.t === 'map?') this._send({ t: 'map', to: message.from, map: this.game.packMap() })
    else if (message.t === 'map') this.game.unpackMap(message.map)
    else if (message.t === 'move') {
      const { s, from } = message
      message.moves.forEach(([id, ...values]) => this._applyMove(id, from, s, values, false))
      message.rests.forEach(([id, ...values]) => this._applyMove(id, from, s, values, true))
    }
  }

  _applyItem({ id, type, place, key, v, s, isStill, from }) {
    const { itemManager, dungeon, quests } = this.game
    let item = this._find(id)
    const isMine = !!item && this._placeOf(item) === 'bag'
    if (isMine && from > this.room.index) return // 同時拿：編號小的拿到
    if (isMine) this.onNote?.(`${this._nameOf(from)} 先拿到了`)
    // 牆上原本的火把：先變成物件
    const wall = !item && id[0] === 't' && dungeon.torches.find(torch => torch.key === id.slice(1) && !torch.isTaken)
    if (wall) item = itemManager._takeTorch(wall)
    if (place === 'bag') {
      if (item) itemManager.erase(item)
      this.known.set(id, AWAY)
      return
    }
    if (!ITEM_TYPES[type]) return
    if (isMine) {
      itemManager.erase(item)
      item = null
    }
    if (!item) {
      item = itemManager._create(type)
      item.id = id
    } else if (item.type !== type) itemManager._change(item, type)
    itemManager.detach(item)
    item.net = {}
    if (place === 'slot') {
      const slot = quests.slots.find(slot => keyOf(slot) === key)
      if (slot) itemManager._fix(item, slot)
    } else if (place === 'torch') {
      const torch = dungeon.torches.find(torch => torch.key === key)
      if (torch) itemManager._mount(item, torch)
    } else if (place === 'eaten') {
      Object.assign(item, { isSwallowed: true, eater: key })
      this.game.slimes.eat(key, item)
    } else {
      this._loosen(item, from)
      item.net.track.push(s, v)
      if (isStill) item.net.rest = { time: s }
    }
    itemManager.scene.add(item.object)
    this.known.set(id, this._stateOf(item))
  }

  /** 從死掉的隊友身上拿到一件；背包滿了 = 掉在前面 */
  _applyGive({ id, type }) {
    if (!ITEM_TYPES[type] || this._find(id)) return
    const item = this.game.itemManager.giveItem(type)
    item.id = id
  }

  _applyMove(id, from, time, values, isRest) {
    const item = this._find(id)
    if (!item || this._placeOf(item) !== 'ground') return
    item.net ??= {}
    if (item.net.isMine && from > this.room.index) return // 兩邊都在推：聽編號小的
    if (!item.isLoose || item.net.by !== from) this._loosen(item, from)
    item.net.track.push(time, near(item.net.track.last?.values, values))
    item.net.rest = isRest ? { time } : null
  }

  /** 交給 from 那一台算：這裡沒有物理，只播放位置 */
  _loosen(item, from) {
    this.game.itemManager.detach(item)
    item.isLoose = true
    item.net = { by: from, track: new Track(), rest: null }
  }

  _applyDrop({ id, sound, level }) {
    const item = this._find(id)
    if (!item) return
    const position = item.object.position.clone()
    this.game.itemSounds.drop(...sound, { position, cell: this.game.dungeon.getCell(position.x, position.z) }, level)
  }

  /** 別人學會技能：那本書燒掉（瓶子變空瓶由物品同步） */
  _applyLearn({ id, key, from }) {
    const { quests } = this.game
    const slot = quests.slots.find(slot => slot.kind === 'scholarBook' && keyOf(slot) === key)
    if (slot?.item) this.known.set(slot.item.id, AWAY)
    if (slot) quests.burnBook(slot)
    this.onNote?.(`${this._nameOf(from)} 學會了「${SKILLS[id]?.name ?? ''}」`)
  }

  // 機關

  _devices() {
    const { quests, dungeon, itemManager } = this.game
    const list = []
    quests.chests.forEach(chest => list.push([`chest${keyOf(chest.feature)}`, chest.isOpen, () => chest.open(true)]))
    quests.traps.forEach(trap => list.push([`trap${keyOf(trap.feature)}`, trap.isPressed, () => quests.pressTrap(trap)]))
    quests.sources.forEach(source => list.push([`source${keyOf(source)}`, source.isUsed, isUsed => (isUsed ? source.finish() : source.restore())]))
    quests.pageIds.forEach(id => list.push([`know_${id}`, quests.known.has(id), () => quests.learn(id)])) // 見聞：一個人讀到，大家都有
    if (quests.gate) list.push(['gate', quests.gate.isOpen, () => quests.openGate()])
    dungeon.torches.filter(torch => !torch.prop && !torch.isFixed).forEach(torch => {
      list.push([`fire${torch.key}`, torch.isLit !== false, isLit => (isLit ? itemManager.onFireLit(torch) : itemManager.onFireOut(torch)), true])
    })
    return list
  }

  _scanFlags() {
    this._devices().forEach(([key, isOn, , isFire]) => {
      const before = this.flags.get(key) ?? (isFire ? isOn : false) // 第一次看到：篝火本來就可能燒著、沒燒
      this.flags.set(key, isOn)
      if (isOn !== before) this._send({ t: 'flag', key, isOn })
    })
  }

  _applyFlag({ key, isOn }) {
    const device = this._devices().find(([name]) => name === key)
    if (device && !!device[1] === !!isOn) return this.flags.set(key, device[1]) // 已經一樣了
    this.flags.set(key, isOn)
    device?.[2](isOn)
  }
}

function round(value) {
  return Math.round(value * 1000) / 1000
}

function poseOf({ object }) {
  return [...object.position.toArray(), ...object.quaternion.toArray()].map(round)
}

/** 線段 from → to 碰到這個玩家的身體時，離 from 多遠（r = 線多粗）；站著 = 直的圓柱、倒地 = 趴著往身後伸；沒碰到 = null */
function touchAt({ body, eye }, from, to, r) {
  const { x, y, z } = body.position
  const length = from.distanceTo(to)
  const point = from.clone()
  for (let d = 0; d <= length; d += 0.08) {
    point.lerpVectors(from, to, d / Math.max(length, 1e-6))
    const [dx, dz] = [point.x - x, point.z - z]
    if (!body.isDown) {
      if (Math.hypot(dx, dz) < BODY.r + r && point.y > y - r && point.y < y + eye + BODY.head) return d
      continue
    }
    const along = Math.min(BODY.lie, Math.max(0, dx * Math.sin(body.yaw) + dz * Math.cos(body.yaw)))
    if (Math.hypot(dx - along * Math.sin(body.yaw), point.y - y - BODY.r * 0.7, dz - along * Math.cos(body.yaw)) < BODY.r + r) return d
  }
  return null
}

function isResting(body) {
  return !body.isEnabled() || body.isSleeping()
}

/** 四元數 q 跟 -q 是同一個方向：換成跟上一筆比較近的，補間才不會繞一大圈 */
function near(before, values) {
  if (!before) return values
  const dot = [3, 4, 5, 6].reduce((sum, k) => sum + before[k] * values[k], 0)
  return dot < 0 ? values.map((v, k) => (k < 3 ? v : -v)) : values
}

/** 不會動的東西的編號：位置（每台都一樣） */
export function keyOf({ position }) {
  return `${Math.round(position.x * 10)}_${Math.round(position.z * 10)}`
}
