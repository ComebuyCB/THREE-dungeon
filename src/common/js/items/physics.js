import * as THREE from 'three'

let RAPIER = null // Physics.load() 才下載：標題畫面用不到

const STEP = 1 / 60
const SHIFT = new THREE.Vector3()
/** 材質名稱（textures.js）→ 打到時的聲音種類（itemSounds.js 的 hit）；沒列出的都是石頭 */
const SURFACES = { timber: 'wood', bone: 'wood', iron: 'metal', steel: 'metal', gold: 'metal', dirt: 'soft' }
export const surfaceOf = material => SURFACES[material] ?? 'stone'

/**
 * Physics：遊戲物件的物理（Rapier）。玩家的移動不在這裡（firstPersonController.js）
 * - 地板、牆的每一塊石頭都是獨立的方塊，大石頭、墓碑、木頭擺設是凸包，所以東西真的會卡在石縫、滾到桌腳邊
 * - 固定的形狀很多，只在物件靠近某個圖塊時才建立那個圖塊的（ensure），太久沒用到的會丟掉
 * - 圖塊的形狀丟掉時，上面靜止的物件一起凍結（_freeze），建回來才解除；不然它們會醒來、往下掉、撞到建回來的地板
 * - 摩擦力與滾動阻力都偏大：掉到地上滾一小段就停
 */
export class Physics {
  constructor(options) {
    const def = {
      dungeon: null, // DungeonBuilder
      onImpact: null, // (body, speed, surface) → 物件撞到東西：speed = 這一下速度改變多少（公尺 / 秒），surface = 撞到什麼（stone、wood、metal、soft）
      minImpact: 0.7, // 比這個輕的不算撞到（滾動、慢慢停下來時一直碰地）
      minSpeed: 0.9, // 撞到之前至少要這麼快（公尺 / 秒）：幾乎不動的東西被石板推一下不算
      gravity: 9.8,
      friction: 1.2,
      restitution: 0.12, // 彈性（0 = 完全不彈）
      linearDamping: 0.35,
      angularDamping: 3, // 滾動阻力：越大越快停
      ccdSpeed: 2.5, // 比這個快（公尺 / 秒）才檢查會不會穿過薄的東西（很花時間）；慢的每一步移動不到 5 公分，不會穿過去
      maxSpeed: 15, // 速度上限（公尺 / 秒）
      restSpeed: 0.1, // 比這個慢（公尺 / 秒）持續 restTime 秒就停住（石板有一點斜，不然會一直慢慢滾）
      restTime: 0.5,
      maxTiles: 6, // 最多保留幾個圖塊的固定形狀（形狀越多每一步越慢；物件多時會自動放寬）
      ahead: 4, // 離玩家幾公尺以內的圖塊先建好（走到之前）
      budget: 2, // 先建的時候每個畫面最多花幾毫秒（一整塊一次建要 30 毫秒以上，會頓一下）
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
    this.bodies = new Set() // 會動的物件
    this.surfaces = new Map() // collider.handle → 不是石頭的種類（surfaceOf）；沒有 = 石頭
    this.building = null // 建到一半的圖塊：{ n, list, steps }
    this.wanted = new Map() // 等著慢慢建的圖塊：編號 → cell
    this.usedAt = new Map() // 圖塊編號 → 最後一次用到的時間（秒）
    this.isQueryDirty = true // 形狀加了、拿掉了：射線查詢前要先更新（每次都更新很慢）
    this.isKeeping = false // 固定形狀先不丟（一次丟很多，下一步要 40 毫秒）：開場跑進來的時候（main.js）
    this.time = 0
  }

  /** 載入 Rapier（WebAssembly），建立前要先等它 */
  static async load() {
    const { default: rapier } = await import('@dimforge/rapier3d-compat')
    await rapier.init()
    RAPIER = rapier
  }

  // public

  /** 地下城重新產生：丟掉全部固定形狀（會再依需要建立） */
  clearStatics() {
    this.bodies.forEach(body => body.isSleeping() && body.setEnabled(false))
    if (this.building) this._removeColliders(this.building.list)
    this.building = null
    this.wanted.clear()
    this.statics.forEach(list => this._removeColliders(list))
    this.statics.clear()
    this.usedAt.clear()
    this.isQueryDirty = true
  }

  /** 圖塊 n 剛產生好（之前是空的）：如果已經建過空的形狀就丟掉，下次用到再建 */
  dropTile(n) {
    this.wanted.delete(n)
    if (this.building?.n === n) {
      this._removeColliders(this.building.list)
      this.building = null
    }
    const list = this.statics.get(n)
    if (!list) return
    this._freeze(n)
    this._removeColliders(list)
    this.statics.delete(n)
    this.usedAt.delete(n)
    this.isQueryDirty = true
  }

  /** 確保 (x, z) 周圍的圖塊有固定形狀 */
  ensure(x, z, range = 1) {
    this._cellsAt(x, z, range).forEach(cell => {
      const list = this.statics.get(cell.n) ?? this._createTile(cell)
      this.statics.delete(cell.n) // 重新放到最後面 = 最近用過
      this.statics.set(cell.n, list)
      this.usedAt.set(cell.n, performance.now() / 1000)
    })
  }

  /** 每個畫面：玩家附近還沒有形狀的圖塊排進去，一點一點建（budget 毫秒），走到時已經好了 */
  prepare(x, z) {
    this._cellsAt(x, z, this.ahead).forEach(cell => {
      if (!this.dungeon.isBuilt(cell)) return
      if (this.statics.has(cell.n)) this.usedAt.set(cell.n, performance.now() / 1000) // 還在附近：不要丟掉
      else this.wanted.set(cell.n, cell)
    })
    this.work(this.budget)
  }

  /** (x, z) 底下的形狀都建好了：可以放東西，不用臨時建一整塊 */
  isReadyAt(x, z) {
    return this._cellsAt(x, z, 1).every(cell => this.statics.has(cell.n))
  }

  /** 走進起點房之前（main.js）：這些圖塊的形狀先分好幾個畫面建好，放物件時才不用一次建；回傳還有沒有 */
  prebuild(cells, ms) {
    cells.forEach(cell => this.statics.has(cell.n) || this.wanted.set(cell.n, cell))
    this.work(ms)
    return this.wanted.size > 0
  }

  /** 排隊的圖塊建幾毫秒 */
  work(ms) {
    const end = performance.now() + ms
    while (performance.now() < end) {
      if (!this.building) {
        const [cell] = this.wanted.values()
        if (!cell) return
        this._startTile(cell)
      }
      if (this.building.steps.next().done) this._finishTile()
    }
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
    this.bodies.add(body)
    this.isQueryDirty = true
    return body
  }

  removeBody(body) {
    this.bodies.delete(body)
    this.world.removeRigidBody(body)
    this.isQueryDirty = true
  }

  /** 推動、打飛一個物件：凍結中的先解除 */
  push(body, velocity) {
    const p = body.translation()
    this.ensure(p.x, p.z)
    body.setEnabled(true)
    body.setLinvel(velocity, true)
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

  /**
   * 除錯用的測距：同 hit，但地上的物件也算，而且可以很遠（沿路的圖塊需要時才建立固定形狀）
   * 回傳 { distance, surface, body }：body = 打到的物件（場景 = null）；max 公尺內沒碰到 = null
   * 沿路有圖塊還沒有形狀 = undefined：排進去慢慢建（prepare），下次再量
   */
  probe(origin, direction, max) {
    const part = 6 // 一段一段往前找，碰到就停：平常只會用到身邊已經有的圖塊
    for (let from = 0; from < max; from += part) {
      const start = { x: origin.x + direction.x * from, y: origin.y + direction.y * from, z: origin.z + direction.z * from }
      const missing = this._cellsAt(start.x, start.z, 1).filter(cell => !this.statics.has(cell.n))
      if (missing.length) {
        missing.filter(cell => this.dungeon.isBuilt(cell)).forEach(cell => this.wanted.set(cell.n, cell))
        return undefined
      }
      this.ensure(start.x, start.z)
      if (this.isQueryDirty) {
        this.world.updateSceneQueries()
        this.isQueryDirty = false
      }
      const hit = this.world.castRay(new RAPIER.Ray(start, direction), Math.min(part, max - from), true)
      if (!hit) continue
      const body = hit.collider.parent()
      return { distance: from + hit.timeOfImpact, surface: this.surfaces.get(hit.collider.handle) ?? 'stone', body: this.bodies.has(body) ? body : null }
    }
    return null
  }

  /** 前進 delta 秒（固定步長）；全部靜止時不用算 */
  update(delta, bodies) {
    this._thaw()
    const awake = bodies.filter(body => body.isEnabled() && !body.isSleeping())
    if (!this.isKeeping) this._prune(Math.max(this.maxTiles, awake.length * 4))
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
      const before = awake.map(body => body.linvel())
      awake.forEach((body, k) => {
        const isFast = Math.hypot(before[k].x, before[k].y, before[k].z) > this.ccdSpeed
        if (isFast !== body.isCcdEnabled()) body.enableCcd(isFast)
      })
      this.world.step()
      awake.forEach((body, k) => this._checkImpact(body, before[k]))
      this.isQueryDirty = true // 會動的東西動了
      this.time -= STEP
      awake.forEach(body => this._rest(body))
    }
  }

  // internal

  /** 這一步的速度突然改變（扣掉重力）= 撞到東西 */
  _checkImpact(body, before) {
    if (Math.hypot(before.x, before.y, before.z) < this.minSpeed) return
    const v = body.linvel()
    const speed = Math.hypot(v.x - before.x, v.y - before.y + this.gravity * STEP, v.z - before.z)
    if (speed >= this.minImpact) this.onImpact?.(body, speed, this._touching(body))
  }

  /** 物件碰到的固定形狀是什麼（stone、wood、metal、soft）；沒有碰到（撞到別的物件）= stone */
  _touching(body) {
    let surface = 'stone'
    for (let k = 0; k < body.numColliders(); k++) {
      this.world.contactPairsWith(body.collider(k), other => {
        surface = this.surfaces.get(other.handle) ?? surface
      })
    }
    return surface
  }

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

  /** (x, z) 周圍 range 公尺碰得到的圖塊 */
  _cellsAt(x, z, range) {
    return [...new Set([[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz]) => this.dungeon.getCell(x + sx * range, z + sz * range)))].filter(Boolean)
  }

  /** 物件底下的圖塊 */
  _groundOf(body) {
    const p = body.translation()
    return this._cellsAt(p.x, p.z, 0.5)
  }

  /** 圖塊 n 的形狀要丟掉了：先凍結上面靜止的物件 */
  _freeze(n) {
    this.bodies.forEach(body => {
      if (body.isEnabled() && body.isSleeping() && this._groundOf(body).some(cell => cell.n === n)) body.setEnabled(false)
    })
  }

  /** 底下的圖塊都建回來了：解除凍結，繼續靜止 */
  _thaw() {
    this.bodies.forEach(body => {
      if (body.isEnabled() || !this._groundOf(body).every(cell => this.statics.has(cell.n))) return
      body.setEnabled(true)
      body.sleep()
    })
  }

  /** 丟掉最久沒用到的圖塊（最近 keepTime 秒用過的不丟） */
  _prune(max) {
    const old = performance.now() / 1000 - this.keepTime
    for (const [n, list] of this.statics) {
      if (this.statics.size <= max) return
      if (this.usedAt.get(n) > old) continue // 還在用
      this._freeze(n)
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

  /** 馬上要用：一次建完（已經慢慢建到一半的接著建完） */
  _createTile(cell) {
    if (this.building?.n !== cell.n) {
      const list = []
      for (const _ of this._tileSteps(cell, list)); // 全部做完
      this.wanted.delete(cell.n)
      this.isQueryDirty = true
      return list
    }
    while (!this.building.steps.next().done);
    return this._finishTile()
  }

  _startTile(cell) {
    const list = []
    this.building = { n: cell.n, list, steps: this._tileSteps(cell, list) }
  }

  _finishTile() {
    const { n, list } = this.building
    this.building = null
    this.wanted.delete(n)
    this.statics.set(n, list)
    this.usedAt.set(n, performance.now() / 1000)
    this.isQueryDirty = true // 整塊建好才更新射線查詢（每次更新都很慢）
    return list
  }

  /** 一個圖塊的固定形狀：石塊、擺設，底下再墊一層地板（萬一掉進石縫）；每加一個就停一下（yield），可以分好幾個畫面做 */
  *_tileSteps(cell, list) {
    const { solids } = this.dungeon.tiles[cell.n - 1]
    const half = this.dungeon.layout.tileSize / 2
    const add = (desc, material) => {
      if (!desc) return
      const collider = this.world.createCollider(desc.setFriction(this.friction).setRestitution(this.restitution))
      if (surfaceOf(material) !== 'stone') this.surfaces.set(collider.handle, surfaceOf(material))
      list.push(collider)
    }
    const p = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const s = new THREE.Vector3()
    for (const { matrix, w, h, d } of solids.boxes) {
      matrix.decompose(p, q, s)
      add(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(p.x + cell.x, p.y, p.z + cell.z).setRotation(q))
      yield
    }
    for (const points of solids.hulls) {
      const desc = RAPIER.ColliderDesc.convexHull(points) // 太扁的點會回傳 null
      add(desc?.setTranslation(cell.x, 0, cell.z), points.material)
      yield
    }
    add(RAPIER.ColliderDesc.cuboid(half, 0.5, half).setTranslation(cell.x, -0.55, cell.z))
  }
}

export { RAPIER }
