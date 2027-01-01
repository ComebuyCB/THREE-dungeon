import * as THREE from 'three'
import { Avatar } from '../character/avatar.js'
import { ItemManager } from '../items/itemManager.js'
import { ITEM_TYPES } from '../items/itemTypes.js'
import { Track, Clock } from './track.js'
import { seatAngle } from '../dungeon/camp.js'

export const PLAYER_COLORS = ['#ffd08a', '#8fc6ff', '#9be08a', '#f0a0c8'] // 每個位置（seat）的顏色：名字、小地圖
const DELAY = 0.09 // 晚幾秒播放：網路忽快忽慢時才不會一頓一頓
const STEP = { range: 18, side: 0.8 } // 別人的腳步聲：沿著能走的路最遠聽得到幾公尺、左右分得多開
const HIDE = 0.55 // 跟自己的眼睛太近（公尺）就不畫，不然會看到身體裡面

/**
 * RemotePlayer：別的玩家：跟第三人稱一樣的人物（avatar.js），手上的東西、火光、揮擊與投擲的動作都照他傳來的狀態
 * state（送出的格式）見 multiplayer.js 的 _sendPlayer
 */
export class RemotePlayer {
  constructor({ seat, name, game }) {
    this.seat = seat
    this.name = name
    this.game = game
    this.track = new Track() // [x, y, z, yaw, pitch, vx, vz, 步伐]
    this.clock = new Clock(DELAY)
    this.state = null // 最後收到的
    this.isHidden = false // 已經逃出去了
    this.isArriving = false // 還在跑下樓梯：到平地才顯示
    const { player, itemManager } = game
    this.noise = { walk: 0, run: 0 } // 他弄出的聲音還要算幾秒（slimes.js 的 makeNoise，房主用）
    this.body = { radius: player.radius, eye: player.eyeHeight, position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, pitch: 0, bobPhase: 0, isAirborne: false, isCrouch: false, isDown: false, isNoclip: false, walkSpeed: player.walkSpeed, runSpeed: player.runSpeed, eyeHeight: player.eyeHeight, crouchEyeHeight: player.crouchEyeHeight }
    this.hands = ItemManager.createHands(itemManager)
    this.castHand = { lift: 0, glow: { visible: false } }
    this.avatar = new Avatar({ scene: game.scene, camera: game.camera, player: this.body, itemManager: this.hands, castHand: this.castHand, applyLight: materials => game.torchLights.applyTo(materials) })
    this.avatar.isOn = true
    this.avatar.model.visible = false
    this.hands.avatar = this.avatar
    this.avatar.setSeat(seat)
    this.label = createLabel(name, PLAYER_COLORS[seat])
    this.label.visible = false
    game.scene.add(this.label)
  }

  // public

  receive(message, now) {
    this.clock.receive(message.s, now)
    this.track.push(message.s, message.v)
    this.state = message
    this.isHidden = !!message.x
    this.isArriving = !!message.e
    const { hands } = this
    this._hold('held', message.h)
    this._hold('offhand', message.o)
    hands.swing = message.w ? { time: message.w[0], length: message.w[1], isWeapon: !!message.w[2], kind: message.w[3] || null, charge: message.w[4], aim: message.w.length > 5 ? message.w.slice(5) : null } : null
    hands.holding = message.c ? { time: message.c, isChop: !!message.j } : null
    hands.isBlocking = !!message.q
    hands.drinking = message.d ? { time: message.d } : null
    hands.pourTilt = message.u
    hands.reading = message.r ? hands.held : null
    if (message.g && hands.held) hands.held.page = message.g // 拿著的書是哪一本
    if (message.r && hands.held) hands.held.pageTo = message.r - 1 // 翻到第幾頁
    hands.castLift = this.castHand.lift = message.l
    hands.followTime = message.f
    hands.carrying = message.p ? {} : null // 搬著石頭史萊姆：兩手抱著
    this.body.hurt = message.b ? { time: message.b[0], x: message.b[1], z: message.b[2] } : null
  }

  update(delta, now, isVisible) {
    const values = this.track.sample(this.clock.at(now))
    if (!values) return
    const { body, hands, avatar, state } = this
    const [x, y, z, yaw, pitch, vx, vz, phase] = values
    body.position.set(x, y, z)
    body.velocity.set(vx, 0, vz)
    Object.assign(body, { yaw, pitch, bobPhase: phase, isAirborne: !!state.a, isCrouch: !!state.k, isDown: !!state.z, seatYaw: state.y ? seatAngle(state.y - 1) : null })
    body.eye = this.eye
    // 兩次訊息之間：動作自己往前走
    ;[hands.swing, hands.holding, hands.drinking, body.hurt].forEach(action => action && (action.time += delta))
    if (hands.swing?.time > hands.swing?.length) hands.swing = null
    hands.followTime = Math.max(0, hands.followTime - delta)
    const { position: eye } = this.game.camera
    const isNear = Math.hypot(eye.x - x, eye.z - z) < HIDE && Math.abs(eye.y - y - body.eyeHeight) < 1.2
    const isShown = !this.isHidden && !this.isArriving && !isNear && isVisible(x, z)
    hands._updateReading(delta)
    hands._updateBlock(delta)
    ;['held', 'offhand'].forEach(key => {
      const item = hands[key]
      if (!item) return
      hands._updateBook(item)
      if (this.isHidden) item.object.removeFromParent()
      hands._followCamera(item, delta)
      hands._updateFire(item) // 看不到人也要有火光（從牆角照過來）
      item.object.visible = isShown
    })
    avatar.update(delta)
    avatar.model.visible = isShown
    this._updateSteps()
    this.label.visible = isShown
    this.label.position.set(x, y + this.eye + 0.42, z)
  }

  /** 眼睛離腳底多高 */
  get eye() {
    const { body } = this
    return body.isDown ? this.game.player.downEyeHeight : body.isCrouch ? body.crouchEyeHeight : body.eyeHeight
  }

  /** 碰得到：在場，而且開始走動了（還站在出發點的，跟大家重疊在一起） */
  get isPresent() {
    return !!this.state?.m && !this.isHidden
  }

  /** 倒在地上（倒地、死亡）：扶得到、拿得到他的東西；沒跟到安全房的人一到下一層就倒地，還沒走動過也算 */
  get isLying() {
    return !!this.state?.z && !this.isHidden && !this.isArriving
  }

  /** 打得到：碰得到、還沒死（倒地的也算：扣他的虛血） */
  get isAlive() {
    return this.isPresent && this.state.z !== 2
  }

  /** 會擋路：碰得到、站著（倒地的可以跨過去） */
  get isSolid() {
    return this.isPresent && !this.body.isDown
  }

  /** 手上燒著的火（聲音用） */
  get fires() {
    return [this.hands.held, this.hands.offhand].map(item => item?.fire).filter(Boolean)
  }

  dispose() {
    this._hold('held', null)
    this._hold('offhand', null)
    const { model, materials } = this.avatar
    model.removeFromParent()
    model.traverse(obj => obj.skeleton?.dispose()) // 幾何是每個人物共用的（explorer.js）
    Object.values(materials).forEach(material => material.dispose())
    this.label.removeFromParent()
    this.label.material.map.dispose()
    this.label.material.dispose()
  }

  // internal

  /** 腳步聲：步伐（bobPhase）本來就一直送，每過一個週期踩一步（同 firstPersonController.js）；落地也算；倒地 = 爬一下；牆會擋住，沿著能走的路傳過來 */
  _updateSteps() {
    const { body, game } = this
    const step = Math.floor((body.bobPhase - Math.PI * 1.5) / (Math.PI * 2))
    const isLanded = this.wasAirborne && !body.isAirborne
    const isStep = this.lastStep !== undefined && step !== this.lastStep && !body.isAirborne
    this.lastStep = step
    this.wasAirborne = body.isAirborne
    if (!(isStep || isLanded) || this.isHidden || this.isArriving) return
    const { position: p, velocity: v } = body
    const cell = game.dungeon.getCell(p.x, p.z)
    if (!cell) return
    const ear = game.ear
    const { distance, toward } = game.dungeon.soundPath(ear.position, p, cell)
    if (!(distance < STEP.range)) return
    if (body.isDown) return void (isStep && game.itemSounds.crawl({ position: p.clone(), cell }))
    const way = toward.clone().sub(ear.position).applyQuaternion(ear.quaternion.clone().invert())
    const pan = (way.x / Math.max(1, Math.hypot(way.x, way.z))) * STEP.side
    const mode = body.isCrouch ? 'crouch' : Math.hypot(v.x, v.z) > (body.walkSpeed + body.runSpeed) / 2 ? 'run' : 'walk'
    game.footsteps.step({ mode, surface: game.dungeon.surfaceAt(p.x, p.z), place: { pan, gain: (1 - distance / STEP.range) ** 2 } })
  }

  /** 手上換了東西 */
  _hold(key, type) {
    const { hands, game } = this
    const before = hands[key]
    if ((before?.type ?? null) === (type ?? null)) return
    if (before) {
      if (before.fire) game.torchLights.remove(before.fire)
      before.object.removeFromParent()
      before.object.traverse(obj => obj.geometry?.dispose())
    }
    hands[key] = null
    if (!ITEM_TYPES[type]) return
    hands[key] = { type, object: ITEM_TYPES[type].build(hands._materialsOf(type)), pick: 0, from: null, fire: null }
    game.scene.add(hands[key].object)
  }
}

/** 頭上的名字 */
function createLabel(text, color) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  ctx.font = '600 36px "Noto Sans TC", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 6
  ctx.strokeStyle = 'rgba(0, 0, 0, .8)'
  ctx.strokeText(text, 256, 32, 500)
  ctx.fillStyle = color
  ctx.fillText(text, 256, 32, 500)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false, toneMapped: false }))
  sprite.scale.set(1.6, 0.2, 1)
  return sprite
}
