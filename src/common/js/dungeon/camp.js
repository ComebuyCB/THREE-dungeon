import * as THREE from 'three'

/** 篝火四周的座位（橫放的木頭）：離篝火中心多遠、坐的地方多高（公尺）、幾個；木頭 = 長、半徑 */
export const SEAT = { far: 1.9, height: 0.4, count: 4, length: 1.3, r: 0.2 }
export const seatAngle = k => Math.PI / 4 + (k * Math.PI * 2) / SEAT.count
const SIT = { time: 0.9, rise: 0.5, eye: 1.18 } // 坐下、站起來的動畫幾秒；坐著時眼睛多高（公尺）
const LIFT = { time: 2.6, back: 1.2 } // 通往下一層的門：倒數剩幾秒時柵欄拉起來、藍色結界消失；取消的話幾秒放下來
const WAIT = { all: 5, most: 30, half: 40, down: 10 } // 倒數幾秒：全部坐好（一個人玩也是）、到了四分之三、到了一半、有人倒在外面（站著的要全部到齊）
export const BARRIER = { reach: 1.4, push: 3 } // 藍牆：史萊姆靠近到多近就往外推（公尺）、推多快（公尺 / 秒）

/**
 * 現在該不該倒數：people = 還在連線的每個人 [{ isSeated, isDown（倒地、死亡）, isIn（人在安全房裡） }]
 * 倒地的人爬進安全房 = 到了；有人倒在外面 = 站著的全部坐好才開始。回傳 { key, time, count（到了幾個） }，不倒數 = null
 */
export function planDeparture(people) {
  const up = people.filter(p => !p.isDown)
  const seated = up.filter(p => p.isSeated).length
  const count = seated + people.filter(p => p.isDown && p.isIn).length
  if (!seated) return null
  const make = key => ({ key, time: WAIT[key], count })
  if (people.some(p => p.isDown && !p.isIn)) return seated === up.length ? make('down') : null
  if (count === people.length) return make('all')
  if (count / people.length >= 0.75) return make('most')
  return count / people.length >= 0.5 ? make('half') : null
}

/**
 * Camp：安全房：出口的鐵柵欄後面，中間有篝火，坐下 = 準備出發去下一層
 * - 房間、篝火、木頭由 tileBuilder.js 做（layout.js 的 hasCamp：還有下一層的才有，最後一層是出口的樓梯）
 * - 北牆通往下一層的門：跟標題一樣（兩側火把、後面是往下的樓梯），關著的柵欄前面有藍色結界（seal）；快出發時柵欄拉起來、結界消失（lift）
 * - 通道門的藍牆：只擋怪物（slimes.js 的 _repel），人走得過去
 * - 坐下（sit）：對準篝火按 E；走動、再按 E = 站起來（stand）。坐著的時候人由這裡帶著走
 * - 倒數：planDeparture；多人由房主算，其他人收到剩幾秒（left）就照著顯示
 */
export class Camp {
  constructor(options) {
    const def = {
      scene: null,
      dungeon: null, // DungeonBuilder：torches、features、getCell
      player: null, // FirstPersonController
      getTaken: () => [], // () → 別人坐走的座位（第幾個）
      onSit: null, // () → 坐下了
      onLift: null, // () → 通往下一層的柵欄開始拉起來（聲音）
      onDepart: null, // () → 倒數完了（只有算倒數的那一台）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup
    this.wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), createWallMaterial())
    this.seal = new THREE.Mesh(this.wall.geometry, createWallMaterial()) // 通往下一層的門
    ;[this.wall, this.seal].forEach(mesh => {
      mesh.visible = false
      mesh.renderOrder = 3 // 半透明：在史萊姆之後畫
      this.scene.add(mesh)
    })

    // 4. runtime state
    this.reset()
  }

  // public

  /** 換地下城 */
  reset() {
    this.seat = null // 坐下了：{ k（第幾個座位）, time, from（原本站的地方）, … }
    this.player.seatYaw = null
    this.fire = null // 篝火（dungeon.torches 的一筆）
    this.gate = null // 鐵柵欄（features 的一筆）
    this.seats = [] // { position, yaw（面向篝火） }
    this.left = null // 還有幾秒出發；null = 沒有在倒數
    this.key = ''
    this.count = 0
    this.isOpen = false
    this.hit = 0 // 藍牆被碰到：亮一下
    this.lift = 0 // 通往下一層的柵欄拉起來多少（0 ~ 1）
    this.door = null // 那道門（features 的一筆）
    this.wall.visible = this.seal.visible = false
  }

  /** 房間產生好（換畫質重建也要）：找到篝火、柵欄 */
  setup() {
    const { dungeon } = this
    this.fire = dungeon.torches.find(torch => torch.isCamp) ?? null
    if (!this.fire) return
    const { x, z } = this.fire.position
    Object.assign(this.fire, { aim: 1.3, cover: 1, range: 4, sit: { name: '坐下', run: () => this.sit() } })
    this.seats = Array.from({ length: SEAT.count }, (_, k) => {
      const a = seatAngle(k)
      return { position: new THREE.Vector3(x + Math.sin(a) * SEAT.far, 0, z + Math.cos(a) * SEAT.far), yaw: a }
    })
    this.gate = dungeon.features.find(f => f.kind === 'gate')
    this.door = dungeon.features.find(f => f.kind === 'campDoor')
    const cover = (mesh, { width, height, matrix }, z) => {
      mesh.position.set(0, height / 2, z).applyMatrix4(matrix)
      mesh.quaternion.setFromRotationMatrix(matrix)
      mesh.scale.set(width, height, 1)
    }
    cover(this.wall, this.gate, 0.3)
    cover(this.seal, this.door, -0.3) // 在柵欄前面（房間這一側）
  }

  /** 人（或東西）在不在安全房裡 */
  has({ x, z }) {
    return !!this.dungeon.getCell(x, z)?.isCamp
  }

  get isSeated() {
    return !!this.seat && !this.seat.isLeaving
  }

  /** 坐在第幾個（0 = 沒坐，從 1 開始；送給別人用） */
  get seatNumber() {
    return this.isSeated ? this.seat.k + 1 : 0
  }

  /** 人現在由這裡帶著走（坐下、坐著、站起來的途中） */
  get isBusy() {
    return !!this.seat
  }

  /** 坐到最近的空位 */
  sit() {
    const { player } = this
    if (this.seat || player.isDown) return
    const taken = this.getTaken()
    const far = ({ position: p }) => Math.hypot(p.x - player.position.x, p.z - player.position.z)
    const k = this.seats.map((seat, k) => ({ k, d: far(seat) })).filter(({ k }) => !taken.includes(k)).sort((a, b) => a.d - b.d)[0]?.k
    if (k === undefined) return
    const { yaw } = this.seats[k]
    player.setCrouch(false)
    this.seat = { k, time: 0, from: player.position.clone(), yaw: player.yaw, pitch: player.pitch, turn: Math.atan2(Math.sin(yaw - player.yaw), Math.cos(yaw - player.yaw)), isLeaving: false }
    player.seatYaw = yaw
    this.onSit?.()
  }

  /** 站起來，回到坐下之前站的地方；isInstant = 馬上（倒地、換地下城） */
  stand(isInstant = false) {
    const { seat, player } = this
    if (!seat) return
    player.seatYaw = null
    if (!isInstant) return void (seat.isLeaving || Object.assign(seat, { isLeaving: true, time: 0 }))
    this.seat = null
    player.eye = player.eyeHeight
    player.moveTo(seat.from.x, seat.from.y, seat.from.z)
  }

  /**
   * 每個畫面；people = 每個人的狀態（planDeparture），isLeader = 由這一台算倒數（一個人玩、房主）
   * isOpen = 柵欄打開了（藍牆才出現）；isVisible(cell) = 圖塊看不看得到
   */
  update(delta, { people, isLeader, isOpen, isVisible }) {
    this._move(delta)
    if (!this.fire) return
    this.hit = Math.max(0, this.hit - delta * 1.5)
    const { uniforms } = this.wall.material
    uniforms.time.value += delta
    uniforms.hit.value = this.hit
    uniforms.show.value = Math.min(1, isOpen ? uniforms.show.value + delta / 2 : 0)
    this.wall.visible = isOpen && isVisible(this.dungeon.layout.exit)
    this.isOpen = isOpen
    this._moveDoor(delta, isVisible)
    if (!isLeader) return void (this.left = this.left === null ? null : Math.max(0, this.left - delta))
    const plan = planDeparture(people)
    if (!plan) return void Object.assign(this, { left: null, key: '', count: 0 })
    if (plan.key !== this.key) this.left = this.left === null || plan.count < this.count ? plan.time : Math.min(this.left, plan.time)
    Object.assign(this, { key: plan.key, count: plan.count })
    this.left = Math.max(0, this.left - delta)
    if (!this.left) this.onDepart?.()
  }

  /** 藍牆擋怪物用：柵欄的座標（+z = 往安全房裡面）、半寬；還沒打開、沒有安全房 = null */
  get barrier() {
    return this.isOpen && this.gate ? { matrix: this.gate.matrix, half: this.gate.width / 2 } : null
  }

  // internal

  /** 通往下一層的門：快出發時柵欄拉起來、結界消失，取消就放下來 */
  _moveDoor(delta, isVisible) {
    const isLeaving = this.left !== null && this.left < LIFT.time
    if (isLeaving && !this.lift) this.onLift?.()
    this.lift = THREE.MathUtils.clamp(this.lift + (isLeaving ? delta / (LIFT.time - 0.2) : -delta / LIFT.back), 0, 1)
    const { uniforms } = this.seal.material
    uniforms.time.value += delta
    uniforms.show.value = 1 - Math.min(1, this.lift * 2)
    this.seal.visible = this.lift < 0.5 && isVisible(this.dungeon.getCell(this.door.position.x, this.door.position.z))
  }

  /** 坐下：走到木頭前、轉向篝火、眼睛慢慢變低；站起來 = 倒著做 */
  _move(delta) {
    const { seat, player } = this
    if (!seat) return
    player.idle(delta)
    if (this.isSeated && seat.time > SIT.time && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].some(key => player.keys.has(key))) this.stand() // 走動 = 站起來
    seat.time += delta
    const length = seat.isLeaving ? SIT.rise : SIT.time
    const done = Math.min(1, seat.time / length)
    const t = THREE.MathUtils.smoothstep(seat.isLeaving ? 1 - done : done, 0, 1)
    const { position: to } = this.seats[seat.k] ?? { position: seat.from }
    if (!seat.isLeaving && done < 1) {
      player.yaw = seat.yaw + seat.turn * t
      player.pitch = THREE.MathUtils.lerp(seat.pitch, -0.3, t)
    }
    player.eye = THREE.MathUtils.lerp(player.eyeHeight, SIT.eye, t)
    player.moveTo(THREE.MathUtils.lerp(seat.from.x, to.x, t), THREE.MathUtils.lerp(seat.from.y, 0, t), THREE.MathUtils.lerp(seat.from.z, to.z, t))
    if (seat.isLeaving && done === 1) this.seat = null
  }
}

/** 藍色的薄牆：半透明、往上流的光紋，邊緣亮一點；hit = 被碰到時亮起來 */
function createWallMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, hit: { value: 0 }, show: { value: 0 } },
    vertexShader: 'varying vec2 vAt; void main() { vAt = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 vAt;
      uniform float time, hit, show;
      void main() {
        vec2 p = vAt * vec2(5.0, 4.5);
        float wave = sin(p.y * 3.0 - time * 1.4 + sin(p.x * 2.2 + time * 0.5) * 1.3);
        float fine = sin(p.x * 7.0 + time * 0.8 + sin(p.y * 2.6 - time) * 2.0);
        float line = pow(0.5 + 0.5 * wave, 6.0) * 0.5 + pow(0.5 + 0.5 * fine, 10.0) * 0.25;
        float edge = pow(abs(vAt.x - 0.5) * 2.0, 6.0) + pow(1.0 - vAt.y, 10.0);
        float alpha = (0.16 + line * 0.3 + edge * 0.3 + hit * 0.35) * clamp(show, 0.0, 1.0);
        gl_FragColor = vec4(mix(vec3(0.12, 0.42, 1.0), vec3(0.6, 0.88, 1.0), line + hit * 0.5), alpha);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
}
