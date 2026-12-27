import * as THREE from 'three'
import { createRandom, mixSeed } from './random.js'
import { TileBuilder } from './tileBuilder.js'
import { DIRS } from './layout.js'
import { planQuests } from './questPlan.js'
import { DOOR_MAX } from './openings.js'
import { nextFrame } from '../ui/loadingScreen.js'

const WALL = 0.8 // 牆的前後兩面離兩塊圖塊的交界多遠（牆厚 1.125，扣掉缺角的石頭）
const DOOR_HALF = DOOR_MAX + 0.3 // 洞口最寬的範圍（半寬；算看得到哪些圖塊用，寧可多算）

/**
 * DungeonBuilder：依 layout（layout.js）把每個圖塊產生出來、放到世界座標
 * - 每個圖塊的擺設用「地下城種子 + 圖塊編號」的亂數（同一個種子 = 同一個地下城）
 * - 碰撞依圖塊分開存，查詢時只看所在圖塊與周圍 8 塊
 * - 一間一間產生：begin 之後用 buildRooms（載入時，顯示進度）或 work（遊戲中每個畫面做幾毫秒），還沒產生的房間 isBuilt = false
 */
export class DungeonBuilder {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      materials: null, // createDungeonMaterials()
      tile: {}, // TileBuilder 的選項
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
    this.tileBuilder = new TileBuilder({ ...this.tile, materials: this.materials })
    this.root = new THREE.Group()
    this.root.name = 'dungeon'
    this.layout = null
    this.tiles = [] // 依圖塊編號：{ cell, group, colliders, spots: { kind, position }[]（世界座標）, solids（圖塊座標） }
    this.torches = [] // 全部火把（世界座標）：{ position, normal, cell }；牆上的另外有 prop、matrix、isTaken（被拿走了）
    this.features = [] // 任務用的東西（世界座標，見 tileBuilder.js 的 features）：{ kind, position, cell, matrix?, torches?, collider? }
    this.taken = new Set() // 被拿走的火把（torch.key）：換畫質重建時還是拿走的
    this.lit = new Set() // 玩家點燃的營火（torch.key）：換畫質重建時還是燒著的
    this.waiting = new Map() // 還沒產生的房間 → 要產生的圖塊
    this.job = null // 產生到一半的房間：{ room, cells, steps }
    this.wall = this.tileBuilder.wall // 牆厚（產生隔牆的途中 tileBuilder.wall 會暫時變薄）
    this._near = []

    // 5. init
    this.init()
  }

  init() {
    this.scene.add(this.root)
  }

  // public

  /** 產生整個地下城（會先清掉舊的）；每隔一小段時間讓瀏覽器更新畫面，onProgress(0 ~ 1) 回報進度 */
  async build(layout, onProgress = () => {}) {
    this.begin(layout)
    await this.buildRooms([...this.waiting.keys()], onProgress)
  }

  /** 清掉舊的、規劃好新的（門、洞口），還沒有任何房間 */
  begin(layout) {
    if (layout !== this.layout) {
      // 換畫質 = 同一個 layout
      this.taken.clear()
      this.lit.clear()
    }
    this.tileBuilder.hallStyle = layout.hallStyle ?? 'tree' // 中央大廳：'tree' = 大樹、'pool' = 大水池
    this.tileBuilder.coldFires = createRandom(mixSeed(layout.seed, 7919)).chance(0.5) ? 0.6 : 0 // 一半的地圖：營火有六成沒有火
    this.clear()
    this.layout = layout
    this.tileBuilder.half = layout.tileSize / 2
    planQuests(layout) // 先決定房間的用途（沒有牆的門要避開特殊房），再算洞口
    this.tileBuilder.planOpenings(layout)
    const empty = cell => ({ cell, group: new THREE.Group(), soil: [], map: [], colliders: [], spots: [], solids: { boxes: [], hulls: [] } })
    this.tiles = layout.cells.map(empty) // 依圖塊編號；空地、樓梯往上延伸的那一格（整條樓梯由入口那一格蓋）一直是空的，其他的產生好就換掉
    layout.rooms.forEach(room => {
      const cells = room.cells.filter(cell => !cell.isVoid && !cell.isStairsPart)
      if (!cells.length) return
      const start = cells.find(cell => cell.isStart)
      if (start) cells.unshift(...cells.splice(cells.indexOf(start), 1)) // 起點房：擺設的座標以起點那一塊為原點（崩塌的門在它南邊）
      this.waiting.set(room, cells)
    })
  }

  /** 全部房間都產生好了 */
  get isComplete() {
    return !!this.layout && !this.waiting.size
  }

  /** 這一塊的房間產生好了沒（空地 = 好了） */
  isBuilt(cell) {
    return !this.waiting.has(cell.room)
  }

  /** 載入時：產生這幾間，每隔一小段時間讓瀏覽器更新畫面 */
  async buildRooms(rooms, onProgress = () => {}, onRoom) {
    const list = rooms.filter(room => this.waiting.has(room))
    const { layout } = this
    for (let k = 0; k < list.length; k++) {
      while (this.waiting.has(list[k])) {
        this.work(80, () => list[k], onRoom)
        onProgress((k + (this.waiting.has(list[k]) ? 0.5 : 1)) / list.length)
        await nextFrame()
        if (this.layout !== layout) return // 途中換了一座
      }
    }
  }

  /**
   * 產生房間，做到 ms 毫秒就停（一間可以分好幾次做）
   * 整間擺設一起規劃（tileBuilder.js 的 roomSteps），結果還是一塊一塊的；先後順序不影響結果（每間有自己的亂數）
   * @param {(waiting: Map) => object} pick 下一間要做哪一間
   * @param {(cells: object[]) => void} onRoom 做好一間
   */
  work(ms, pick, onRoom) {
    const end = performance.now() + ms
    while (this.waiting.size && performance.now() < end) {
      if (!this.job) {
        const room = pick(this.waiting)
        if (!this.waiting.has(room)) return // 指定的那一間做完了
        this._startRoom(room)
      }
      const { done, value } = this.job.steps.next()
      if (done) this._finishRoom(value, onRoom)
    }
  }

  /** 馬上要用：這一間一次做完（做到一半的那一間先做完） */
  finishRoom(room, onRoom) {
    while (this.waiting.has(room)) {
      if (!this.job) this._startRoom(room)
      const { done, value } = this.job.steps.next()
      if (done) this._finishRoom(value, onRoom)
    }
  }

  _startRoom(room) {
    const { seed } = this.layout
    const cells = this.waiting.get(room)
    this.job = { room, cells, steps: this.tileBuilder.roomSteps(cells, cell => createRandom(mixSeed(seed, cell.n)), createRandom(mixSeed(seed, 70000 + room.id))) }
  }

  _finishRoom(results, onRoom) {
    const { room, cells } = this.job
    this.job = null
    results.forEach((result, k) => this._addTile(cells[k], result))
    this.waiting.delete(room)
    onRoom?.(cells)
  }

  /** 一塊產生好的圖塊：移到世界座標，碰撞、火把、任務的東西換成世界座標 */
  _addTile(cell, { group, colliders, torches, spots, solids, features, soil, map, ceilingAt }) {
    group.position.set(cell.x, 0, cell.z)
    group.name = `tile_${cell.n}`
    this.root.add(group)
    const world = colliders.map(c => (c.type === 'box' ? { ...c, minX: c.minX + cell.x, maxX: c.maxX + cell.x, minZ: c.minZ + cell.z, maxZ: c.maxZ + cell.z } : { ...c, x: c.x + cell.x, z: c.z + cell.z }))
    this.tiles[cell.n - 1] = { cell, group, soil, map, ceilingAt, colliders: world, spots: spots.map(s => ({ ...s, position: s.position.add(group.position) })), solids }
    const made = torches.map((t, k) => {
      const key = `${cell.n}_${k}` // 哪一塊的第幾支：換畫質重建也一樣
      this.torches.push({ ...t, key, position: t.position.add(group.position), matrix: t.matrix?.premultiply(new THREE.Matrix4().makeTranslation(group.position)), cell })
      if (this.taken.has(key)) this._hideTorch(this.torches.at(-1))
      if (this.lit.has(key)) this.torches.at(-1).isLit = true
      return this.torches.at(-1)
    })
    const toWorld = new THREE.Matrix4().makeTranslation(group.position)
    features.forEach(f => this.features.push({ ...f, cell, position: f.position.clone().add(group.position), matrix: f.matrix?.clone().premultiply(toWorld), torches: f.torches?.map(t => made[torches.indexOf(t)]), collider: world[colliders.indexOf(f.collider)] }))
  }

  /** 點燃沒有火的營火 */
  lightFire(torch) {
    torch.isLit = true
    this.lit.add(torch.key)
  }

  /** 篝火、火盆熄滅（陷阱）：可以再用火把點燃 */
  putOutFire(torch) {
    torch.isLit = false
    this.lit.delete(torch.key)
  }

  /** 把牆上的火把拿走（托架留著） */
  takeTorch(torch) {
    this.taken.add(torch.key)
    this._hideTorch(torch)
  }

  /** 拿掉一個碰撞（柵欄打開） */
  removeCollider(cell, collider) {
    const tile = this.tiles[cell.n - 1]
    tile.colliders = tile.colliders.filter(c => c !== collider)
  }

  /** (x, z) 的天花板底面多高（出口的樓梯上比較高）；地下城外 = Infinity */
  ceilingAt(x, z) {
    const cell = this.getCell(x, z)
    const tile = cell && this.tiles[cell.n - 1]
    return tile?.ceilingAt ? tile.ceilingAt(x - cell.x, z - cell.z) : Infinity
  }

  /** 加回一個碰撞（柵欄關上，測試用） */
  addCollider(cell, collider) {
    const tile = this.tiles[cell.n - 1]
    if (!tile.colliders.includes(collider)) tile.colliders.push(collider)
  }

  /** 世界座標 (x, z) 在哪個圖塊；在地下城外 = null */
  getCell(x, z) {
    const { size, tileSize } = this.layout
    const i = Math.round(-x / tileSize)
    const j = Math.round(z / tileSize)
    if (i < 0 || j < 0 || i >= size || j >= size) return null
    return this.layout.cells[j * size + i]
  }

  /**
   * 聲音走的路（牆會擋住聲音）：從 from 走到 to，只能穿過洞口；同一間房間沒有牆的交界整條都通（不是「門」）
   * 先用 Dijkstra 找要經過哪些洞口，再把路拉直：看得到的就直接走過去（大房間裡不會繞到交界的正中間）
   * 回傳 { distance: 走的路有多長（每穿過一個真的洞口再多算 DOOR_LOSS 公尺）, toward: 聲音從哪個方向來（拉直後的第一個轉彎點；看得到 = 聲源本身）, points: 沿路的轉彎點（洞口的中心…，最後是 to） }
   * toCell = 聲源在哪個圖塊（不給 = 用位置找；出口樓梯頂在圖塊外面，要給）
   */
  soundPath(from, to, toCell = this.getCell(to.x, to.z)) {
    const start = this.getCell(from.x, from.z)
    // 聲源在那一間的哪一塊：用位置找最近的（出口樓梯頂的聲音記在下面那一塊，不換的話走到上面會以為要繞回下面，越近反而越遠）
    if (toCell?.room) toCell = toCell.room.cells.reduce((a, b) => (Math.hypot(b.x - to.x, b.z - to.z) < Math.hypot(a.x - to.x, a.z - to.z) ? b : a), toCell)
    if (!start || !toCell || start === toCell || (toCell === this.getCell(to.x, to.z) && this.isLineOpen(from, to))) return { distance: from.distanceTo(to), toward: to, points: [to] }
    const { size } = this.layout
    const half = this.layout.tileSize / 2
    const DOOR_LOSS = 2
    const doorOf = (cell, d) => {
      const { door = 0, isGone } = cell.openings?.[d.key] ?? {}
      const offset = isGone ? 0 : (d.x ? -d.x : d.z) * door // 洞口中心偏多少（東西牆 = z、南北牆 = x）
      return new THREE.Vector3(cell.x + d.x * half + (d.x ? 0 : offset), from.y, cell.z + d.z * half + (d.x ? offset : 0))
    }
    // Dijkstra：節點 = 洞口；圖塊不多，每次重算就好
    const best = new Map() // 洞口的 key → { distance, at, prev }
    const queue = []
    const neighbor = (cell, d) => {
      const [i, j] = [cell.i + d.di, cell.j + d.dj]
      return i < 0 || j < 0 || i >= size || j >= size ? null : this.layout.cells[j * size + i]
    }
    const push = (cell, d, distance, prev) => {
      const next = neighbor(cell, d)
      if (!next) return // 出口往外的洞口
      const key = [cell.n, next.n].sort((a, b) => a - b).join('-') // 兩邊共用同一個洞口
      if ((best.get(key)?.distance ?? Infinity) <= distance) return
      const isDoor = !cell.openings?.[d.key]?.isGone
      const entry = { distance, at: doorOf(cell, d), next, prev, isDoor }
      best.set(key, entry)
      queue.push(entry)
    }
    const lossOf = (cell, d) => (cell.openings?.[d.key]?.isGone ? 0 : DOOR_LOSS)
    DIRS.filter(d => start.mask & d.bit).forEach(d => push(start, d, from.distanceTo(doorOf(start, d)) + lossOf(start, d), null))
    let result = null
    while (queue.length) {
      queue.sort((a, b) => a.distance - b.distance)
      const entry = queue.shift()
      const { distance, at, next } = entry
      if (result && distance >= result.distance) break
      if (next === toCell) {
        const total = distance + at.distanceTo(to)
        if (!result || total < result.distance) result = { distance: total, last: entry }
        continue
      }
      DIRS.filter(d => next.mask & d.bit).forEach(d => {
        const door = doorOf(next, d)
        if (door.distanceTo(at) > 0.1) push(next, d, distance + at.distanceTo(door) + lossOf(next, d), entry)
      })
    }
    if (!result) return { distance: Infinity, toward: to, points: [to] }
    const points = [to]
    let doors = 0
    for (let e = result.last; e; e = e.prev) {
      points.unshift(e.at)
      if (e.isDoor) doors++
    }
    // 拉直：每次走到看得到的最遠那一點
    let distance = doors * DOOR_LOSS
    let at = from
    let toward = null
    for (let k = 0; k < points.length; ) {
      const far = this.farthestOpen(at, points, k)
      distance += at.distanceTo(points[far])
      toward ??= points[far]
      at = points[far]
      k = far + 1
    }
    return { distance, toward, points }
  }

  /** 從 at 直線看得到 points[k] 以後的哪一點（最遠的那個；都看不到 = k）；walk = isLineOpen 走路用的選項 */
  farthestOpen(at, points, k = 0, walk = null) {
    for (let n = points.length - 1; n > k; n--) if (this.isLineOpen(at, points[n], walk)) return n
    return k
  }

  /**
   * from → to 這條直線（只看 x、z）有沒有被圖塊之間的牆擋住：沿著直線一塊一塊走，每個交界都要從洞口穿過去
   * - 同一間房間沒有牆的交界：整條都通（那一頭接著牆的話扣掉牆厚）
   * - 隔牆、沒有洞口的牆、地下城外：擋住
   * walk = { r } 走路用（身體半徑 r）：牆有厚度，前後兩面都要在洞口最窄的地方裡面；不給 = 視線（只看交界那一面、洞口大概的寬度）
   * 圖塊裡面的擺設不算（走路靠碰撞推開）
   */
  isLineOpen(from, to, walk = null) {
    const { size, tileSize: T, cells } = this.layout
    const half = T / 2
    const { wall } = this
    const r = walk?.r ?? 0
    let cell = this.getCell(from.x, from.z)
    if (!cell || cell.isVoid) return false
    const a = [-from.x / T, from.z / T]
    const b = [-to.x / T, to.z / T]
    const hits = [] // 穿過的交界：格子座標 k + 0.5 的地方
    for (const axis of [0, 1]) {
      const [p, q] = [a[axis], b[axis]]
      const s = Math.sign(q - p)
      if (!s) continue
      for (let k = Math.round(p) + s * 0.5; s > 0 ? k < q : k > q; k += s) hits.push({ t: (k - p) / (q - p), k, axis, s })
    }
    hits.sort((u, v) => u.t - v.t)
    const pointAt = t => [from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t]
    for (const { t, k, axis, s } of hits) {
      const d = DIRS.find(d => (axis === 0 ? d.di === s && !d.dj : d.dj === s && !d.di))
      const next = cell.i + d.di < 0 || cell.j + d.dj < 0 || cell.i + d.di >= size || cell.j + d.dj >= size ? null : cells[(cell.j + d.dj) * size + cell.i + d.di]
      if (!next || next.isVoid || !(cell.mask & d.bit)) return false
      const opening = cell.openings?.[d.key]
      // 沿著牆的座標（相對於這一塊的中心）：東西牆 = z、南北牆 = x
      const along = t => {
        const [x, z] = pointAt(THREE.MathUtils.clamp(t, 0, 1))
        return d.x ? z - cell.z : x - cell.x
      }
      if (!opening || opening.isGone) {
        const u = along(t)
        const end = DIRS.find(o => (d.x ? o.z === Math.sign(u) : o.x === Math.sign(u))) // 靠近的那一頭
        const isOpenEnd = end && cell.openings?.[end.key]?.isGone && next.openings?.[end.key]?.isGone // 那一頭也是同一間房間：沒有牆
        if (!isOpenEnd && Math.abs(u) > half - wall - r) return false
      } else if (!walk) {
        const center = (d.x ? -d.x : d.z) * opening.door
        if (Math.abs(along(t) - center) > DOOR_MAX + (opening.extra ?? 0) - 0.4) return false
      } else {
        // 洞口最窄的地方（身體高度以下的那幾排）
        const sign = d.x ? -d.x : d.z
        const low = (opening.voids ?? []).filter(v => v.y0 < 1.2 && v.u0 <= opening.door && v.u1 >= opening.door) // 旁邊的破洞不算
        if (!low.length) return false
        const [u0, u1] = [Math.max(...low.map(v => v.u0)), Math.min(...low.map(v => v.u1))]
        const [lo, hi] = sign > 0 ? [u0, u1] : [-u1, -u0]
        const span = b[axis] - a[axis]
        for (const face of [-wall, wall]) {
          const u = along((k + face / T - a[axis]) / span)
          if (u < lo + r || u > hi - r) return false
        }
      }
      cell = next
    }
    return true
  }

  /** (x, z) 踩在什麼上面：'soil' = 土（墓碑房、大樹下面）、'stone' = 石板（腳步聲用） */
  surfaceAt(x, z) {
    const cell = this.getCell(x, z)
    const tile = cell && this.tiles[cell.n - 1]
    if (!tile?.soil?.length) return 'stone'
    const [u, v] = [x - cell.x, z - cell.z]
    return tile.soil.some(([x0, x1, z0, z1]) => u > x0 - 0.05 && u < x1 + 0.05 && v > z0 - 0.05 && v < z1 + 0.05) ? 'soil' : 'stone'
  }

  /** (x, z) 附近（所在圖塊與周圍 8 塊）的碰撞 */
  getColliders(x, z) {
    const { size, tileSize } = this.layout
    const ci = Math.round(-x / tileSize)
    const cj = Math.round(z / tileSize)
    this._near.length = 0
    for (let j = cj - 1; j <= cj + 1; j++) {
      for (let i = ci - 1; i <= ci + 1; i++) {
        if (i < 0 || j < 0 || i >= size || j >= size) continue
        this._near.push(...this.tiles[j * size + i].colliders)
      }
    }
    return this._near
  }

  /**
   * 只畫從 (x, z) 看得到的圖塊：牆不透光，其他圖塊只能從一個個洞口、牆上的破洞看過去
   * 從所在的圖塊開始，每穿過一個洞口，視野就縮成那個洞口的範圍，縮到沒有就停
   * 霧濃到剩不到 0.5% 的距離以外也不畫
   * @returns {(cell: object) => boolean} 圖塊看不看得到
   */
  updateVisibility(x, z, fogDensity = 0) {
    const visible = this.visibleCells(x, z, fogDensity)
    const start = this.getCell(x, z)
    this.tiles.forEach(({ cell, group }) => (group.visible = !start || visible.has(cell)))
    return cell => !start || visible.has(cell)
  }

  /** 從 (x, z) 看得到哪些圖塊（不改任何東西；main.js 用來判斷看不看得到有夜空的圖塊） */
  visibleCells(x, z, fogDensity = 0) {
    const { size, cells, tileSize } = this.layout
    const visible = new Set()
    const cross = (a, b) => a.x * b.z - a.z * b.x
    const start = this.getCell(x, z)
    const home = start?.room?.cells ?? (start ? [start] : []) // 所在的整間房間：房間是長方形，裡面沒有牆，整間都看得到
    const seen = new Map() // 圖塊 → 已經用哪些視野看過了（新的視野被舊的包住 = 不用再看一次；大房間裡有很多條路會走到同一塊）
    const visit = (cell, view, depth) => {
      const gap = Math.hypot(Math.max(0, Math.abs(cell.x - x) - tileSize / 2), Math.max(0, Math.abs(cell.z - z) - tileSize / 2))
      if (gap * fogDensity > 2.3) return
      const views = seen.get(cell) ?? []
      if (views.some(w => !w || (view && cross(w.a, view.a) >= -1e-9 && cross(view.b, w.b) >= -1e-9))) return
      views.push(view)
      seen.set(cell, views)
      visible.add(cell)
      if (depth > size * 2) return
      DIRS.forEach(d => {
        const wallHoles = !(cell.mask & d.bit) && cell.wallHoles?.[d.key] // 沒有洞口的牆上的小破洞：只能從破洞看過去
        if (!(cell.mask & d.bit) && !wallHoles) return
        const half = tileSize / 2
        const px = cell.x + d.x * half - x // 這一邊的中點（相對於眼睛）
        const pz = cell.z + d.z * half - z
        const { door, extra, holes, isGone } = wallHoles ? { door: 0, extra: 0, holes: wallHoles.holes, isGone: false } : cell.openings[d.key]
        const ahead = px * d.x + pz * d.z
        const next = cells[(cell.j + d.dj) * size + cell.i + d.di]
        if (isGone) {
          // 同一間房間裡沒有牆的那一邊：整個邊都是開的（沒有牆的厚度）
          if (home.includes(next) || ahead <= 0.01) return // 所在的房間一開始就全部畫了；在身後的不算
          let [a, b] = [{ x: px - d.z * half, z: pz + d.x * half }, { x: px + d.z * half, z: pz - d.x * half }]
          if (cross(a, b) < 0) [a, b] = [b, a]
          if (view) {
            if (cross(view.a, a) < 0) a = view.a
            if (cross(view.b, b) > 0) b = view.b
            if (cross(a, b) <= 0) return
          }
          visit(next, { a, b }, depth + 1)
          return
        }
        if (ahead < 1.5) {
          // 就在洞口裡：整個隔壁都看得到；已經在身後的洞口不算
          if (!wallHoles && ahead > -1.5 && Math.abs(px * d.z - pz * d.x + door) < DOOR_HALF + extra && !visible.has(next)) visit(next, null, depth + 1)
          return
        }
        ;[...(wallHoles ? [] : [{ u0: door - DOOR_HALF - extra, u1: door + DOOR_HALF + extra }]), ...holes].forEach(({ u0, u1 }) => {
          // 牆很厚（兩塊加起來 2.25 m）：視線要同時穿過牆的前後兩面，斜著看就看不穿破洞
          let out = view
          for (const v of [-WALL, WALL]) {
            // 沿著牆的方向 = (d.z, -d.x)；邊緣的石頭會往內縮，多算一點
            const at = u => ({ x: px + d.x * v + d.z * u, z: pz + d.z * v - d.x * u })
            let [a, b] = [at(u0 - 0.4), at(u1 + 0.4)]
            if (cross(a, b) < 0) [a, b] = [b, a]
            if (out) {
              if (cross(out.a, a) < 0) a = out.a
              if (cross(out.b, b) > 0) b = out.b
              if (cross(a, b) <= 0) return
            }
            out = { a, b }
          }
          visit(next, out, depth + 1)
        })
      })
    }
    home.forEach(cell => visible.add(cell))
    home.forEach(cell => visit(cell, null, 0))
    // 看得到房間的一塊 = 整間都畫（擺設整間一起放，會跨過圖塊的交界）
    ;[...visible].forEach(cell => cell.room?.cells.forEach(other => !other.isVoid && visible.add(other)))
    return visible
  }

  /** 火把跟整個圖塊合併在一起：把它那幾段的頂點縮成一個點就看不到了 */
  _hideTorch(torch) {
    torch.isTaken = true
    torch.pieces.forEach(({ mesh, start, count }) => {
      const position = mesh.geometry.getAttribute('position')
      for (let k = start; k < start + count; k++) position.setXYZ(k, 0, 0, 0)
      position.addUpdateRange(start * 3, count * 3)
      position.needsUpdate = true
    })
  }

  /** 清掉目前的地下城（材質共用，不清） */
  clear() {
    this.job?.steps.return() // 做到一半的：收尾（tileBuilder 的暫時設定改回來）
    this.job = null
    this.waiting.clear()
    this.tiles.forEach(({ group }) => {
      group.traverse(obj => obj.geometry?.dispose())
      this.root.remove(group)
    })
    this.tiles = []
    this.torches = []
    this.features = []
    this.layout = null
  }
}
