import * as THREE from 'three'
import { createExplorer, BODY } from './explorer.js'

/**
 * 主角的身體（第三人稱用；V 切換）：程式做的探險修士（explorer.js），動作也全部用程式算
 * - 走、跑、倒退、蹲走：步伐的相位跟著實際走的距離（腳不會在地上滑），跑步時步子大、身體往前傾、手肘彎起來
 * - 跳：腿縮起來、手張開；待機：呼吸、手微微晃
 * - 往旁邊走：下半身轉向走的方向（最多 60°），上半身轉回來看前面；抬頭低頭時胸口、頭跟著
 * - 右手：握住手上物件的握點（GRIP：火把柄、瓶身、劍柄、書的邊）：手掌貼在握點外面、手掌的寬沿著柄、手指依粗細包住，不會插進物件裡；兩節手臂 IK
 * - 左手：彈指時舉到胸前（snapHand 的時間軸），拇指、中指捏著再彈開；火星在拇指尖
 * - 長袍前後兩片跟著腿擺
 * - 鏡頭：只在畫面算圖時拉到肩膀後上方（view），遊戲邏輯（準心、互動、燈光、聽聲音）都還是用眼睛的位置，所以瞄準跟第一人稱一樣
 * - 第一人稱也畫身體（isFirstBody，設定「第一人稱看得到身體」；做法同 THREE-SF6）：整個身體照畫、只有頭縮掉，
 *   身體擺在「頭在鏡頭後面 FIRST.forward、下面 FIRST.up」的地方（身體依眼睛高度等比放大），低頭看得到胸口、手、腳；
 *   手上的物件照原本第一人稱的拿法（縮小放在鏡頭前），右手伸過去握住（搆不到時肩膀往前送）；彈指用鏡頭前那隻手，左手臂接到它的手腕
 */
const VIEW = { back: 2.4, up: 0.3, side: 0.55, margin: 0.25 } // 鏡頭在眼睛後面多遠、高多少、往右多少；碰到牆時離牆多少
// 手上物件的位置：右肩往前下方 base（鏡頭座標：x 右、y 上、-z 前）；第一人稱拿法的變化（揮、丟、喝）放大 scale 倍加上去
const HOLD = { base: [0.04, -0.27, -0.33], scale: 1.5 }
const CROUCH = 0.32 // 蹲下時髖關節低多少
const FIRST = { forward: 0.17, down: 0.36, up: 0.11, shrug: 0.3 } // 第一人稱：鏡頭在頭（關節）前面多遠（平視、低頭 = 脖子往前探，越過胸口看得到腳）、上面多高（身體縮放前）；肩膀最多往前送多遠
/**
 * 每種物件的握點（物件自己的座標）：at = 柄的中心、axis = 柄的方向（拇指那一側朝 +axis）、r = 柄的半徑；
 * normal = 掌心固定朝哪（物件座標，指向柄；沒有 = 掌心朝身體內側、前臂順著手掌，像握拳直握火把，手腕不會折）
 */
const BOTTLE_GRIP = { at: [0, -0.03, 0], axis: [0, 1, 0], r: 0.062 } // 手在瓶子外側、手指繞到前面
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
}
const DEFAULT_GRIP = { at: [0, 0, 0], axis: [0, 1, 0], r: 0.04 }
const PALM = { half: 0.015, center: 0.045, grip: 0.08 } // 手掌一半的厚度、手掌中心離手腕多遠、握東西時柄貼在掌心哪裡（靠近指根，手指才包得住）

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
    this.isFirstBody = true // 第一人稱也畫身體（設定）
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

  /** 第一人稱看到自己的身體（沒有第三人稱、沒有自由視角） */
  get isFirst() {
    return this.isFirstBody && !this.isShown && !this.player.isNoclip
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
    const isFirst = this.isFirst
    this.model.visible = this.isShown || isFirst
    this.joints.head.scale.setScalar(isFirst ? 1e-3 : 1) // 第一人稱：頭縮掉（鏡頭在頭前面）
    // 第一人稱是沿著前臂往前看：袖口收窄、捲短一點，才不會把手擋住
    ;['left', 'right'].forEach(side => this.joints[`${side}Sleeve`].scale.set(isFirst ? 0.72 : 1, isFirst ? 0.8 : 1, isFirst ? 0.72 : 1))
    this.model.scale.setScalar(isFirst ? this.player.eyeHeight / this._restEye() : 1)
    if (!this.model.visible) return
    this.time += delta
    this._pose(delta)
    this.model.updateMatrixWorld(true)
    if (isFirst) this._placeFirst()
    this._rightArm(delta)
    this._leftArm()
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

  /** 第一人稱：手腕搆不到 wrist（鏡頭前的物件、彈指的手）時，肩膀往前送（最多 FIRST.shrug） */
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
      j[`${name}Arm`].position.x = s * 0.2 // 肩膀（第一人稱可能往前送過，見 _reach）
      j[`${name}Arm`].position.z = -0.01
      j[`${name}Arm`].position.y = 0.15
      j[`${name}Hand`].rotation.set(0, s * Math.PI / 2, 0) // 掌心朝身體
      j[`${name}Hand`].scale.setScalar(1)
      j[`${name}Fingers`].rotation.set(0.25 + run * 0.9, 0, 0)
      j[`${name}Thumb`].rotation.set(0.3 + run * 0.5, 0, -s * 0.5)
    })

  }

  /**
   * 右手：握住手上物件的握點；沒拿東西就照走路的擺手
   * 掌心朝柄（從肩膀那一側，或 GRIP.normal）、手掌貼在柄外面（r + 手掌半厚）、手掌的寬沿著柄（拇指朝 +axis）；柄橫在掌心靠指根（離手腕 PALM.grip）
   */
  _rightArm(delta) {
    const held = this.itemManager.held
    const { joints } = this
    this.rightWeight = THREE.MathUtils.damp(this.rightWeight, held ? 1 : 0, 10, delta)
    if (this.rightWeight < 0.01 || !held) return
    const grip = GRIP[held.type] ?? DEFAULT_GRIP
    const { object } = held
    object.updateMatrixWorld()
    // 第一人稱的物件縮小放近：手也跟著縮一點（不然手比瓶子大很多），縮放前的手 = k
    const k = this.model.scale.x * (this.isFirst ? THREE.MathUtils.lerp(1, object.scale.x, 0.6) : 1)
    joints.rightHand.scale.setScalar(k / this.model.scale.x)
    const q = object.getWorldQuaternion(new THREE.Quaternion())
    const at = new THREE.Vector3(...grip.at).applyMatrix4(object.matrixWorld)
    const axis = new THREE.Vector3(...grip.axis).applyQuaternion(q).normalize()
    const shoulder = joints.rightArm.getWorldPosition(new THREE.Vector3())
    const reach = at.clone().sub(shoulder).normalize() // 前臂大概的方向（肩膀 → 握點）
    // 手的方向：x = 柄的方向（右手拇指在 +x）、-z = 掌心、y = 往手腕
    // 沒指定掌心：z = reach × axis → 掌心朝身體內側、手掌的 y 順著前臂（手腕不折）
    const z = grip.normal ? new THREE.Vector3(...grip.normal).applyQuaternion(q).negate() : new THREE.Vector3().crossVectors(reach, axis)
    z.addScaledVector(axis, -z.dot(axis))
    if (z.lengthSq() < 1e-6) z.copy(shoulder).sub(at).addScaledVector(axis, -shoulder.clone().sub(at).dot(axis))
    z.normalize()
    const normal = z.clone().negate()
    const r = grip.r * object.scale.x
    const palm = at.clone().addScaledVector(normal, -(r + PALM.half * k))
    const y = new THREE.Vector3().crossVectors(z, axis)
    // 前臂不跟柄垂直（往上斜）：手繞掌心的法線轉一點，柄斜斜穿過拳頭（最多 0.45 rad），剩下的才是手腕往側邊彎
    const along = reach.clone().negate().addScaledVector(z, reach.dot(z)).normalize() // 往肩膀（壓到手掌平面上）
    const tilt = new THREE.Quaternion().setFromUnitVectors(y, along)
    const angle = 2 * Math.acos(Math.min(1, Math.abs(tilt.w)))
    if (angle > 1e-4) tilt.slerp(new THREE.Quaternion(), 1 - Math.min(0.7, 0.45 / angle))
    const x = axis.clone().applyQuaternion(tilt)
    y.applyQuaternion(tilt)
    const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
    const wrist = palm.clone().addScaledVector(y, PALM.grip * k)
    const pole = new THREE.Vector3(Math.cos(this.body.yaw), -1.4, -Math.sin(this.body.yaw)) // 手肘朝外、朝下
    if (this.isFirst) this._reach('right', wrist)
    solveArm(joints, 'right', wrist, pole, this.rightWeight)
    setWorldQuaternion(joints.rightHand, turn, this.rightWeight)
    const curl = THREE.MathUtils.clamp(0.036 / (r / k + 0.012), 0.45, 1.5) // 柄越細彎越多（三節手指沿著柄繞，見 explorer.js 的手；數值是算出來貼合的）
    joints.rightFingers.rotation.x = THREE.MathUtils.lerp(joints.rightFingers.rotation.x, curl, this.rightWeight)
    joints.rightThumb.rotation.set(THREE.MathUtils.lerp(0.3, curl * 0.7, this.rightWeight), 0, THREE.MathUtils.lerp(0.5, 0.2, this.rightWeight))
  }

  /** 左手：彈指（snapHand 的時間軸）；火星移到左手拇指尖 */
  _leftArm() {
    const { snapHand, joints } = this
    const player = this.body
    joints.leftHand.scale.setScalar(1)
    if (this.isFirst) {
      // 第一人稱：彈指的手照舊（鏡頭前），左手臂接到它的手腕，身體的左手藏起來
      const hand = snapHand.hand.group
      if (!hand.visible) return
      hand.updateMatrixWorld()
      const wrist = hand.localToWorld(new THREE.Vector3(0, -0.05, 0))
      const out = new THREE.Vector3(-Math.cos(player.yaw), -1.2, Math.sin(player.yaw))
      this._reach('left', wrist)
      solveArm(joints, 'left', wrist, out, 1)
      joints.leftHand.scale.setScalar(1e-3)
      return
    }
    snapHand.hand.group.visible = false // 第三人稱：鏡頭前那隻彈指的手不畫，用身體的左手
    const t = snapHand.time
    const ease = x => THREE.MathUtils.smoothstep(x, 0, 1)
    const lift = t < 0 ? 0 : t < 0.2 ? ease(t / 0.2) : t < 0.62 ? 1 : 1 - ease((t - 0.62) / 0.28)
    if (lift < 0.01) return
    const k = this.model.scale.x
    const frame = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, player.yaw) // 面向（不管抬頭低頭）
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(frame)
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(frame)
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(frame)
    const shoulder = joints.leftArm.getWorldPosition(new THREE.Vector3())
    const palm = shoulder.clone().addScaledVector(forward, 0.3).addScaledVector(right, 0.1).setY(shoulder.y + 0.1) // 舉到胸前、偏中間
    // 手指朝上（稍微往前）、掌心朝右（稍微朝自己），拇指在靠自己那一側
    const fingerDir = up.clone().addScaledVector(forward, 0.35).normalize()
    const z = right.clone().multiplyScalar(-0.8).addScaledVector(forward, -0.35)
    const y = fingerDir.clone().negate()
    z.addScaledVector(y, -z.dot(y)).normalize()
    const x = new THREE.Vector3().crossVectors(y, z)
    const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
    const wrist = palm.clone().addScaledVector(y, PALM.center * k)
    solveArm(joints, 'left', wrist, right.clone().negate().addScaledVector(up, -1.2), lift)
    setWorldQuaternion(joints.leftHand, turn, lift)
    const isSnapped = t >= 0.32
    joints.leftFingers.rotation.x = (isSnapped ? 1.2 : 0.6) * lift + joints.leftFingers.rotation.x * (1 - lift) // 捏著 → 彈下去
    joints.leftThumb.rotation.set((isSnapped ? 0.35 : 0.85) * lift, 0, (isSnapped ? 0.1 : 0.35) * lift - 0.5 * (1 - lift))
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
