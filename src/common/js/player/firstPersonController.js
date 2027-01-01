import * as THREE from 'three'
import { KNOCK_DECAY } from './vitals.js'

const HURT = { time: 0.45, amount: 0.034, nod: 0.3, beats: 2 } // 被打到：反應幾秒、鏡頭上下搖幾公尺、每搖 1 公尺點頭多少（弧度）、搖幾下

/**
 * FirstPersonController：第一人稱走路、跳躍
 * - 滑鼠鎖定（Pointer Lock）後用滑鼠看四周；WASD 移動、Shift 切換跑步（再按一次、停下來、蹲下、體力用完就變回走路）、C 切換蹲著慢走（再按一次或跑步就站起來）
 * - 跑步消耗體力（stamina），用完就只能走路；停止跑步一下子之後慢慢回復
 * - 空白鍵跳躍（按住會連續跳）：在空中腳比較高，所以跳得上平常走不上去的石頭
 * - 擺設（有 top 的圓）都要跳才上得去，頂面當成平的；走出邊緣就掉下來
 * - 碰撞只算水平面：玩家是半徑 radius 的圓，跟方框（牆）、圓（擺設）推開
 * - 石頭（有 dome 的圓）頂端比腳高不到 stepHeight 就不擋，直接走上去；太高的才會被擋住
 * - 活的東西（getBodies：史萊姆）會擋路，走過去會慢慢把牠推開；倒地（setDown）= 只能很慢地爬，不能跑、跳、站起來
 * - 被打到（hit）：往攻擊的反方向退一小段（撞到牆就停住）、鏡頭上下搖兩下
 * - 走路時鏡頭微微上下晃、左右擺（重心在兩腳之間移動），往哪邊擺就稍微往哪邊歪
 */
export class FirstPersonController {
  constructor(options) {
    const def = {
      camera: null, // THREE.PerspectiveCamera
      domElement: null, // 點了要鎖定滑鼠的元素（renderer 的 canvas）
      getColliders: null, // (x, z) → 附近的碰撞 [{ type: 'box', minX, maxX, minZ, maxZ } | { type: 'circle', x, z, r, dome?, top? } | { type: 'rect', x, z, hw, hd, ax, az, top? }]
      getBodies: null, // () → 推得動的東西 [{ x, z, r, top, push(nx, nz, distance) → 真的推動了多遠 }]
      onLockChange: null, // (isLocked) → 滑鼠鎖定 / 解除
      onStep: null, // ({ mode }) → 踩一步，mode = 'walk' | 'run' | 'crouch' | 'crawl'（倒地爬行，往前拉一下；鏡頭晃動每個週期一次、在最低點；腳步聲用）
      onLand: null, // () → 跳起來（或掉下去）落地
      onCrouchChange: null, // (isCrouch) → 蹲下 / 站起來
      eyeHeight: 1.65, // 眼睛高度（公尺）
      radius: 0.3, // 身體半徑（公尺）
      stepHeight: 1, // 可以走上去的石頭高度（公尺，從腳底算）
      ledge: { ground: 0.25, air: 0.45 }, // 擺設的頂面比腳高多少以內上得去（公尺）：走路時、跳起來時
      slopeStep: 0.4, // 斜面（倒下的長桌）邊緣比腳高出這麼多就走不上去（公尺）
      walkSpeed: 2.2, // 走路速度（公尺 / 秒）
      runSpeed: 4.2, // 跑步速度（公尺 / 秒）
      stamina: { run: 10, delay: 0.5, recover: 0.8, rest: 1 }, // 體力：跑幾秒見底、停止跑步多久後開始回復、回復速度是消耗的幾倍（走路 recover，蹲走、靜止 rest）
      jumpKey: 'Space',
      jumpHeight: 0.9, // 跳多高（公尺，0 = 不能跳）
      gravity: 16, // 比真實的 9.8 大，跳起來才俐落（公尺 / 秒²）
      airControl: 0.35, // 在空中改變方向的能力（地上的倍率）
      headLimit: 5, // 眼睛最高到哪裡（公尺，不要穿過天花板）；有 getCeiling 就照真正的天花板
      getCeiling: null, // (x, z) → 天花板底面多高：頭頂（眼睛 + headRoom）碰到就停
      headRoom: 0.15, // 頭頂比眼睛高多少
      crouchKey: 'KeyC', // 切換蹲著慢走
      crouchEyeHeight: 1.2, // 蹲著時的眼睛高度（公尺）
      crouchSpeedScale: 0.65, // 蹲著走的速度 = 走路速度 × 這個倍率
      pushScale: 0.25, // 推著東西走的速度 = 移動速度 × 這個倍率
      downEyeHeight: 0.45, // 倒地爬行時的眼睛高度（公尺）
      downSpeedScale: 0.25, // 倒地爬行的速度 = 蹲走速度 × 這個倍率
      crawl: { rate: 0.85, surge: 0.06, nod: 0.025, roll: 0.03 }, // 爬行：每秒往前拉幾下、鏡頭前後擺多少（公尺）、點頭與左右歪多少（弧度）
      // 每秒幾步（全速時；走得比較慢、被擋住時按比例變慢）
      walkStepRate: 1.75,
      runStepRate: 3.5,
      crouchStepRate: 1.15,
      accel: 10, // 加速、減速的快慢
      sensitivity: 0.0022, // 滑鼠靈敏度（弧度 / 像素）
      spike: { min: 100, ratio: 6 }, // 滑鼠暴衝：一次移動超過 min 像素、又是最近移動量的 ratio 倍以上，先不理（見 _isMouseSpike）
      bob: { amount: 0.035, sway: 0.04, roll: 0.22 }, // 走路晃動：上下、左右幅度（公尺），每擺 1 公尺歪多少（弧度）；頻率跟著步伐
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (def[k]?.constructor === Object) {
        Object.assign(def[k], options?.[k])
      } else if (options?.[k] !== undefined) {
        def[k] = options[k]
      }
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.position = new THREE.Vector3() // 腳底位置
    this.velocity = new THREE.Vector3()
    this.yaw = 0 // 0 = 看 -z（南）；往左轉為正
    this.pitch = 0
    this.keys = new Set()
    this.isLocked = false
    this.isEnabled = false // 可以走動、看四周（選單顯示時 = false）
    this.bobPhase = 0
    this._bobWeight = 1
    this._crawlWeight = 0 // 爬行晃動的強度：動的時候 1、停下來 0
    this.energy = 1 // 剩下的體力（0 ~ 1）
    this.isExhausted = false // 體力用完：要回復到一成才能再跑
    this.isRunOn = false // Shift 切換的跑步
    this.restTime = 0 // 多久沒跑步了（秒）
    this.isFrozen = false // 只能看四周，不能動（逃生成功之後）
    this.isNoclip = false // 除錯用的自由視角：飛來飛去、穿過任何東西（setNoclip）
    this.isCrouch = false
    this.isDown = false // 倒地：只能爬行
    this.seatYaw = null // 坐在安全房的篝火旁：身體面向哪裡（camp.js 帶著走，人物的動作也用這個）；null = 沒有坐著
    this.isAirborne = false // 跳起來、還沒落地
    this.riseSpeed = 0 // 在空中往上的速度（公尺 / 秒）
    this.isJumpQueued = false // 按了跳躍，下一個畫面起跳（按很短也不會漏掉）
    this._passed = new Set() // 爬上去過的石頭、擺設：離開之前不當成牆，走下來才不會突然被彈開
    this.hurt = null // 被打到的反應 { time, x, z }：過了幾秒、往哪個方向退（人物的動作也用這個，見 flinchOf）
    this.knock = null // 正在被擊退 { x, z, speed }
    this.eye = this.eyeHeight // 目前的眼睛高度（蹲下 / 站起來時平滑過去）
    this._move = new THREE.Vector3()
    this._mouse = { recent: 0, time: 0, held: null } // 最近的滑鼠移動量（像素）、上次移動的時間、被擋下的那一次

    // 5. init
    this.init()
  }

  init() {
    this.camera.rotation.order = 'YXZ'
    this.bindEvents()
  }

  bindEvents() {
    document.addEventListener('keydown', e => {
      const tag = e.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return // 在設定面板打字
      if (!this.isEnabled) return
      this.keys.add(e.code)
      if (e.code === this.jumpKey) {
        e.preventDefault() // 不要捲動頁面、按到有焦點的按鈕
        if (!e.repeat) this.isJumpQueued = true
      }
      if (e.code === this.crouchKey && !e.repeat && !this.isNoclip && !this.isDown) {
        this.setCrouch(!this.isCrouch)
        if (this.isCrouch) this.isRunOn = false // 蹲下就不跑
      }
      if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && !e.repeat && !this.isNoclip) this.isRunOn = !this.isRunOn // 跑步：按一下切換
    })
    document.addEventListener('keyup', e => this.keys.delete(e.code))
    window.addEventListener('blur', () => {
      this.keys.clear()
      this.isRunOn = false
    })
    document.addEventListener('mousemove', e => {
      // 還沒鎖定滑鼠也能看四周（按 Esc 回到遊戲後、瀏覽器還不准鎖定的那一下）
      if (!this.isEnabled || (!this.isLocked && !this.isLookFree) || this._isMouseSpike(e)) return
      this.yaw -= e.movementX * this.sensitivity
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * this.sensitivity, -1.45, 1.45)
    })
    document.addEventListener('pointerlockchange', () => {
      this.isLocked = document.pointerLockElement === this.domElement
      this._mouse = { recent: 0, time: 0, held: null }
      this.onLockChange?.(this.isLocked)
    })
  }

  // public

  /** 鎖定滑鼠（要由點擊、按鍵等使用者操作觸發）；剛按過 Esc 的一秒內瀏覽器會拒絕，不算錯誤 */
  lock() {
    if (!this.isLocked) this.domElement.requestPointerLock()?.catch?.(() => {})
  }

  /** 選單打開 / 回到遊戲；isLookFree = 沒鎖定滑鼠時也用滑鼠看四周 */
  setEnabled(isEnabled, isLookFree = false) {
    this.isEnabled = isEnabled
    this.isLookFree = isLookFree
    if (isEnabled) return
    this.keys.clear()
    this.isJumpQueued = false
    this.isRunOn = false
  }

  /** 蹲下（慢走、鏡頭變低、腳步聲小）/ 站起來 */
  setCrouch(isCrouch) {
    if (this.isCrouch === isCrouch) return
    this.isCrouch = isCrouch
    this.onCrouchChange?.(isCrouch)
  }

  /** 被打到：往 (x, z) 的方向退 distance 公尺（攻擊的人決定；0 = 只搖一下、不退，例如被丟的東西打到），鏡頭搖一下；剛好重疊、沒有方向 = 往背後退 */
  hit(distance, x, z) {
    const d = Math.hypot(x, z)
    const [nx, nz] = d > 1e-3 ? [x / d, z / d] : [Math.sin(this.yaw), Math.cos(this.yaw)]
    this.hurt = { time: 0, x: nx, z: nz }
    if (distance) this.knock = { x: nx, z: nz, speed: distance * KNOCK_DECAY }
  }

  /** 倒地（只能爬行，姿勢當成蹲著）/ 爬起來 */
  setDown(isDown) {
    if (this.isDown === isDown) return
    this.isDown = isDown
    this.isRunOn = false
    this.setCrouch(isDown)
  }

  /**
   * 除錯用的自由視角：WASD 往看的方向飛、空白鍵往上、C 往下、Shift 加速，穿過任何東西
   * 結束時回到開始飛之前站的地方
   */
  setNoclip(isOn) {
    if (isOn === this.isNoclip) return
    this.isNoclip = isOn
    this.hurt = this.knock = null
    if (isOn) {
      this._ground = this.position.clone()
      this.position.y += this.eye
      this.setCrouch(false)
      return
    }
    this.position.copy(this._ground)
    this.velocity.set(0, 0, 0)
    this.isAirborne = false
    this.isJumpQueued = false
    this._applyCamera(0)
  }

  /** 直接放到 (x, z)，面向 yaw */
  setPose(x, z, yaw = this.yaw, pitch = 0) {
    this.isNoclip = false
    this.hurt = this.knock = null
    this.position.set(x, 0, z)
    this.velocity.set(0, 0, 0)
    this.isAirborne = false
    this.isJumpQueued = false
    this.isFrozen = false
    this.energy = 1
    this.isExhausted = false
    this._passed.clear()
    this.yaw = yaw
    this.pitch = pitch
    this._applyCamera(0)
  }

  /** 時間回溯帶著走（不管碰撞）：直接移到 (x, y, z)，沒有腳步、不晃動 */
  moveTo(x, y, z) {
    this.position.set(x, y, z)
    this.velocity.set(0, 0, 0)
    this.riseSpeed = 0
    this._applyCamera(0)
  }

  /** 別的東西帶著走的時候（坐在篝火旁）：體力照常回復、被打到的反應照常結束 */
  idle(delta) {
    this._updateEnergy(delta, false, true)
    if (this.hurt && (this.hurt.time += delta) >= HURT.time) this.hurt = null
    this.knock = null
    this.isJumpQueued = false
    this.isRunOn = false
    this.setCrouch(false)
  }

  /** 站在 { x, y, z } 會不會跟東西重疊（會被推開超過 0.2 m） */
  isBlockedAt({ x, y, z }) {
    const { position: p, _passed, isAirborne } = this
    const before = p.clone()
    p.set(x, y, z)
    Object.assign(this, { _passed: new Set(), isAirborne: true })
    this._collide(0)
    const moved = Math.hypot(p.x - x, p.z - z)
    p.copy(before)
    Object.assign(this, { _passed, isAirborne })
    return moved > 0.2
  }

  /** 過場動畫帶著走（不管碰撞）：放到 (x, y, z)，照走了幾公尺晃動、踩腳步聲 */
  glide(x, y, z, moved, bobWeight = 1) {
    this.position.set(x, y, z)
    this.eye = this.eyeHeight
    this.bobPhase += moved * this.strideRate * Math.PI * 2
    const step = Math.floor((this.bobPhase - Math.PI * 1.5) / (Math.PI * 2))
    if (step !== this._lastStep) {
      this._lastStep = step
      if (moved) this._step()
    }
    this._applyCamera(bobWeight)
  }

  /** 走路時每公尺幾步 */
  get strideRate() {
    return this.walkStepRate / Math.max(0.01, this.walkSpeed)
  }

  /** 每個畫面：移動、碰撞、更新鏡頭 */
  update(delta) {
    if (this.isFrozen) this.keys.clear()
    if (this.isNoclip) {
      this._noclip(delta)
      return
    }
    const k = this.keys
    const forward = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0)
    const strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0)
    if (forward <= 0) this.isRunOn = false // 停下來（沒有往前走）就變回走路
    const isRun = this.isRunOn && forward > 0 && !this.isExhausted && !this.isDown
    this._updateEnergy(delta, isRun, this.isCrouch || (forward === 0 && strafe === 0))
    if (this.isExhausted) this.isRunOn = false // 體力用完：變回走路，回復到一成之後再按 Shift
    if (isRun) this.setCrouch(false) // 跑步就站起來
    const sin = Math.sin(this.yaw)
    const cos = Math.cos(this.yaw)
    // 前方 = (-sin, -cos)、右方 = (cos, -sin)
    const move = this._move.set(-sin * forward + cos * strafe, 0, -cos * forward - sin * strafe)
    const speed = isRun ? this.runSpeed : this.isCrouch ? this.walkSpeed * this.crouchSpeedScale * (this.isDown ? this.downSpeedScale : 1) : this.walkSpeed
    const isCrawl = this.isDown && move.lengthSq() > 0
    if (move.lengthSq() > 0) move.normalize().multiplyScalar(speed)
    if (isCrawl) move.multiplyScalar(1 + Math.sin(this.bobPhase)) // 一下一下往前拉：伸手時停住、拉的時候最快（平均速度不變）
    this.velocity.lerp(move, 1 - Math.exp(-this.accel * (this.isAirborne ? this.airControl : 1) * delta))
    if (delta > 0) this._jump()

    const before = this.position.clone()
    this.position.addScaledVector(this.velocity, delta)
    const isKnocked = this._react(delta)
    this._pushBodies(delta)
    this._collide(delta)
    this._followGround(delta)
    let moved = Math.hypot(this.position.x - before.x, this.position.z - before.z)
    if (isKnocked) moved = Math.min(moved, this.velocity.length() * delta) // 被打退的不算自己走的，不踩腳步
    // 步伐節奏：每種狀態「全速時每秒幾步」換算成「每公尺幾步」，再乘上實際移動的距離
    // 走路 ↔ 跑步之間（加速、減速）用速度內插，節奏平順變化
    const runFactor = THREE.MathUtils.clamp((this.velocity.length() - this.walkSpeed) / Math.max(0.01, this.runSpeed - this.walkSpeed), 0, 1)
    const perMeter = this.isCrouch
      ? this.crouchStepRate / Math.max(0.01, this.walkSpeed * this.crouchSpeedScale)
      : THREE.MathUtils.lerp(this.walkStepRate / Math.max(0.01, this.walkSpeed), this.runStepRate / Math.max(0.01, this.runSpeed), runFactor)
    if (isCrawl) this.bobPhase += delta * this.crawl.rate * Math.PI * 2 // 依時間：伸手的時候沒有前進
    else if (!this.isAirborne && !this.isDown) this.bobPhase += moved * perMeter * Math.PI * 2
    const step = Math.floor((this.bobPhase - Math.PI * 1.5) / (Math.PI * 2)) // 晃動每一個週期踩一步，落在最低點
    if (step !== this._lastStep) {
      this._lastStep = step
      this._step()
    }
    const eyeTarget = this.isDown ? this.downEyeHeight : this.isCrouch ? this.crouchEyeHeight : this.eyeHeight
    this.eye += (eyeTarget - this.eye) * (1 - Math.exp(-8 * delta))
    this._bobWeight += ((this.isAirborne ? 0 : 1) - this._bobWeight) * (1 - Math.exp(-12 * delta)) // 在空中不晃
    this._crawlWeight += ((isCrawl ? 1 : 0) - this._crawlWeight) * (1 - Math.exp(-6 * delta))
    this._applyCamera(this.isDown ? this._crawlWeight : Math.min(1, this.velocity.length() / this.walkSpeed) * (this.isCrouch ? 0.6 : 1) * this._bobWeight)
  }

  // internal

  /** 被打到之後：往後退，越來越慢；回傳是不是正在退 */
  _react(delta) {
    if (this.hurt && (this.hurt.time += delta) >= HURT.time) this.hurt = null
    const { knock } = this
    if (!knock) return false
    const slow = Math.exp(-KNOCK_DECAY * delta)
    const step = this.isFrozen ? 0 : (knock.speed * (1 - slow)) / KNOCK_DECAY
    this.position.x += knock.x * step
    this.position.z += knock.z * step
    knock.speed *= slow
    if (knock.speed < 0.05) this.knock = null
    return true
  }

  /** 自由視角：position 就是眼睛的位置 */
  _noclip(delta) {
    const k = this.keys
    const forward = (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0)
    const strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0)
    const rise = (k.has(this.jumpKey) ? 1 : 0) - (k.has(this.crouchKey) ? 1 : 0)
    const speed = k.has('ShiftLeft') || k.has('ShiftRight') ? 30 : 9
    const [sin, cos, up] = [Math.sin(this.yaw), Math.cos(this.yaw), Math.cos(this.pitch)]
    const move = this._move.set(-sin * up * forward + cos * strafe, Math.sin(this.pitch) * forward + rise, -cos * up * forward - sin * strafe)
    if (move.lengthSq() > 0) this.position.addScaledVector(move.normalize(), speed * delta)
    this.isJumpQueued = false
    this.camera.position.copy(this.position)
    this.camera.rotation.set(this.pitch, this.yaw, 0)
  }

  /** 體力：跑步減少、休息回復 */
  _updateEnergy(delta, isRun, isResting) {
    const { run, delay, recover, rest } = this.stamina
    if (this.isTireless) {
      // 學會技能（書台桌的書）：體力無限
      this.energy = 1
      this.isExhausted = false
      return
    }
    this.restTime = isRun ? 0 : this.restTime + delta
    if (isRun) this.energy = Math.max(0, this.energy - delta / run)
    else if (this.restTime >= delay) this.energy = Math.min(1, this.energy + (delta / run) * (isResting ? rest : recover)) // 蹲走、靜止回復得比走路快
    if (this.energy === 0) this.isExhausted = true
    else if (this.energy > 0.1) this.isExhausted = false // 跑步是切換的：見底後要回復到一成才能再跑
  }

  /** 站在地上、按著跳躍鍵就起跳 */
  _jump() {
    if (this.isFrozen || this.isDown) {
      this.isJumpQueued = false
      return
    }
    const isJump = this.isJumpQueued || this.keys.has(this.jumpKey)
    this.isJumpQueued = false
    if (!isJump || this.isAirborne || this.jumpHeight <= 0) return
    this.isAirborne = true
    this.riseSpeed = Math.sqrt(2 * this.gravity * this.jumpHeight)
  }

  /** 在空中：往上、落下；碰到地面（或石頭頂）就落地，鏡頭微微往下沉、踩一聲 */
  _fly(delta, ground) {
    const p = this.position
    p.y += this.riseSpeed * delta - (this.gravity * delta * delta) / 2
    this.riseSpeed -= this.gravity * delta
    const limit = this.getCeiling ? this.getCeiling(p.x, p.z) - this.headRoom : this.headLimit
    if (p.y + this.eye > limit) {
      p.y = limit - this.eye
      this.riseSpeed = Math.min(0, this.riseSpeed)
    }
    if (p.y > ground || this.riseSpeed > 0) return
    this.isAirborne = false
    this.eye -= Math.min(0.16, -this.riseSpeed * 0.025)
    if (ground - p.y < 0.2) p.y = ground // 落在石頭邊上（差比較多）就平順地升上去
    if (!this.isDown) this._step()
    this.onLand?.()
  }

  _step() {
    this.onStep?.({ mode: this.isDown ? 'crawl' : this.isCrouch ? 'crouch' : this.velocity.length() > (this.walkSpeed + this.runSpeed) / 2 ? 'run' : 'walk' })
  }

  /**
   * 滑鼠鎖定時，瀏覽器（Windows 的 Chrome 比較常見）偶爾會回報一次幾百像素的假移動，視角就突然被轉走
   * 假移動只有單獨一次，前後都很小；真的快速甩滑鼠會連續好幾次往同一個方向，所以第二次起就放行
   */
  _isMouseSpike({ movementX: x, movementY: y, timeStamp }) {
    const mouse = this._mouse
    const size = Math.hypot(x, y)
    if (timeStamp - mouse.time > 100) mouse.recent = 0 // 停了一下：重新開始算
    mouse.time = timeStamp
    const { held } = mouse
    mouse.held = null
    const isSpike = size > this.spike.min && size > mouse.recent * this.spike.ratio
    const isFlick = held && x * held.x + y * held.y > 0 && size > this.spike.min // 連續兩次都很大、同方向 = 真的在甩
    if (isSpike && !isFlick) {
      mouse.held = { x, y }
      return true
    }
    mouse.recent = Math.max(size, mouse.recent * 0.7)
    return false
  }

  _applyCamera(bobWeight) {
    const bob = Math.sin(this.bobPhase) * this.bob.amount * bobWeight
    // 左右：兩步一個來回，踩下去的那一刻（上下晃動的最低點）擺到最旁邊
    const sway = Math.cos(this.bobPhase / 2 - Math.PI * 0.75) * this.bob.sway * bobWeight
    this.camera.position.set(this.position.x + Math.cos(this.yaw) * sway, this.position.y + this.eye + bob, this.position.z - Math.sin(this.yaw) * sway)
    this.camera.rotation.set(this.pitch, this.yaw, -sway * this.bob.roll)
    if (this.hurt) {
      // 被打到：先往下沉、再彈回來，越來越小
      const t = this.hurt.time / HURT.time
      const shake = -Math.sin(t * Math.PI * 2 * HURT.beats) * (1 - t) ** 2 * HURT.amount
      this.camera.position.y += shake
      this.camera.rotation.x += shake * HURT.nod
    }
    if (this._crawlWeight < 0.001) return
    // 爬行：伸手時身體往後縮、低頭，拉的時候往前衝、抬頭；左右手輪流，身體跟著歪
    const { surge, nod, roll } = this.crawl
    const pull = Math.sin(this.bobPhase) * this._crawlWeight
    const back = (this._crawlWeight - pull) * surge
    this.camera.position.x += Math.sin(this.yaw) * back
    this.camera.position.z += Math.cos(this.yaw) * back
    this.camera.rotation.x += pull * nod
    this.camera.rotation.z -= Math.cos(this.bobPhase / 2 - Math.PI * 0.75) * roll * this._crawlWeight
  }

  /** 腳下的高度：站在石頭上就跟著升高，平順地上下 */
  _followGround(delta) {
    const p = this.position
    const ground = (this.getColliders?.(p.x, p.z) ?? []).reduce((top, c) => {
      if (c.type === 'slope') {
        const on = onSlope(c, p.x, p.z)
        return on.distance === 0 ? Math.max(top, on.y) : top
      }
      if (c.type === 'rect') return c.top && this._passed.has(c) && onRect(c, p.x, p.z).isInside ? Math.max(top, c.top) : top
      const { dome, x, z } = c
      if (!dome) return c.top && this._passed.has(c) && Math.hypot(p.x - x, p.z - z) < c.r ? Math.max(top, c.top) : top
      const t = 1 - ((p.x - x) ** 2 + (p.z - z) ** 2) / dome.r ** 2
      return t > 0 ? Math.max(top, dome.y + dome.h * Math.sqrt(t)) : top
    }, 0)
    if (!this.isAirborne && p.y - ground > 0.35) {
      this.isAirborne = true // 走出邊緣：掉下去
      this.riseSpeed = 0
    }
    if (this.isAirborne) this._fly(delta, ground)
    else p.y += (ground - p.y) * (1 - Math.exp(-9 * delta))
  }

  /** 走進推得動的東西：把它往前推（移動速度的 pushScale 倍），推不動的部分自己退回來；跳得比它高就不擋 */
  _pushBodies(delta) {
    const { position: p, velocity: v } = this
    ;(this.getBodies?.() ?? []).forEach(body => {
      const [dx, dz] = [p.x - body.x, p.z - body.z]
      const d = Math.hypot(dx, dz)
      const overlap = this.radius + body.r - d
      if (overlap <= 0 || d < 1e-6 || p.y > body.top - 0.1) return
      const [nx, nz] = [dx / d, dz / d]
      const speed = Math.max(0, -(v.x * nx + v.z * nz)) // 往它走的速度
      const moved = body.push(-nx, -nz, Math.min(overlap, speed * this.pushScale * delta))
      const back = Math.min(overlap - moved, (v.length() + 2.5) * delta) // 從上面掉進去的：平順地推出來
      p.x += nx * back
      p.z += nz * back
    })
  }

  /** 跟附近的碰撞推開（重複幾次，夾在兩個東西之間也推得乾淨） */
  _collide(delta) {
    const list = this.getColliders?.(this.position.x, this.position.z) ?? []
    const p = this.position
    const r = this.radius
    for (let iter = 0; iter < 3; iter++) {
      list.forEach(c => {
        if (c.type === 'circle') {
          const dx = p.x - c.x
          const dz = p.z - c.z
          const min = r + c.r
          const d = Math.hypot(dx, dz)
          if (d >= min || d < 1e-6) {
            if (d >= min) this._passed.delete(c)
            return
          }
          const rise = (c.dome ? c.dome.y + c.dome.h : c.top || Infinity) - p.y // 頂端比腳高多少
          if (rise <= (c.dome ? this.stepHeight : this.ledge[this.isAirborne ? 'air' : 'ground'])) {
            this._passed.add(c) // 走得上去、跳上來的
            return
          }
          if (this._passed.has(c)) {
            // 從上面下來、腳已經比較低：還在頂面範圍就不管，在旁邊就平順地推出去
            if (d < c.r || iter) return
            const push = Math.min(min - d, (this.velocity.length() + 2.5) * delta)
            p.x += (dx / d) * push
            p.z += (dz / d) * push
            return
          }
          p.x += (dx / d) * (min - d)
          p.z += (dz / d) * (min - d)
          return
        }
        if (c.type === 'rect') {
          // 轉了角度的方框（木箱、桌子、書架…）：跟有 top 的圓一樣可以跳上去站
          const on = onRect(c, p.x, p.z)
          if (on.distance >= r) {
            this._passed.delete(c)
            return
          }
          if ((c.top || Infinity) - p.y <= this.ledge[this.isAirborne ? 'air' : 'ground']) {
            this._passed.add(c)
            return
          }
          if (this._passed.has(c)) {
            if (on.isInside || iter) return
            const push = Math.min(r - on.distance, (this.velocity.length() + 2.5) * delta)
            p.x += on.nx * push
            p.z += on.nz * push
            return
          }
          p.x = on.x + on.nx * r
          p.z = on.z + on.nz * r
          return
        }
        if (c.type === 'slope') {
          // 斜面：從低的那端走上去；從旁邊或高的那端，比腳高太多就擋住
          const on = onSlope(c, p.x, p.z)
          if (on.distance === 0 || on.distance >= r || on.y - p.y <= this.slopeStep) return
          p.x += ((p.x - on.x) / on.distance) * (r - on.distance)
          p.z += ((p.z - on.z) / on.distance) * (r - on.distance)
          return
        }
        const cx = THREE.MathUtils.clamp(p.x, c.minX, c.maxX)
        const cz = THREE.MathUtils.clamp(p.z, c.minZ, c.maxZ)
        const dx = p.x - cx
        const dz = p.z - cz
        const d = Math.hypot(dx, dz)
        if (d >= r) return
        if (d > 1e-6) {
          p.x += (dx / d) * (r - d)
          p.z += (dz / d) * (r - d)
          return
        }
        // 中心已經在方框裡：往最近的邊推出去
        const out = [
          [c.minX - r - p.x, 0],
          [c.maxX + r - p.x, 0],
          [0, c.minZ - r - p.z],
          [0, c.maxZ + r - p.z],
        ].sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]))[0]
        p.x += out[0]
        p.z += out[1]
      })
    }
  }
}

/** 被打到的動作做到多少（0 ~ 1）：很快彎下去、慢慢回來；hurt = { time }，null = 0 */
export function flinchOf(hurt) {
  const t = hurt ? hurt.time / HURT.time : 1
  return t < 0.2 ? Math.sin((t / 0.2) * (Math.PI / 2)) : 1 - THREE.MathUtils.smoothstep(t, 0.2, 1)
}

/**
 * 斜面碰撞 { x, z, dx, dz, half, side, y0, y1 }：中心、往高處的方向、長與寬的一半、低端與高端的高度
 * 回傳離 (px, pz) 最近的點 { x, z, y（斜面高度）, distance（0 = 就在斜面上） }
 */
export function onSlope({ x, z, dx, dz, half, side, y0, y1 }, px, pz) {
  const along = THREE.MathUtils.clamp((px - x) * dx + (pz - z) * dz, -half, half)
  const across = THREE.MathUtils.clamp((pz - z) * dx - (px - x) * dz, -side, side)
  const cx = x + dx * along - dz * across
  const cz = z + dz * along + dx * across
  const distance = Math.hypot(px - cx, pz - cz)
  return { x: cx, z: cz, y: THREE.MathUtils.lerp(y0, y1, (along / half + 1) / 2), distance: distance < 1e-6 ? 0 : distance }
}

/**
 * 轉了角度的方框 { x, z, hw, hd, ax, az }：中心、兩個方向的半長（hw 沿著 (ax, az)、hd 沿著 (-az, ax)）
 * 回傳離 (px, pz) 最近的邊上的點 { x, z, distance（到邊多遠）, isInside, nx, nz（往外推的方向） }
 */
export function onRect({ x, z, hw, hd, ax, az }, px, pz) {
  const [dx, dz] = [px - x, pz - z]
  const u = dx * ax + dz * az
  const v = dz * ax - dx * az
  const isInside = Math.abs(u) <= hw && Math.abs(v) <= hd
  let [cu, cv] = [THREE.MathUtils.clamp(u, -hw, hw), THREE.MathUtils.clamp(v, -hd, hd)]
  if (isInside) {
    // 在裡面：推到最近的那一邊
    if (hw - Math.abs(u) < hd - Math.abs(v)) cu = u < 0 ? -hw : hw
    else cv = v < 0 ? -hd : hd
  }
  const cx = x + ax * cu - az * cv
  const cz = z + az * cu + ax * cv
  let distance = Math.hypot(px - cx, pz - cz)
  let [nx, nz] = distance > 1e-6 ? [(px - cx) / distance, (pz - cz) / distance] : [0, 0]
  if (isInside) {
    // 往外的方向 = 那一邊的法線
    const [nu, nv] = cu !== THREE.MathUtils.clamp(u, -hw, hw) ? [Math.sign(cu), 0] : [0, Math.sign(cv)]
    ;[nx, nz] = [ax * nu - az * nv, az * nu + ax * nv]
    distance = 0
  }
  return { x: cx, z: cz, distance, isInside, nx, nz }
}
