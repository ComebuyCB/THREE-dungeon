import * as THREE from 'three'
import { createExplorer, BODY } from './explorer.js'

/**
 * 主角的身體（第三人稱用；V 切換）：程式做的探險修士（explorer.js），動作也全部用程式算
 * - 走、跑、倒退、蹲走：步伐的相位跟著實際走的距離（腳不會在地上滑），跑步時步子大、身體往前傾、手肘彎起來
 * - 跳：腿縮起來、手張開；待機：呼吸、手微微晃
 * - 往旁邊走：下半身轉向走的方向（最多 60°），上半身轉回來看前面；抬頭低頭時胸口、頭跟著
 * - 右手：伸到手上物件的位置（itemManager 用第一人稱的拿法算出來，換到右肩前面，見 holdPose），兩節手臂 IK、手指握起來
 * - 左手：彈指時舉到胸前（snapHand 的時間軸），拇指、手指捏著再彈開；火星在拇指尖
 * - 長袍前後兩片跟著腿擺
 * - 鏡頭：只在畫面算圖時拉到肩膀後上方（view），遊戲邏輯（準心、互動、燈光、聽聲音）都還是用眼睛的位置，所以瞄準跟第一人稱一樣
 */
const VIEW = { back: 2.4, up: 0.3, side: 0.55, margin: 0.25 } // 鏡頭在眼睛後面多遠、高多少、往右多少；碰到牆時離牆多少
// 手上物件的位置：右肩往前下方 base（鏡頭座標：x 右、y 上、-z 前）；第一人稱拿法的變化（揮、丟、喝）放大 scale 倍加上去
const HOLD = { base: [0.04, -0.27, -0.33], scale: 1.5 }
const CROUCH = 0.32 // 蹲下時髖關節低多少

export class Avatar {
  constructor(options) {
    const def = {
      scene: null,
      camera: null,
      player: null, // FirstPersonController：position、velocity、yaw、pitch、isAirborne、isCrouch、walkSpeed、runSpeed
      itemManager: null, // 手上的物件（held）
      snapHand: null, // 彈指的時間軸（time）、火星（spark）、第一人稱的手（hand）
      applyLight: null, // (materials) → 接上火把的燈光
      rayDistance: null, // (from, direction, max) → 碰到牆的距離（鏡頭不穿牆）
    }
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })
    Object.assign(this, def)

    const { root, joints, materials } = createExplorer()
    this.applyLight?.(materials)
    this.model = root
    this.joints = joints
    this.model.visible = false
    this.scene.add(root)

    this.isOn = false // 第三人稱
    this.view = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
    this.phase = 0 // 步伐（弧度）：左腳往前 = sin > 0
    this.time = 0
    this.move = 0 // 0 = 站著、1 = 走著（平順地換過去）
    this.run = 0 // 0 = 走、1 = 跑
    this.crouch = 0
    this.air = 0 // 在空中
    this.bodyYaw = 0
    this.rightWeight = 0
    this._v = new THREE.Vector3()
    this._w = new THREE.Vector3()
    this._q = new THREE.Quaternion()
    this._e = new THREE.Euler(0, 0, 0, 'YXZ')
  }

  // public

  /**
   * 第三人稱時，手上物件的位置：offset、euler 是第一人稱（鏡頭座標）的拿法（含揮、丟、喝的動作），hold = 這種物件平常的拿法
   * 換成：右肩 + 往前下方 base + (offset - hold) 放大；轉向只帶一半的抬頭低頭（不然低頭時手會伸到腳邊）
   */
  holdPose(offset, euler, position, quaternion, hold) {
    const player = this.body
    this._e.set(player.pitch * 0.6, player.yaw, 0)
    this._q.setFromEuler(this._e)
    const shoulder = this.joints.rightArm.getWorldPosition(this._w)
    position.set(...hold).multiplyScalar(-1).add(offset).multiplyScalar(HOLD.scale).add(this._v.set(...HOLD.base)).applyQuaternion(this._q).add(shoulder)
    quaternion.setFromEuler(euler).premultiply(this._q)
  }

  /** 畫得到人物：第三人稱，或自由視角（P）時留在原地給自己看 */
  get isShown() {
    return this.isOn || !!this.frozen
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
    this.model.visible = this.isShown
    if (!this.isShown) return
    this.time += delta
    this._pose(delta)
    this.model.updateMatrixWorld(true)
    this._rightArm(delta)
    this._leftArm()
  }

  /** 第三人稱的鏡頭位置（view）：main.js 在決定畫哪些圖塊之前先算（要從鏡頭的位置剔除，不是眼睛） */
  updateView(delta) {
    if (this.isOn && !this.frozen) this._updateView(delta)
  }

  // internal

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
    this.crouch = damp(this.crouch, player.isCrouch ? 1 : 0, 10, delta)
    this.air = damp(this.air, player.isAirborne ? 1 : 0, 12, delta)
    // 步伐跟著腳步聲（firstPersonController.js 的 bobPhase：每個週期一步，依各姿勢的「每秒步數」）；動畫一個循環 = 左右各一步
    const steps = player.bobPhase ?? 0
    this.phase += ((isBack ? -1 : 1) * (steps - (this._steps ?? steps))) / 2
    this._steps = steps
    const { move, run, crouch, air } = this
    const p = this.phase

    // 位置、面向：下半身轉向走的方向
    const turn = !isBack && speed > 0.25 ? THREE.MathUtils.clamp(Math.atan2(-side, Math.max(along, 0.2)), -1.05, 1.05) : 0
    this.bodyYaw = damp(this.bodyYaw, turn, 8, delta)
    this.model.position.copy(player.position)
    this.model.rotation.y = player.yaw + Math.PI + this.bodyYaw // 模型面向 +z、玩家 yaw 0 = 看 -z

    // 髖：上下起伏、左右扭；蹲下
    const amp = THREE.MathUtils.lerp(0.42, 0.78, run) * (1 - crouch * 0.4) * move
    const bob = move * (0.018 + run * 0.035) * (1 - Math.cos(p * 2)) * 0.5
    j.hips.position.y = BODY.hips - bob - crouch * CROUCH + air * 0.05
    j.hips.rotation.set(0, Math.sin(p) * 0.1 * move, Math.sin(p) * 0.035 * move)

    // 腿：大腿前後擺；往前擺的那一段膝蓋彎起來；腳掌大致保持平
    const crouchThigh = -1.05 * crouch
    const crouchKnee = 1.55 * crouch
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
    j.robeFront.rotation.x = Math.min(0, Math.min(...legs) * 0.55)
    j.robeBack.rotation.x = Math.max(0, Math.max(...legs) * 0.55)

    // 上半身：跑步往前傾、蹲下彎腰、呼吸；上半身轉回來看前面；抬頭低頭
    const breathe = Math.sin(this.time * 1.7) * 0.012 * (1 - move)
    j.spine.rotation.set(run * 0.22 * move + crouch * 0.35 + breathe, -this.bodyYaw * 0.45 - Math.sin(p) * 0.08 * move, 0)
    j.chest.rotation.set(-player.pitch * 0.22 + breathe, -this.bodyYaw * 0.35 - Math.sin(p) * 0.06 * move, 0)
    j.neck.rotation.set(-player.pitch * 0.25 - run * 0.1 * move, -this.bodyYaw * 0.2, 0)
    j.head.rotation.set(-player.pitch * 0.35 - crouch * 0.2, 0, 0)

    // 手：跟腳反方向擺；跑步手肘彎；在空中張開
    ;[['left', 1, 0], ['right', -1, Math.PI]].forEach(([name, s, offset]) => {
      const swing = Math.sin(p + offset)
      j[`${name}Arm`].rotation.set(swing * amp * 0.75 - air * 0.5 + Math.sin(this.time * 1.3 + offset) * 0.02 * (1 - move), 0, s * (0.08 + air * 0.35 + run * 0.05))
      j[`${name}Fore`].rotation.set(-(0.12 + move * 0.18 + run * 1.05 * move + air * 0.5), 0, 0)
      j[`${name}Hand`].rotation.set(0, 0, 0)
      j[`${name}Fingers`].rotation.set(0.25 + run * 0.9, 0, 0)
    })

  }

  /** 右手：伸到手上物件的位置、握起來；沒拿東西就照走路的擺手 */
  _rightArm(delta) {
    const held = this.itemManager.held
    this.rightWeight = THREE.MathUtils.damp(this.rightWeight, held ? 1 : 0, 10, delta)
    if (this.rightWeight < 0.01 || !held) return
    const target = held.object.position
    const shoulder = this.joints.rightArm.getWorldPosition(new THREE.Vector3())
    const wrist = target.clone().addScaledVector(target.clone().sub(shoulder).normalize(), -0.06) // 手腕在手掌（物件）後面一點
    const pole = new THREE.Vector3(Math.cos(this.body.yaw), -1.4, -Math.sin(this.body.yaw)) // 手肘朝外、朝下
    solveArm(this.joints, 'right', wrist, pole, this.rightWeight)
    this.joints.rightFingers.rotation.x = THREE.MathUtils.lerp(this.joints.rightFingers.rotation.x, 1.5, this.rightWeight) // 握住
  }

  /** 左手：彈指（snapHand 的時間軸）；火星移到左手拇指尖 */
  _leftArm() {
    const { snapHand, joints } = this
    const player = this.body
    snapHand.hand.group.visible = false // 第一人稱的左手：第三人稱不畫
    const t = snapHand.time
    const ease = x => THREE.MathUtils.smoothstep(x, 0, 1)
    const lift = t < 0 ? 0 : t < 0.2 ? ease(t / 0.2) : t < 0.62 ? 1 : 1 - ease((t - 0.62) / 0.28)
    if (lift < 0.01) return
    const forward = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw))
    const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw))
    const shoulder = joints.leftArm.getWorldPosition(new THREE.Vector3())
    const target = shoulder.addScaledVector(forward, 0.3).addScaledVector(right, 0.1).setY(shoulder.y + 0.02) // 舉到胸前、偏中間
    solveArm(joints, 'left', target, right.clone().negate().setY(-1.2), lift)
    const isSnapped = t >= 0.32
    joints.leftHand.rotation.x = -0.9 * lift // 手掌立起來
    joints.leftFingers.rotation.x = (isSnapped ? 1.7 : 0.7) * lift // 捏著 → 彈下去
    joints.leftThumb.rotation.x = -0.5 - (isSnapped ? 0.2 : 0.6) * lift
    joints.leftHand.updateMatrixWorld(true)
    if (snapHand.spark.visible) joints.leftThumb.localToWorld(snapHand.spark.position.set(0, -0.05, 0))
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

/** 關節在世界座標多轉 q，再寫回 local */
function rotateWorld(joint, q) {
  const world = joint.getWorldQuaternion(new THREE.Quaternion())
  const parent = joint.parent.getWorldQuaternion(new THREE.Quaternion())
  joint.quaternion.copy(parent.invert().multiply(q.clone().multiply(world)))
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
  const [lab, lbc] = [BODY.upperArm, BODY.forearm]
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
