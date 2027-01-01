import * as THREE from 'three'
import { createExplorer, BODY } from './explorer.js'
import { CAST_AT } from '../skills/castHand.js'
import { flinchOf } from '../player/firstPersonController.js'
import { bottleRadius } from '../items/itemTypes.js'

/**
 * 主角的身體（第三人稱用；V 切換）：程式做的探險修士（explorer.js），動作也全部用程式算
 * - 走、跑、倒退、蹲走：步伐的相位跟著實際走的距離（腳不會在地上滑），跑步時步子大、身體往前傾、手肘彎起來
 * - 跳：腿縮起來、手張開；待機：呼吸、手微微晃
 * - 被打到：上半身往被打的方向倒一下、膝蓋一沉、手抬起來，再站穩（_flinch；第一人稱只有手震一下）
 * - 往旁邊走：下半身轉向走的方向（最多 60°），上半身轉回來看前面；抬頭低頭時胸口、頭跟著
 * - 右手：握住手上物件的握點（GRIP：火把柄、瓶身、劍柄、書的邊）：手掌貼在握點外面、手掌的寬沿著柄、手指依粗細包住，不會插進物件裡；兩節手臂 IK
 * - 左手：左手那一格的物件，握法跟右手左右相反；施法（X）：空手就舉高右手、手掌張開，拿著東西就連東西一起舉
 * - 坐在安全房的篝火旁（seatYaw）：身體面向火、手放在膝蓋上，上半身跟著看的方向轉
 * - 長袍前後兩片跟著腿擺
 * - 鏡頭：只在畫面算圖時拉到肩膀後上方（view），遊戲邏輯（準心、互動、燈光、聽聲音）都還是用眼睛的位置，所以瞄準跟第一人稱一樣
 * - 第一人稱也畫身體（isFirstBody，設定「第一人稱看得到身體」；做法同 THREE-SF6）：整個身體照畫、只有頭縮掉，
 *   身體擺在「頭在鏡頭後面 FIRST.forward、下面 FIRST.up」的地方（身體依眼睛高度等比放大），低頭看得到胸口、手、腳；
 *   手上的物件照原本第一人稱的拿法（縮小放在鏡頭前），右手伸過去握住（搆不到時肩膀往前送）
 */
/** 每個位置（seat）身上的顏色：跟名字、小地圖同樣的顏色（remotePlayer.js 的 PLAYER_COLORS），深一點、鮮豔一點（火光很橘，太淡的看不出差別） */
const TEAM_COLORS = [0xe0a020, 0x2468e8, 0x2fa02a, 0xe0308a]
const VIEW = { back: 2.4, up: 0.3, side: 0.55, margin: 0.25 } // 鏡頭在眼睛後面多遠、高多少、往右多少；碰到牆時離牆多少
// 手上物件的位置：右肩往前下方 base（鏡頭座標：x 右、y 上、-z 前）；第一人稱拿法的變化（揮、丟、喝）放大 scale 倍加上去
const HOLD = { base: [0.04, -0.27, -0.33], scale: 1.5 }
export const EYE = 0.128 // 眼睛在頭的關節上面多高（explorer.js 的眼珠）
const CROUCH = { lean: 0.5, torso: 0.62, foot: 0.06, max: 0.62 } // 蹲下：上半身往前彎多少（弧度）、髖到眼睛多長（算彎腰低了多少）、腳在髖前面多少、髖最多降多少（公尺，縮放前）
const ANKLE = BODY.hips - BODY.thigh - BODY.shin // 站直時腳踝離地多高
const PRONE = { back: 1.4, up: 0.2, arm: 2.5, reach: 0.5, elbow: 1, knee: 0.9, surge: 0.1 } // 倒地爬行：腳在頭後面多遠、身體離地多高（公尺，縮放前）、手臂往頭上伸多少、左右手輪流多往前伸多少、拉的時候手肘與膝蓋彎多少（弧度）、身體前後擺多少
const SIT = { hips: 0.5, foot: 0.44, lean: 0.16, twist: 1.2, arm: 0.5, elbow: 0.75 } // 坐著：髖離地多高、腳在髖前面多少（公尺，縮放前）、往前傾多少、上半身最多轉多少、手臂往前、手肘彎多少（弧度）
const FIRST = { forward: 0.17, down: 0.36, up: 0.11, shrug: 0.3 } // 第一人稱：鏡頭在頭（關節）前面多遠（平視、低頭 = 脖子往前探，越過胸口看得到腳）、上面多高（身體縮放前）；肩膀最多往前送多遠
/**
 * 每種物件的握點（物件自己的座標）：at = 柄的中心、axis = 柄的方向（拇指那一側朝 +axis）、r = 柄的半徑；
 * radiusAt(t) = 沿著柄離 at 多遠的地方多粗（粗細不一樣的東西；沒有 = 都是 r）；
 * normal = 掌心固定朝哪（物件座標，指向柄；沒有 = 掌心朝身體內側、前臂順著手掌，像握拳直握火把，手腕不會折）
 */
const BOTTLE_GRIP = { at: [0, -0.03, 0], axis: [0, 1, 0], r: 0.062, radiusAt: t => bottleRadius(t - 0.03) } // 手在瓶子外側、手指繞到前面
const TORCH_GRIP = { at: [0, -0.09, 0], axis: [0, 1, 0], r: 0.03 }
const GRIP = {
  torch: TORCH_GRIP,
  deadTorch: TORCH_GRIP,
  redPotion: BOTTLE_GRIP,
  emptyBottle: BOTTLE_GRIP,
  holyWater: BOTTLE_GRIP,
  lifeSoil: BOTTLE_GRIP,
  ironSword: { at: [0, -0.02, 0], axis: [0, 1, 0], r: 0.017 },
  magicBook: { at: [0.12, 0, 0.03], axis: [0, 0, -1], r: 0.033, normal: [-1, 0, 0] },
  openBook: { at: [0.215, 0.005, 0.05], axis: [0, 0, -1], r: 0.02, normal: [-1, 0, 0] }, // 閱讀：抓著打開的書的左右兩邊（左手沒東西就一起扶著）
  slimeCore: { at: [0, 0, 0], axis: [0, 1, 0], r: 0.14, radiusAt: t => Math.sqrt(Math.max(0, 0.14 ** 2 - t * t)) },
}
// 空手的右拳（掌心離鏡頭：x 右、y 上、z 前後，公尺）：rest = 平常舉在右下角；出拳 = 往被打的身體中心（swing.aim）伸 reach（第一人稱離眼睛、第三人稱離肩膀幾公尺），punch = 偏右、偏下一點點，才看得到火花；twist、lean = 第三人稱上半身跟著轉、往前傾幾弧度
const FIST = { rest: [0.23, -0.23, -0.48], punch: [0.015, -0.03], reach: [0.68, 0.5], twist: 0.55, lean: 0.14, turn: [0.8, 1.45], out: 0.35, back: 0.45 } // turn = 拳頭轉多少（弧度：0 = 拇指朝上、π/2 = 掌心朝下）；out、back = 揮擊的幾成時打到底、開始收回來
const DEFAULT_GRIP = { at: [0, 0, 0], axis: [0, 1, 0], r: 0.04 }
const PALM = { half: 0.015, center: 0.045, grip: 0.08 } // 手掌一半的厚度、手掌中心離手腕多遠、握東西時柄貼在掌心哪裡（靠近指根，手指才包得住）
const THUMB_LEAN = 0.35 // 握東西時拇指往上（拇指那一側）斜多少（弧度）

export class Avatar {
  constructor(options) {
    const def = {
      scene: null,
      camera: null,
      player: null, // FirstPersonController：position、velocity、yaw、pitch、isAirborne、isCrouch、walkSpeed、runSpeed
      itemManager: null, // 手上的物件（held、offhand）
      castHand: null, // 施法的時間軸（lift）、光（glow）
      applyLight: null, // (materials) → 接上火把的燈光
      rayDistance: null, // (from, direction, max) → 碰到牆的距離（鏡頭不穿牆）
    }
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })
    Object.assign(this, def)

    const { root, joints, materials } = createExplorer()
    this.applyLight?.(materials)
    this.materials = materials
    this.model = root
    this.model.rotation.order = 'YXZ' // 倒地：先轉方向再趴下
    this.joints = joints
    this.model.visible = false
    this.scene.add(root)

    this.isOn = false // 第三人稱
    this.isWatched = false // 鏡頭在別的地方（看柵欄打開）：看得到整個人
    this.isFistUp = false // 空手時右拳舉在畫面右下角（遊戲中才舉，main.js）
    this.fist = 0 // 右拳舉起來多少
    this.isFirstBody = true // 第一人稱也畫身體（設定）
    this.view = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
    this.phase = 0 // 步伐（弧度）：左腳往前 = sin > 0
    this.time = 0
    this.move = 0 // 0 = 站著、1 = 走著（平順地換過去）
    this.run = 0 // 0 = 走、1 = 跑
    this.crouch = 0
    this.prone = 0 // 倒地（趴著）
    this.crawl = 0 // 正在爬（手腳在動）
    this.air = 0 // 在空中
    this.bodyYaw = 0
    this.gripWeight = { right: 0, left: 0 } // 手有多少在握東西（平順地換過去）
    this._v = new THREE.Vector3()
    this._w = new THREE.Vector3()
    this._q = new THREE.Quaternion()
    this._e = new THREE.Euler(0, 0, 0, 'YXZ')
  }

  // public

  /** 多人遊戲：第 seat 個位置的顏色：腰繩、帽緣、披肩下緣（其他都一樣）；null = 單人，原本的顏色 */
  setSeat(seat) {
    ;['trim', 'rope'].forEach(key => {
      const material = this.materials[key]
      material.userData.plain ??= material.color.clone()
      material.color.set(TEAM_COLORS[seat] ?? material.userData.plain)
    })
  }

  /**
   * 第三人稱時，手上物件的位置：offset、euler 是第一人稱（鏡頭座標）的拿法（含揮、丟、喝的動作），hold = 這種物件平常的拿法；isLeft = 左手（offset、euler 已經左右相反）
   * 換成：肩膀 + 往前下方 base + (offset - hold) 放大；轉向只帶一半的抬頭低頭（不然低頭時手會伸到腳邊）
   */
  holdPose(offset, euler, position, quaternion, hold, isLeft = false) {
    const player = this.body
    this._e.set(player.pitch * 0.6, player.yaw, 0)
    this._q.setFromEuler(this._e)
    const s = isLeft ? -1 : 1
    const shoulder = this.joints[isLeft ? 'leftArm' : 'rightArm'].getWorldPosition(this._w)
    position.set(-hold[0] * s, -hold[1], -hold[2]).add(offset).multiplyScalar(HOLD.scale).add(this._v.set(HOLD.base[0] * s, HOLD.base[1], HOLD.base[2])).multiplyScalar(this.model.scale.x).applyQuaternion(this._q).add(shoulder)
    quaternion.setFromEuler(euler).premultiply(this._q)
  }

  /** 第一人稱看到自己的身體（沒有第三人稱、沒有自由視角） */
  get isFirst() {
    return this.isFirstBody && !this.isShown && !this.player.isNoclip && !this.player.isDown // 倒地：眼睛貼著地面，看不到自己的身體
  }

  /** 畫得到人物：第三人稱，或自由視角（P）時留在原地給自己看 */
  get isShown() {
    return this.isOn || !!this.frozen || this.isWatched
  }

  /** 自由視角（P）：人物停在原地（腳底位置、面向、抬頭角度），鏡頭飛走也看得到自己；null = 回來 */
  freeze(pose) {
    this.frozen = pose && { ...pose, position: pose.position.clone(), velocity: new THREE.Vector3(), isAirborne: false, isCrouch: false, walkSpeed: this.player.walkSpeed, runSpeed: this.player.runSpeed }
  }

  /** 身體跟著誰：平常 = 玩家；自由視角 = 停在原地的那一份 */
  get body() {
    return this.frozen ?? this.player
  }

  update(delta) {
    const isFirst = this.isFirst
    this.model.visible = this.isShown || isFirst
    this.joints.head.scale.setScalar(isFirst ? 1e-3 : 1) // 第一人稱：頭縮掉（鏡頭在頭前面）
    // 第一人稱是沿著前臂往前看：袖口收窄、捲短一點，才不會把手擋住
    ;['left', 'right'].forEach(side => this.joints[`${side}Sleeve`].scale.set(isFirst ? 0.72 : 1, isFirst ? 0.8 : 1, isFirst ? 0.72 : 1))
    this.model.scale.setScalar(this.player.eyeHeight / (this._restEye() + (isFirst ? 0 : EYE - FIRST.up))) // 整個人等比放大：站著時眼睛跟玩家的眼睛一樣高
    if (!this.model.visible) return
    this.time += delta
    this._pose(delta)
    this.model.updateMatrixWorld(true)
    if (isFirst) this._placeFirst()
    this._grip('right', this.itemManager.held, delta)
    const { held, offhand } = this.itemManager
    this._grip('left', offhand ?? (held && isOpenBook(held) ? held : null), delta)
    if (this.itemManager.held) this.fist = 0
    else {
      this._fistArm(delta)
      this._castArm()
      this._followArm()
      if (this.itemManager.carrying) this._carryArms()
    }
  }

  /** 第三人稱的鏡頭位置（view）：main.js 在決定畫哪些圖塊之前先算（要從鏡頭的位置剔除，不是眼睛） */
  updateView(delta) {
    if (this.isOn && !this.frozen) this._updateView(delta)
  }

  // internal

  /** 站直時眼睛（頭的關節往上 FIRST.up）離腳底多高（模型縮放前） */
  _restEye() {
    return (this._eyeAt ??= BODY.hips + ['spine', 'chest', 'neck', 'head'].reduce((sum, name) => sum + this.joints[name].position.y, 0) + FIRST.up)
  }

  /** 蹲下時髖要降多少（模型縮放前），眼睛才會跟玩家蹲著的視角（crouchEyeHeight）一樣高：扣掉彎腰低下來的 */
  _crouchDrop() {
    const { eyeHeight, crouchEyeHeight } = this.player
    const want = (eyeHeight - crouchEyeHeight) / this.model.scale.x
    return THREE.MathUtils.clamp(want - CROUCH.torso * (1 - Math.cos(CROUCH.lean)), 0, CROUCH.max)
  }

  /** 第一人稱：整個身體平移到「頭在鏡頭後面 FIRST.forward、下面 FIRST.up」（鏡頭的晃動、蹲下都跟著） */
  _placeFirst() {
    const { player, camera } = this
    const k = this.model.scale.x
    const eye = this.joints.head.getWorldPosition(this._w)
    eye.y += FIRST.up * k
    const forward = THREE.MathUtils.lerp(FIRST.forward, FIRST.down, THREE.MathUtils.smoothstep(-player.pitch, 0.4, 1.3))
    const want = this._v.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw)).multiplyScalar(-forward * k).add(camera.position)
    this.model.position.add(want.sub(eye))
    this.model.updateMatrixWorld(true)
  }

  /** 第一人稱：手腕搆不到 wrist（鏡頭前的物件、施法的手）時，肩膀往前送（最多 FIRST.shrug） */
  _reach(side, wrist) {
    const arm = this.joints[`${side}Arm`]
    const k = this.model.scale.x
    const shoulder = arm.getWorldPosition(new THREE.Vector3())
    const far = shoulder.distanceTo(wrist) - (BODY.upperArm + BODY.forearm) * k * 0.98
    if (far <= 0) return
    shoulder.addScaledVector(wrist.clone().sub(shoulder).normalize(), Math.min(far, FIRST.shrug * k))
    arm.position.copy(arm.parent.worldToLocal(shoulder))
    arm.updateMatrixWorld(true)
  }

  /** 全身的姿勢：每一幀從頭擺（不累加） */
  _pose(delta) {
    const { joints: j } = this
    const player = this.body
    const { smoothstep, damp } = THREE.MathUtils
    const v = player.velocity
    const speed = player.isAirborne ? 0 : Math.hypot(v.x, v.z)
    const forward = this._v.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw))
    const along = speed > 1e-3 ? (v.x * forward.x + v.z * forward.z) / speed : 1 // 1 = 往前、-1 = 往後
    const side = speed > 1e-3 ? (v.x * -forward.z + v.z * forward.x) / speed : 0
    const isBack = along < -0.35
    this.move = damp(this.move, smoothstep(speed, 0.05, 0.7), 10, delta)
    this.run = damp(this.run, smoothstep(speed, player.walkSpeed * 1.1, player.runSpeed * 0.95), 6, delta)
    this.crouch = damp(this.crouch, player.isCrouch && !player.isDown ? 1 : 0, 10, delta)
    this.prone = damp(this.prone, player.isDown ? 1 : 0, 6, delta)
    this.air = damp(this.air, player.isAirborne ? 1 : 0, 12, delta)
    const isSeated = typeof player.seatYaw === 'number'
    this.sit = damp(this.sit ?? 0, isSeated ? 1 : 0, 6, delta)
    // 步伐跟著腳步聲（firstPersonController.js 的 bobPhase：每個週期一步，依各姿勢的「每秒步數」）；動畫一個循環 = 左右各一步
    const steps = player.bobPhase ?? 0
    this.phase += ((isBack ? -1 : 1) * (steps - (this._steps ?? steps))) / 2
    this.crawl = damp(this.crawl, player.isDown && steps !== this._steps ? 1 : 0, 6, delta)
    this._steps = steps
    const { move, run, crouch, air, sit } = this
    const p = this.phase

    // 位置、面向：下半身轉向走的方向
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a))
    const turn = isSeated ? wrap(player.seatYaw - player.yaw) : !isBack && speed > 0.25 ? THREE.MathUtils.clamp(Math.atan2(-side, Math.max(along, 0.2)), -1.05, 1.05) : 0
    this.bodyYaw = isSeated ? turn + wrap(this.bodyYaw - turn) * Math.exp(-8 * delta) : damp(wrap(this.bodyYaw), turn, 8, delta) // 坐著：身體一直面向火，往後看也不會繞一圈
    const twist = THREE.MathUtils.clamp(wrap(this.bodyYaw), -SIT.twist, SIT.twist) // 上半身轉回來看前面
    this.model.position.copy(player.position)
    this.model.rotation.set((this.prone * Math.PI) / 2, player.yaw + Math.PI + this.bodyYaw, 0) // 模型面向 +z、玩家 yaw 0 = 看 -z
    this.model.position.addScaledVector(forward, (Math.sin(steps) * PRONE.surge * this.crawl - PRONE.back) * this.prone * this.model.scale.x).y += PRONE.up * this.prone * this.model.scale.x

    // 髖：上下起伏、左右扭；蹲下
    const amp = THREE.MathUtils.lerp(0.42, 0.78, run) * (1 - crouch * 0.4) * move
    const bob = move * (0.018 + run * 0.035) * (1 - Math.cos(p * 2)) * 0.5
    const hit = this.isFirst ? 0 : flinchOf(player.hurt) * (1 - this.prone)
    const drop = crouch * this._crouchDrop() + hit * 0.06 + sit * (BODY.hips - SIT.hips) // 被打到：膝蓋一沉
    j.hips.position.y = BODY.hips - bob - drop + air * 0.05
    j.hips.rotation.set(0, Math.sin(p) * 0.1 * move, Math.sin(p) * 0.035 * move)

    // 腿：大腿前後擺；往前擺的那一段膝蓋彎起來；腳掌大致保持平
    const { thigh: crouchThigh, knee: crouchKnee } = bendLeg(BODY.hips - ANKLE - drop, CROUCH.foot * crouch + SIT.foot * sit)
    ;[['left', 0], ['right', Math.PI]].forEach(([name, offset]) => {
      const q = p + offset
      const swing = Math.sin(q)
      const knee = (Math.max(0, Math.cos(q)) * (0.55 + run * 0.75) + 0.06) * move
      const thigh = -swing * amp + crouchThigh - air * (name === 'left' ? 0.75 : 0.35)
      const shin = knee + crouchKnee + air * (name === 'left' ? 1.2 : 0.6)
      j[`${name}Leg`].rotation.set(thigh, 0, (name === 'left' ? 1 : -1) * 0.03)
      j[`${name}Shin`].rotation.set(shin, 0, 0)
      j[`${name}Foot`].rotation.set(-(thigh + shin) * 0.85 + Math.max(0, -Math.cos(q)) * 0.25 * move * (1 - crouch), 0, 0)
    })
    // 長袍：前片跟著往前擺得比較多的那隻腳，後片跟著往後的
    const legs = [j.leftLeg.rotation.x, j.rightLeg.rotation.x]
    j.robeFront.rotation.x = Math.min(0, Math.min(...legs) * THREE.MathUtils.lerp(0.55, 0.92, Math.max(crouch, sit))) // 蹲下、坐著：蓋在大腿上，垂到膝蓋
    j.robeFront.scale.y = THREE.MathUtils.lerp(1, 0.9, crouch)
    j.robeBack.scale.y = THREE.MathUtils.lerp(1, 0.75, crouch) * (1 - sit * 0.55) // 不要穿進地板
    j.robeBack.rotation.x = Math.max(0, Math.max(...legs) * 0.55)

    // 上半身：跑步往前傾、蹲下彎腰、呼吸；上半身轉回來看前面；抬頭低頭
    const breathe = Math.sin(this.time * 1.7) * 0.012 * (1 - move)
    j.spine.rotation.set(run * 0.22 * move + crouch * CROUCH.lean + sit * SIT.lean + breathe, -twist * 0.45 - Math.sin(p) * 0.08 * move, 0)
    j.chest.rotation.set(-player.pitch * 0.22 + breathe, -twist * 0.35 - Math.sin(p) * 0.06 * move, 0)
    j.neck.rotation.set(-player.pitch * 0.25 - run * 0.1 * move, -twist * 0.2, 0)
    j.head.rotation.set(-player.pitch * 0.35 - crouch * 0.2, 0, 0)

    // 手：跟腳反方向擺；跑步手肘彎；在空中張開
    ;[['left', 1, 0], ['right', -1, Math.PI]].forEach(([name, s, offset]) => {
      const swing = Math.sin(p + offset)
      j[`${name}Arm`].rotation.set(swing * amp * 0.75 - air * 0.5 + Math.sin(this.time * 1.3 + offset) * 0.02 * (1 - move) - sit * SIT.arm, 0, s * (0.08 + air * 0.35 + run * 0.05))
      j[`${name}Fore`].rotation.set(-(0.12 + move * 0.18 + run * 1.05 * move + air * 0.5 + sit * SIT.elbow), 0, 0)
      j[`${name}Arm`].position.x = s * 0.2 // 肩膀（第一人稱可能往前送過，見 _reach）
      j[`${name}Arm`].position.z = -0.01
      j[`${name}Arm`].position.y = 0.15
      j[`${name}Hand`].rotation.set(0, s * Math.PI / 2, 0) // 掌心朝身體
      j[`${name}Hand`].scale.setScalar(1)
      j[`${name}Fingers`].rotation.set(0.25 + run * 0.9, 0, 0)
      j[`${name}Thumb`].rotation.set(0.3 + run * 0.5, 0, -s * 0.5)
      if (this.prone < 0.01) return
      // 趴著爬：這隻手往前伸直，另一隻彎著手肘往後拉；同一邊的反側膝蓋往前收
      const { lerp } = THREE.MathUtils
      const pull = (1 - swing) * 0.5 * this.crawl
      j[`${name}Arm`].rotation.x = lerp(j[`${name}Arm`].rotation.x, -PRONE.arm - swing * PRONE.reach * this.crawl, this.prone)
      j[`${name}Fore`].rotation.x = lerp(j[`${name}Fore`].rotation.x, -0.15 - pull * PRONE.elbow, this.prone)
      j[`${name}Leg`].rotation.x = lerp(j[`${name}Leg`].rotation.x, -pull * PRONE.knee * 0.35, this.prone)
      j[`${name}Shin`].rotation.x = lerp(j[`${name}Shin`].rotation.x, pull * PRONE.knee, this.prone)
    })
    if (hit) this._flinch(hit, forward)
    if (!this.isFirst && !this.itemManager.held) {
      // 出拳：右肩往前送
      const out = punchOf(this.itemManager.swing)
      j.chest.rotation.y += out * FIST.twist
      j.neck.rotation.y -= out * FIST.twist
      j.spine.rotation.x += out * FIST.lean
    }
    // 趴著：抬頭看前面
    j.neck.rotation.x -= this.prone * 0.5
    j.head.rotation.x -= this.prone * 0.5
  }

  /** 被打到（hit 0 ~ 1）：上半身往退的方向倒、頭慢一點跟上，兩手抬起來 */
  _flinch(hit, forward) {
    const { joints: j } = this
    const { x, z } = this.body.hurt
    const along = (x * forward.x + z * forward.z) * hit // 1 = 往前倒（從背後打）、-1 = 往後仰
    const side = (x * -forward.z + z * forward.x) * hit
    j.spine.rotation.x += along * 0.34
    j.spine.rotation.z += side * 0.3
    j.chest.rotation.x += along * 0.2
    j.neck.rotation.x -= along * 0.3
    j.neck.rotation.z -= side * 0.2
    ;[['left', 1], ['right', -1]].forEach(([name, s]) => {
      j[`${name}Arm`].rotation.x -= hit * 0.4
      j[`${name}Arm`].rotation.z += s * hit * 0.25
      j[`${name}Fore`].rotation.x -= hit * 0.7
    })
  }

  /** 空手：第一人稱右拳舉在畫面右下角；左鍵 = 往準心打出去、邊打邊轉成掌心朝下（第三人稱只有出拳時舉起來） */
  _fistArm(delta) {
    const { swing, carrying, isDown } = this.itemManager
    const isUp = !carrying && !isDown && (swing || (this.isFirst && this.isFistUp))
    this.fist = THREE.MathUtils.damp(this.fist, isUp ? 1 : 0, swing ? 30 : 8, delta)
    const weight = this.fist * (1 - this.castHand.lift)
    if (weight < 0.01) return
    const { joints } = this
    const { lerp, smoothstep } = THREE.MathUtils
    const k = this.model.scale.x
    const out = punchOf(swing)
    const frame = this.isFirst ? this.camera.quaternion : new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, this.body.yaw)
    const axis = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(frame)
    // 打到哪裡：第一人稱是鏡頭座標，第三人稱是世界座標
    const shoulder = joints.rightArm.getWorldPosition(new THREE.Vector3())
    const target = !swing?.aim ? null : this.isFirst ? new THREE.Vector3(...swing.aim).setLength(FIST.reach[0]) : this.itemManager._aimPoint(true).sub(shoulder).setLength(FIST.reach[1] * k).add(shoulder)
    const punch = target && this.isFirst ? [target.x + FIST.punch[0], target.y + FIST.punch[1], target.z] : [0.06, -0.13, -0.66]
    const at = FIST.rest.map((v, n) => lerp(v, punch[n], out))
    at[1] += Math.sin(this.phase * 2) * 0.008 * this.move // 走路時輕輕晃
    if (this.isFirst) at[1] -= flinchOf(this.player.hurt) * 0.04 // 被打到：手往下一震
    const palm = this.isFirst ? axis(...at).add(this.camera.position) : shoulder.clone().add(axis(FIST.rest[0] - 0.24, FIST.rest[1] + 0.12, FIST.rest[2] + 0.1)).lerp(target ?? shoulder, target ? out : 0)
    // y = 往手腕（拳頭朝前）；邊打邊轉成掌心朝下
    const roll = lerp(...FIST.turn, out)
    const thumb = axis(-Math.sin(roll), Math.cos(roll), 0)
    const back = axis(0, 0, 1)
    const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(thumb, back, new THREE.Vector3().crossVectors(thumb, back)))
    const wrist = palm.clone().addScaledVector(back, PALM.center * k)
    if (this.isFirst) this._reach('right', wrist)
    solveArm(joints, 'right', wrist, axis(1, -1.4, 0), weight)
    setWorldQuaternion(joints.rightHand, turn, weight)
    // 握緊拳頭
    joints.rightFingers.rotation.x *= 1 - weight
    clenchDigits(joints.rightHand, joints.rightThumb, weight)
    joints.rightHand.updateMatrixWorld(true)
  }

  /** 搬東西：兩手往前抱住兩側 */
  _carryArms() {
    const { joints } = this
    ;[['left', 1], ['right', -1]].forEach(([name, s]) => {
      joints[`${name}Arm`].rotation.set(-0.7, 0, s * 0.42)
      joints[`${name}Fore`].rotation.set(-0.75, 0, -s * 0.2)
      joints[`${name}Arm`].updateMatrixWorld(true)
    })
  }

  /**
   * 一隻手（side = right、left）握住物件的握點；沒拿東西就照走路的擺手。左手的握法是右手的左右相反（拇指在 -x）
   * 掌心朝柄（從肩膀那一側，或 GRIP.normal）、手掌貼在柄外面（r + 手掌半厚）、手掌的寬沿著柄（拇指朝 +axis）；柄橫在掌心靠指根（離手腕 PALM.grip）
   */
  _grip(side, held, delta) {
    const { joints } = this
    const s = side === 'left' ? -1 : 1
    const weight = (this.gripWeight[side] = THREE.MathUtils.damp(this.gripWeight[side], held ? 1 : 0, 10, delta))
    const [hand, fingers, thumb] = ['Hand', 'Fingers', 'Thumb'].map(name => joints[side + name])
    if (weight < 0.01 || !held) {
      setDigits(hand, 0)
      return
    }
    const grip = (isOpenBook(held) ? GRIP.openBook : GRIP[held.type]) ?? DEFAULT_GRIP
    const { object } = held
    const raise = side === 'right' ? Math.max(this.itemManager.throwLift, this.itemManager.pourTilt) : 0 // 瓶子往前倒時也一樣，手掌才不會翻轉
    object.updateMatrixWorld()
    // 第一人稱的物件縮小放近：手也跟著縮一點（不然手比瓶子大很多），縮放前的手 = k
    const k = this.model.scale.x * (this.isFirst ? THREE.MathUtils.lerp(1, object.scale.x, 0.6) : 1)
    hand.scale.setScalar(k / this.model.scale.x)
    const q = object.getWorldQuaternion(new THREE.Quaternion())
    const at = new THREE.Vector3(grip.at[0] * s, grip.at[1], grip.at[2]).applyMatrix4(object.matrixWorld)
    const axis = new THREE.Vector3(...grip.axis).applyQuaternion(q).normalize()
    const shoulder = joints[`${side}Arm`].getWorldPosition(new THREE.Vector3())
    const reach = at.clone().sub(shoulder).normalize() // 前臂大概的方向（肩膀 → 握點）
    // 手的方向：x = 柄的方向（右手拇指在 +x）、-z = 掌心、y = 往手腕
    // 沒指定掌心：z = reach × axis → 掌心朝身體內側、手掌的 y 順著前臂（手腕不折）
    const z = grip.normal ? new THREE.Vector3(grip.normal[0] * s, grip.normal[1], grip.normal[2]).applyQuaternion(q).negate() : new THREE.Vector3().crossVectors(reach, axis).multiplyScalar(s)
    // 手舉到肩膀上面時，reach 跟柄幾乎平行，算出來的掌心會翻轉：改成固定朝內（z = 身體的右邊）
    if (raise) z.normalize().lerp(new THREE.Vector3(Math.cos(this.body.yaw), 0, -Math.sin(this.body.yaw)), raise)
    z.addScaledVector(axis, -z.dot(axis))
    if (z.lengthSq() < 1e-6) z.copy(shoulder).sub(at).addScaledVector(axis, -shoulder.clone().sub(at).dot(axis))
    z.normalize()
    const normal = z.clone().negate()
    const r = grip.r * object.scale.x
    const palm = at.clone().addScaledVector(normal, -(r + PALM.half * k))
    const y = new THREE.Vector3().crossVectors(z, axis).multiplyScalar(s)
    // 前臂不跟柄垂直（往上斜）：手繞掌心的法線轉一點，柄斜斜穿過拳頭（最多 0.45 rad），剩下的才是手腕往側邊彎
    const along = reach.clone().negate().addScaledVector(z, reach.dot(z)).normalize() // 往肩膀（壓到手掌平面上）
    const tilt = new THREE.Quaternion().setFromUnitVectors(y, along)
    const angle = 2 * Math.acos(Math.min(1, Math.abs(tilt.w)))
    if (angle > 1e-4) tilt.slerp(new THREE.Quaternion(), 1 - Math.min(0.7, 0.45 / angle))
    const x = axis.clone().multiplyScalar(s).applyQuaternion(tilt)
    y.applyQuaternion(tilt)
    const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
    const wrist = palm.clone().addScaledVector(y, PALM.grip * k)
    const pole = new THREE.Vector3(Math.cos(this.body.yaw) * s, -1.4, -Math.sin(this.body.yaw) * s) // 手肘朝外、朝下
    if (this.isFirst) this._reach(side, wrist)
    solveArm(joints, side, wrist, pole, weight)
    setWorldQuaternion(hand, turn, weight)
    // 手指：換成手的座標，每一節都貼著東西的表面繞
    const toHand = new THREE.Matrix4().compose(wrist, turn, new THREE.Vector3(k, k, k)).invert()
    const local = at.clone().applyMatrix4(toHand)
    const along3 = axis.clone().transformDirection(toHand)
    const size = object.scale.x / k // 物件 1 公尺 = 手的座標多長
    fingers.rotation.x *= 1 - weight
    wrapDigits(hand, thumb, { center: local, axis: along3, radiusAt: t => (grip.radiusAt?.(t / size) ?? grip.r) * size, s, weight })
  }

  /** 空手施法（castHand.js 的時間軸）：右手舉高、張開手掌朝前；光移到手掌上 */
  _castArm() {
    const { castHand, joints } = this
    const { lift } = castHand
    if (lift < 0.01) return
    const player = this.body
    const k = this.model.scale.x
    const frame = this.isFirst ? this.camera.quaternion : new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, player.yaw)
    const axis = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(frame)
    const palm = this.isFirst ? axis(...CAST_AT).add(this.camera.position) : joints.rightArm.getWorldPosition(new THREE.Vector3()).add(axis(0.06, 0.38, -0.3))
    const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(axis(-1, 0, 0), axis(0, -1, 0), axis(0, 0, 1))) // 手指朝上、掌心朝前、拇指朝內
    const wrist = palm.clone().addScaledVector(axis(0, -1, 0), PALM.center * k)
    if (this.isFirst) this._reach('right', wrist)
    solveArm(joints, 'right', wrist, axis(1, -1.2, 0), lift)
    setWorldQuaternion(joints.rightHand, turn, lift)
    joints.rightFingers.rotation.x = THREE.MathUtils.lerp(joints.rightFingers.rotation.x, 0.12, lift)
    joints.rightHand.updateMatrixWorld(true)
    if (castHand.glow.visible) castHand.glow.position.copy(palm).addScaledVector(axis(0, 0, -1), 0.04)
  }

  /** 剛丟出去：右手從肩膀上面往前、往下甩，再收回來 */
  _followArm() {
    const t = this.itemManager.follow
    if (t === null) return
    const { joints } = this
    const k = this.model.scale.x
    const frame = this.isFirst ? this.camera.quaternion : new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, this.body.yaw)
    const axis = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(frame)
    const swing = 1 - (1 - Math.min(1, t / 0.6)) ** 2 // 前 6 成甩出去，後面收回來
    const weight = 1 - THREE.MathUtils.smoothstep(t, 0.6, 1)
    const at = [0.34, 0.14, -0.42].map((v, n) => THREE.MathUtils.lerp(v, [0.12, -0.2, -0.62][n], swing))
    const palm = this.isFirst ? axis(...at).add(this.camera.position) : joints.rightArm.getWorldPosition(new THREE.Vector3()).add(axis(at[0] - 0.26, at[1] + 0.22, at[2] + 0.1))
    const bend = THREE.MathUtils.lerp(1.2, -0.35, swing) // 手指：朝上 → 朝前下方；掌心朝前 → 朝下
    const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(axis(-1, 0, 0), axis(0, -Math.sin(bend), Math.cos(bend)), axis(0, Math.cos(bend), Math.sin(bend))))
    const wrist = palm.clone().addScaledVector(axis(0, -Math.sin(bend), Math.cos(bend)), PALM.center * k)
    if (this.isFirst) this._reach('right', wrist)
    solveArm(joints, 'right', wrist, axis(1, -1.4, 0), weight)
    setWorldQuaternion(joints.rightHand, turn, weight)
    joints.rightFingers.rotation.x = THREE.MathUtils.lerp(joints.rightFingers.rotation.x, 0.3, weight)
  }

  /** 鏡頭：眼睛往後上方、往右一點（肩膀後面）；碰到牆就拉近；看向準心（眼睛正前方）碰到的地方，瞄準不會偏 */
  _updateView(delta) {
    const { camera, view } = this
    const eye = camera.position
    const q = camera.quaternion
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q)
    const want = eye.clone().addScaledVector(forward, -VIEW.back).addScaledVector(right, VIEW.side)
    want.y += VIEW.up
    const dir = want.clone().sub(eye)
    const length = dir.length()
    dir.normalize()
    const room = this.rayDistance ? this.rayDistance(eye, dir, length + VIEW.margin) : length + VIEW.margin
    // 鏡頭臂：碰到牆馬上縮（不穿牆），離開牆慢慢伸回去（不會一跳一跳）
    const boom = Math.max(0.2, Math.min(length, room - VIEW.margin))
    this.boom = this.boom === undefined || boom < this.boom ? boom : THREE.MathUtils.damp(this.boom, boom, 6, delta)
    view.position.copy(eye).addScaledVector(dir, this.boom)
    // 看的距離平順地變：準心從遠處掃到近牆時，距離會一下子從 30 掉到 2，鏡頭在肩膀旁邊，轉角就會猛跳
    const aim = Math.max(this.rayDistance ? this.rayDistance(eye, forward, 30) : 30, 2)
    this.aim = this.aim === undefined ? aim : THREE.MathUtils.damp(this.aim, aim, 8, delta)
    const look = eye.clone().addScaledVector(forward, this.aim)
    view.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(view.position, look, THREE.Object3D.DEFAULT_UP))
  }
}

/** 出拳伸出去多少：0 ~ 1 */
function punchOf(swing) {
  if (!swing) return 0
  const t = swing.time / swing.length
  return t < FIST.out ? Math.sin((t / FIST.out) * (Math.PI / 2)) : 1 - THREE.MathUtils.smoothstep(t, FIST.back, 1)
}

/** 正在讀的書（magicBook.js 的 setBook） */
const isOpenBook = item => item.object.userData.state === 'read'

/** 腿彎起來：腳踝在髖下面 height、前面 foot 公尺時，大腿往前抬（負的）與膝蓋彎幾弧度 */
function bendLeg(height, foot) {
  const { thigh: a, shin: b } = BODY
  const far = Math.min(Math.hypot(height, foot), a + b)
  const knee = Math.PI - Math.acos(THREE.MathUtils.clamp((a * a + b * b - far * far) / (2 * a * b), -1, 1))
  const lift = Math.acos(THREE.MathUtils.clamp((a * a + far * far - b * b) / (2 * a * far), -1, 1))
  return { thigh: -(lift + Math.atan2(foot, height)), knee }
}

/** 手指有多少照握東西的角度（0 = 放鬆，跟著 xFingers、xThumb） */
function setDigits(hand, weight) {
  const { fingers, thumb } = hand.userData.digits
  fingers.forEach(({ bends }) => bends.forEach(bend => (bend.gripWeight = weight)))
  thumb.tip.gripWeight = weight
}

/** 右手握拳：四指每一節彎到底，拇指橫過來壓在手指前面（手的座標：x = 拇指那一側、-y = 指尖、-z = 掌心） */
function clenchDigits(hand, thumb, weight) {
  const { fingers, thumb: { tip } } = hand.userData.digits
  setDigits(hand, weight)
  fingers.forEach(({ bends }) => bends.forEach((bend, n) => (bend.grip = [1.55, 1.85, 1.3][n])))
  tip.grip = 0.75
  const y = new THREE.Vector3(0.2, 0.62, 0.76).normalize() // 指尖的反方向
  const x = new THREE.Vector3().crossVectors(y, new THREE.Vector3(0.75, 0.3, -0.6)).normalize() // 指甲朝外（拇指那一側、前面）
  const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)))
  thumb.quaternion.slerp(turn, weight)
}

/**
 * 四指與拇指貼著一根柄繞（手的座標：x = 手掌的寬、-y = 指尖、-z = 掌心）：柄的中心線通過 center、方向 axis，radiusAt(離 center 多遠) = 半徑
 * 在每根手指自己的那一片（x 固定）裡，柄是一個圓；每一節都沿著「從關節到圓的切線」走，所以剛好貼著、不會插進去
 * - 四指從外側（指尖那邊）繞過去；拇指從靠手腕（靠身體）那一側繞，指腹貼著柄、指甲朝身體
 */
function wrapDigits(hand, thumb, { center, axis, radiusAt, s, weight }) {
  const { fingers, thumb: thumbPart } = hand.userData.digits
  setDigits(hand, weight)
  const lean = Math.max(0.5, Math.abs(axis.x))
  const circleAt = x => {
    const t = THREE.MathUtils.clamp((x - center.x) / (Math.sign(axis.x || 1) * lean), -0.1, 0.1)
    return { y: center.y + axis.y * t, z: center.z + axis.z * t, r: radiusAt(t) / Math.sqrt(lean) } // 柄斜斜穿過去：切面是橢圓，稍微放大
  }
  // 角度 θ 的方向 = (y: -cos θ, z: -sin θ)：0 = 往指尖、90° = 往掌心
  const tangent = (y, z, circle, radius, side) => {
    const [dy, dz] = [circle.y - y, circle.z - z]
    let toward = Math.atan2(-dz, -dy)
    if (side > 0 && toward < -1) toward += Math.PI * 2 // 繞超過半圈（細的握把）
    return toward - side * Math.asin(Math.min(1, (circle.r + radius) / Math.max(1e-6, Math.hypot(dy, dz))))
  }
  fingers.forEach(({ at, lengths, radius, bends }) => {
    const circle = circleAt(at.x)
    let [y, z, last] = [at.y, at.z, 0]
    bends.forEach((bend, n) => {
      const angle = THREE.MathUtils.clamp(tangent(y, z, circle, radius, 1), last + (n ? 0.05 : -0.35), Math.min(last + 1.65, 3.9))
      bend.grip = angle - last
      y -= Math.cos(angle) * lengths[n]
      z -= Math.sin(angle) * lengths[n]
      last = angle
    })
  })
  const { at, lengths, radius, tip } = thumbPart
  const circle = circleAt(at.x)
  const angle = Math.min(tangent(at.y, at.z, circle, radius, -1), 2.2)
  const next = tangent(at.y - Math.cos(angle) * lengths[0], at.z - Math.sin(angle) * lengths[0], circle, radius, -1)
  tip.grip = THREE.MathUtils.clamp(angle - next, 0.1, 1.1)
  // 拇指的方向（往拇指那一側斜一點）、指甲的方向（離開柄）
  const y = new THREE.Vector3(s * Math.sin(THUMB_LEAN), -Math.cos(angle) * Math.cos(THUMB_LEAN), -Math.sin(angle) * Math.cos(THUMB_LEAN)).negate()
  const z = new THREE.Vector3(0, Math.sin(angle), -Math.cos(angle))
  const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z))
  thumb.quaternion.slerp(turn, weight)
}

/** 關節在世界座標多轉 q，再寫回 local */
function rotateWorld(joint, q) {
  const world = joint.getWorldQuaternion(new THREE.Quaternion())
  const parent = joint.parent.getWorldQuaternion(new THREE.Quaternion())
  joint.quaternion.copy(parent.invert().multiply(q.clone().multiply(world)))
  joint.updateMatrixWorld(true)
}

/** 關節在世界座標的方向設成 q（weight < 1 = 從目前的方向轉一部分過去） */
function setWorldQuaternion(joint, q, weight = 1) {
  const world = joint.getWorldQuaternion(new THREE.Quaternion())
  const target = world.clone().slerp(q, weight)
  const parent = joint.parent.getWorldQuaternion(new THREE.Quaternion())
  joint.quaternion.copy(parent.invert().multiply(target))
  joint.updateMatrixWorld(true)
}

/** 關節轉向：讓 joint → end 的方向變成 joint → target（世界座標）；weight < 1 只轉一部分 */
function aimJoint(joint, end, target, weight) {
  const from = joint.getWorldPosition(new THREE.Vector3())
  const q = new THREE.Quaternion().setFromUnitVectors(end.clone().sub(from).normalize(), target.clone().sub(from).normalize())
  if (weight < 1) q.slerp(new THREE.Quaternion(), 1 - weight)
  rotateWorld(joint, q)
}

/**
 * 兩節手臂 IK：手腕到 target，手肘往 pole 的方向彎（世界座標）
 * 先算手肘該在哪（三角形），上臂轉向手肘，前臂再轉向目標
 */
function solveArm(joints, side, target, pole, weight) {
  const arm = joints[`${side}Arm`]
  const fore = joints[`${side}Fore`]
  const hand = joints[`${side}Hand`]
  const a = arm.getWorldPosition(new THREE.Vector3())
  const scale = arm.getWorldScale(new THREE.Vector3()).x
  const [lab, lbc] = [BODY.upperArm * scale, BODY.forearm * scale]
  const toTarget = target.clone().sub(a)
  const d = THREE.MathUtils.clamp(toTarget.length(), Math.abs(lab - lbc) + 0.01, (lab + lbc) * 0.999)
  const dir = toTarget.normalize()
  const cosA = (lab * lab + d * d - lbc * lbc) / (2 * lab * d)
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA))
  const perp = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize()
  const elbow = a.clone().addScaledVector(dir, lab * cosA).addScaledVector(perp, lab * sinA)
  const wrist = a.clone().addScaledVector(dir, d)
  aimJoint(arm, fore.getWorldPosition(new THREE.Vector3()), elbow, weight)
  aimJoint(fore, hand.getWorldPosition(new THREE.Vector3()), wrist, weight)
}
