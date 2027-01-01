import { Room } from './room.js'
import { Track, Clock } from './track.js'
import { RemotePlayer, PLAYER_COLORS } from './remotePlayer.js'
import { ITEM_TYPES } from '../items/itemTypes.js'

const RATE = 1 / 30 // 每隔幾秒送一次位置
const DELAY = 0.09 // 別人丟的東西晚幾秒播放（跟人物一樣，才會從手上飛出去）
const FRIENDLY = 0.2 // 玩家打到玩家：傷害只剩幾成
const HIT = { angle: 0.5, up: 0.25 } // 揮擊打得到隊友：左右偏多少以內（弧度）、準心比頭頂高 / 比腳底低多少以內（公尺）
const AWAY = 'away' // 在別人的背包裡、消失了

/**
 * Multiplayer：多人合作（試做）：同一個種子碼 = 每台自己產生一樣的地下城，只傳「改變了什麼」
 * - 玩家：每秒 30 次位置、方向、手上的東西與動作 → 別台用 RemotePlayer 顯示
 * - 物品：每個物品有編號（item.id，每台一樣）。每次送之前比對狀態（在地上、別人身上、火把台、任務的位置、種類），變了才送；
 *   誰丟的、踢到的，就由誰的電腦算物理，飛的途中一直送位置，停下來送最後的位置；別台照著播放，不自己算
 * - 機關：寶箱、柵欄、陷阱、書台桌、土壤、篝火：狀態變了才送，別台做一樣的事
 * - 玩家之間：會互相擋住（bodies，每台只推自己）；揮擊打得到（strike），由打的人判斷、被打的人自己扣生命、往後退；丟的東西會撞到人彈開（people，由丟的人算）
 * - 兩個人同時拿同一個：編號小的拿到（房主 = 0）
 * - 自己的地下城還沒做完時，收到的先排隊
 * 還沒同步的：史萊姆（多人時不出現）、倒數、刻的記號、腳步聲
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
    this.room.send({ t: 'start', seed, floor })
    this._begin({ seed, floor })
  }

  leave() {
    ;[...this.players.keys()].forEach(index => this._removePlayer(index, true))
    this.isPlaying = false
    this.queue = []
    this.game.avatar?.setSeat(null)
    this.room.close()
  }

  /** 別人手上的火（聲音用） */
  get fires() {
    return [...this.players.values()].flatMap(player => player.fires)
  }

  /** 小地圖上的點 */
  get dots() {
    return [...this.players.values()].filter(p => p.state && !p.isHidden && !p.isArriving).map(({ body, seat }) => ({ x: body.position.x, z: body.position.z, color: PLAYER_COLORS[seat] }))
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

  /** 揮擊：打準心前面最近的玩家，對方往後退 knock 公尺；回傳 { distance, surface }，沒打到 = null */
  strike(origin, forward, reach, attack, knock) {
    if (!this.isOn || !this.game.hasMoved) return null
    const flat = Math.hypot(forward.x, forward.z) || 1e-6
    const { slimes, player } = this.game
    const [hit] = [...this.players].filter(([, other]) => other.isSolid).map(([index, other]) => {
      const { x, y, z } = other.body.position
      const [dx, dz] = [x - origin.x, z - origin.z]
      const far = Math.hypot(dx, dz)
      const off = Math.acos(Math.min(1, Math.max(-1, (dx * forward.x + dz * forward.z) / (Math.max(far, 1e-6) * flat))))
      const distance = Math.max(0, far - player.radius)
      const aim = origin.y + (forward.y / flat) * distance // 準心那條線到他身上時多高
      const isHit = distance < reach && off < HIT.angle && aim > y - HIT.up && aim < y + other.eye + HIT.up
      return isHit && (!slimes.canSee || slimes.canSee(origin, other.body.position.clone().setY(y + other.eye * 0.7))) ? { index, distance, x: round(dx), z: round(dz) } : null
    }).filter(Boolean).sort((a, b) => a.distance - b.distance)
    if (!hit) return null
    this.room.send({ t: 'hit', to: hit.index, attack, knock, x: hit.x, z: hit.z })
    return { distance: hit.distance, surface: 'soft' }
  }

  /** 自己丟的東西打到 index 那個人；(x, z) = 往他的方向 */
  bump(index, { x, z }) {
    if (this.isOn) this.room.send({ t: 'bump', to: index, x: round(x), z: round(z) })
  }

  /** 每個畫面（遊戲中）；isVisible(cell) = 圖塊看不看得到 */
  update(delta, isVisible) {
    if (!this.isOn) return
    const { game } = this
    const now = performance.now() / 1000
    this.queue.splice(0).forEach(message => this._apply(message))
    this._play(now)
    this.time += delta
    if (this.time >= RATE) {
      this.time %= RATE
      this._sendPlayer(now)
      this._scanItems()
      this._scanFlags()
      this._sendMoves(now)
    }
    this.players.forEach(player => player.update(delta, now, (x, z) => {
      const cell = game.dungeon.getCell(x, z)
      return !cell || isVisible(cell)
    }))
  }

  /** 自己丟的東西撞到地上、牆上的聲音：別台在同一個地方播放 */
  sendDrop(item, [kind, power, surface, , level]) {
    if (this.isOn && item.net?.isMine) this.room.send({ t: 'drop', id: item.id, kind, power: round(power), surface, level })
  }

  // internal

  _begin({ seed, floor }) {
    this.isPlaying = true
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
    if (!this.isPlaying) return
    const { from } = message
    if (message.s !== undefined) {
      if (!this.clocks.has(from)) this.clocks.set(from, new Clock(DELAY))
      this.clocks.get(from).receive(message.s, now)
    }
    if (message.t === 'hit') return message.to === this.room.index && this.game.hurtByPlayer(message, FRIENDLY) // 跟地下城做好了沒有無關，馬上算
    if (message.t === 'bump') return message.to === this.room.index && this.game.bumpByItem(message)
    if (message.t !== 'player') return this.queue.push(message)
    if (this.game.isLoading || this.game.isTitle) return // 還在載入：之後再顯示
    if (!this.players.has(from)) this.players.set(from, new RemotePlayer({ ...(this.members.get(from) ?? { seat: from, name: this._nameOf(from) }), game: this.game }))
    this.players.get(from).receive(message, now)
  }

  _removePlayer(index, isQuiet = false) {
    this.players.get(index)?.dispose()
    this.players.delete(index)
    this.clocks.delete(index)
    // 他丟到一半的：從現在的位置落下
    this.game.itemManager.items.forEach(item => item.net?.by === index && item.isLoose && (item.net.rest = { time: -Infinity, isAwake: true }))
    if (!isQuiet && this.isPlaying) this.onNote?.(`${this._nameOf(index)} 離開了`)
  }

  _nameOf(index) {
    return this.members.get(index)?.name ?? `玩家 ${index + 1}`
  }

  _sendPlayer(now) {
    const { player, itemManager: hands, castHand, escapeTime, isResult, vitals } = this.game
    const { position: p, velocity: v, yaw, pitch, bobPhase } = player
    const { swing, holding, drinking } = hands
    this.room.send({
      t: 'player',
      s: now,
      v: [p.x, p.y, p.z, yaw, pitch, v.x, v.z, bobPhase].map(round),
      a: +player.isAirborne,
      k: +player.isCrouch,
      z: +(vitals.state !== 'up'), // 倒地
      b: player.hurt ? [player.hurt.time, player.hurt.x, player.hurt.z].map(round) : 0, // 被打到的反應
      h: hands.held?.type ?? null,
      o: hands.offhand?.type ?? null,
      w: swing ? [round(swing.time), swing.length, +swing.isWeapon] : 0,
      c: holding && !holding.run && !holding.isToss ? round(holding.time) : 0,
      d: drinking ? round(drinking.time) : 0,
      u: round(hands.pourTilt),
      r: +!!hands.reading, // 正在讀書
      l: round(castHand.lift),
      f: round(hands.followTime),
      m: +this.game.hasMoved, // 走動過了：開始有碰撞、會受傷
      e: +this.game.isArriving, // 還在跑下樓梯：先不顯示
      x: +(escapeTime > 0 || !!isResult), // 逃出去了：人物消失
    })
  }

  // 物品

  _find(id) {
    return this.game.itemManager.items.find(item => item.id === id)
  }

  /** 在哪裡：bag、slot、torch（插在火把台）、ground */
  _placeOf(item) {
    const { slots, left, cursor } = this.game.inventory
    if (slots.includes(item) || left === item || cursor === item) return 'bag'
    return item.slot ? 'slot' : item.bracket ? 'torch' : 'ground'
  }

  _stateOf(item) {
    const place = this._placeOf(item)
    return place === 'bag' ? 'bag' : [place, item.type, item.slot ? keyOf(item.slot) : item.bracket?.key ?? ''].join()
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
      this.room.send({ t: 'item', id, place: 'bag' }) // 消失了：跟被拿走一樣
    })
  }

  _sendItem(item, place) {
    const message = { t: 'item', id: item.id, type: item.type, place }
    if (place === 'slot') message.key = keyOf(item.slot)
    if (place === 'torch') message.key = item.bracket.key
    if (place === 'ground') {
      const isStill = !!item.body && isResting(item.body)
      Object.assign(message, { s: performance.now() / 1000, v: poseOf(item), isStill })
      item.net.isMine = !isStill
    }
    this.room.send(message)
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
    if (moves.length || rests.length) this.room.send({ t: 'move', s: now, moves, rests })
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
    } else {
      this._loosen(item, from)
      item.net.track.push(s, v)
      if (isStill) item.net.rest = { time: s }
    }
    itemManager.scene.add(item.object)
    this.known.set(id, this._stateOf(item))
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

  _applyDrop({ id, kind, power, surface, level }) {
    const item = this._find(id)
    if (!item) return
    const position = item.object.position.clone()
    this.game.itemSounds.drop(kind, power, surface, { position, cell: this.game.dungeon.getCell(position.x, position.z) }, level)
  }

  // 機關

  _devices() {
    const { quests, dungeon, itemManager } = this.game
    const list = []
    quests.chests.forEach(chest => list.push([`chest${keyOf(chest.feature)}`, chest.isOpen && (chest.isEmpty ? 'empty' : true), state => chest.open(true, state === 'empty')]))
    quests.traps.forEach(trap => list.push([`trap${keyOf(trap.feature)}`, trap.isPressed, () => quests.pressTrap(trap)]))
    quests.lecterns.forEach(lectern => list.push([`book${keyOf(lectern.book)}`, lectern.isRead, () => lectern.read()]))
    quests.sources.forEach(source => list.push([`source${keyOf(source)}`, source.isUsed, () => source.finish()]))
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
      if (isOn !== before) this.room.send({ t: 'flag', key, isOn })
    })
  }

  /** isOn = true / false；寶箱打開了、裡面是空的 = 'empty' */
  _applyFlag({ key, isOn }) {
    const device = this._devices().find(([name]) => name === key)
    if (device && !!device[1] === !!isOn) return this.flags.set(key, device[1]) // 已經一樣了（兩個人同時開寶箱：各自照自己的）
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
