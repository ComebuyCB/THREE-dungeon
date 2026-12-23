import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'

const STEP = 1 / 60
const SHIFT = new THREE.Vector3()
/** 材質名稱（textures.js）→ 打到時的聲音種類（itemSounds.js 的 hit）；沒列出的都是石頭 */
const SURFACES = { timber: 'wood', bone: 'wood', iron: 'metal', steel: 'metal', gold: 'metal', dirt: 'soft' }
export const surfaceOf = material => SURFACES[material] ?? 'stone'

/**
 * Physics：遊戲物件的物理（Rapier）。玩家的移動不在這裡（firstPersonController.js）
 * - 地板、牆的每一塊石頭都是獨立的方塊，大石頭、墓碑、木頭擺設是凸包，所以東西真的會卡在石縫、滾到桌腳邊
 * - 固定的形狀很多，只在物件靠近某個圖塊時才建立那個圖塊的（ensure），太久沒用到的會丟掉
 * - 摩擦力與滾動阻力都偏大：掉到地上滾一小段就停
 */
export class Physics {
  constructor(options) {
    const def = {
      dungeon: null, // DungeonBuilder
      gravity: 9.8,
      friction: 1.2,
      restitution: 0.12, // 彈性（0 = 完全不彈）
      linearDamping: 0.35,
      angularDamping: 3, // 滾動阻力：越大越快停
      maxSpeed: 15, // 速度上限（公尺 / 秒）
      restSpeed: 0.1, // 比這個慢（公尺 / 秒）持續 restTime 秒就停住（石板有一點斜，不然會一直慢慢滾）
      restTime: 0.5,
      maxTiles: 6, // 最多保留幾個圖塊的固定形狀（形狀越多每一步越慢；物件多時會自動放寬）
      keepTime: 2, // 這幾秒內用過的圖塊不丟（不然在圖塊角落，每一幀丟掉又重建，整個遊戲卡卡的）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.world = new RAPIER.World({ x: 0, y: -this.gravity, z: 0 })
    this.world.timestep = STEP
    this.statics = new Map() // 圖塊編號 → 固定形狀（collider[]）
    this.surfaces = new Map() // collider.handle → 不是石頭的種類（surfaceOf）；沒有 = 石頭
    this.usedAt = new Map() // 圖塊編號 → 最後一次用到的時間（秒）
    this.isQueryDirty = true // 形狀加了、拿掉了：射線查詢前要先更新（每次都更新很慢）
    this.time = 0
  }

  /** 載入 Rapier（WebAssembly），建立前要先等它 */
  static load() {
    return RAPIER.init()
  }

  // public

  /** 地下城重新產生：丟掉全部固定形狀（會再依需要建立） */
  clearStatics() {
    this.statics.forEach(list => this._removeColliders(list))
    this.statics.clear()
    this.usedAt.clear()
    this.isQueryDirty = true
  }

  /** 確保 (x, z) 周圍的圖塊有固定形狀 */
  ensure(x, z, range = 1) {
    ;[[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([sx, sz]) => {
      const cell = this.dungeon.getCell(x + sx * range, z + sz * range)
      if (!cell) return
      const list = this.statics.get(cell.n) ?? this._createTile(cell)
      this.statics.delete(cell.n) // 重新放到最後面 = 最近用過
      this.statics.set(cell.n, list)
      this.usedAt.set(cell.n, performance.now() / 1000)
    })
  }

  /** 加一個會動的物件；shapes = ColliderDesc[] */
  addBody(shapes, position, quaternion) {
    this.ensure(position.x, position.z)
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation(quaternion)
      .setLinearDamping(this.linearDamping)
      .setAngularDamping(this.angularDamping)
      .setCcdEnabled(true) // 小東西掉得快也不會穿過地板
    const body = this.world.createRigidBody(desc)
    shapes.forEach(shape => this.world.createCollider(shape.setFriction(this.friction).setRestitution(this.restitution), body))
    this.isQueryDirty = true
    return body
  }

  removeBody(body) {
    this.world.removeRigidBody(body)
    this.isQueryDirty = true
  }

  /** 從 origin 往 direction（單位向量）最遠 max 公尺，碰到固定形狀的距離；沒碰到 = max */
  distance(origin, direction, max) {
    return this.hit(origin, direction, max)?.distance ?? max
  }

  /** 同 distance，但回傳 { distance, surface }：surface = 打到什麼（stone、wood、metal、soft）；沒碰到 = null */
  hit(origin, direction, max) {
    this.ensure(origin.x, origin.z)
    if (this.isQueryDirty) {
      this.world.updateSceneQueries()
      this.isQueryDirty = false
    }
    const hit = this.world.castRay(new RAPIER.Ray(origin, direction), max, true, RAPIER.QueryFilterFlags.ONLY_FIXED)
    return hit && { distance: hit.timeOfImpact, surface: this.surfaces.get(hit.collider.handle) ?? 'stone' }
  }

  /** 前進 delta 秒（固定步長）；全部靜止時不用算 */
  update(delta, bodies) {
    const awake = bodies.filter(body => !body.isSleeping())
    this._prune(Math.max(this.maxTiles, awake.length * 4))
    if (!awake.length) {
      this.time = 0
      return
    }
    awake.forEach(body => {
      const p = body.translation()
      this.ensure(p.x, p.z)
      const v = body.linvel()
      const speed = Math.hypot(v.x, v.y, v.z)
      if (speed > this.maxSpeed) body.setLinvel(SHIFT.set(v.x, v.y, v.z).multiplyScalar(this.maxSpeed / speed), true)
    })
    this.time = Math.min(this.time + delta, STEP * 4)
    while (this.time >= STEP) {
      this.world.step()
      this.isQueryDirty = true // 會動的東西動了
      this.time -= STEP
      awake.forEach(body => this._rest(body))
    }
  }

  // internal

  /** 幾乎不動一陣子了：停住 */
  _rest(body) {
    const v = body.linvel()
    body.awakeTime = (body.awakeTime ?? 0) + STEP
    // 超過 4 秒還在滾（少數情況會在斜石板上繞圈）：門檻放寬
    const isSlow = Math.hypot(v.x, v.y, v.z) < this.restSpeed * (body.awakeTime > 4 ? 4 : 1)
    body.userData = isSlow ? (body.userData ?? 0) + STEP : 0
    if (body.userData < this.restTime) return
    body.awakeTime = 0
    body.userData = 0
    body.setLinvel({ x: 0, y: 0, z: 0 }, false)
    body.setAngvel({ x: 0, y: 0, z: 0 }, false)
    body.sleep()
  }

  /** 丟掉最久沒用到的圖塊（最近 keepTime 秒用過的不丟）；靜止的物件不會因此掉下去（被碰醒時會先 ensure） */
  _prune(max) {
    const old = performance.now() / 1000 - this.keepTime
    for (const [n, list] of this.statics) {
      if (this.statics.size <= max) return
      if (this.usedAt.get(n) > old) return // 照最近用過排：這塊還在用，後面的也是
      this._removeColliders(list)
      this.statics.delete(n)
      this.usedAt.delete(n)
      this.isQueryDirty = true
    }
  }

  _removeColliders(list) {
    list.forEach(collider => {
      this.surfaces.delete(collider.handle)
      this.world.removeCollider(collider, false)
    })
  }

  /** 一個圖塊的固定形狀：石塊、擺設，底下再墊一層地板（萬一掉進石縫） */
  _createTile(cell) {
    const { solids } = this.dungeon.tiles[cell.n - 1]
    const half = this.dungeon.layout.tileSize / 2
    const list = []
    const add = (desc, material) => {
      if (!desc) return
      const collider = this.world.createCollider(desc.setFriction(this.friction).setRestitution(this.restitution))
      if (surfaceOf(material) !== 'stone') this.surfaces.set(collider.handle, surfaceOf(material))
      list.push(collider)
    }
    const p = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const s = new THREE.Vector3()
    solids.boxes.forEach(({ matrix, w, h, d }) => {
      matrix.decompose(p, q, s)
      add(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(p.x + cell.x, p.y, p.z + cell.z).setRotation(q))
    })
    solids.hulls.forEach(points => {
      const desc = RAPIER.ColliderDesc.convexHull(points) // 太扁的點會回傳 null
      add(desc?.setTranslation(cell.x, 0, cell.z), points.material)
    })
    add(RAPIER.ColliderDesc.cuboid(half, 0.5, half).setTranslation(cell.x, -0.55, cell.z))
    this.isQueryDirty = true
    return list
  }
}

export { RAPIER }
