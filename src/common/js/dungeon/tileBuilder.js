import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { DIRS, ROOM_HEIGHT, DOOR_HEIGHT, PARTITION_WALL } from './layout.js'
import { StoneBatch } from './stoneBlocks.js'
import { VineBatch } from './vines.js'
import { hullPoints, log } from './parts.js'
import { PropPool, moveHull } from './propPool.js'
import { STATUE_RADIUS, SHRINE_FRONT } from './monuments.js'
import { stairParts, gateParts } from './shrines.js'
import { poolRadius, poolParts, pillarParts, fallenParts, PLINTH } from './hall.js'
import { soilSteps, SOIL_HEIGHT } from './soil.js'
import { TORCH_IN_BRACKET } from './fires.js'
import { SEAT, seatAngle } from './camp.js'
import { chestSize, CHEST_SIZE } from './chest.js'
import { treeSteps, TREE, HILL, hillAt } from './tree.js'
import { puddleParts, dropParts, PUDDLE_Y, GRAVITY } from './water.js'
import { stone } from './rocks.js'
import { planOpening, planWallHoles, hasWallHole, splitRange, DOOR_MAX, EXIT_HALF, EXIT_LINTEL, EXIT_PAD } from './openings.js'
import { makeMatrix, finalize } from './geometry.js'
import { createRandom, mixSeed } from './random.js'

const QUOIN = 0.5 // 隔牆轉角的角石，交錯伸進旁邊的牆多長（公尺）
const PARTITION_END = CHEST_SIZE.w // 隔牆在房間裡面斷掉的那一頭，多伸出去一塊方石（約寶箱的寬度 1.35 m）

const UP = new THREE.Vector3(0, 1, 0)
/** 複製一個擺設樣板的幾何、擺到圖塊座標（ctx.addProp 記下來的） */
const copyProp = ({ source, matrix, tone }) => {
  const copy = source.clone().applyMatrix4(matrix)
  if (tone !== 1) {
    const { array } = copy.getAttribute('color')
    for (let k = 0; k < array.length; k++) array[k] *= tone
  }
  return copy
}
/** 0 ~ 1 的雜湊（同樣的數字 = 同樣的結果）：相鄰圖塊各自算，交界的東西才對得起來 */
const hash01 = (...values) => {
  let h = 2166136261
  values.forEach(v => (h = Math.imul(h ^ (Math.round(v * 100) | 0), 16777619)))
  h ^= h >>> 13
  h = Math.imul(h, 0x5bd1e995)
  h ^= h >>> 15
  return (h >>> 0) / 4294967296
}
const SHRINE_TORCH = 1.95 // 特殊雕像兩旁的火把台離雕像多遠（公尺）
const STAIRS = { half: EXIT_HALF, slope: 0.44, lintel: EXIT_LINTEL, lead: 2, escape: 3 } // 出口：通道半寬、每公尺升高多少、門口多高、天花板比樓梯提早多少開始升高、離洞口多遠算逃出去（公尺）
const LIFE_IN_GRAVEYARD = 4 // 墓碑房有幾處有生命氣息的土
const VINE_RATE = 0.6 // 牆上藤蔓的數量倍率（10 m 圖塊的牆比較多，面數要省一點）
const TRAP = { chance: 0.5, rise: 0.05, sink: 0.05, wall: 2 } // 陷阱石塊：幾成的圖塊有、比旁邊的石板凸出多少、踩下去陷到多低、離牆至少多遠
const START_CLEAR = 4 // 起點倒下的鐵柵欄：中心多遠以內不放地上的擺設、物件（火把不算）
const GATE = { width: 4.9, height: 4.4, depth: 0.5 } // 鐵柵欄（兩側、上面藏在石頭裡）；depth = 離牆面多深

/**
 * TileBuilder：依開口遮罩產生一個圖塊（尺寸、洞口、擺設規則見 SPEC.md）
 * 座標：圖塊原點在正中央地板上（範圍 -half ~ half），產生後由 DungeonBuilder 移到世界座標
 * 每一邊的座標框：u = 沿著牆（-half ~ half）、v = 從圖塊邊緣往內的深度（0 = 邊緣、wall = 牆內面）
 */
export class TileBuilder {
  static STAIR_SLOPE = STAIRS.slope // 出口的樓梯每公尺升高多少（entryStairs.js）

  constructor(options) {
    const def = {
      materials: null, // createDungeonMaterials() 的材質（全部圖塊共用）
      half: 8, // 圖塊半寬（圖塊大小的一半；DungeonBuilder 依 layout.tileSize 設定）
      wall: 1.125, // 牆厚
      height: ROOM_HEIGHT, // 天花板高
      holeHalf: 1.5, // 洞口半寬（牆在這裡斷開）
      broken: 0.8, // 洞口兩側崩壞的範圍（牆從這裡開始參差不齊）
      holeHeight: DOOR_HEIGHT, // 洞口高
      protrude: 0.25, // 牆面石塊最多凸出多少
      joint: 0.14, // 石縫多深（石塊後面的牆體往內縮多少）
      lane: 1.75, // 洞口到中央的淨空通道半寬
      center: 3, // 中央淨空區的半徑
      torchHeight: 2.4, // 火把支架離地多高
      // 畫質（quality.js）：只影響細緻程度，擺設的位置都一樣
      stoneDetail: 1, // 石塊格子大小的倍率（大 = 面數少）
      vineDensity: 1, // 藤蔓的密度（0 ~ 1）
      pebbleDensity: 1, // 地上小碎石的數量（0 ~ 1）
      isSimple: false, // 減過面的擺設、泥土
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.props = new PropPool()
    this.coldFires = 0 // 營火沒有火的機率（DungeonBuilder 依地圖設定）
  }

  // public

  /** 全部圖塊有洞口的邊：洞口的輪廓與牆上的破洞（openings.js），存在 cell.openings（方向 → 資料）；build 之前要先算好 */
  planOpenings(layout) {
    this.layout = layout
    const walls = this._planWalls(layout)
    layout.cells.forEach(cell => {
      cell.walls = walls(cell)
      cell.openings = Object.fromEntries(DIRS.filter(d => cell.mask & d.bit).map(d => [d.key, cell.gone?.has(d.key) ? this._goneOpening() : planOpening(layout, cell, d, this, false, cell.walls[d.key])]))
      // 沒有洞口的牆、隔壁是地塊：隨機開小破洞（cell.wallHoles：方向 → { voids, holes }）
      cell.wallHoles = Object.fromEntries(DIRS.filter(d => this._hasWallHole(cell, d)).map(d => [d.key, planWallHoles(layout, cell, d, this, cell.walls[d.key].rows)]).filter(([, v]) => v))
      // 起點（固定房）：背後（南邊，地圖的外圈）有一個跟出口一樣整齊的門，被崩塌的大石頭堵死了（假的，走不過去）
      if (!cell.isVoid && cell.room?.kind === 'start' && !(cell.mask & 4)) {
        // 門在起點房南邊那面牆的正中間（3 × 2：正中間那一塊）；u = 門的中心在這一塊南邊的座標框裡
        const cells = cell.room.cells
        const cx = cells.reduce((sum, c) => sum + c.x, 0) / cells.length
        const isBottom = cell.j === Math.min(...cells.map(c => c.j))
        const u = -(cx - cell.x) // 南邊的座標框：+u = -x
        if (isBottom && Math.abs(u) < this.half + EXIT_HALF + 0.5) {
          const shift = v => ({ ...v, u0: v.u0 + u, u1: v.u1 + u })
          const plan = planOpening(layout, cell, DIRS[2], this, true, cell.walls.S)
          cell.openings.S = { ...plan, door: plan.door + u, voids: plan.voids.map(shift), holes: plan.holes.map(shift), isBlocked: true, isEntry: layout.entry === 'gate' } // isEntry = 沒有堵死，看得到後面的樓梯
        }
      }
      // 安全房：北牆（地圖的外圈）有一道跟標題一樣的門，後面是往下一層的樓梯（佈景，走不過去）
      if (this._isCampEnd(cell)) cell.openings.N = { ...planOpening(layout, cell, DIRS[0], this, true, cell.walls.N), isBlocked: true, isEntry: true }
    })
  }

  /**
   * 每面牆的石塊排法（每排的高度、洞口上緣）：要接在一起的牆共用一組
   * - 大房間（C2 ~ C4）同一條直線上的牆（一排排石頭才接得起來）
   * - 洞口兩側的牆（破洞穿過兩面，排要對齊）
   * @returns {(cell) => Record<string, { rows: number[][], lintel: number, tall: number[][] }>} tall = 中央大廳（1.5 倍高）再往上的幾排
   */
  _planWalls({ cells, size, seed, exit }) {
    const at = (i, j) => (i >= 0 && j >= 0 && i < size && j < size ? cells[j * size + i] : null)
    const back = d => DIRS.find(o => o.x === -d.x && o.z === -d.z)
    const id = (cell, d) => (cell.n - 1) * 4 + DIRS.indexOf(d)
    const parent = new Map()
    const find = k => ((parent.get(k) ?? k) === k ? k : find(parent.get(k)))
    const join = (a, b) => {
      const [ra, rb] = [find(a), find(b)]
      if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb))
    }
    const isExitLike = new Set()
    cells.forEach(cell => DIRS.forEach(d => {
      if (cell.gone?.has(d.key)) return
      const next = at(cell.i + d.di, cell.j + d.dj)
      if ((cell.mask & d.bit || this._isPartition(cell, d) || (this.layout && this._hasWallHole(cell, d))) && next) join(id(cell, d), id(next, back(d))) // 隔牆、有小破洞的牆：兩面的石塊一排排對齊（缺口才對得起來）
      const plus = DIRS.find(o => o.x === d.z && o.z === -d.x) // 沿著牆的下一塊
      const side = at(cell.i + plus.di, cell.j + plus.dj)
      if (side && cell.room && side.room === cell.room && cell.room.cells.length > 1 && !side.gone?.has(d.key)) join(id(cell, d), id(side, d))
      // 隔牆轉彎：兩面牆用同一組排，轉角的角石才對得齊
      if (this._isPartition(cell, d)) {
        const turn = this._junction(cell, d, plus)
        if (turn?.count === 2 && !turn.isStraight && !(cell.mask & plus.bit)) join(id(cell, d), id(cell, plus))
      }
      if ((cell.mask & d.bit && (cell === exit || next === exit)) || (cell.isStart && d.key === 'S' && !(cell.mask & 4)) || (d.key === 'N' && cell.isCamp && cell !== exit)) isExitLike.add(id(cell, d))
    }))
    const exitLike = new Set([...isExitLike].map(find))
    const plans = new Map()
    const planOf = root => {
      if (!plans.has(root)) {
        const rng = createRandom(mixSeed(seed, 5500 + root))
        const lintel = exitLike.has(root) ? EXIT_LINTEL : this.holeHeight + rng.range(0.05, 0.25)
        const rows = [...splitRange(-0.06, lintel, 0.5, 0.95, rng), ...splitRange(lintel, this.height, 0.5, 0.8, rng)]
        plans.set(root, { rows, lintel, tall: splitRange(this.height, this.height * 1.5, 0.55, 0.95, rng) })
      }
      return plans.get(root)
    }
    return cell => Object.fromEntries(DIRS.map(d => [d.key, planOf(find(id(cell, d)))]))
  }

  /**
   * 相鄰的兩面牆都整面拿掉（沒有牆的門連著接）：那個轉角沒有牆會補到（南北牆包含轉角、東西牆只延伸到圖塊邊緣，兩面都拿掉了），
   * 四塊圖塊交界的柱子會缺一角 → 補一根跟牆一樣的石柱（四面都是石塊）
   */
  _buildGoneCorners(ctx) {
    const { cell, rng, colliders, stones } = ctx
    const { half, wall, height } = this
    const isGone = d => !!cell.openings?.[d.key]?.isGone
    const inner = half - wall
    const look = { hasBack: true, open: ['+x', '-x', '+y', '-y'], relief: 1.4, grid: 0.36, wear: 0.6 }
    DIRS.forEach((a, k) => {
      const b = DIRS[(k + 1) % 4]
      if (!isGone(a) || !isGone(b)) return
      if (cell.room?.cells.some(c => c.i === cell.i + a.di + b.di && c.j === cell.j + a.dj + b.dj)) return // 斜對角也是同一間（C4 的正中間）：沒有柱子
      const [cx, cz] = [(a.x + b.x) * (inner + wall / 2), (a.z + b.z) * (inner + wall / 2)]
      splitRange(-0.06, height + 0.3, 0.5, 0.95, rng).forEach(([y0, y1]) => {
        const size = wall - 0.03
        stones.block(makeMatrix(new THREE.Vector3(cx, (y0 + y1) / 2, cz), { y: rng.range(-0.03, 0.03) }), size, y1 - y0 - 0.025, size, rng, look)
      })
      colliders.push({ type: 'box', minX: cx - wall / 2, maxX: cx + wall / 2, minZ: cz - wall / 2, maxZ: cz + wall / 2 })
    })
  }

  /**
   * 隔牆（layout.js 的 addPartitions）轉彎的外角：兩面牆都只鋪到圖塊邊緣，轉角那一塊（牆厚 × 牆厚）由外側的圖塊補上
   * 角石跟兩邊的牆用同一組排（_planWalls），一排往 x、一排往 z 伸出去 QUOIN 公尺交錯咬合；兩邊的牆在那一排讓出位置（_buildSide 的 rowEnds）
   */
  _buildPartitionCorners(ctx) {
    const { cell, rng, colliders, stones, add } = ctx
    if (!cell.room?.partitions?.length || !this.layout) return
    const { half, protrude, joint } = this
    const wall = this.wall * PARTITION_WALL
    const look = { hasBack: true, open: ['+x', '-x'], grid: 0.36, wear: 0.5 }
    DIRS.forEach((a, k) => {
      const b = DIRS[(k + 1) % 4]
      if (!cell.openings?.[a.key]?.isGone || !cell.openings?.[b.key]?.isGone || this._junction(cell, a, b)?.count !== 2) return
      const [ax, az] = a.x ? [a, b] : [b, a]
      const side = this.layout.cells.find(c => c.i === cell.i + a.di && c.j === cell.j + a.dj)
      side.walls[b.key].rows.forEach(([y0, y1], n) => {
        const [along, across] = n % 2 ? [az, ax] : [ax, az]
        const [out, front] = [rng.range(0.02, protrude - 0.07), rng.range(0.02, protrude - 0.07)]
        const w = wall + out + QUOIN
        const d = wall + front
        const center = new THREE.Vector3(along.x, 0, along.z).multiplyScalar(half + QUOIN - w / 2).add(new THREE.Vector3(across.x, 0, across.z).multiplyScalar(half - d / 2))
        const gap = rng.range(0.02, 0.045)
        stones.block(makeMatrix(center.setY((y0 + y1) / 2), { y: Math.atan2(-across.x, -across.z) + rng.range(-0.012, 0.012) }), w - gap, y1 - y0 - gap, d, rng, look)
      })
      const [cx, cz] = [ax.x, az.z].map(s => s * (half - (wall - joint) / 2))
      add('mortar', new THREE.BoxGeometry(wall - joint, this.height + 0.45, wall - joint), new THREE.Matrix4().makeTranslation(cx, this.height / 2 + 0.075, cz)) // 石縫看進去的深色底
      const size = wall + protrude
      const [x, z] = [ax.x * (half - size / 2), az.z * (half - size / 2)]
      colliders.push({ type: 'box', minX: x - size / 2, maxX: x + size / 2, minZ: z - size / 2, maxZ: z + size / 2 })
    })
  }

  /** 隔牆一面的厚度 = wall × PARTITION_WALL；isThin 時暫時換掉 this.wall 再做 fn（末端也跟門口一樣參差不齊） */
  _thin(isThin, fn) {
    if (!isThin) return fn()
    const wall = this.wall
    this.wall = wall * PARTITION_WALL
    this.isThinWall = true
    try {
      return fn()
    } finally {
      this.wall = wall
      this.isThinWall = false
    }
  }

  /** 這面牆（沒有洞口）會不會開小破洞：隔壁是地塊（不是空地、地圖外面），出口的樓梯除外 */
  _hasWallHole(cell, d) {
    const { size, cells } = this.layout
    const [i, j] = [cell.i + d.di, cell.j + d.dj]
    const next = i >= 0 && j >= 0 && i < size && j < size ? cells[j * size + i] : null
    const isStairs = c => ['stairs', 'camp'].includes(c.room?.kind) || c.isExit || c.isStairsPart
    return !(cell.mask & d.bit) && !cell.isVoid && !!next && !next.isVoid && !isStairs(cell) && !isStairs(next) && hasWallHole(this.layout, cell, d)
  }

  /** 起點房最下面一排、南邊是牆的那幾塊（崩塌的入口那面牆：只掛左右對稱、熄滅的火把，不放特殊雕像） */
  _isStartWall(cell) {
    const cells = cell.room?.cells
    return cell.room?.kind === 'start' && !(cell.mask & 4) && cell.j === Math.min(...cells.map(c => c.j))
  }

  /** 安全房最裡面（北邊）那一塊：北牆有往下一層的門 */
  _isCampEnd(cell) {
    return cell.isCamp && cell !== this.layout.exit
  }

  /** 這一邊是不是隔牆（同一間房間的兩塊之間有牆） */
  _isPartition(cell, d) {
    const { layout } = this
    if (!layout || !cell.room || cell.mask & d.bit) return false
    const [i, j] = [cell.i + d.di, cell.j + d.dj]
    const next = i >= 0 && j >= 0 && i < layout.size && j < layout.size ? layout.cells[j * layout.size + i] : null
    return !!next && next.room === cell.room && !next.isVoid
  }

  /**
   * 房間裡面四塊的交界（cell 的 a、b 兩邊夾的那個角）：有幾道隔牆、是不是一直線穿過去；不是房間裡面的交界 = null
   * isOwner = 交界四塊裡編號最小的是 cell（立柱子只做一次）
   */
  _junction(cell, a, b) {
    const { layout } = this
    const at = (i, j) => (i >= 0 && j >= 0 && i < layout.size && j < layout.size ? layout.cells[j * layout.size + i] : null)
    const four = [cell, at(cell.i + a.di, cell.j + a.dj), at(cell.i + b.di, cell.j + b.dj), at(cell.i + a.di + b.di, cell.j + a.dj + b.dj)]
    if (four.some(c => !c || c.room !== cell.room || c.isVoid)) return null
    const isWall = (p, d) => !(p.mask & d.bit)
    // 交界的四道邊：cell–a、cell–b（自己的兩邊），a 那塊–ab、b 那塊–ab；0、3 在同一條線上，1、2 在同一條線上
    const walls = [isWall(cell, a), isWall(cell, b), isWall(four[1], b), isWall(four[2], a)]
    const count = walls.filter(Boolean).length
    return { count, isStraight: count === 2 && ((walls[0] && walls[3]) || (walls[1] && walls[2])), isOwner: four.every(c => c.n >= cell.n) }
  }

  /** 這個圖塊通往出口的那一邊（出口旁邊的圖塊才有；出口自己 = null） */
  _exitDir(cell) {
    const exit = this.layout?.exit
    if (!exit || cell === exit) return null
    return DIRS.find(d => cell.mask & d.bit && cell.i + d.di === exit.i && cell.j + d.dj === exit.j) ?? null
  }

  /** 整面牆都沒有的門（questPlan.js 的 gone）：當成一個跟牆一樣寬、一樣高的洞口；旁邊兩面牆一路鋪到圖塊邊緣，跟鄰居的牆接起來 */
  _goneOpening() {
    return { door: 0, extra: this.half - this.wall - this.holeHalf, rows: [], lintel: this.height, voids: [], holes: [], isGone: true }
  }

  /**
   * 產生一個圖塊
   * @param {{ mask: number, openings: object, isExit: boolean, shrine: string | null }} cell 開口遮罩（layout.js）、洞口（planOpenings）、任務的東西（questPlan.js）
   * @param {ReturnType<import('./random.js').createRandom>} rng 這個圖塊的亂數
   * @returns {{ group: THREE.Group, colliders: object[], torches: { position: THREE.Vector3, normal: THREE.Vector3, size?: number, power?: number }[], spots: { kind: string, position: THREE.Vector3 }[], solids: object, features: object[] }}
   *   solids：遊戲物件的物理形狀 { boxes: { matrix, w, h, d }[], hulls: Float32Array[] }；spots：可以放東西的地方，kind = 'table'（完整的桌面）、'barrel'（破木桶裡面）、'tomb'（墓碑前面）、'skeleton'（骷髏旁邊）、'top'（其他平面）
   *   features：任務用的東西 { kind, position, matrix?, torches?, collider? }（圖塊座標），kind = 雕像的種類（questPlan.js 的 SHRINES）、'lifeSoil'（有生命的土）、'gate'（出口的鐵柵欄）
   *     matrix = 雕像、柵欄的擺放位置（+z = 正面；柵欄的 +z = 往樓梯）；torches = 雕像兩旁的火把；collider = 柵欄的碰撞（打開時拿掉）
   *   torches：火焰底部的位置、朝向；size / power = 火焰大小、燈光強度的倍數（火盆比較大）
   *     牆上的火把可以拿下來：prop / matrix = 樣板與擺放位置，pieces = 它在合併後的網格裡是哪幾段 { mesh, start, count }[]；isTaken = 一開始就是空的火把台
   *   colliders：{ type: 'box', minX, maxX, minZ, maxZ } 或 { type: 'circle', x, z, r, dome?, top? }（圖塊座標）
   *     或 { type: 'slope', ... }：走得上去的斜面（firstPersonController.js 的 onSlope）
   *     top = 頂面高度：要跳才上得去的擺設（桌子、木桶、墓碑…），頂面當成平的
   *     dome = { r, y, h } 可以踩上去的石頭：半徑 r、中心高 y、往上 h 的半橢圓球（firstPersonController.js）
   */
  /**
   * 產生一整間房間（layout.js 的 room）：每一塊的牆、地板、天花板還是一塊塊做（看得到哪些圖塊、碰撞都是依圖塊），
   * 擺設則是整間房間一起規劃（_buildProps：2 × 2 的房間就是一個 20 × 20 的空間），放好之後再依位置分給所在的那一塊
   * @param {object[]} cells 這間房間要產生的圖塊（第一塊 = 擺設的座標原點：起點房 = 起點那一塊）
   * @param {(cell) => object} rngOf 每一塊的亂數；roomRng = 整間房間擺設的亂數
   * @returns 每一塊的結果（順序同 cells，內容見 _finish）
   */
  *roomSteps(cells, rngOf, roomRng) {
    const isHall = cells[0].isCenter
    const height = this.height
    if (isHall) this.height = height * 1.5 // 中央大廳：房間 1.5 倍高
    try {
      const list = []
      yield* this.props.warm('sconce', 'blueSconce')
      for (const cell of cells) {
        list.push(this._begin(isHall ? this._tallCell(cell) : cell, rngOf(cell)))
        yield
      }
      const room = this._roomContext(list, roomRng)
      yield* this._buildProps(room)
      this._shareRoom(room)
      const tiles = []
      for (const ctx of list) {
        yield
        tiles.push(yield* this._finish(ctx))
      }
      return tiles
    } finally {
      this.height = height
    }
  }

  /**
   * 載入時先編譯 shader 用（main.js 的 _loadGame）：每種材質一小塊，頂點資料的格式跟真的一樣（格式不同會再編譯一次）
   * 新增材質（textures.js、water.js）時不用改這裡，除非頂點資料的格式不一樣
   */
  createSamples() {
    const rng = createRandom(1)
    const stones = new StoneBatch(3)
    stones.block(new THREE.Matrix4(), 0.4, 0.4, 0.4, rng)
    const stone = stones.toGeometry()
    const vines = new VineBatch()
    vines.strand([0, 1, 2, 3].map(y => new THREE.Vector3(0, -y * 0.1, 0)), new THREE.Vector3(0, 0, 1), rng, 0.1)
    const leaf = vines.toGeometry()
    const box = finalize(new THREE.BoxGeometry(0.2, 0.2, 0.2))
    box.setAttribute('color', new THREE.BufferAttribute(new Float32Array(box.getAttribute('position').count * 3).fill(1), 3))
    const plain = finalize(new THREE.BoxGeometry(0.2, 0.2, 0.2))
    const geometries = {
      ...Object.fromEntries(['wall', 'floor', 'trap', 'ceiling'].map(key => [key, stone])),
      ...Object.fromEntries(['vine', 'canopy'].map(key => [key, leaf])),
      ...Object.fromEntries(['joint', 'mortar'].map(key => [key, plain])),
      ...Object.fromEntries(puddleParts(rng, [{ x: 0, z: 0, r: 0.3 }])),
      ...Object.fromEntries(dropParts(rng, [{ top: new THREE.Vector3(), height: 1, period: 2, offset: 0, splash: 1 }])),
    }
    return Object.entries(this.materials).map(([key, material]) => new THREE.Mesh(geometries[key] ?? box, material))
  }

  /** 中央大廳：牆上面多鋪幾排石頭（洞口的資料是兩塊圖塊共用的，這裡只加在自己這一邊） */
  _tallCell(cell) {
    const openings = Object.fromEntries(Object.entries(cell.openings).map(([key, o]) => [key, { ...o, rows: [...o.rows, ...(cell.walls[key]?.tall ?? [])] }]))
    const walls = Object.fromEntries(Object.entries(cell.walls).map(([key, w]) => [key, { ...w, rows: [...w.rows, ...w.tall] }]))
    return { ...cell, openings, walls }
  }

  // internal

  /** 一塊圖塊的前半段：牆、火把、特殊雕像的位置、陷阱（擺設在 _buildProps 整間一起放） */
  _begin(cell, rng) {
    const parts = {}
    const ctx = {
      parts,
      rng,
      cell,
      colliders: [],
      torches: [],
      hulls: [], // 擺設的物理形狀（凸包的點，圖塊座標）：Float32Array[]
      spots: [], // 可以放東西的地方：{ kind, position }[]
      features: [],
      map: [], // 小地圖上畫的地形（圖塊座標）：{ shape: 'square'（雕像）| 'half'（起點的石堆，半圓朝房間裡）| 'tree' | 'chest'（w × d、yaw）, x, z, r }
      placed: [], // 已放的擺設（圓）：{ x, z, r }
      plots: [], // 墓地：{ area: [x0, x1, z0, z1], graves }（這裡不鋪石板，改成土）
      heaps: [], // 崩塌的碎石堆（正上方的天花板變暗、缺石塊）：{ x, z, r }
      stones: new StoneBatch(this.stoneDetail), // 牆的石塊
      floor: new StoneBatch(this.stoneDetail),
      ceiling: new StoneBatch(this.stoneDetail),
      vines: new VineBatch(),
      canopy: new VineBatch(), // 中央大廳大樹的樹冠（月光的明暗畫在頂點顏色上）
      /** 加一個幾何；isSolid = 遊戲物件會碰到它（items/physics.js） */
      add: (key, geometry, matrix, isSmooth = false, isSolid = false) => {
        if (matrix) geometry.applyMatrix4(matrix)
        if (isSolid) ctx.hulls.push(hullPoints(geometry, key))
        ;(parts[key] ??= []).push(finalize(geometry, isSmooth))
      },
      /** 加一個已經有貼圖座標與顏色的幾何（圖塊座標） */
      addReady: (key, geometry) => (parts[key] ??= []).push(geometry),
      /** 放一個擺設樣板（propPool.js）的複製品；tone = 亮度倍率；先記下來，_finish 才真的複製（copyProp）；回傳放進去的東西（_finish 的 ranges 用） */
      addProp: ({ geometries, hulls }, matrix, tone = 1) => {
        hulls.forEach(points => ctx.hulls.push(moveHull(points, matrix)))
        return geometries.map(([key, source]) => {
          const copy = { source, matrix, tone }
          ;(parts[key] ??= []).push(copy)
          return copy
        })
      },
    }
    // 房間（C1 ~ C4，layout.js）：整間房間的範圍（圖塊座標）與共用的亂數，地板、天花板的石塊排法與髒污在每一塊都一樣，接得起來
    const roomCells = cell.room?.cells ?? [cell]
    const xs = roomCells.map(c => c.x - cell.x)
    const zs = roomCells.map(c => c.z - cell.z)
    ctx.roomBounds = [Math.min(...xs) - this.half, Math.max(...xs) + this.half, Math.min(...zs) - this.half, Math.max(...zs) + this.half]
    ctx.roomRng = key => createRandom(mixSeed(this.layout?.seed ?? 1, 90000 + (cell.room?.id ?? cell.n) * 8 + key))
    if (cell.isCenter) {
      // 中央大廳（C4）：大樹、水池在整間的正中央（四塊的交界）；樹、石頭、雨只由第一塊做，其他幾塊只挖天花板的洞、鋪土
      ctx.hallAt = { x: xs.reduce((a, b) => a + b, 0) / xs.length, z: zs.reduce((a, b) => a + b, 0) / zs.length }
      ctx.isHallOwner = roomCells[0].n === cell.n
    }
    this.stairsExtra = cell.isExit && cell.gone?.size ? this.half * 2 : 0 // 出口的樓梯 2 × 2：往上一路蓋到下一格（isStairsPart）
    if (cell.isExit) ctx.exit = this._exitFrame(cell)
    ctx.shrines = [] // 特殊雕像（一般一塊最多一座；教學的地圖有一塊放兩座：shrine2）
    ;[cell.shrine, cell.shrine2].filter(Boolean).forEach(kind => ctx.shrines.push({ ...this._planShrine(cell, rng, ctx.shrines.map(s => s.dir)), kind }))
    ctx.shrine = ctx.shrines[0] ?? null
    const torchPlan = this._planTorches(cell, rng, ctx)
    const extra = rng.fork() // 陷阱石塊（另外一支亂數）
    ctx.trap = this._planTrap(cell, extra, ctx)
    if (cell.isCamp && cell === this.layout.exit) this._buildCampGate(ctx)
    if (this._isCampEnd(cell)) this._buildCampDoor(ctx)
    if (ctx.exit) this._buildExit(torchPlan, ctx)
    else DIRS.forEach(dir => this._thin(this._isPartition(cell, dir), () => this._buildSide(dir, !!(cell.mask & dir.bit) || !!cell.openings?.[dir.key]?.isBlocked, torchPlan.get(dir) ?? [], ctx)))
    this._buildGoneCorners(ctx)
    this._buildPartitionCorners(ctx)
    const late = createRandom(mixSeed(this.layout?.seed ?? 1, 97000 + cell.n))
    let count = 0 // 教學（torchPattern = 'half'）：其他的火把輪流點亮、熄滅
    torchPlan.forEach((list, dir) => list.forEach((u, k) => {
      const shrine = ctx.shrines.find(s => s.dir === dir)
      const isShrine = !!shrine
      const isToExit = this._exitDir(cell) === dir || cell.litDoor === dir.key
      const half = cell.torchPattern === 'half' ? (count++ % 2 ? 'dead' : 'lit') : undefined
      const isStartWall = dir.key === 'S' && this._isStartWall(cell) // 起點背後的門：兩側都點燃
      const torch = this._thin(this._isPartition(cell, dir), () => this._buildTorch(this._frame(dir), u, ctx.lateTorches.has(dir) ? { ...ctx, rng: late } : ctx, isShrine ? shrine.states[k] ?? half : isStartWall || isToExit || cell.isCamp ? 'lit' : half)) // 隔牆上的火把貼著比較薄的牆面
      if (isShrine) shrine.torches.push(torch)
    }))
    return ctx
  }

  /** 一塊圖塊的後半段：地板、天花板，同材質合併成網格 */
  *_finish(ctx) {
    const { parts } = ctx
    yield* this._buildFloor(ctx)
    yield
    this._buildCeiling(ctx)
    yield
    for (const batch of [ctx.stones, ctx.floor, ctx.ceiling]) yield* batch.steps()

    // 同材質合併成一個網格
    const group = new THREE.Group()
    const ranges = new Map() // 合併前的幾何 → 在網格裡的哪一段
    for (const [key, list] of Object.entries(parts)) {
      const copies = []
      let done = 0 // 這一次複製了幾個頂點
      for (const g of list) {
        copies.push(g.source ? copyProp(g) : g)
        done += copies.at(-1).getAttribute('position').count
        if (done < 6000) continue
        done = 0
        yield
      }
      const geometry = mergeGeometries(copies)
      const mesh = new THREE.Mesh(geometry, this.materials[key])
      let start = 0
      copies.forEach((g, k) => {
        const { count } = g.getAttribute('position')
        ranges.set(list[k], { mesh, start, count })
        start += count
        g.dispose()
      })
      mesh.name = key
      mesh.matrixAutoUpdate = false
      if (key === 'drops') mesh.frustumCulled = false // 水滴、雨的位置在 shader 裡算
      group.add(mesh)
      yield
    }
    const addBatch = (name, batch, material) => {
      if (batch.isEmpty) return
      const mesh = new THREE.Mesh(batch.toGeometry(), material)
      if (name === 'canopy' && ctx.hallAt) mesh.geometry.translate(ctx.hallAt.x, 0, ctx.hallAt.z) // 樹冠（大樹在大廳正中央）
      mesh.name = name
      mesh.matrixAutoUpdate = false
      group.add(mesh)
    }
    ctx.torches.forEach(t => {
      t.pieces = t.pieces?.map(g => ranges.get(g))
      t.embers = t.embers?.map(g => ranges.get(g)) // 篝火、火盆的炭：熄滅時跟著變暗（torchLights.js）
    })
    addBatch('wall', ctx.stones, this.materials.wall)
    yield
    addBatch('floor', ctx.floor, this.materials.floor)
    yield
    addBatch('ceiling', ctx.ceiling, this.materials.ceiling)
    yield
    addBatch('vine', ctx.vines, this.materials.vine)
    addBatch('canopy', ctx.canopy, this.materials.canopy)
    // 天花板的石頭不用一塊塊算，一片平的就好（往上丟的東西不會飛出去）
    // 出口：天花板跟著樓梯升高，改用一段一段的天花板石塊（_buildExit 的 roofBoxes）
    const ceilingBox = { matrix: new THREE.Matrix4().makeTranslation(0, this.height + 0.35, 0), w: this.half * 2, h: 1, d: this.half * 2 }
    const ceilingAt = ctx.roofAt ?? (() => this.height - 0.15) // 天花板底面多高（圖塊座標；人物的頭頂用）
    const soil = ctx.plots.flatMap(p => p.slabs) // 土（不鋪石板）的範圍：走路的聲音不一樣
    return { group, soil, map: ctx.map, ceilingAt, colliders: ctx.colliders, torches: ctx.torches, spots: ctx.spots, features: ctx.features, solids: { boxes: [...ctx.stones.boxes, ...ctx.floor.boxes, ...(ctx.roofBoxes ?? [ceilingBox])], hulls: ctx.hulls } }
  }

  /** 每一邊的座標框：toLocal(u, v, y) → 圖塊座標；matrix(u, v, y) → 方塊擺放矩陣（方塊的 x 沿著牆）；shift = 整面牆往室內移多少（圖塊裡面的牆） */
  _frame(dir, shift = 0, slide = 0) {
    const n = new THREE.Vector3(dir.x, 0, dir.z) // 往外
    const t = new THREE.Vector3(dir.z, 0, -dir.x) // 沿著牆
    const z = new THREE.Vector3().crossVectors(t, UP)
    const toLocal = (u, v, y) => new THREE.Vector3(n.x * (this.half - shift - v) + t.x * (u + slide), y, n.z * (this.half - shift - v) + t.z * (u + slide)) // slide = 整面牆沿著牆移動（出口的長樓梯）
    return {
      n,
      t,
      toLocal,
      matrix: (u, v, y, tilt = null) => {
        const m = new THREE.Matrix4().makeBasis(t, UP, z).setPosition(toLocal(u, v, y))
        if (tilt) m.multiply(new THREE.Matrix4().makeRotationFromEuler(tilt))
        return m
      },
      /** 石塊擺放矩陣：+z = 往室內（石塊的正面） */
      stoneMatrix: (u, v, y, tilt) => new THREE.Matrix4().makeBasis(t.clone().negate(), UP, n.clone().negate()).setPosition(toLocal(u, v, y)).multiply(new THREE.Matrix4().makeRotationFromEuler(tilt)),
      /** 座標框裡的長方形 → 圖塊座標的方框碰撞 */
      rect: (u0, u1, v0, v1) => {
        const a = toLocal(u0, v0, 0)
        const b = toLocal(u1, v1, 0)
        return { type: 'box', minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) }
      },
    }
  }

  /** 出口圖塊的座標：門在 door 那一邊，x = 橫的、s = 從門往裡面（門那面牆的外緣 s = -half，最裡面 s = half） */
  _exitFrame(cell) {
    const door = DIRS.find(d => cell.mask & d.bit && !cell.gone?.has(d.key)) // 通往出口房的門（另一邊沒有牆的是樓梯往上延伸的那一格）
    const yaw = Math.atan2(-door.x, -door.z)
    const matrix = makeMatrix(new THREE.Vector3(), { y: yaw })
    const inverse = matrix.clone().invert()
    const toLocal = (x, s) => new THREE.Vector3(x, 0, s).applyMatrix4(matrix)
    return {
      door,
      matrix,
      toLocal,
      /** 圖塊座標 → s */
      depth: (x, z) => -(x * door.x + z * door.z),
      /** 圖塊座標 → 出口座標 { x, s } */
      fromLocal: (x, z) => {
        const p = new THREE.Vector3(x, 0, z).applyMatrix4(inverse)
        return { x: p.x, s: p.z }
      },
      /** 長方形 → 圖塊座標的範圍 [x0, x1, z0, z1] */
      area: (x0, x1, s0, s1) => {
        const [a, b] = [toLocal(x0, s0), toLocal(x1, s1)]
        return [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z)]
      },
    }
  }

  /** 出口的樓梯：整塊都是一條跟門一樣寬的通道，走約 1/3 後開始往上爬，一直爬到圖塊的盡頭（洞口外面就是夜空） */
  _exitStairs() {
    const { half } = this
    const start = -half + (half * 2) / 3 // 樓梯從哪裡開始
    const end = half + (this.stairsExtra ?? 0) // 最上面一階 = 洞口（2 × 2 的樓梯：蓋到下一格的盡頭）
    const length = end - start
    return { start, end, length, rise: length * STAIRS.slope }
  }

  /**
   * 出口：一整塊都是出口 —— 門口（有鐵柵欄，柵欄會動，由 quests/questManager.js 做）進來是一條跟門一樣寬的通道，
   * 約 1/3 處開始是往上的樓梯，一路爬到圖塊的盡頭；天花板、兩面牆一直跟著往上，盡頭是一個洞口（爬滿藤蔓、堆著石頭），外面是夜空
   * 通道外面都是實心的，比別的圖塊高，所以出口在地圖中間也不會被擋住
   *   ____/   （24 m 圖塊：平地約 7 m、樓梯約 16 m、升高約 7 m；32 m 圖塊升高約 9.4 m，高度沒有上限）
   */
  _buildExit(torchPlan, ctx) {
    const { exit, rng, addReady, addProp, colliders, hulls, features } = ctx
    const { half, wall, height } = this
    const back = DIRS.find(d => d.x === -exit.door.x && d.z === -exit.door.z)
    const sides = DIRS.filter(d => d !== exit.door && d !== back)
    const { start, end, length, rise } = this._exitStairs()
    const floorAt = s => THREE.MathUtils.clamp(s - start, 0, length) * STAIRS.slope
    // 通道的天花板：比樓梯提早 lead 公尺開始升高，之後跟樓梯平行（每一階上面一樣高，約 5 m），一直蓋到洞口
    const roof = s => STAIRS.lintel + Math.max(0, s - start + STAIRS.lead) * STAIRS.slope
    const roofDepth = 0.8
    const top = roof(end) + roofDepth + 0.2 // 通道的牆要蓋到多高
    // 側面的牆沿著 u 從 s0 到 s1 的範圍
    const along = (dir, s0, s1) => [s0, s1].map(s => -s * (dir.z * exit.door.x - dir.x * exit.door.z)).sort((a, b) => a - b)
    torchPlan.clear() // 火把另外放：沿著通道，跟著樓梯升高

    // 門口那面牆（洞口 = 通道的寬度，planOpening 做好了）
    this._buildSide(exit.door, true, [], ctx)
    // 通道的兩面牆：一直蓋到洞口，比房間高，接到升高的天花板
    const shift = half - wall - STAIRS.half
    this.height = top
    const extra = this.stairsExtra ?? 0
    if (extra) {
      // 2 × 2 的長樓梯：兩面牆當成一面長牆蓋（圖塊暫時當成 half + extra / 2 那麼大，中心往樓梯上面移 extra / 2）
      this.half = half + extra / 2
      sides.forEach(dir => {
        const [slide] = along(dir, extra / 2, extra / 2)
        this._buildSide(dir, false, [], ctx, { shift: shift + extra / 2, range: along(dir, -half + wall, end).map(u => u - slide), slide })
      })
      this.half = half
    } else sides.forEach(dir => this._buildSide(dir, false, [], ctx, { shift, range: along(dir, -half + wall, end) }))
    this.height = height
    // 火把：兩面牆正對面一對，每 5 m 一對，高度跟著樓梯；固定在牆上（拿不下來），第一對是一般的火，之後都是藍火
    for (let s = -half + 3, k = 0; s < end - 3; s += 5, k++) {
      sides.forEach(dir => {
        const [u] = along(dir, s, s)
        this._buildTorch(this._frame(dir, shift), u, ctx, k ? 'blue' : 'fixed', this.torchHeight + floorAt(s))
      })
    }

    stairParts(rng.fork(), { width: STAIRS.half * 2 + 0.2, length, rise, landing: 0, step: 0.3, isLastLow: this._buildExitTop === TileBuilder.prototype._buildExitTop }).forEach(([key, g]) => {
      g.translate(0, 0, start).applyMatrix4(exit.matrix)
      hulls.push(hullPoints(g, key))
      addReady(key, g)
    })
    // 天花板的石塊：每段約兩階，往下的那一面（階梯狀的邊）露出來
    const down = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)) // 石塊的正面朝下
    // 物理（往上丟的東西）、人物的頭頂：照這些天花板石塊的位置（不用一片平的天花板，樓梯上的天花板比較高）
    ctx.roofBoxes = []
    ctx.roofAt = (x, z) => roof(THREE.MathUtils.clamp(exit.fromLocal(x, z).s, -half, end))
    splitRange(-half + wall * 0.4, end, 0.75, 0.95, rng).forEach(([s0, s1]) => {
      const y = roof(s1)
      ctx.roofBoxes.push({ matrix: exit.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, y + roofDepth / 2, (s0 + s1) / 2)), w: STAIRS.half * 2 + 0.7, h: roofDepth, d: s1 - s0 + 0.02 })
      splitRange(-STAIRS.half - 0.35, STAIRS.half + 0.35, 1.1, 1.8, rng).forEach(([x0, x1]) => {
        const matrix = exit.matrix.clone().multiply(new THREE.Matrix4().makeTranslation((x0 + x1) / 2, y + roofDepth / 2 - rng.range(0, 0.06), (s0 + s1) / 2)).multiply(down)
        matrix.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rng.range(-0.03, 0.03), rng.range(-0.03, 0.03), rng.range(-0.01, 0.01))))
        ctx.ceiling.block(matrix, x1 - x0 - rng.range(0.02, 0.045), s1 - s0 - rng.range(0.02, 0.045), roofDepth, rng, { relief: 1.3, grid: 0.55, jointDark: 0.085, open: ['+y', '-y'] })
      })
    })
    this._buildExitTop(ctx, { end, length, floorAt, roof, rise })
    const box = (...range) => {
      const [minX, maxX, minZ, maxZ] = exit.area(...range)
      const collider = { type: 'box', minX, maxX, minZ, maxZ }
      colliders.push(collider)
      return collider
    }
    box(-half, half, end - 0.6, end + 0.5) // 洞口的石頭：不能走出去
    features.push({ kind: 'moonlight', position: exit.toLocal(0, end + 0.8).setY(roof(end) - 0.6) }) // 洞口照進來的月光（main.js 放一盞淡藍的燈）
    const middle = exit.toLocal(0, start + length / 2)
    colliders.push({ type: 'slope', x: middle.x, z: middle.z, dx: -exit.door.x, dz: -exit.door.z, half: length / 2, side: STAIRS.half + 0.1, y0: 0, y1: rise })
    // 鐵柵欄：在門口的牆裡
    const at = -half + wall * 0.55
    const collider = box(-STAIRS.half - 0.3, STAIRS.half + 0.3, at - 0.12, at + 0.12)
    const matrix = exit.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, at))
    // 逃出去的範圍（快爬到洞口時）：柵欄座標裡的方框 [最小, 最大]，從樓梯頂那一段的地板到洞口的天花板
    const escape = { box: [[-STAIRS.half, floorAt(end - STAIRS.escape) - 0.5, end - STAIRS.escape - at], [STAIRS.half, roof(end), end - at]] }
    features.push({ kind: 'gate', position: new THREE.Vector3(0, 1.3, 0).applyMatrix4(matrix), matrix, collider, escape, ...GATE })
  }

  /** 安全房（camp.js）的通道門：鐵柵欄（跟出口的一樣），後面的藍牆由 camp.js 做 */
  _buildCampGate({ cell, colliders, features }) {
    const { half, wall } = this
    const exit = this._exitFrame(cell)
    const at = -half + wall * 0.55
    const [minX, maxX, minZ, maxZ] = exit.area(-STAIRS.half - 0.3, STAIRS.half + 0.3, at - 0.12, at + 0.12)
    const collider = { type: 'box', minX, maxX, minZ, maxZ }
    colliders.push(collider)
    const matrix = exit.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, at))
    features.push({ kind: 'gate', position: new THREE.Vector3(0, 1.3, 0).applyMatrix4(matrix), matrix, collider, ...GATE })
  }

  /** 安全房北牆、通往下一層的門：關著的鐵柵欄（出發時拉起來）與藍色結界（camp.js），後面是往下的樓梯（main.js 的 _placeCampStairs） */
  _buildCampDoor({ colliders, features }) {
    const at = this.half - this.wall * 0.55
    const matrix = new THREE.Matrix4().makeTranslation(0, 0, at)
    colliders.push({ type: 'box', minX: -EXIT_HALF - 0.4, maxX: EXIT_HALF + 0.4, minZ: at - 0.12, maxZ: this.half })
    features.push({ kind: 'campDoor', position: new THREE.Vector3(0, 1.3, at), matrix, ...GATE })
  }

  /** 安全房的正中間：篝火（固定的，不會熄滅）、四周四根可以坐的木頭 */
  _buildCamp({ rng, center, addProp, addReady, torches, colliders, hulls, placed }) {
    const at = (x, y, z) => new THREE.Vector3(center.x + x, y, center.z + z)
    const fire = this.props.pick('campfire', rng)
    const yaw = rng.range(0, Math.PI * 2)
    const matrix = makeMatrix(at(0, 0, 0), { y: yaw })
    const pieces = addProp(fire, matrix)
    colliders.push({ type: 'circle', x: center.x, z: center.z, r: fire.radius, dome: null, top: fire.top })
    placed.push({ x: center.x, z: center.z, r: SEAT.far + 0.7 })
    torches.push({ embers: pieces.filter((_, k) => fire.geometries[k][0] === 'ember'), shape: { geometries: fire.geometries, flame: fire.flame, yaw }, position: fire.flame.clone().applyMatrix4(matrix), normal: new THREE.Vector3(0, 1, 0), size: 2.1, power: 2.4, name: '篝火', isLit: true, isFixed: true, isCamp: true })
    for (let k = 0; k < SEAT.count; k++) {
      const a = seatAngle(k)
      const [x, z] = [Math.sin(a) * SEAT.far, Math.cos(a) * SEAT.far]
      const [dx, dz] = [(Math.cos(a) * SEAT.length) / 2, (-Math.sin(a) * SEAT.length) / 2]
      const g = log(at(x - dx, SEAT.r, z - dz), at(x + dx, SEAT.r, z + dz), SEAT.r, rng, { tone: rng.range(0.8, 1) })
      hulls.push(hullPoints(g, 'timber'))
      addReady('timber', g)
      colliders.push(rectCollider({ x: 0, z: 0, hw: SEAT.length / 2, hd: SEAT.r, top: SEAT.height }, makeMatrix(at(x, 0, z), { y: a }), a, SEAT.height))
    }
  }

  /** 出口樓梯頂端的洞口：石堆與藤蔓 */
  _buildExitTop(ctx, { end, length, floorAt, roof, rise }) {
    const { exit, rng, addProp } = ctx
    // 洞口：地上堆著長了藤蔓的大石頭（擋住往下看，也擋住人）
    const own = rng.fork()
    for (let x = -STAIRS.half + 0.3; x < STAIRS.half; x += own.range(0.7, 1)) {
      const r = own.range(0.55, 0.85)
      const pos = exit.toLocal(x, end + own.range(0, 0.3)).setY(rise - r * 0.1) // 靠洞口的邊，前面那一階留給小石頭
      addProp(this.props.pick('rock', own), makeMatrix(pos, { y: own.range(0, Math.PI * 2), x: own.range(-0.3, 0.3) }, r), own.range(0.8, 1))
    }
    // 最後一階沒有做出來（跟下一階一樣高）：整階堆滿小石頭
    const run = length / Math.round(rise / 0.3)
    const low = rise - run * STAIRS.slope
    for (let s = end - run - 0.1; s < end + 0.05; s += own.range(0.16, 0.24)) {
      const isEdge = s < end - run + 0.1 // 跟下一階接起來的地方：少一點、小一點
      for (let x = -STAIRS.half + 0.1; x < STAIRS.half; x += own.range(0.2, 0.32) * (isEdge ? 1.6 : 1)) {
        const r = own.range(0.15, 0.3) * (isEdge ? 0.7 : 1)
        const pos = exit.toLocal(x + own.range(-0.08, 0.08), s + own.range(-0.05, 0.05)).setY(low + own.range(0.04, 0.22) * (isEdge ? 0.5 : 1))
        addProp(this.props.pick('rock', own), makeMatrix(pos, { y: own.range(0, Math.PI * 2), x: own.range(-0.5, 0.5), z: own.range(-0.5, 0.5) }, r), own.range(0.75, 1))
      }
    }
    this._exitVines(ctx, { end, floorAt, roof, rise, run, low })
  }

  /** 起點背後開著的門（entry = 'gate'）：柵欄會動，由 quests/questManager.js 做；玩家走不回去（樓梯只是佈景），門口留一條空的路 */
  _buildEntryGate(R) {
    R.rng.fork() // 跟 _buildStartRubble 一樣用掉一支：後面的擺設不會跟著變
    const z = -this.half + this.wall * 0.55
    const dx = R.center.x
    const inner = this.half - this.wall
    const matrix = new THREE.Matrix4().makeTranslation(dx, 0, z).multiply(new THREE.Matrix4().makeRotationY(Math.PI))
    R.colliders.push({ type: 'box', minX: dx - EXIT_HALF - 0.4, maxX: dx + EXIT_HALF + 0.4, minZ: -this.half, maxZ: z + 0.12 })
    R.hulls.push(hullPoints(new THREE.BoxGeometry(GATE.width, GATE.height, 0.12).translate(dx, GATE.height / 2, z), 'iron'))
    for (let s = 0.5; s < 6; s += 0.8) R.placed.push({ x: dx, z: -inner + s, r: 1.9 })
    R.features.push({ kind: 'entryGate', position: new THREE.Vector3(dx, 1.3, z), matrix, ...GATE })
  }

  /**
   * 起點背後被堵死的門（南邊的牆，門在正中間）：門口整個塞滿，大石頭從門口（快到門頂）斜斜地往房間裡攤開，堆到快到中間
   * 底下是跟牆一樣的大方石，上面是大石頭、石頭、碎石，都壓在下面真的有東西的地方；旁邊躺著一片鐵柵欄（跟出口的一樣）
   * 座標：x 橫的，s = 離牆面多遠（往房間裡）
   */
  /**
   * 起點房背後崩塌的門（R = _roomContext，原點 = 起點那一塊，門在南邊的牆上）：石堆的大小照整間房間算
   * 從門口往房間裡堆到離房間中央 4.6 m（2 × 2 的起點房約 4.3 m），兩側往左右攤開，碰到側牆前停下
   */
  _buildStartRubble(R) {
    const { add, addReady, hulls, placed, colliders } = R
    // 每顆石頭的形狀（凸包點）記下來：碰撞照石頭實際的高度做（見 3.）
    const shapes = []
    const addProp = (prop, matrix, tone) => {
      prop.hulls.forEach(points => shapes.push(rubbleShape(moveHull(points, matrix))))
      return R.addProp(prop, matrix, tone)
    }
    const block = (matrix, w, h, d, ...rest) => {
      shapes.push(blockShape(matrix, w, h, d))
      R.stones.block(matrix, w, h, d, ...rest)
    }
    const own = R.rng.fork()
    const { half, wall, protrude } = this
    const inner = half - wall
    const [bx0, bx1, , bz1] = R.box
    const dx = R.center.x // 門在南邊那面牆的正中間（planOpenings）：石堆的 x 都從門的中心算
    const [left, right] = [bx1 + protrude - dx, dx - (bx0 - protrude)] // 門的中心到左（+x）、右（-x）兩側牆面多遠
    const depth = Math.max((bz1 + protrude + inner) / 2 - 4.6, 2.2) // 堆到離房間中央 4.6 m（至少從牆往外 2.2 m）
    const peak = EXIT_LINTEL + 0.2
    const spreads = [right, left].map(side => THREE.MathUtils.clamp(side - EXIT_HALF - 1.2, 0, 2.6 + depth * 0.25)) // 斜坡底部比門寬多少（不要碰到側牆）
    const width = (s, x = 1) => EXIT_HALF + 0.6 + (s / depth) * spreads[x < 0 ? 0 : 1] // 這裡有多寬（半寬；x < 0 = 右邊）
    const cap = (x, s) => Math.max(0, peak * THREE.MathUtils.clamp(1 - s / depth, 0, 1) ** 1.15 * (1 - Math.min(1, Math.abs(x) / width(Math.max(0, s), x)) ** 2.2)) // 最多堆到多高
    R.map.push({ shape: 'half', x: dx, z: -inner, r: depth })
    const at = (x, s, y) => new THREE.Vector3(dx + x, y, -inner + s)
    const tops = []
    const under = (x, s) => tops.reduce((y, t) => (Math.hypot(t.x - x, t.s - s) < t.r ? Math.max(y, t.top) : y), 0)
    const support = (x, s) => Math.min(cap(x, s), under(x, s))
    const look = { hasBack: true, open: ['+x', '-x', '+y', '-y'], relief: 1.4, grid: 0.36, wear: 0.9 }
    // 門的後面：一整片牆體擋住（從縫隙看不到外面）
    add('mortar', new THREE.BoxGeometry(EXIT_HALF * 2 + 1.2, EXIT_LINTEL + 1, 0.4), new THREE.Matrix4().makeTranslation(dx, (EXIT_LINTEL + 1) / 2 - 0.2, -half - 0.1))
    // 1. 大方石：只有底下兩層、少少幾塊（墊在大石頭下面，不要整堆都是方的）
    for (let layer = 0; layer < 2; layer++) {
      const reach = depth * (1 - ((layer * 0.55) / peak) ** (1 / 1.15)) // 這一層最遠能到哪裡（再遠就超過最高能堆的高度）
      for (let k = 0; k < 14; k++) {
        const [w, d, h] = [own.range(0.8, 1.4), own.range(0.6, 1.1), own.range(0.5, 0.62)]
        const s = own.range(0.3, reach * 0.8)
        const x = own.range(-width(Math.max(0, s), -1), width(Math.max(0, s), 1))
        const base = under(x, s)
        if (base < layer * 0.5 - 0.05 || base > layer * 0.6 + 0.1 || base + h * 0.6 > cap(x, Math.max(0, s)) + 0.15) continue
        block(makeMatrix(at(x, s, base + h / 2 - 0.04), { y: own.range(-0.5, 0.5), x: own.range(-0.1, 0.1), z: own.range(-0.1, 0.1) }), w, h, d, own, look)
        tops.push({ x, s, r: Math.min(w, d) * 0.5, top: base + h - 0.06 })
      }
    }
    // 門口整個塞滿：大石頭一層一層疊到門頂
    for (let y = 0.3; y < EXIT_LINTEL + 0.3; y += own.range(0.65, 0.85)) {
      for (let x = -EXIT_HALF - 0.1; x < EXIT_HALF + 0.3; x += own.range(0.7, 1)) {
        const r = own.range(0.55, 0.8)
        const boulder = this.props.pick('boulder', own)
        addProp(boulder, makeMatrix(at(x + own.range(-0.15, 0.15), own.range(-wall * 0.7, 0.1), y), { y: own.range(0, Math.PI * 2), x: own.range(-0.4, 0.4), z: own.range(-0.4, 0.4) }, r), own.range(0.75, 1))
        tops.push({ x, s: 0.2, r: r * 0.6, top: y + r * 0.6 })
      }
    }
    // 2. 大石頭：把整個斜坡填滿（從地上一路堆到門頂，跟門洞裡的石頭接起來）；只放表面那一兩層（裡面看不到）
    for (let s = 0.15; s < depth; s += own.range(0.6, 0.8)) {
      for (let x = -width(s, -1); x < width(s, 1); x += own.range(0.6, 0.8)) {
        const [bx, bs] = [x + own.range(-0.2, 0.2), Math.max(0, s + own.range(-0.2, 0.2))]
        const top = cap(bx, bs)
        if (top < 0.2) continue
        for (let y = Math.max(0.15, top - 1.1); y < top - 0.1; y += own.range(0.45, 0.6)) {
          const r = Math.min(own.range(0.45, 0.75), 0.3 + top * 0.15)
          const boulder = this.props.pick('boulder', own)
          addProp(boulder, makeMatrix(at(bx + own.range(-0.15, 0.15), bs + own.range(-0.15, 0.15), y), { y: own.range(0, Math.PI * 2), x: own.range(-0.4, 0.4), z: own.range(-0.4, 0.4) }, r), own.range(0.75, 1.05))
        }
        tops.push({ x: bx, s: bs, r: 0.45, top })
      }
    }
    for (let k = own.int(130, 165); k > 0; k--) {
      const s = own.range(-wall * 0.6, depth + 0.6)
      const x = own.range(-width(Math.max(0, s), -1) - 0.4, width(Math.max(0, s), 1) + 0.4)
      const r = own.range(0.15, 0.5)
      addProp(this.props.pick('rock', own), makeMatrix(at(x, s, support(x, Math.max(0, s)) + r * 0.15), { y: own.range(0, Math.PI * 2), x: own.range(-0.4, 0.4) }, r), own.range(0.8, 1.1))
    }
    for (let k = own.int(5, 8); k > 0; k--) {
      const s = own.range(0.5, depth * 0.8)
      const x = own.range(-0.8 * width(s, -1), 0.8 * width(s, 1))
      const isSlab = k % 2 === 0
      addProp(this.props.pick(isSlab ? 'slab' : 'block', own), makeMatrix(at(x, s, support(x, s) + 0.12), { y: own.range(0, Math.PI * 2), x: own.range(-0.3, 0.3), z: own.range(-0.3, 0.3) }))
    }
    // 3. 碰撞：門口擋死；其他照石頭實際的高度（RUBBLE_GRID 一格）：高的地方擋住（每一排連在一起的合成一個方框），低的邊緣是走得上去的小土丘
    colliders.push({ type: 'box', minX: dx - EXIT_HALF - 0.4, maxX: dx + EXIT_HALF + 0.4, minZ: -half, maxZ: -inner + 1 })
    rubbleColliders(shapes, colliders, [dx - width(depth, -1) - 1.2, dx + width(depth, 1) + 1.2, -inner, -inner + depth + 1.2])
    for (let s = 0.5; s < depth; s += 0.8) placed.push({ x: dx, z: -inner + s, r: Math.max(width(s, -1), width(s, 1)) + 0.3 })
    // 4. 倒下來的鐵柵欄：在石堆旁邊，平躺在地上；尖刺那一頭（底）朝北（離開堵死的牆、往房間裡）= 0°，往外側（柵欄在哪一邊就往哪邊）斜 15° ~ 45°
    const side = 1 // 柵欄永遠在石堆的左邊（面向房間時；+x = 左）：開場一律往右轉頭看房間
    const tilt = THREE.MathUtils.degToRad(own.range(15, 45))
    const spike = new THREE.Vector3(side * Math.sin(tilt), 0, Math.cos(tilt)) // 尖刺朝哪邊（+z = 北，離開堵死的牆）
    const yaw = Math.atan2(spike.x, spike.z) // 頂端 = (-sin yaw, -cos yaw) = 尖刺的反方向
    const reach = (GATE.height / 2) * Math.sin(tilt) + (GATE.width / 2) * Math.cos(tilt) // 斜放之後，往左右佔多寬（半寬）
    const isSmall = left < 6.9 // 左邊放不下：柵欄倒在石堆前面，往房間裡面伸過去
    const center = at(side * Math.max(0.3, left - 0.35 - reach), isSmall ? depth + 0.8 + (GATE.height / 2) * Math.cos(tilt) : depth * 0.85, 0.05) // 柵欄中間：靠著側牆（斜得越多越往中間）
    const origin = center.clone().addScaledVector(spike, GATE.height / 2) // 原點 = 尖刺那一頭
    const matrix = new THREE.Matrix4().makeTranslation(origin).multiply(new THREE.Matrix4().makeRotationY(yaw)).multiply(new THREE.Matrix4().makeRotationZ(side * 0.03)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))
    gateParts(GATE).forEach(g => addReady('iron', g.applyMatrix4(matrix)))
    hulls.push(hullPoints(new THREE.BoxGeometry(GATE.width, GATE.height, 0.12).translate(0, GATE.height / 2, 0).applyMatrix4(matrix), 'iron'))
    const middle = new THREE.Vector3(0, GATE.height / 2, 0).applyMatrix4(new THREE.Matrix4().makeRotationY(yaw).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)))
    placed.push({ x: origin.x + middle.x, z: origin.z + middle.z, r: START_CLEAR }) // 鐵柵欄附近 4 m 不放地上的擺設（開場站在柵欄上）
    R.features.push({ kind: 'fallenGate', position: new THREE.Vector3(origin.x + middle.x, 0.1, origin.z + middle.z), yaw }) // main.js：開場站的位置；物件也不放在附近
  }

  /** 出口的洞口：兩面牆、洞口上緣垂下一大片藤蔓（逃出生天，外面就是大自然） */
  _exitVines({ exit, vines, rng }, { end, floorAt, roof, rise, run, low }) {
    const own = rng.fork()
    const from = end - 5
    const hang = (x0, s0, outX, outS, y0, length) => {
      const path = []
      let [x, s, drift] = [x0, s0, own.range(-0.1, 0.1)]
      for (let y = y0; y > y0 - length && y > floorAt(s) + 0.15; y -= 0.1) {
        path.push(exit.toLocal(x, s).setY(y))
        drift = THREE.MathUtils.clamp(drift + own.range(-0.08, 0.08), -0.25, 0.25)
        if (outX) s += drift * 0.1
        else x += drift * 0.1
      }
      if (path.length > 3) vines.strand(path, exit.toLocal(outX, outS).sub(exit.toLocal(0, 0)).normalize(), own, own.range(0.12, 0.18))
    }
    // 兩面牆：從天花板垂下來，越靠洞口越密
    ;[-1, 1].forEach(sign => {
      for (let k = 0; k < 26; k++) {
        const s = from + Math.sqrt(own.next()) * (end - 0.3 - from)
        hang(sign * (STAIRS.half - 0.17), s, -sign, 0, roof(s) + own.range(-0.1, 0.2), own.range(1.2, 3.6))
      }
    })
    // 洞口上緣：像簾子一樣垂下來（短一點，看得到外面）
    for (let k = 0; k < 22; k++) hang(own.range(-STAIRS.half + 0.15, STAIRS.half - 0.15), end - own.range(0.2, 0.7), 0, -1, roof(end) + own.range(-0.05, 0.15), own.range(0.5, 1.6))
    // 石頭堆：從石頭縫、石頭頂上長出來，往上長、慢慢彎向通道裡（最下面一點埋在石頭裡，不會浮在半空中）
    const grow = (x0, s0, y0, length) => {
      const path = []
      let [x, s, y, lean] = [x0, s0, y0 - 0.06, own.range(0.05, 0.25)]
      const side = own.range(-0.12, 0.12)
      for (let d = 0; d < length; d += 0.08) {
        path.push(exit.toLocal(x, s).setY(y))
        lean = Math.min(0.9, lean + own.range(0, 0.07)) // 越長越彎
        y += 0.08 * Math.sqrt(1 - lean * lean)
        s -= 0.08 * lean
        x += 0.08 * side
      }
      if (path.length > 3) vines.strand(path, exit.toLocal(0, -1).sub(exit.toLocal(0, 0)), own, own.range(0.1, 0.15))
    }
    for (let k = 0; k < 16; k++) grow(own.range(-STAIRS.half + 0.2, STAIRS.half - 0.2), own.range(end - run + 0.1, end - 0.1), low + own.range(0.06, 0.14), own.range(0.3, 0.8)) // 小石頭的縫
    for (let k = 0; k < 10; k++) grow(own.range(-STAIRS.half + 0.3, STAIRS.half - 0.3), end + own.range(0, 0.15), rise + own.range(0.05, 0.18), own.range(0.4, 1)) // 大石頭頂上
  }

  /** 特殊雕像放在哪裡：沒有洞口的牆前面，不擋住走道；兩旁各一個火把台 */
  _planShrine(cell, rng, used = []) {
    const inner = this.half - this.wall - this.protrude
    const isBlockedRoom = !!cell.openings?.S?.isBlocked // 起點：背後崩塌的石堆、倒下的鐵柵欄在南半邊
    const walls = DIRS.filter(d => !(cell.mask & d.bit) && !cell.openings?.[d.key]?.isBlocked && !(d.key === 'S' && this._isStartWall(cell)) && !used.includes(d) && !this._isPartition(cell, d)) // 隔牆（比較薄）也不放 // 起點背後崩塌的牆、已經放了雕像的牆不行
    if (cell.room?.kind === 'corridor' && walls.length) return { dir: rng.pick(walls), u: 0, states: [], torches: [] } // 走廊：牆的正中間
    const paths = this._paths(cell, inner)
    const spot = { dir: walls[0], u: 0 }
    for (let k = 0; k < 400; k++) {
      const dir = rng.pick(walls)
      const u = rng.range(-1, 1) * (inner - 3.1)
      const gap = this.lane * (k < 250 ? 1 : 0.5) // 放不下：走道可以窄一點
      const isClear = [[0, 1], [SHRINE_FRONT, 0.95]].every(([ahead, r]) => {
        const dist = inner - STATUE_RADIUS - ahead
        const [x, z] = [dir.x * dist + dir.z * u, dir.z * dist - dir.x * u]
        if (isBlockedRoom && z < 1) return false // 起點：放在北半邊（不要壓到石堆、柵欄）
        return paths.every(([a, b]) => distanceToSegment(x, z, a, b) > gap + r)
      })
      if (!isClear) continue
      Object.assign(spot, { dir, u })
      break
    }
    return { ...spot, states: [], torches: [] } // 兩旁的火把跟一般的一樣隨機（有火 : 沒火 = 1 : 1）
  }

  /** 洞口到中央的通道（線段）：先直直走進房間，再斜著走到中央 */
  _paths(cell, inner) {
    return DIRS.filter(d => cell.mask & d.bit).flatMap(({ x, z, key }) => {
      const u = cell.openings[key].door
      const at = dist => [x * dist + z * u, z * dist - x * u]
      return [[at(this.half), at(inner - 1)], [at(inner - 1), [0, 0]]]
    })
  }

  /**
   * 先決定火把在每一邊的位置（u），牆面石塊會避開它們
   * 每面牆的支數依牆長：16 m 圖塊 1 支、20 ~ 24 m 2 支、28 ~ 32 m 3 支，平均分布、稍微錯開
   * 有洞口的牆避開洞口周圍的碎石（洞口的位置每面牆不同）；16 m 圖塊再隨機多 0 ~ 2 支
   */
  _planTorches(cell, rng, ctx) {
    const { shrines } = ctx
    const plan = new Map()
    const inner = this.half - this.wall
    const perWall = this.half <= 8 ? 1 : this.half <= 12 ? 2 : 3
    const keepOut = this.holeHalf + this.broken + 1.2 // 離一般的洞口中心至少這麼遠
    // 不要掛在洞口、牆上的破洞旁邊（離 0.7 m 以上），同一面牆的不要太近；原本就可以的位置不動
    const isClear = (dir, u, gap) => {
      const { door, extra, holes } = cell.openings[dir.key] ?? { door: Infinity, extra: 0, holes: cell.wallHoles?.[dir.key]?.holes ?? [] }
      return Math.abs(u - door) > keepOut + extra && holes.every(h => u < h.u0 - 0.7 || u > h.u1 + 0.7) && (plan.get(dir) ?? []).every(other => Math.abs(other - u) > gap)
    }
    const put = (dir, u) => {
      for (let k = 0; k < 90 && !isClear(dir, u, 3 - Math.floor(k / 30)); k++) u = rng.range(-inner + 0.75, inner - 0.75)
      if (isClear(dir, u, 0)) plan.set(dir, [...(plan.get(dir) ?? []), u]) // 小圖塊的牆可能被洞口、破洞佔滿：這支就不放
    }
    // 走廊：沒有門的牆至少 1 支，1 支在正中間、或 2 支在兩側等距；雕像一定在一面牆的正中間（雕像比較高：那面牆的火把在兩側 2 支）；有門的牆不掛
    const isCorridor = cell.room?.kind === 'corridor'
    ctx.statueWall = null
    ctx.lateTorches = new Set() // 補上的火把（走廊每面牆至少一支）：用另外一支亂數，其他的擺設不會跟著變
    if (isCorridor) {
      const solid = DIRS.filter(d => !(cell.mask & d.bit) && !cell.openings?.[d.key]?.isBlocked && !shrines.some(s => s.dir === d))
      if (!shrines.length && solid.length && rng.chance(0.55)) ctx.statueWall = rng.pick(solid)
      const pair = Math.min(SHRINE_TORCH, inner - 0.9)
      DIRS.forEach(dir => {
        const shrine = shrines.find(s => s.dir === dir)
        if (shrine) return plan.set(dir, [shrine.u - SHRINE_TORCH, shrine.u + SHRINE_TORCH])
        if (cell.mask & dir.bit) return
        const r = rng.next()
        if (dir === ctx.statueWall) {
          if (r >= 0.5) ctx.lateTorches.add(dir)
          return plan.set(dir, [-pair, pair]) // 一般的雕像不一定放得下，所以兩側一定有
        }
        const isPair = r >= 0.45 && r < 0.75
        if (r >= 0.75) ctx.lateTorches.add(dir)
        const holes = cell.wallHoles?.[dir.key]?.holes ?? []
        const fits = us => us.every(u => holes.every(h => u < h.u0 - 0.35 || u > h.u1 + 0.35)) // 牆上的破洞在那裡：換一種掛法
        const ways = isPair ? [[-pair, pair], [0]] : [[0], [-pair, pair]]
        plan.set(dir, ways.find(fits) ?? [-pair, pair].filter(u => fits([u])).slice(0, 1))
      })
    }
    if (!isCorridor) DIRS.forEach(dir => {
      const shrine = shrines.find(s => s.dir === dir)
      if (shrine) {
        plan.set(dir, [shrine.u - SHRINE_TORCH, shrine.u + SHRINE_TORCH])
        return
      }
      if (perWall === 1) {
        put(dir, rng.sign() * rng.range(2.5, inner - 1.5))
        return
      }
      const span = (inner - 1.5) * 2
      for (let k = 0; k < perWall; k++) {
        put(dir, -span / 2 + ((k + 0.5) * span) / perWall + rng.range(-0.6, 0.6))
      }
    })
    if (perWall === 1 && !isCorridor) {
      const extra = rng.int(0, 2)
      rng.shuffle([...DIRS]).filter(dir => !shrines.some(s => s.dir === dir)).slice(0, extra).forEach(dir => put(dir, -Math.sign(plan.get(dir)?.[0] ?? 1) * rng.range(2.5, inner - 1.5)))
    }
    // 起點房崩塌的那面南牆：只有左右對稱的火把（都點燃）：入口兩側各一支（共 2 支），一半的地圖兩旁那兩塊的正中間再各一支（共 4 支）
    if (this._isStartWall(cell)) {
      const isFour = createRandom(mixSeed(this.layout.seed ?? 1, 9101)).chance(0.5) // 整面牆一起決定（種子）
      plan.set(DIRS[2], cell.openings?.S?.isBlocked ? [-(EXIT_HALF + 2.4), EXIT_HALF + 2.4].map(u => u + cell.openings.S.door) : isFour ? [0] : [])
    }
    const toExit = this._exitDir(cell)
    if (toExit) plan.set(toExit, [-(EXIT_HALF + 2.4), EXIT_HALF + 2.4]) // 通往出口的門：兩側固定各一支點亮的火把
    if (this._isCampEnd(cell)) plan.set(DIRS[0], [-1, 1].map(s => (s * (EXIT_HALF + 0.15 + inner)) / 2)) // 安全房的門：兩側各一支
    const lead = DIRS.find(d => d.key === cell.litDoor) // 教學：起點前方的門，兩側各一支點亮的火把（洞口偏一邊：跟著洞口中心）
    if (lead) {
      const door = cell.openings[lead.key].door
      plan.set(lead, [door - (this.holeHalf + this.broken + 1.3), door + (this.holeHalf + this.broken + 1.3)].filter(u => Math.abs(u) < inner - 0.75))
    }
    return plan
  }

  /**
   * 鋪一層石塊（地板、天花板）：一排排大石塊，排的方向隨機
   * @param {StoneBatch} batch
   * @param {boolean} isCeiling 天花板（正面朝下）
   * @param {number[][]} areas 要鋪的範圍 [x0, x1, z0, z1]（沒碰到任何一個範圍的石塊不放）
   * @param {(x: number, z: number) => number} out 石面比基準面凸出多少
   * @param {{ sizes: number[], tilt: number | ((x: number, z: number) => number), depth: number, isAlongZ?: boolean }} shape sizes = [排寬最小, 最大, 石塊長最小, 最大]；tilt = 最多歪多少（或依位置）；isAlongZ = 固定排的方向（不給 = 隨機）
   * @param {object | ((x: number, z: number) => object)} options StoneBatch.block 的選項（或依位置；可以多給 depth = 這塊的厚度）
   * @param {(slab: number[]) => boolean} isSkipped 這個範圍不放石頭
   * @returns {number[][]} 每塊石頭的範圍 [x0, x1, z0, z1]
   */
  _layStones(batch, isCeiling, areas, out, { sizes: [rowMin, rowMax, min, max], tilt, depth, isAlongZ: along }, options, rng, isSkipped = null, grid = rng, bounds = null) {
    const { half, height } = this
    const [bx0, bx1, bz0, bz1] = bounds ?? [-half, half, -half, half]
    const isRandom = grid.chance(0.5) // 固定方向時也照樣抽（後面的石塊大小不變）
    const isAlongZ = along ?? isRandom
    const k = half > 10 ? 1.4 : 1 // 大房間用大一點的石板（面數、記憶體才不會太多）
    const s = isCeiling ? -1 : 1
    const slabs = []
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -s), new THREE.Vector3(0, s, 0)) // 石塊的 +z = 正面
    // 先排好整間房間的格子（grid、bounds = 房間共用的亂數與範圍），中心在這一塊的石板才由這一塊放（跨過交界也沒關係）
    const cells = []
    splitRange(...(isAlongZ ? [bx0, bx1] : [bz0, bz1]), rowMin * k, rowMax * k, grid).forEach(([b0, b1]) => {
      splitRange(...(isAlongZ ? [bz0, bz1] : [bx0, bx1]), min * k, max * k, grid).forEach(([a0, a1]) => cells.push(isAlongZ ? [b0, b1, a0, a1] : [a0, a1, b0, b1]))
    })
    cells.forEach(([x0, x1, z0, z1]) => {
      {
        const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2]
        if (cx < -half || cx >= half || cz < -half || cz >= half) return
        if (!areas.some(r => x1 > r[0] && x0 < r[1] && z1 > r[2] && z0 < r[3])) return
        if (isSkipped?.([x0, x1, z0, z1])) return
        slabs.push([x0, x1, z0, z1])
        const x = (x0 + x1) / 2
        const z = (z0 + z1) / 2
        const o = out(x, z)
        const most = typeof tilt === 'function' ? tilt(x, z) : tilt
        const { depth: d = depth, ...look } = typeof options === 'function' ? options(x0, x1, z0, z1) : options
        const gap = rng.range(0.02, 0.045)
        const matrix = new THREE.Matrix4().makeTranslation(x, (isCeiling ? height : 0) + s * (o - d / 2), z).multiply(basis)
        matrix.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rng.range(-most, most), rng.range(-most, most), rng.range(-0.012, 0.012))))
        batch.block(matrix, x1 - x0 - gap, z1 - z0 - gap, d, rng, { ...look, grid: look.grid * k })
      }
    })
    return slabs
  }

  /** 地板、天花板的明暗與青苔：隨機的污漬、青苔斑塊（圖塊座標的圓形範圍） */
  _flatLook(rng, stains, mosses, bounds = null) {
    const { half, wall } = this
    const [x0, x1, z0, z1] = bounds ?? [-half, half, -half, half] // 整間房間（大房間的污漬、青苔跨過交界）
    const area = ((x1 - x0) * (z1 - z0)) / 256
    const spots = (count, min, max, low, high) => Array.from({ length: Math.round(count * area) }, () => ({ x: rng.range(x0 + wall, x1 - wall), z: rng.range(z0 + wall, z1 - wall), r: rng.range(min, max), amount: rng.range(low, high) }))
    const dark = spots(stains, 0.8, 2, 0.3, 0.6)
    const green = spots(mosses, 0.8, 2.2, 0.5, 1)
    const near = (p, s) => Math.max(0, 1 - ((p.x - s.x) ** 2 + (p.z - s.z) ** 2) / s.r ** 2)
    return {
      dark,
      tint: p => dark.reduce((shade, s) => shade * (1 - s.amount * near(p, s) ** 2), 1),
      moss: p => green.reduce((sum, s) => Math.max(sum, s.amount * near(p, s)), 0),
    }
  }

  /** 地板：大石板，高低差很小（走路是平的，y = 0）；每間房間的石板都排同一個方向（一排排沿著南北），走到隔壁才不會轉向 */
  *_buildFloor(ctx) {
    const { add, addReady, rng, cell, floor, plots, hulls, colliders, exit, trap } = ctx
    const { half, wall, joint } = this
    const room = half - wall + joint
    const wide = DOOR_MAX + 0.1
    const areas = this._roomAreas(room, exit)
    DIRS.filter(d => cell.mask & d.bit).forEach(d => {
      const c = (d.x ? -d.x : d.z) * cell.openings[d.key].door // 洞口中心的 z（東西牆）或 x（南北牆）
      const [near, far] = d.x + d.z > 0 ? [room, half] : [-half, -room]
      const w = wide + cell.openings[d.key].extra
      areas.push(d.x ? [near, far, c - w, c + w] : [c - w, c + w, near, far])
    })
    if (cell.openings?.S?.isEntry) areas.push([cell.openings.S.door * -1 - wide, cell.openings.S.door * -1 + wide, -half, -room])
    if (cell.openings?.N?.isEntry) areas.push([cell.openings.N.door - wide, cell.openings.N.door + wide, room, half])
    if (!exit) areas.push(...this._goneAreas(cell, room))
    add('joint', new THREE.PlaneGeometry(half * 2, half * 2).rotateX(-Math.PI / 2).translate(0, -0.1, 0))
    const look = this._flatLook(ctx.roomRng(3), 5, 5, ctx.roomBounds)
    const lim = half - wall - TRAP.wall
    const isTrap = ([x0, x1, z0, z1]) => trap && !trap.slab && x0 < trap.x && x1 > trap.x && z0 < trap.z && z1 > trap.z && x0 > -lim && x1 < lim && z0 > -lim && z1 < lim && x1 - x0 < 2.2 && z1 - z0 < 2.2 &&
      !colliders.some(c => (c.type === 'circle' || c.type === 'rect') && Math.hypot(c.x - (x0 + x1) / 2, c.z - (z0 + z1) / 2) < (c.r ?? Math.hypot(c.hw, c.hd)) + Math.hypot(x1 - x0, z1 - z0) / 2) &&
      !plots.some(({ area: r }) => x1 > r[0] && x0 < r[1] && z1 > r[2] && z0 < r[3])
    this._layStones(floor, false, areas, () => rng.range(-0.025, 0.01), { sizes: [0.8, 1.35, 0.8, 1.8], tilt: 0.007, depth: 0.14, isAlongZ: true }, { tint: look.tint, moss: look.moss, relief: 0.3, grid: 0.6, jointDark: 0.045 }, rng, slab => {
      if (isTrap(slab)) {
        trap.slab = slab
        return true
      }
      // 墓地：碰到的石板都拿掉，換成土
      const plot = plots.find(({ area: r, isStone }) => slab[1] > r[0] && slab[0] < r[1] && slab[3] > r[2] && slab[2] < r[3] && !isStone?.(slab))
      if (plot) plot.slabs.push(slab)
      return !!plot
    }, ctx.roomRng(1), ctx.roomBounds)
    if (trap?.slab) this._buildTrap(ctx)
    for (const { slabs, graves, hill } of plots.filter(p => p.slabs.length)) {
      const soil = yield* soilSteps(slabs, graves, rng.fork(), hill, this.isSimple)
      soil.geometries.forEach(g => addReady('dirt', g))
      hulls.push(...soil.hulls)
      slabs.forEach(([x0, x1, z0, z1]) => colliders.push({ type: 'slope', x: (x0 + x1) / 2, z: (z0 + z1) / 2, dx: 1, dz: 0, half: (x1 - x0) / 2, side: (z1 - z0) / 2, y0: SOIL_HEIGHT, y1: SOIL_HEIGHT })) // 走上去稍微高一點
    }
  }

  /** 大房間：整面打通的那幾邊（牆的那一條）、斜對角也是同一間的轉角（C4 的正中間），地板、天花板也要鋪 */
  _goneAreas(cell, room) {
    const { half } = this
    const isGone = d => !!cell.openings?.[d.key]?.isGone
    const span = s => (s > 0 ? [room, half] : [-half, -room])
    const areas = DIRS.filter(isGone).map(d => (d.x ? [...span(d.x), -room, room] : [-room, room, ...span(d.z)]))
    DIRS.filter(d => this._isPartition(cell, d)).forEach(d => areas.push(d.x ? [...span(d.x), -half, half] : [-half, half, ...span(d.z)])) // 隔牆（比較薄、末端參差不齊）底下整條都鋪
    DIRS.forEach((a, k) => {
      const b = DIRS[(k + 1) % 4]
      if (isGone(a) && isGone(b) && cell.room?.cells.some(c => c.i === cell.i + a.di + b.di && c.j === cell.j + a.dj + b.dj)) areas.push([...span(a.x + b.x), ...span(a.z + b.z)])
    })
    return areas
  }

  /** 房間裡面要鋪石頭的範圍；出口圖塊只有樓梯前面那段通道的地板（天花板另外做，跟著樓梯升高） */
  _roomAreas(room, exit, isCeiling = false) {
    if (!exit) return [[-room, room, -room, room]]
    return isCeiling ? [] : [exit.area(-STAIRS.half - 0.1, STAIRS.half + 0.1, -room, this._exitStairs().start + 0.3)]
  }

  /**
   * 天花板：凹凸比牆明顯，有的石塊垂下來快掉了，有的已經掉了一半（往上陷）
   * 中央大廳：正中間破了幾塊大石頭（掉進水池裡），周圍的石塊裂開、往下垂；破洞往上是一段井，看得到夜空（hall.js）
   */
  _buildCeiling(ctx) {
    const { add, addReady, rng, cell, ceiling, heaps, torches, vines, exit, hulls, colliders, hall } = ctx
    if (exit) return // 出口：通道的天花板在 _buildExit 做（跟著樓梯升高）
    const { half, wall, joint, height } = this
    const room = half - wall + joint
    const base = 0.22 // 石縫多深
    const look = this._flatLook(ctx.roomRng(4), 6, 3, ctx.roomBounds)
    const [hx, hz] = [ctx.hallAt?.x ?? 0, ctx.hallAt?.z ?? 0] // 大廳的中心（C4 = 四塊的交界）
    heaps.forEach(({ x, z, r }) => look.dark.push({ x, z, r: r * 1.5, amount: 0.8 })) // 碎石堆正上方：崩掉的地方
    const isTree = hall?.style === 'tree'
    const [allGone, halfGone] = isTree ? [2.8, 4] : [1.2, 2.2] // 破洞：多近的石塊全掉、多近的掉一半（大樹的洞比較大，從下面看得到整棵樹）
    const crack = halfGone + 1.2 // 中央大廳：洞口周圍多遠的石塊裂開
    const out = (x, z) => {
      if (heaps.some(h => Math.hypot(h.x - x, h.z - z) < h.r * 0.8)) return rng.range(-0.16, -0.08)
      if (hall && Math.hypot(x - hx, z - hz) < crack) return rng.chance(0.5) ? rng.range(0.3, 0.62) : rng.range(-0.12, 0.3)
      return rng.chance(0.15) ? rng.range(-0.14, -0.05) : rng.chance(0.15) ? rng.range(0.28, 0.42) : rng.range(0, 0.26)
    }
    const tilt = hall ? (x, z) => (Math.hypot(x - hx, z - hz) < crack ? 0.16 : 0.05) : 0.05
    if (hall) look.dark.push({ x: hx, z: hz, r: crack * 1.2, amount: 0.35 })
    // 破洞：碰到中央 1.2 m 的石塊都掉了，再外面一點的有一半掉了
    const missing = []
    const own = hall ? rng.fork() : null // 只有中央大廳用，其他圖塊的天花板不受影響
    const near = ([x0, x1, z0, z1]) => Math.hypot(Math.max(x0 - hx, Math.min(0, x1 - hx)), Math.max(z0 - hz, Math.min(0, z1 - hz))) // 石塊離大廳中心最近的距離
    const isHole = slab => {
      if (!hall) return false
      if (near(slab) > halfGone || (near(slab) > allGone && own.chance(0.5))) return false
      missing.push(slab)
      return true
    }
    const flat = { tint: look.tint, moss: look.moss, relief: 1.5, grid: 0.55, jointDark: 0.085 }
    // 破洞周圍：整塊厚石頭（四邊、上面都露出來），厚薄不一，像洞口邊參差不齊的石塊
    const edge = { ...flat, hasBack: true, open: ['+x', '-x', '+y', '-y'], relief: 1.4, wear: 0.8 }
    const options = hall ? (...slab) => (near(slab) < halfGone + 1.4 ? { ...edge, depth: own.range(0.75, 1.25) } : flat) : flat
    const areas = this._roomAreas(room, exit, true)
    areas.push(...this._goneAreas(cell, room))
    const slabs = this._layStones(ceiling, true, areas, out, { sizes: [0.7, 1.3, 0.8, 1.8], tilt, depth: 0.7 }, options, rng, isHole, ctx.roomRng(2), ctx.roomBounds)
    // 破洞邊上再疊一層大石塊（從下面看得到它們襯著夜空的輪廓）
    if (hall) {
      slabs.filter(slab => near(slab) < halfGone + 1 && own.chance(0.7)).forEach(([x0, x1, z0, z1]) => {
        const [w, d, t] = [(x1 - x0) * own.range(0.5, 0.9), (z1 - z0) * own.range(0.5, 0.9), own.range(0.45, 0.8)]
        const at = new THREE.Vector3((x0 + x1) / 2 + own.range(-0.25, 0.25), height + own.range(0.55, 0.75) + t / 2, (z0 + z1) / 2 + own.range(-0.25, 0.25))
        const matrix = makeMatrix(at, { y: own.range(-0.2, 0.2), x: Math.PI / 2 + own.range(-0.12, 0.12), z: own.range(-0.12, 0.12) })
        ceiling.block(matrix, w, d, t, own, { ...edge, grid: 0.55 * (half > 10 ? 1.4 : 1) })
      })
    }
    // 石縫後面的黑底：中央大廳的洞口那裡挖空
    const plane = (x0, x1, z0, z1) => x1 > x0 && z1 > z0 && add('joint', new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(Math.PI / 2).translate((x0 + x1) / 2, height + base, (z0 + z1) / 2))
    if (!missing.length) plane(-half, half, -half, half)
    else {
      const hole = [0, 1, 2, 3].map(k => (k % 2 ? Math.max : Math.min)(...missing.map(s => s[k])))
      const [x0, x1, z0, z1] = hole
      plane(-half, half, -half, z0)
      plane(-half, half, z1, half)
      plane(-half, x0, z0, z1)
      plane(x1, half, z0, z1)
      const fallen = hall.style || !ctx.isHallOwner ? { parts: [], circles: [] } : fallenParts(own, rng.shuffle([...missing]), hall.R) // 大樹樣式：沒有掉下來的大石塊（中間是樹）
      fallen.parts.forEach(([key, g]) => {
        g.translate(hx, 0, hz)
        hulls.push(hullPoints(g, key))
        addReady(key, g)
      })
      colliders.push(...fallen.circles.map(c => ({ ...c, x: c.x + hx, z: c.z + hz })))
    }
    this._buildCeilingVines(slabs, torches, vines, rng.fork())
    if (isTree) this._buildTreeHall(slabs, near, allGone, halfGone, ctx)
  }

  /**
   * 大樹的中央大廳：破洞邊垂下很多藤蔓；角落附近幾塊天花板的石頭滴水，正下方積一攤水；下雨天從樹冠的縫隙落下幾滴雨（water.js）
   */
  _buildTreeHall(slabs, near, allGone, halfGone, { vines, addReady, features, hall, rng, hallAt, isHallOwner }) {
    const own = rng.fork()
    const [hx, hz] = [hallAt?.x ?? 0, hallAt?.z ?? 0]
    const { height } = this
    // 1. 破洞邊的藤蔓：從洞口邊的石塊內緣垂下來
    const rim = slabs.filter(slab => near(slab) > allGone - 0.2 && near(slab) < halfGone + 0.8)
    for (let k = Math.round(50 * this.vineDensity); k > 0 && rim.length; k--) {
      const [x0, x1, z0, z1] = own.pick(rim)
      const edge = new THREE.Vector3(THREE.MathUtils.clamp(hx, x0, x1), 0, THREE.MathUtils.clamp(hz, z0, z1))
      edge.x += own.range(-0.4, 0.4)
      edge.z += own.range(-0.4, 0.4)
      const out = new THREE.Vector3(hx - edge.x, 0, hz - edge.z).normalize() // 朝向洞口中間
      if (out.lengthSq() < 0.5) continue
      const length = own.chance(0.3) ? own.range(2.4, 3.8) : own.range(0.8, 2.2)
      const path = []
      for (let y = 0; y <= length; y += 0.09) path.push(edge.clone().setY(height + 0.1 - y).addScaledVector(out, Math.sin(y * 1.3 + k) * 0.08 + 0.05))
      vines.strand(path, out, own, own.range(0.09, 0.13))
    }
    // 2. 滴水的石頭與水窪（位置在 _buildProps 先佔好）
    const { drips } = hall
    puddleParts(own, drips).forEach(([key, g]) => addReady(key, g))
    const list = drips.map(({ x, z }) => ({ top: new THREE.Vector3(x, height - 0.3, z), height: height - 0.3 - PUDDLE_Y, period: own.range(1.3, 2.8), offset: own.range(0, 30), splash: 3 }))
    list.forEach(d => features.push({ kind: 'drip', position: new THREE.Vector3(d.top.x, PUDDLE_Y, d.top.z), period: d.period, offset: d.offset, fall: Math.sqrt((2 * d.height) / GRAVITY) })) // 之後配滴水的音效：period 秒滴一次，(時間 + offset) 除以 period 的餘數 = fall 時打到水面（WATER_UNIFORMS.time）
    dropParts(own, list).forEach(([key, g]) => addReady(key, g))
    // 3. 雨（rain.js）：從樹冠上面落下，落在破洞裡
    if (isHallOwner !== false) features.push({ kind: 'rain', position: new THREE.Vector3(hx, 0, hz), radius: halfGone + 0.3, top: hall.top + 3 })
  }

  /** 天花板的藤蔓：從石頭之間的縫長出來，沿著縫一小排，長短不一地垂下來 */
  _buildCeilingVines(slabs, torches, vines, rng) {
    const limit = this.half - this.wall - 0.5
    const clumps = Math.round(rng.int(14, 20) * (this.half / 8) ** 2)
    for (let c = 0; c < clumps; c++) {
      const [x0, x1, z0, z1] = rng.pick(slabs)
      const isAlongX = rng.chance(0.5) // 沿著石頭的哪一邊
      const [from, to] = isAlongX ? [x0, x1] : [z0, z1]
      const center = rng.range(from, to)
      const own = rng.fork()
      const spread = own.range(0.15, 0.45)
      const length = own.chance(0.25) ? own.range(1.2, 1.8) : own.range(0.5, 1.1)
      const count = Math.max(2, Math.round(own.int(4, 9) * this.vineDensity))
      for (let k = 0; k < count; k++) {
        const off = own.range(-1, 1)
        const u = THREE.MathUtils.clamp(center + off * spread, from, to)
        const p = isAlongX ? new THREE.Vector3(u, 0, z0) : new THREE.Vector3(x0, 0, u)
        if (Math.max(Math.abs(p.x), Math.abs(p.z)) > limit) continue
        if (torches.some(t => Math.hypot(t.position.x - p.x, t.position.z - p.z) < 1.1)) continue // 火的正上方會燒掉
        const steps = Math.max(5, Math.round((length * (1 - Math.abs(off) * 0.5) * own.range(0.6, 1)) / 0.09) + 3)
        const path = []
        let [dx, dz] = [0, 0]
        for (let n = 0; n <= steps; n++) {
          path.push(new THREE.Vector3(p.x, this.height + 0.16 - n * 0.09, p.z))
          if (n < 3) continue // 還在石縫裡：不要歪
          dx = THREE.MathUtils.clamp(dx + own.range(-0.012, 0.012), -0.025, 0.025)
          dz = THREE.MathUtils.clamp(dz + own.range(-0.012, 0.012), -0.025, 0.025)
          p.x += dx
          p.z += dz
        }
        const facing = own.range(0, Math.PI * 2)
        vines.strand(path, new THREE.Vector3(Math.cos(facing), 0, Math.sin(facing)), own, own.range(0.085, 0.14))
      }
    }
  }

  /**
   * 一面牆：一排排立體的大石塊堆起來（stoneBlocks.js），大小、凸出多少、歪斜都不同
   * 石塊後面是往內縮 joint 的牆體（石縫看進去的深色底）
   * shift、range、opening：圖塊裡面的牆（出口）用，往室內移多少、只做 u 的哪一段、洞口的資料；torchY = 火把多高
   * 有洞口時牆斷開，旁邊還有掉了石頭的破洞（openings.js）：缺口周圍是整個牆厚的石塊，長短不一，看起來快要垮了
   */
  _buildSide(dir, isOpen, torchUs, ctx, { shift = 0, range = null, opening = ctx.cell.openings[dir.key], torchY = this.torchHeight, slide = 0 } = {}) {
    const { add, rng, colliders } = ctx
    const { half, wall, height, holeHalf, protrude, joint } = this
    const f = { ...this._frame(dir, shift, slide), torchY }
    const span = dir.z !== 0 ? half : half - wall // 南北牆包含轉角，東西牆夾在中間
    const fit = (a, b) => (range ? [Math.max(a, range[0]), Math.min(b, range[1])] : [a, b])
    const inner = half - wall
    const end = inner + joint // 石塊鋪到轉角另一面牆的石縫裡
    if (opening?.isGone) return // 整面牆都沒有：什麼都不做（轉角由旁邊兩面牆補上）
    const isGone = d => !!ctx.cell.openings?.[d.key]?.isGone
    const plus = DIRS.find(d => d.x === dir.z && d.z === -dir.x) // +u 那一端接著的牆
    const minus = DIRS.find(d => d.x === -dir.z && d.z === dir.x)
    // 旁邊接著隔牆（比較薄，牆面比較靠外）：這面牆要多伸一段接到隔牆的牆面
    const thin = d => !this.isThinWall && this._isPartition(ctx.cell, d) && !range
    const thinFace = half - wall * PARTITION_WALL // 隔牆的牆面（離圖塊中心）
    // 隔牆在房間裡面斷掉的那一頭（沒有接著別的牆）：多伸出一塊方石（PARTITION_END，約寶箱的寬度），再參差不齊地斷掉
    const freeEnd = d => this.isThinWall && isGone(d) && this._junction(ctx.cell, dir, d)?.count === 1
    const edgeOf = d => half + (freeEnd(d) ? PARTITION_END : 0)
    const [coreLo, coreHi] = [isGone(minus) ? -edgeOf(minus) : thin(minus) ? -Math.max(span, thinFace) : -span, isGone(plus) ? edgeOf(plus) : thin(plus) ? Math.max(span, thinFace) : span]
    const wallHoles = !opening && ctx.cell.wallHoles?.[dir.key] // 沒有洞口的牆上的小破洞
    const { door, extra, rows: planned, voids: openVoids, holes, lintel } = opening ?? { door: 0, extra: 0, rows: ctx.cell.walls?.[dir.key]?.rows ?? splitRange(-0.06, height, 0.5, 0.95, rng), voids: wallHoles?.voids ?? [], holes: wallHoles?.holes ?? [], lintel: Infinity }
    // 比房間高的牆（出口樓梯的通道）：排好的只到房間的高度，上面繼續往上砌，不然只看得到後面光滑的牆體
    const reached = planned.at(-1)?.[1] ?? height
    const rows = !opening && height - reached > 0.3 ? [...planned, ...splitRange(reached, height, 0.5, 0.95, rng)] : planned
    // 隔牆的末端（房間裡面那一頭沒有接著別的牆）：跟門口兩側一樣參差不齊，每排斷在不同的地方；兩面用同一組（交界的位置 + 每排的高度），斷面才對得起來
    const ends = []
    if (this.isThinWall) {
      ;[[plus, 1], [minus, -1]].forEach(([side, s]) => {
        if (!freeEnd(side)) return
        const tip = half + PARTITION_END
        const [vx, vz] = [ctx.cell.x + (dir.x + side.x) * half, ctx.cell.z + (dir.z + side.z) * half]
        let last = 0
        rows.forEach(([y0, y1], k) => {
          let cut = 0.15 + hash01(vx, vz, y0, 11) * 0.7 + (k / rows.length) * 0.45 // 越上面缺得越多
          if (Math.abs(cut - last) < 0.15) cut += 0.28 // 不要連續兩排對齊
          last = cut
          ends.push(s > 0 ? { u0: tip - cut, u1: tip + 9, y0, y1 } : { u0: -tip - 9, u1: -tip + cut, y0, y1 })
        })
      })
    }
    const voids = [...openVoids, ...ends]
    // 大房間：跟隔壁接著的那一端，每排的最後一塊石頭錯開一點伸過交界（兩邊用同一個值），交界才不會是一條直直的縫
    const seam = (d, y0) => {
      const [x, z] = [ctx.cell.x + d.x * half, ctx.cell.z + d.z * half]
      return (hash01(x, z, dir.bit, y0) - 0.5) * 0.9
    }
    // 隔牆轉彎的外角（那一頭接著 _buildPartitionCorners 的角石）：沒有錯開，角石伸過來的那一排讓出 QUOIN
    const isCorner = d => {
      const junction = this.isThinWall && isGone(d) && this._junction(ctx.cell, dir, d)
      return !!junction && junction.count === 2 && !junction.isStraight
    }
    const cornerAt = k => half - ((dir.z !== 0) === (k % 2 === 0) ? QUOIN : 0)
    const rowEnds = (y0, k) => [isCorner(minus) ? -cornerAt(k) : freeEnd(minus) ? -edgeOf(minus) : isGone(minus) ? -half + seam(minus, y0) : thin(minus) ? -(thinFace + joint) : -end, isCorner(plus) ? cornerAt(k) : freeEnd(plus) ? edgeOf(plus) : isGone(plus) ? half + seam(plus, y0) : thin(plus) ? thinFace + joint : end]

    const bottom = -0.15 // 牆體上下多一點，接到地板、天花板石縫後面
    const top = height + 0.3

    // 1. 石塊後面的牆體（避開洞口、破洞，邊緣再往內縮，藏在石頭裡）、碰撞（含凸出的石塊；洞口兩側算到洞口邊）
    const core = (u0, u1, y0, y1) => add('mortar', new THREE.BoxGeometry(u1 - u0, y1 - y0, wall - joint), f.matrix((u0 + u1) / 2, (wall - joint) / 2, (y0 + y1) / 2))
    const cuts = voids.map(v => ({ u0: v.u0 - 0.42, u1: v.u1 + 0.42, y0: v.y0 - 0.17, y1: v.y1 + 0.17 }))
    const levels = [...new Set([bottom, top, ...cuts.flatMap(c => [c.y0, c.y1])])].filter(y => y >= bottom && y <= top).sort((a, b) => a - b)
    levels.slice(1).forEach((y1, k) => {
      const y0 = levels[k]
      solidSpans(...fit(coreLo, coreHi), cuts.filter(c => c.y0 < y1 - 1e-4 && c.y1 > y0 + 1e-4)).forEach(([u0, u1]) => core(u0, u1, y0, y1))
    })
    if (isOpen) [[coreLo, door - holeHalf - extra], [door + holeHalf + extra, coreHi]].filter(([u0, u1]) => u1 > u0 + 0.01).forEach(([u0, u1]) => colliders.push(f.rect(u0, u1, 0, wall + protrude))) // 門在交界（起點房）：一邊可能沒有牆
    else {
      // 隔牆的末端：碰撞到伸得最出來的那一排
      const reach = (s, edge) => {
        const list = ends.filter(v => (s > 0 ? v.u1 > half : v.u0 < -half)).map(v => (s > 0 ? v.u0 : -v.u1))
        return list.length ? Math.max(...list) : edge
      }
      colliders.push(f.rect(...fit(-reach(-1, -coreLo), reach(1, coreHi)), 0, wall + protrude))
    }

    // 2. 石塊：缺口（洞口、破洞）旁邊的貫穿牆厚，其他的只有正面
    const plants = this._planVines(isOpen, torchUs, inner, door, extra, lintel, holes, rng).filter(p => !range || (p.u > range[0] + 0.4 && p.u < range[1] - 0.4))
    const look = this._wallLook(f, torchUs, plants, inner, rng)
    const faces = [] // 每塊石頭的正面位置：{ u0, u1, y0, y1, v }，藤蔓貼著它長
    const isEdge = (gaps, u) => gaps.some(v => Math.abs(v.u0 - u) < 1e-4 || Math.abs(v.u1 - u) < 1e-4)
    rows.forEach(([y0, y1], k) => {
      const gaps = voids.filter(v => Math.abs(v.y0 - y0) < 0.01)
      solidSpans(...fit(...rowEnds(y0, k)), gaps).forEach(([a, b]) => {
        // 緊貼缺口的先切一塊短的
        const left = isEdge(gaps, a) && b - a > 1.5 ? a + rng.range(0.6, 1.05) : a
        const right = isEdge(gaps, b) && b - left > 1.4 ? b - rng.range(0.6, 1.05) : b
        const pieces = splitRange(left, right, 0.75, 1.7, rng)
        if (left > a) pieces.push([a, left])
        if (right < b) pieces.push([right, b])
        pieces.forEach(([u0, u1]) => {
          const meets = (y, key) => voids.some(v => Math.abs(v[key] - y) < 0.01 && v.u0 < u1 - 0.02 && v.u1 > u0 + 0.02)
          const open = [isEdge(gaps, u0) && '+x', isEdge(gaps, u1) && '-x', meets(y0, 'y1') && '-y', meets(y1, 'y0') && '+y'].filter(Boolean) // 石塊的 +x = -u
          if (open.length) this._throughStones(f, u0, u1, y0, y1, open, look, faces, ctx)
          else this._wallStone(f, u0, u1, y0, y1, torchUs, look, faces, ctx)
        })
      })
    })
    this._buildVines(f, plants, faces, door, extra, lintel, ctx)
  }

  /** 陷阱石塊放在哪（_buildFloor 把蓋到這一點的石板換成陷阱）：離牆 2 m 以上、偏中間；出發、中央大廳、出口沒有 */
  _planTrap(cell, rng, ctx) {
    if (!cell.hasTrap || cell.isCenter || cell.isStart || ctx.exit) return null // 哪幾塊有陷阱：questPlan.js（房間每 4 塊一個）
    const lim = this.half - this.wall - TRAP.wall - 0.9
    const trap = { x: rng.range(-lim, lim), z: rng.range(-lim, lim), rng: rng.fork(), slab: null }
    ctx.placed.push({ x: trap.x, z: trap.z, r: 1.3 }) // 擺設不要壓在上面
    return trap
  }

  /** 陷阱石塊：比旁邊的石板凸出一點、沒有裂痕、水漬比較多（materials.trap）；會動，所以不合併，交給 questManager.js */
  _buildTrap({ trap, floor, features }) {
    const [x0, x1, z0, z1] = trap.slab
    const { rng } = trap
    const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2]
    const gap = 0.035
    const [w, d, h] = [x1 - x0 - gap, z1 - z0 - gap, 0.16]
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)) // 石塊的 +z = 上
    const stains = Array.from({ length: rng.int(3, 5) }, () => ({ x: rng.range(-w / 2, w / 2), z: rng.range(-d / 2, d / 2), r: rng.range(0.25, 0.6) }))
    const tint = p => stains.reduce((shade, s) => shade * (1 - 0.35 * Math.max(0, 1 - ((p.x - s.x) ** 2 + (p.z - s.z) ** 2) / s.r ** 2)), 0.92)
    const batch = new StoneBatch(this.stoneDetail)
    batch.block(new THREE.Matrix4().makeTranslation(0, TRAP.rise - h / 2, 0).multiply(basis), w, d, h, rng, { tint, relief: 0.12, grid: 0.6, jointDark: 0.045, wear: 0 })
    const box = { matrix: new THREE.Matrix4().makeTranslation(cx, TRAP.rise - h / 2, cz).multiply(basis), w, h: d, d: h, material: 'iron' } // 物理：踩下去時一起沉（questManager.js 的 _sink）；打到 = 鐵的聲音
    features.push({ kind: 'trap', position: new THREE.Vector3(cx, 0, cz), matrix: new THREE.Matrix4().makeTranslation(cx, 0, cz), geometry: batch.toGeometry(), size: [w, d], drop: TRAP.rise + TRAP.sink, box })
    floor.boxes.push(box)
  }

  /**
   * 這面牆的藤蔓：一叢叢的位置（先決定，青苔會長在它們周圍）
   * kind：hang = 從天花板邊垂下來、climb = 從地上往上爬、door = 從洞口上緣垂下來
   */
  _planVines(isOpen, torchUs, inner, door, extra, lintel, holes, rng) {
    const plants = []
    const edge = this.holeHalf + extra + this.broken
    for (let k = Math.round((rng.int(5, 8) * inner) / 6.875 * VINE_RATE); k > 0; k--) {
      const u = rng.range(-inner + 0.5, inner - 0.5)
      if (torchUs.some(tu => Math.abs(tu - u) < 1)) continue // 不要長在火把上
      if (isOpen && Math.abs(u - door) < edge + 0.3) continue
      const isHang = rng.chance(0.65)
      const plant = { kind: isHang ? 'hang' : 'climb', u, width: rng.range(0.4, 0.9), y: isHang ? this.height - 0.05 : 0, length: isHang ? rng.range(1.6, 4.6) : rng.range(1, 3) }
      // 不要遮住牆上的破洞：往下垂的只垂到破洞上緣一點，往上爬的不長
      const hole = holes.find(h => u > h.u0 - 0.5 && u < h.u1 + 0.5)
      if (hole && !isHang) continue
      if (hole) plant.length = Math.min(plant.length, plant.y - hole.y1 + 0.3)
      plants.push(plant)
    }
    if (isOpen && rng.chance(0.65)) plants.push({ kind: 'door', u: door + rng.range(-1.1, 1.1), width: rng.range(0.4, 0.8), y: lintel + rng.range(0.4, 1), length: rng.range(0.8, 1.6) })
    return plants
  }

  /** 藤蔓：每叢幾條，沿著石塊的正面往下垂（或往上爬），左右隨機擺動；door、lintel = 洞口中心、洞口上緣的高度（沒有洞口 = Infinity），牆上的藤蔓長到洞口邊就停 */
  _buildVines(f, plants, faces, door, extra, lintel, { rng: tileRng, vines }) {
    const rng = tileRng.fork()
    const { wall, half } = this
    const edge = this.holeHalf + extra + this.broken
    const limit = half - wall - 0.12
    const out = f.n.clone().negate()
    const surface = (u, y) => faces.find(s => u >= s.u0 && u <= s.u1 && y >= s.y0 && y <= s.y1)?.v ?? wall
    plants.forEach(({ kind, u: center, width, y: start, length }) => {
      const count = Math.max(2, Math.round(width * rng.range(11, 18) * this.vineDensity))
      const way = kind === 'climb' ? 1 : -1
      const sway = kind === 'climb' ? 0.5 : 0.28 // 最多歪多少：垂下來的幾乎是直的
      for (let k = 0; k < count; k++) {
        const side = rng.range(-1, 1)
        let u = center + side * width * (kind === 'climb' ? 0.5 : 1)
        let y = start + (kind === 'door' ? rng.range(-0.2, 0.2) : 0)
        let drift = kind === 'climb' ? side * 0.5 : rng.range(-0.15, 0.15) // 往上爬的越高越散開
        let v = surface(u, y) + 0.05
        const steps = Math.max(4, Math.round((length * (1 - Math.abs(side) * 0.5) * rng.range(0.6, 1)) / 0.1))
        const path = []
        for (let n = 0; n <= steps; n++) {
          if (kind !== 'door' && lintel !== Infinity && Math.abs(u - door) < edge && y < lintel + 0.2) break
          path.push(f.toLocal(THREE.MathUtils.clamp(u, -limit, limit), v, y))
          drift = THREE.MathUtils.clamp(drift + rng.range(-0.14, 0.14), -sway, sway)
          u += drift * 0.1
          y += way * 0.1
          // 貼著石塊：遇到凸出的石塊立刻往外、過了之後慢慢貼回去（上下左右也看一下，才不會穿進石塊的邊）
          const near = Math.max(surface(u, y), surface(u, y + way * 0.1), surface(u + 0.06, y), surface(u - 0.06, y)) + 0.05
          v = Math.max(near, v - 0.035)
        }
        if (path.length > 3) vines.strand(path, out, rng, rng.range(0.1, 0.16))
      }
    })
  }

  /** 牆面的污漬、煙燻與青苔（寫進石塊的頂點屬性）：{ tint, moss } = 圖塊座標 → 亮度倍率、額外的青苔 */
  _wallLook(f, torchUs, plants, inner, rng) {
    const { height } = this
    // 火把上方的煙燻（沒點的火把也有，以前燒過）
    const dark = torchUs.map(u => ({ u, y: f.torchY + 1.15, ru: 0.6, ry: 1.15, amount: 0.8 }))
    const random = (min, max) => Math.round((rng.int(min, max) * inner) / 6.875)
    for (let k = random(2, 4); k > 0; k--) {
      dark.push({ u: rng.range(-inner, inner), y: rng.range(0.3, height), ru: rng.range(0.6, 1.5), ry: rng.range(0.6, 1.5), amount: rng.range(0.3, 0.55) })
    }
    // 青苔：藤蔓周圍、隨機幾片
    const green = plants.map(({ kind, u, y, width, length }) => ({ u, y: y + ((kind === 'climb' ? 1 : -1) * length) / 2.5, ru: width + 0.7, ry: length * 0.75, amount: 0.9 }))
    for (let k = random(3, 5); k > 0; k--) {
      green.push({ u: rng.range(-inner, inner), y: rng.range(0, height), ru: rng.range(0.6, 1.8), ry: rng.range(0.5, 1.4), amount: rng.range(0.6, 1) })
    }
    const near = (p, s) => Math.max(0, 1 - ((p.x * f.t.x + p.z * f.t.z - s.u) / s.ru) ** 2 - ((p.y - s.y) / s.ry) ** 2)
    return {
      tint: p => dark.reduce((shade, s) => shade * (1 - s.amount * near(p, s) ** 2), 1),
      moss: p => green.reduce((sum, s) => Math.max(sum, s.amount * near(p, s)), 0),
    }
  }

  /** 牆面的一塊石頭（u0 ~ u1、y0 ~ y1 是它的位置，四周留石縫）；有些位置是上下兩塊小的 */
  _wallStone(f, u0, u1, y0, y1, torchUs, look, faces, ctx) {
    const { rng, stones } = ctx
    const { wall, protrude, joint } = this
    const { torchY } = f
    if (y1 - y0 > 0.7 && rng.chance(0.2)) {
      const y = THREE.MathUtils.lerp(y0, y1, rng.range(0.4, 0.6))
      this._wallStone(f, u0, u1, y0, y, torchUs, look, faces, ctx)
      this._wallStone(f, u0, u1, y, y1, torchUs, look, faces, ctx)
      return
    }
    // 凸出多少：牆腳的比較凸；少數往內陷；火把後面的固定（支架才貼得到牆）
    const isTorch = torchUs.some(u => u > u0 - 0.15 && u < u1 + 0.15) && y0 < torchY + 0.5 && y1 > torchY - 0.25
    const max = protrude - 0.07 // 歪斜、微凸之後還在碰撞範圍內
    const out = isTorch ? 0.09 : rng.chance(0.1) ? rng.range(-0.07, -0.02) : y0 < 0 ? rng.range(0.07, max) : rng.range(0, max)
    const tilt = isTorch ? new THREE.Euler() : new THREE.Euler(rng.range(-0.04, 0.04), rng.range(-0.035, 0.035), rng.range(-0.018, 0.018))
    const gap = rng.range(0.02, 0.045)
    const back = wall - joint - 0.06 // 背面埋進牆體
    const depth = wall + out - back
    stones.block(f.stoneMatrix((u0 + u1) / 2, back + depth / 2, (y0 + y1) / 2, tilt), u1 - u0 - gap, y1 - y0 - gap, depth, rng, look)
    faces.push({ u0, u1, y0, y1, v: wall + out })
  }

  /**
   * 缺口（洞口、破洞）旁邊的石頭：貫穿整個牆厚，前後兩塊，各自多一點少一點、歪斜、缺角，看起來快要垮了
   * open = 露在缺口裡的面（石塊的 +x = -u）
   */
  _throughStones(f, u0, u1, y0, y1, open, look, faces, ctx) {
    const { rng, stones } = ctx
    const { wall, protrude } = this
    // 有的是上下兩塊小的
    if (y1 - y0 > 0.62 && (open.includes('+x') || open.includes('-x')) && rng.chance(0.4)) {
      const y = THREE.MathUtils.lerp(y0, y1, rng.range(0.38, 0.62))
      this._throughStones(f, u0, u1, y0, y, open.filter(s => s !== '+y'), look, faces, ctx)
      this._throughStones(f, u0, u1, y, y1, open.filter(s => s !== '-y'), look, faces, ctx)
      return
    }
    const mid = wall * rng.range(0.35, 0.65)
    const most = Math.min(0.34, (u1 - u0) * 0.22) // 最多縮進去多少
    ;[[0.01, mid], [mid, wall + rng.range(0, protrude - 0.07)]].forEach(([v0, v1]) => {
      const gap = rng.range(0.02, 0.04)
      const uneven = side => (open.includes(side) ? (rng.chance(0.22) ? rng.range(0.65, 1) * most : rng.range(-0.06, most * 0.5)) : 0)
      const a = u0 + uneven('+x')
      const b = u1 - uneven('-x')
      const low = y0 + (open.includes('-y') ? rng.range(-0.05, 0.1) : 0)
      const high = y1 - (open.includes('+y') ? rng.range(0, 0.1) : 0)
      const tilt = new THREE.Euler(rng.range(-0.025, 0.025), rng.range(-0.035, 0.035), rng.range(-0.035, 0.035))
      stones.block(f.stoneMatrix((a + b) / 2, (v0 + v1) / 2, (low + high) / 2, tilt), b - a - gap, high - low - gap, v1 - v0 - 0.015, rng, { hasBack: true, open, relief: 1.4, grid: 0.26, wear: 0.8, ...look })
      if (v1 > wall - 0.01) faces.push({ u0: a, u1: b, y0, y1, v: v1 })
    })
  }

  /**
   * 牆上的火把：托架貼在牆內面，木柄斜伸向室內；記下火焰底部的位置與朝向，還有拿下來時要藏起來的幾何
   * state = 'lit'、'dead'（熄滅）、'empty'（只有火把台）；預設有火 : 沒火 = 1 : 1
   */
  _buildTorch(f, u, { addProp, rng, torches }, state = rng.chance(0.5) ? 'lit' : 'dead', y = this.torchHeight) {
    if (state === 'blue' || state === 'fixed') return this._buildSconce(f, u, { addProp, rng, torches }, y, state === 'blue')
    const isLit = state === 'lit'
    const origin = f.toLocal(u, this.wall + 0.12, y)
    const inward = f.n.clone().negate()
    const onWall = makeMatrix(origin, { y: Math.atan2(inward.x, inward.z) })
    addProp(this.props.pick('bracket', rng), onWall)
    const matrix = onWall.clone().multiply(TORCH_IN_BRACKET)
    const prop = this.props.pick(isLit ? 'torch' : 'deadTorch', rng)
    const isTaken = state === 'empty'
    const pieces = isTaken ? [] : addProp(prop, matrix)
    const torch = { position: prop.flame.clone().applyMatrix4(matrix), normal: inward, isLit, isTaken, prop, matrix, pieces }
    torches.push(torch)
    return torch
  }
  /** 出口的固定火把座：拿不下來（isFixed）；isBlue = 藍色的火；prop / matrix 只是給準心對準用 */
  _buildSconce(f, u, { addProp, rng, torches }, y, isBlue) {
    const origin = f.toLocal(u, this.wall + 0.12, y - 0.05)
    const inward = f.n.clone().negate()
    const onWall = makeMatrix(origin, { y: Math.atan2(inward.x, inward.z) })
    const sconce = this.props.pick(isBlue ? 'blueSconce' : 'sconce', rng)
    addProp(sconce, onWall)
    const prop = this.props.pick('torch', rng)
    const matrix = onWall.clone().multiply(new THREE.Matrix4().makeTranslation(sconce.flame.x, sconce.flame.y - prop.flame.y, sconce.flame.z))
    const torch = { position: sconce.flame.clone().applyMatrix4(onWall), normal: inward, isLit: true, isTaken: false, isFixed: true, isBlue, label: isBlue ? '藍火火把（固定在牆上）' : '火把（固定在牆上）', prop, matrix, pieces: [] }
    torches.push(torch)
    return torch
  }

  /**
   * 整間房間的擺設座標：原點 = 第一塊的中心（起點房 = 起點那一塊），範圍是整間房間（2 × 2 = 20 × 20 m 的一個空間）
   * add、addProp、colliders.push… 依位置把東西交給所在的那一塊（換成那一塊的圖塊座標）：看得到哪些圖塊、碰撞都還是依圖塊
   */
  _roomContext(list, rng) {
    const { half } = this
    const inner = half - this.wall - this.protrude
    const A = list[0]
    const entries = list.map(ctx => ({ ctx, cell: ctx.cell, o: new THREE.Vector3(ctx.cell.x - A.cell.x, 0, ctx.cell.z - A.cell.z) }))
    const xs = entries.map(e => e.o.x)
    const zs = entries.map(e => e.o.z)
    const [mx0, mx1, mz0, mz1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
    /** (x, z) 在哪一塊（最近的那一塊：跨過交界、壓到牆的也算進去） */
    const entryAt = (x, z) => {
      let [best, gap] = [entries[0], Infinity]
      entries.forEach(e => {
        const d = Math.max(Math.abs(x - e.o.x), Math.abs(z - e.o.z))
        if (d < gap) [best, gap] = [e, d]
      })
      return best
    }
    const toCell = (e, matrix) => new THREE.Matrix4().makeTranslation(-e.o.x, 0, -e.o.z).multiply(matrix)
    const middle = new THREE.Vector3()
    const byGeometry = g => {
      g.computeBoundingBox()
      g.boundingBox.getCenter(middle)
      const e = entryAt(middle.x, middle.z)
      g.translate(-e.o.x, 0, -e.o.z)
      return e
    }
    const router = fn => ({ push: (...items) => items.forEach(fn) })
    // 火把（牆上的、火堆）：整間的位置都要看得到（高的擺設不要擋住）；新放的火堆交給所在的那一塊
    const torches = entries.flatMap(e => e.ctx.torches.map(t => ({ ...t, position: t.position.clone().add(e.o) })))
    torches.push = (...items) => {
      items.forEach(t => {
        const e = entryAt(t.position.x, t.position.z)
        e.ctx.torches.push({ ...t, position: t.position.clone().sub(e.o) })
        Array.prototype.push.call(torches, t)
      })
      return torches.length
    }
    return {
      rng,
      entries,
      entryAt,
      cell: A.cell,
      exit: A.exit ?? null,
      canopy: A.canopy,
      statueWall: entries.length === 1 ? A.statueWall : null,
      shrines: entries.flatMap(e => e.ctx.shrines.map(s => ({ ...s, entry: e }))),
      // 隔牆（線段，房間座標）：牆兩面加起來 2 × wall 厚，端點有石柱
      partitions: (A.cell.room?.partitions ?? []).map(({ a, b }) => {
        const [mx, mz] = [(a.x + b.x) / 2 - A.cell.x, (a.z + b.z) / 2 - A.cell.z]
        const long = half + PARTITION_END // 末端多伸出去的那塊也算（接著別的牆的那頭多算一點沒關係）
        return a.x !== b.x ? [[mx, mz - long], [mx, mz + long]] : [[mx - long, mz], [mx + long, mz]]
      }),
      traps: entries.filter(e => e.ctx.trap).map(e => ({ x: e.ctx.trap.x + e.o.x, z: e.ctx.trap.z + e.o.z })),
      doors: entries.flatMap(e => DIRS.filter(d => e.cell.mask & d.bit && !e.cell.openings[d.key]?.isGone).map(d => ({ dir: d, entry: e, door: e.cell.openings[d.key].door, extra: e.cell.openings[d.key].extra }))),
      box: [mx0 - inner, mx1 + inner, mz0 - inner, mz1 + inner], // 牆面（含凸出）圍起來的範圍
      bounds: [mx0 - half, mx1 + half, mz0 - half, mz1 + half], // 整間房間（到圖塊邊緣）
      center: { x: (mx0 + mx1) / 2, z: (mz0 + mz1) / 2 },
      size: [Math.round((mx1 - mx0) / (half * 2)) + 1, Math.round((mz1 - mz0) / (half * 2)) + 1], // 幾塊 × 幾塊
      placed: entries.flatMap(e => e.ctx.placed.map(p => ({ ...p, x: p.x + e.o.x, z: p.z + e.o.z }))),
      torches,
      plots: [], // 土（墓地、大樹下）：放完之後每一塊都拿一份（_shareRoom）
      heaps: [], // 碎石堆（天花板）：同上
      hall: null,
      add: (key, geometry, matrix, isSmooth = false, isSolid = false) => {
        if (matrix) geometry.applyMatrix4(matrix)
        byGeometry(geometry).ctx.add(key, geometry, null, isSmooth, isSolid)
      },
      addReady: (key, geometry) => byGeometry(geometry).ctx.addReady(key, geometry),
      addProp: (prop, matrix, tone = 1) => {
        const e = entryAt(matrix.elements[12], matrix.elements[14])
        return e.ctx.addProp(prop, toCell(e, matrix), tone)
      },
      stones: {
        block: (matrix, ...rest) => {
          const e = entryAt(matrix.elements[12], matrix.elements[14])
          e.ctx.stones.block(toCell(e, matrix), ...rest)
        },
      },
      colliders: router(c => {
        const isBox = c.type === 'box'
        const e = isBox ? entryAt((c.minX + c.maxX) / 2, (c.minZ + c.maxZ) / 2) : entryAt(c.x, c.z)
        e.ctx.colliders.push(isBox ? { ...c, minX: c.minX - e.o.x, maxX: c.maxX - e.o.x, minZ: c.minZ - e.o.z, maxZ: c.maxZ - e.o.z } : { ...c, x: c.x - e.o.x, z: c.z - e.o.z })
      }),
      hulls: router(points => {
        let [sx, sz] = [0, 0]
        for (let i = 0; i < points.length; i += 3) [sx, sz] = [sx + points[i], sz + points[i + 2]]
        const n = points.length / 3 || 1
        const e = entryAt(sx / n, sz / n)
        const out = Object.assign(new Float32Array(points), { material: points.material })
        for (let i = 0; i < out.length; i += 3) [out[i], out[i + 2]] = [out[i] - e.o.x, out[i + 2] - e.o.z]
        e.ctx.hulls.push(out)
      }),
      spots: router(s => {
        const e = entryAt(s.position.x, s.position.z)
        e.ctx.spots.push({ ...s, position: s.position.clone().sub(e.o) })
      }),
      features: router(f => {
        const e = entryAt(f.position.x, f.position.z)
        e.ctx.features.push({ ...f, position: f.position.clone().sub(e.o), matrix: f.matrix ? toCell(e, f.matrix) : f.matrix })
      }),
      map: router(m => {
        const e = entryAt(m.x, m.z)
        e.ctx.map.push({ ...m, x: m.x - e.o.x, z: m.z - e.o.z })
      }),
    }
  }

  /** 整間房間的土、碎石堆、中央大廳的資料：每一塊都拿一份（換成自己的圖塊座標），地板、天花板各鋪各的 */
  _shareRoom(room) {
    room.entries.forEach(e => {
      const [ox, oz] = [e.o.x, e.o.z]
      room.plots.forEach(p => e.ctx.plots.push({
        area: [p.area[0] - ox, p.area[1] - ox, p.area[2] - oz, p.area[3] - oz],
        slabs: [],
        graves: p.graves.map(g => ({ ...g, x: g.x - ox, z: g.z - oz })),
        hill: p.hill && ((x, z) => p.hill(x + ox, z + oz)),
        isStone: p.isStone && (([x0, x1, z0, z1]) => p.isStone([x0 + ox, x1 + ox, z0 + oz, z1 + oz])),
      }))
      room.heaps.forEach(h => e.ctx.heaps.push({ ...h, x: h.x - ox, z: h.z - oz }))
      if (room.hall) e.ctx.hall = { ...room.hall, drips: (room.hall.drips ?? []).filter(d => room.entryAt(d.x, d.z) === e).map(d => ({ ...d, x: d.x - ox, z: d.z - oz })) }
    })
  }

  /**
   * 整間房間的擺設（_roomContext 的座標：原點 = 第一塊的中心，box = 牆面圍起來的範圍）
   * 數量依整間的面積（塊數 × (圖塊大小 / 16)²）；靠牆的擺設沿著整面牆放，角落 = 房間的四個角，通道 = 每個門口到房間中央
   */
  *_buildProps(R) {
    const { addProp, rng, colliders, placed, torches, entries, doors, box, center: mid } = R
    const [x0, x1, z0, z1] = box
    const cells = entries.map(e => e.cell)
    const cell = R.cell // 第一塊：房間的種類、主題整間都一樣
    const inner = this.half - this.wall - this.protrude // 一塊圖塊：牆面（含凸出）離中心多遠
    const theme = cell.theme
    const isCorridor = cell.room?.kind === 'corridor'
    const exit = R.exit
    // 門口到房間中央的通道（線段）：先直直走進房間，再斜著走到中央
    const doorAt = (door, dist, du = 0) => {
      const { dir: d, entry: e } = door
      const u = door.door + du
      return [e.o.x + d.x * dist + d.z * u, e.o.z + d.z * dist - d.x * u]
    }
    const paths = doors.flatMap(d => [[doorAt(d, this.half), doorAt(d, inner - 1)], [doorAt(d, inner - 1), [mid.x, mid.z]]])
    // 出口的鐵柵欄兩側：留給石座（柵欄在隔壁那一塊的牆裡，跟 _buildExit 一樣深）
    doors.filter(door => this._exitDir(door.entry.cell) === door.dir).forEach(door => [-1, 1].forEach(side => {
      const [x, z] = doorAt(door, this.half + this.wall * 0.55 - EXIT_PAD.z, side * EXIT_PAD.x)
      placed.push({ x, z, r: EXIT_PAD.r })
    }))
    // 出口圖塊：只有樓梯前面那段通道，而且只放碎石（r = 0）
    const isInRoom = (x, z, r = 0) => {
      if (!exit) return true
      const p = exit.fromLocal(x, z)
      return r === 0 && Math.abs(p.x) < STAIRS.half - 0.3 && p.s < this._exitStairs().start - 0.3
    }
    /** 會不會壓到隔牆（含端點的石柱） */
    const isByPartition = (x, z, r) => R.partitions.some(([a, b]) => distanceToSegment(x, z, a, b) < this.wall * PARTITION_WALL + this.protrude + 0.1 + r) // 隔牆一面 wall × PARTITION_WALL 厚（線段兩頭含伸出去的那塊）
    const isFree = (x, z, r, isTall = false) => {
      if (!isInRoom(x, z, r) || x < x0 + r || x > x1 - r || z < z0 + r || z > z1 - r || isByPartition(x, z, r)) return false
      if (Math.hypot(x - mid.x, z - mid.z) < (theme ? 1.2 : Math.min(this.center, this.half * 0.25)) + r) return false // 主題房間：擺設可以多擠一點、溢到中間
      if (paths.some(([a, b]) => distanceToSegment(x, z, a, b) < (theme ? 1.15 : this.lane) + r)) return false
      if (isTall && torches.some(t => Math.hypot(t.position.x - x, t.position.z - z) < r + 0.8)) return false
      return placed.every(p => Math.hypot(p.x - x, p.z - z) > p.r + r + 0.25)
    }
    // 房間的四面牆：d 那一邊的牆面、沿著牆的範圍；depth = 離牆面多遠
    const span = d => (d.x ? [z0, z1] : [x0, x1])
    const onWall = (d, along, depth) => (d.x ? { x: (d.x > 0 ? x1 : x0) - d.x * depth, z: along, dir: d } : { x: along, z: (d.z > 0 ? z1 : z0) - d.z * depth, dir: d })
    const lengthOf = d => span(d)[1] - span(d)[0]
    const total = DIRS.reduce((sum, d) => sum + lengthOf(d), 0)
    const pickWall = () => {
      let t = rng.next() * total
      return DIRS.find(d => (t -= lengthOf(d)) < 0) ?? DIRS[3]
    }
    // 靠牆的位置：離牆 0 ~ gap 公尺（牆越長越常挑到）
    const nearWall = (r, gap, d = pickWall()) => {
      const [a, b] = span(d)
      return onWall(d, rng.range(a + r, b - r), r + rng.range(0, gap))
    }
    const anywhere = r => ({ x: rng.range(x0 + r, x1 - r), z: rng.range(z0 + r, z1 - r) })
    const cornerAt = ([sx, sz], e) => ({ x: (sx > 0 ? x1 : x0) - sx * e, z: (sz > 0 ? z1 : z0) - sz * e }) // 房間的角落往裡面 e 公尺
    // 每一面牆是哪幾塊的哪一邊（門、破洞的位置在那一塊的座標框裡）
    const sides = new Map(DIRS.map(d => {
      const line = Math.max(...entries.map(e => e.o.x * d.x + e.o.z * d.z))
      return [d, entries.filter(e => Math.abs(e.o.x * d.x + e.o.z * d.z - line) < 0.1).map(e => ({ e, opening: e.cell.openings?.[d.key], isDoor: !!(e.cell.mask & d.bit) }))]
    }))
    const uOf = (e, d, x, z) => (x - e.o.x) * d.z - (z - e.o.z) * d.x
    const hasDoor = d => sides.get(d).some(s => s.isDoor)
    /** 這個位置會不會擋住牆上的破洞（高的、靠牆的擺設用） */
    const isByHole = ({ x, z, dir: d }, r) => sides.get(d).some(({ e, opening }) => (opening?.holes ?? e.cell.wallHoles?.[d.key]?.holes ?? []).some(h => {
      const u = uOf(e, d, x, z)
      return u > h.u0 - r && u < h.u1 + r
    }))
    /** 這個位置是不是在門口前面（靠牆的擺設用：門口那段牆是空的，靠上去的東西會像浮在空中） */
    const isByDoor = ({ x, z, dir: d }, r) => sides.get(d).some(({ e, opening, isDoor }) => isDoor && Math.abs(uOf(e, d, x, z) - opening.door) < DOOR_MAX + opening.extra + r)
    const tileArea = (this.half / 8) ** 2 // 一塊跟 16 m 圖塊比的面積倍數
    const area = tileArea * entries.length // 整間房間
    /** 每一塊各自有 p 的機率：整間一共幾個 */
    const perCell = (p, list = cells) => list.filter(() => rng.chance(p)).length
    const keep = (x, z, r, dome = null, top = 0) => {
      placed.push({ x, z, r })
      colliders.push({ type: 'circle', x, z, r, dome, top })
    }
    /** 方的碰撞：rect = 擺設自己座標的 { x, z, hw, hd, yaw?, top? }，matrix / yaw = 擺設放在哪、轉多少 */
    const keepRect = (rect, matrix, yaw, top) => colliders.push(rectCollider(rect, matrix, yaw, top))
    /** 一小片碎屑（走路、物理都不算） */
    const gravel = (x, z, scale) => {
      const own = rng.fork()
      if (x < x0 + 0.1 || x > x1 - 0.1 || z < z0 + 0.1 || z > z1 - 0.1 || !isInRoom(x, z) || isByPartition(x, z, -0.3) || !own.chance(this.pebbleDensity)) return
      if (R.traps.some(t => Math.hypot(x - t.x, z - t.z) < 1.4)) return // 陷阱石塊上面不放（陷下去會浮在半空中）
      addProp(this.props.pick('gravel', own), makeMatrix(new THREE.Vector3(x, 0, z), { y: own.range(0, Math.PI * 2) }, scale * own.range(0.8, 1.2)), own.range(0.8, 1.1))
    }
    const tryPlace = (tries, fn) => {
      for (let k = 0; k < tries; k++) if (fn()) return true
      return false
    }

    /** 放一組擺設（樣板來自 monuments.js、furniture.js、skeleton.js、fires.js）：碰撞的圓全部放得下才放 */
    const place = (prop, x, z, yaw) => {
      const { circles, slopes = [], spots = [] } = prop
      const matrix = makeMatrix(new THREE.Vector3(x, 0, z), { y: yaw })
      const move = c => {
        const p = new THREE.Vector3(c.x, 0, c.z).applyMatrix4(matrix)
        return { ...c, x: p.x, z: p.z }
      }
      const moved = circles.map(move)
      if (!moved.every(c => isFree(c.x, c.z, c.r, c.isTall))) return false
      const pieces = addProp(prop, matrix)
      spots.forEach(s => R.spots.push({ kind: s.kind, position: s.position.clone().applyMatrix4(matrix), yaw: s.yaw === undefined ? undefined : s.yaw + yaw }))
      moved.forEach(c => (c.isClear ? placed.push(c) : keep(c.x, c.z, c.r, c.dome, c.top ?? prop.peak)))
      prop.rects?.forEach(rect => keepRect(rect, matrix, yaw, prop.peak))
      slopes.forEach(s => colliders.push({ type: 'slope', ...move(s), dx: s.dx * Math.cos(yaw) + s.dz * Math.sin(yaw), dz: s.dz * Math.cos(yaw) - s.dx * Math.sin(yaw) }))
      return pieces
    }
    const yawOf = dir => Math.atan2(-dir.x, -dir.z) // 背對牆、面向室內
    const times = n => Math.floor(n * area + rng.next()) // 平均 n 個（依面積放大）
    // 主題房間（questPlan.js 的 THEMES）：主角的擺設很多，其他的只留一點點（碎石、碎木頭、角落的骷髏）
    const amount = (kind, base = 1) => !theme ? base : theme === kind ? null : base * 0.2 // null = 主題自己決定
    const many = n => Math.round(n * area * 1.4)

    const CHEST_LID_ROOM = 0.42 // 靠牆的寶箱離牆多遠：蓋子往後翻開才不會插進牆裡（還是不夠的話 questManager.js 會讓蓋子少翻一點）
    /** 寶箱：靠牆、正面朝向室內；裡面放什麼由 questManager.js 的 rollChest 決定；kind = 'iron'（一般的）、'ornate'（華麗的）、'big'（大寶箱，chest.js 的 CHEST_KINDS） */
    const placeChest = (x, z, yaw, kind = 'iron') => {
      const size = chestSize(kind)
      const chest = this.props.pick(`chest_${kind}`, rng)
      const n = kind === 'big' ? 2 : 1 // 沿著長邊幾個圓（-n ~ n）
      if (!place({ ...chest, circles: Array.from({ length: n * 2 + 1 }, (_, k) => ({ x: ((k - n) / n) * size.w * 0.3, z: 0, r: size.d * 0.55, isClear: true })), rects: [{ x: 0, z: 0, hw: size.w / 2, hd: size.d / 2, top: size.h }] }, x, z, yaw)) return false // 寶箱很大：幾個圓沿著長邊排位置，碰撞是方的
      const matrix = makeMatrix(new THREE.Vector3(x, 0, z), { y: yaw })
      // 蓋子後面還有多少空間（轉軸到牆面，沿著寶箱的背後方向）：靠牆的寶箱蓋子不能翻太開，不然會插進牆裡
      const [hx, hz] = [x - Math.sin(yaw) * size.d / 2, z - Math.cos(yaw) * size.d / 2]
      const [bx, bz] = [-Math.sin(yaw), -Math.cos(yaw)]
      const lidRoom = Math.min(bx > 1e-3 ? (x1 - hx) / bx : 9, bx < -1e-3 ? (hx - x0) / -bx : 9, bz > 1e-3 ? (z1 - hz) / bz : 9, bz < -1e-3 ? (hz - z0) / -bz : 9)
      R.features.push({ kind: 'chest', chestKind: kind, position: new THREE.Vector3(0, size.h * 0.8, 0).applyMatrix4(matrix), matrix, lid: chest.lid, lidRoom })
      R.map.push({ shape: 'chest', x, z, w: size.w, d: size.d, yaw })
      return true
    }
    /** 骷髏：背靠著牆（back = 背後的位置），面向 yaw；旁邊留一個放藥水的地方 */
    const addSkeleton = (back, yaw) => {
      const skeleton = this.props.pick('skeleton', rng)
      const { radius, center } = skeleton
      const [cx, cz] = [back.x + Math.sin(yaw) * center, back.z + Math.cos(yaw) * center]
      if (!placed.every(p => Math.hypot(p.x - cx, p.z - cz) > p.r + radius) || isByPartition(cx, cz, radius)) return false
      if (paths.some(([a, b]) => distanceToSegment(cx, cz, a, b) < (theme ? 1.15 : this.lane) + radius)) return false // 不要擋住門口的通道
      addProp(skeleton, makeMatrix(back, { y: yaw }))
      keep(cx, cz, radius, null, 0.45)
      const turn = yaw + rng.sign() * 0.75
      const spot = new THREE.Vector3(cx + Math.sin(turn) * (radius + 0.22), 0.02, cz + Math.cos(turn) * (radius + 0.22))
      placed.push({ x: spot.x, z: spot.z, r: 0.15 })
      R.spots.push({ kind: 'skeleton', position: spot })
      return true
    }

    if (cell.isCamp) {
      // 安全房：只有篝火、坐的木頭、一些碎石
      this._buildCamp(R)
      for (let k = 0; k < 14; k++) gravel(rng.range(x0, x1), rng.range(z0, z1), rng.range(0.7, 1.1))
      return
    }

    // 1. 特殊雕像（任務）：位置在 _planShrine 決定好了（那一塊的座標框）；雕像、它的任務資料留在那一塊（兩旁的火把是那一塊的）
    R.shrines.forEach(({ dir, u, torches: beside, kind, entry: e }) => {
      const statue = this.props.get(`statue_${kind}`, 0)
      const dist = inner - STATUE_RADIUS - 0.1
      const local = makeMatrix(new THREE.Vector3(dir.x * dist + dir.z * u, 0, dir.z * dist - dir.x * u), { y: yawOf(dir) })
      const matrix = new THREE.Matrix4().makeTranslation(e.o).multiply(local)
      e.ctx.addProp(statue, local)
      statue.circles.forEach(c => {
        const p = new THREE.Vector3(c.x, 0, c.z).applyMatrix4(matrix)
        if (c.isClear) placed.push({ x: p.x, z: p.z, r: c.r })
        else keep(p.x, p.z, c.r, null, c.top)
      })
      statue.rects?.forEach(rect => keepRect(rect, matrix, Math.atan2(matrix.elements[8], matrix.elements[0]), statue.peak))
      // 雕像左右、前面與火把台下面不要放別的東西，才走得過去（往中央的方向也留一條路）
      const clear = (side, ahead, r) => {
        const p = new THREE.Vector3(side, 0, ahead).applyMatrix4(matrix)
        placed.push({ x: p.x, z: p.z, r })
      }
      ;[-1, 1].forEach(s => [0, 1, 2].forEach(ahead => clear(s * SHRINE_TORCH, ahead, 0.75)))
      ;[2.9, 4].forEach(ahead => [-1.2, 0, 1.2].forEach(side => clear(side, ahead, 0.7)))
      e.ctx.features.push({ kind, position: statue.focus.clone().applyMatrix4(local), matrix: local, torches: beside })
      const at = new THREE.Vector3().applyMatrix4(local)
      e.ctx.map.push({ shape: 'square', x: at.x, z: at.z, r: STATUE_RADIUS })
    })

    // 起點（固定房）：背後被堵死的門，大石頭從門口斜斜地堆到快到房間中間；旁邊躺著一片倒下來的鐵柵欄
    // 或是（entry = 'gate'）開著的門：拉起來的鐵柵欄，後面是進來的樓梯
    if (cell.openings?.S?.isEntry) this._buildEntryGate(R)
    else if (cell.openings?.S?.isBlocked) this._buildStartRubble(R)

    // 中央大廳（大樹樣式，tree.js）：正中間一棵大樹穿過天花板的破洞，樹下是一片土，樹根旁邊散著石頭
    if (cell.isCenter && this.hallStyle !== 'pool') {
      const own = rng.fork()
      const { x: hx, z: hz } = mid
      const hill = (x, z) => hillAt(x - hx, z - hz)
      const tree = yield* treeSteps(own, this.height, R.canopy)
      for (const [key, g, isSolid] of tree.parts) {
        g.translate(hx, 0, hz)
        if (isSolid) R.hulls.push(hullPoints(g, key))
        R.addReady(key, g)
      }
      yield
      colliders.push(...tree.circles.map(c => ({ ...c, x: c.x + hx, z: c.z + hz })))
      const stones = function* (count, from, to, min, max, isSolid) {
        for (let k = count; k > 0; k--) {
          if (k % 6 === 0) yield
          const a = own.range(0, Math.PI * 2)
          const d = own.range(from, to)
          const s = own.range(min, max)
          const [x, z] = [hx + Math.sin(a) * d, hz + Math.cos(a) * d]
          const g = stone(own, { size: [s * 1.2, s * 0.7, s], cuts: own.int(8, 11), sharp: 40, rough: 0.035, uvScale: 0.3, matrix: makeMatrix(new THREE.Vector3(x, hill(x, z) + s * 0.22, z), { y: own.range(0, 6), x: own.range(-0.3, 0.3), z: own.range(-0.3, 0.3) }) })
          if (isSolid) {
            R.hulls.push(hullPoints(g, 'rock'))
            colliders.push({ type: 'circle', x, z, r: s * 0.5, dome: { r: s * 0.6, y: hill(x, z), h: s * 0.6 } })
          }
          R.addReady('rock', g)
        }
      }
      yield* stones(own.int(8, 12), 2.2, 5, 0.28, 0.55, true) // 中型的石頭（踩得上去）
      yield* stones(own.int(50, 70), 1.6, 5.6, 0.05, 0.2, false) // 碎石
      colliders.push({ type: 'circle', x: hx, z: hz, r: 0.01, dome: { ...HILL } }) // 走在土堆上
      R.map.push({ shape: 'tree', x: hx, z: hz, r: TREE.radius })
      // 雨聲（main.js）：樹根周圍、樹冠周圍各幾個地方一起發聲
      for (let k = 0; k < 8; k++) {
        yield
        const isTop = k % 2 === 1
        const a = (k / 8) * Math.PI * 2 + own.range(-0.3, 0.3)
        const d = isTop ? own.range(3, 4.5) : own.range(2, 4)
        R.features.push({ kind: 'hallSound', position: new THREE.Vector3(hx + Math.sin(a) * d, isTop ? this.height + 2 : 0.6, hz + Math.cos(a) * d) })
      }
      placed.push({ x: hx, z: hz, r: TREE.soil })
      const S = TREE.soil
      R.plots.push({ area: [hx - S, hx + S, hz - S, hz + S], graves: [], hill }) // 樹下是一片土（不鋪石板），越靠樹越高
      // 滴水：房間的四個角落附近各 1 ~ 2 處，地上積一攤水（先佔好位置，家具不會擺在上面）
      const drips = [[1, 1], [1, -1], [-1, 1], [-1, -1]].flatMap(c => Array.from({ length: own.int(1, 2) }, () => {
        const [p, q] = [cornerAt(c, own.range(1.8, 5)), cornerAt(c, own.range(1.8, 5))]
        return { x: p.x, z: q.z, r: own.range(0.8, 1.3) }
      }))
      drips.forEach(({ x, z, r }) => placed.push({ x, z, r: r + 0.3 }))
      // 土的四個角落各一座固定的燈座（fires.js），火跟篝火一樣可以熄滅、點燃
      ;[[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([sx, sz]) => {
        const lamp = this.props.pick('lampPost', own)
        const yaw = own.range(0, Math.PI * 2)
        const [x, z] = [hx + sx * (S - 0.75), hz + sz * (S - 0.75)]
        const matrix = makeMatrix(new THREE.Vector3(x, SOIL_HEIGHT - 0.02, z), { y: yaw })
        const pieces = R.addProp(lamp, matrix)
        colliders.push({ type: 'circle', x, z, r: lamp.radius })
        placed.push({ x, z, r: lamp.radius + 0.3 })
        R.torches.push({ embers: pieces.filter((_, k) => lamp.geometries[k][0] === 'ember'), shape: { geometries: lamp.geometries, flame: lamp.flame, yaw }, position: lamp.flame.clone().applyMatrix4(matrix), normal: new THREE.Vector3(0, 1, 0), size: 1, power: 1, name: '燈座', isLit: true })
      })
      R.hall = { R: TREE.radius, style: 'tree', top: tree.top, drips }
    }
    // 中央大廳（水池樣式）：大水池與斷掉的石柱（hall.js），周圍留一圈走道
    if (cell.isCenter && this.hallStyle === 'pool') {
      const radius = poolRadius(inner)
      const own = rng.fork()
      const { x: hx, z: hz } = mid
      const pool = poolParts(own, radius)
      const pillar = pillarParts(own, ROOM_HEIGHT * 2) // 石柱的高度照兩倍高的房間算（斷口離天花板近一點）
      ;[...pool.parts, ...pillar.parts].forEach(([key, g, isSolid]) => {
        g.translate(hx, 0, hz)
        if (isSolid) R.hulls.push(hullPoints(g, key))
        R.addReady(key, g)
      })
      pool.circles.forEach(c => colliders.push({ type: 'circle', ...c, x: c.x + hx, z: c.z + hz }))
      colliders.push(rectCollider({ x: hx, z: hz, hw: PLINTH.half, hd: PLINTH.half }, null, 0, PLINTH.height), { type: 'circle', x: hx, z: hz, r: pillar.radius })
      placed.push({ x: hx, z: hz, r: radius + 1.3 })
      R.hall = { R: radius }
    }

    // 一般的雕像（先放，比較挑位置）：靠牆、面向室內（中央大廳沒有）
    // 雕像房：questPlan.js 決定整間幾座（含拿劍的）；走廊：_planTorches 決定的那面牆正中間一座；普通房每塊 25%
    const statues = theme === 'statues' ? Math.max(0, cells.reduce((sum, c) => sum + (c.statues || 3), 0) - R.shrines.length) : theme ? 0 : isCorridor ? (R.statueWall ? 1 : 0) : cell.isCenter ? 0 : perCell(0.25, cells.filter(c => !c.shrine))
    for (let k = 0; k < statues; k++) {
      yield
      const kind = rng.chance(0.5) ? 'knight' : 'monk'
      const statue = this.props.pick(`statue_${kind}`, rng)
      const isMiddle = theme === 'statues' && k % 3 === 2 // 雕像房：每三座有一座站在房間中間
      tryPlace(isMiddle ? 60 : 40, () => {
        const mark = (p, isPlaced) => {
          if (isPlaced) R.map.push({ shape: 'square', x: p.x, z: p.z, r: STATUE_RADIUS })
          return isPlaced
        }
        if (R.statueWall) {
          const d = R.statueWall
          const p = onWall(d, d.x ? mid.z : mid.x, STATUE_RADIUS + 0.1)
          return mark(p, place(statue, p.x, p.z, yawOf(d)))
        }
        if (isMiddle) {
          const p = anywhere(Math.min(2, this.half * 0.25))
          return mark(p, place(statue, p.x, p.z, rng.range(0, Math.PI * 2)))
        }
        const p = nearWall(STATUE_RADIUS, 0.2)
        if (isByHole(p, 0.5)) return false
        return mark(p, place(statue, p.x, p.z, yawOf(p.dir)))
      })
    }

    yield
    // 2. 墓地：一組 2 ~ 4 個墓碑排成一排，插在一整片土裡（soil.js），面向室內；放不下就少幾個
    // 墓碑房：整間都是土（一整片，見下面），墓碑比較多
    const isGraveyard = theme === 'graveyard'
    const roomGraves = []
    const lifeCells = cells.filter(c => c.hasLife).length
    const lifeTarget = isGraveyard ? (lifeCells ? LIFE_IN_GRAVEYARD : 0) : lifeCells // 有生命氣息的土：墓碑房有好幾處，其他房間一塊一處
    let lives = 0
    const graveRows = isGraveyard ? many(5) : theme || isCorridor ? 0 : times(0.55) // 走廊沒有墓碑
    if (graveRows || lifeTarget) yield* this.props.warm('tomb', 'shovel')
    for (let g = Math.max(graveRows, lifeTarget); g > 0; g--) {
      yield
      let count = isGraveyard ? rng.int(3, 6) : rng.int(2, 4)
      tryPlace(lives < lifeTarget ? 600 : isGraveyard ? 200 : 120, () => {
        if (count > 1 && rng.chance(0.03)) count--
        const anchor = anywhere(0.6)
        // 對齊石板（90 度的倍數），朝向房間中央的那兩個方向挑一個
        const yaw = rng.chance(0.5) ? (anchor.x > mid.x ? -Math.PI / 2 : Math.PI / 2) : anchor.z > mid.z ? Math.PI : 0
        const gap = rng.range(1.08, 1.22)
        const spots = Array.from({ length: count }, (_, k) => {
          const offset = (k - (count - 1) / 2) * gap
          return { x: anchor.x + Math.cos(yaw) * offset, z: anchor.z - Math.sin(yaw) * offset }
        })
        // 碑與前面的墳（長 1.8 m）都要放得下
        const ahead = (s, d, r) => isFree(s.x + Math.sin(yaw) * d, s.z + Math.cos(yaw) * d, r)
        if (!spots.every(s => ahead(s, 0, 0.4) && ahead(s, 0.62, 0.4) && ahead(s, 1.3, 0.4))) return false
        const graves = spots.map(s => ({ ...s, yaw: yaw + rng.range(-0.06, 0.06) }))
        graves.forEach(g => {
          const tomb = this.props.pick('tomb', rng)
          addProp(tomb, makeMatrix(new THREE.Vector3(g.x, 0, g.z), { y: g.yaw }))
          tomb.circles.forEach(c => placed.push({ x: g.x, z: g.z, r: c.r }))
          tomb.rects.forEach(rect => keepRect(rect, makeMatrix(new THREE.Vector3(g.x, 0, g.z), { y: g.yaw }), g.yaw, tomb.peak))
          ;[0.62, 1.25].forEach(d => placed.push({ x: g.x + Math.sin(g.yaw) * d, z: g.z + Math.cos(g.yaw) * d, r: 0.4 })) // 墳上不放別的東西（可以走）
          R.spots.push({ kind: 'tomb', position: new THREE.Vector3(g.x + Math.sin(g.yaw) * 0.36, SOIL_HEIGHT + 0.08, g.z + Math.cos(g.yaw) * 0.36) })
        })
        if (lives < lifeTarget) {
          // 有生命氣息的土：其中一座墳（一排最多一處）
          lives++
          const g = rng.pick(graves)
          R.features.push({ kind: 'lifeSoil', position: new THREE.Vector3(g.x + Math.sin(g.yaw) * 0.95, SOIL_HEIGHT + 0.13, g.z + Math.cos(g.yaw) * 0.95) })
        }
        if (rng.chance(0.35)) {
          const g = rng.pick(graves)
          const [side, front] = [rng.sign() * rng.range(0.1, 0.3), rng.range(0.7, 1.3)]
          const at = new THREE.Vector3(g.x + Math.sin(yaw) * front + Math.cos(yaw) * side, SOIL_HEIGHT + 0.08, g.z + Math.cos(yaw) * front - Math.sin(yaw) * side)
          addProp(this.props.pick('shovel', rng), makeMatrix(at, { y: rng.range(0, Math.PI * 2) }))
        }
        // 墓地範圍：整排墓碑，後面留一點、前面到墳的尾端
        const corners = [-1, 1].flatMap(s => [-0.5, 1.75].map(d => {
          const across = s * (((count - 1) / 2) * gap + 0.5)
          return [anchor.x + Math.cos(yaw) * across + Math.sin(yaw) * d, anchor.z - Math.sin(yaw) * across + Math.cos(yaw) * d]
        }))
        const xs = corners.map(c => c[0])
        const zs = corners.map(c => c[1])
        if (isGraveyard) roomGraves.push(...graves)
        else R.plots.push({ area: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], graves })
        return true
      })
    }
    if (isGraveyard) {
      // 整間一片土；只有門口的通道、房間中央留一些斷斷續續的石板
      const own = rng.fork()
      const isStone = ([sx0, sx1, sz0, sz1]) => {
        const [x, z] = [(sx0 + sx1) / 2, (sz0 + sz1) / 2]
        const nearPath = paths.some(([a, b]) => distanceToSegment(x, z, a, b) < 1.1) && Math.min(x - x0, x1 - x, z - z0, z1 - z) < 4
        return (nearPath || Math.hypot(x - mid.x, z - mid.z) < 2.2) && own.chance(0.6)
      }
      R.plots.push({ area: R.bounds, graves: roomGraves, isStone })
    }

    yield
    // 骷髏：倒在房間的角落，背靠著牆角；一定要有骷髏的（藥水放旁邊）角落不夠就靠著牆
    const corners = rng.shuffle([[1, 1], [1, -1], [-1, 1], [-1, -1]])
    const needs = cells.filter(c => c.needsSkeleton).length
    const skeletons = theme === 'rubble' && !needs ? 0 : Math.max(needs, perCell(Math.min(0.5, tileArea * 0.8))) // 石堆的房間：角落留給石堆
    const isEmpty = c => {
      const [p, q] = [cornerAt(c, 0), cornerAt(c, 0.5)]
      return isInRoom(p.x, p.z) && placed.every(o => Math.hypot(o.x - q.x, o.z - q.z) > o.r + 0.6) // 雕像先放了
    }
    let laid = 0
    for (const c of corners.filter(isEmpty).slice(0, skeletons)) {
      yield
      const back = cornerAt(c, 0.19)
      if (addSkeleton(new THREE.Vector3(back.x, 0, back.z), Math.atan2(-c[0], -c[1]) + rng.range(-0.25, 0.25))) laid++ // 面向室內
    }
    for (let k = laid; k < needs; k++) {
      yield
      tryPlace(40, () => {
        const p = nearWall(0.6, 0)
        const back = onWall(p.dir, p.dir.x ? p.z : p.x, 0.19)
        return addSkeleton(new THREE.Vector3(back.x, 0, back.z), yawOf(p.dir) + rng.range(-0.4, 0.4))
      })
    }

    // 寶藏（主題）：一面牆前面排一堆寶箱，旁邊倒著一小群骷髏（想偷寶藏的人）；其他房間偶爾有一個寶箱
    if (theme === 'treasure') {
      const wall = rng.pick(DIRS.filter(d => !hasDoor(d))) ?? rng.pick(DIRS)
      const depth = CHEST_SIZE.d * 0.6 + CHEST_LID_ROOM // 碰撞圓要整個在房間裡；離牆遠一點，蓋子才翻得開
      const [a, b] = span(wall)
      // 大寶箱：那面牆的正中間，兩旁再排一般的、華麗的寶箱
      const huge = chestSize('big')
      const mid = (a + b) / 2
      const hub = onWall(wall, mid, huge.d * 0.6 + CHEST_LID_ROOM)
      placeChest(hub.x, hub.z, yawOf(wall), 'big')
      const fancy = () => (rng.chance(0.3) ? 'ornate' : 'iron') // 寶藏房的寶箱：三成是華麗的
      let chests = 0
      for (let u = a + CHEST_SIZE.w * 0.6; u < b - CHEST_SIZE.w * 0.6 && chests < many(2.2); u += CHEST_SIZE.w + rng.range(0.25, 0.6)) {
        if (Math.abs(u - mid) < huge.w / 2 + CHEST_SIZE.w / 2 + 0.2) continue // 讓開大寶箱
        const p = onWall(wall, u, depth)
        if (placeChest(p.x, p.z, yawOf(wall) + rng.range(-0.12, 0.12), fancy())) chests++
      }
      for (let k = many(1); k > 0; yield k--) tryPlace(30, () => {
        const p = rng.chance(0.7) ? nearWall(CHEST_SIZE.d * 0.6 + CHEST_LID_ROOM, 0.15) : anywhere(CHEST_SIZE.w * 0.6)
        return placeChest(p.x, p.z, p.dir ? yawOf(p.dir) + rng.range(-0.3, 0.3) : rng.range(0, Math.PI * 2), fancy())
      })
      // 骷髏：寶箱附近，背靠著牆
      for (let k = rng.int(3, 5) + Math.floor(entries.length / 2); k > 0; yield k--) tryPlace(30, () => {
        const d = rng.chance(0.6) ? wall : pickWall()
        const [a, b] = span(d)
        const back = onWall(d, rng.range(a + 0.8, b - 0.8), 0.19)
        return addSkeleton(new THREE.Vector3(back.x, 0, back.z), yawOf(d) + rng.range(-0.5, 0.5))
      })
    } else if (!cell.isCenter && !exit && !theme) { // 只有普通房：特殊房的東西很擠，寶箱會被圍住、埋住
      for (let k = perCell(0.3); k > 0; k--) {
        yield
        tryPlace(40, () => {
          const p = nearWall(CHEST_SIZE.d * 0.6 + CHEST_LID_ROOM, 0.15)
          if (isByHole(p, CHEST_SIZE.w * 0.5)) return false
          return placeChest(p.x, p.z, yawOf(p.dir) + rng.range(-0.25, 0.25), rng.chance(0.15) ? 'ornate' : 'iron') // 普通房：一成半是華麗的
        })
      }
    }

    yield
    // 3. 火堆（篝火、火盆）：questPlan.js 決定哪些房間有（一間最多 1 個）；放在房間某個象限的中間，放不下就往中間、牆邊找
    // 沒有任務的小地圖 cell.fire = undefined：照舊隨機（每塊約三分之一有一個）
    const fires = cells.flatMap(c => (c.fire === undefined ? (rng.chance(0.35) ? [null] : []) : c.fire ? [c.fire] : []))
    const [hw, hd] = [(x1 - x0) / 2, (z1 - z0) / 2]
    fires.forEach(plan => {
      const isCampfire = plan ? plan.kind === 'campfire' : rng.chance(0.5)
      const isCold = plan ? !plan.isLit : rng.next() < this.coldFires && isCampfire // 熄滅的一定是篝火（火盆一定有火）
      const fire = isCampfire ? this.props.pick(isCold ? 'coldCampfire' : 'campfire', rng) : this.props.pick('brazier', rng)
      let tries = 0
      tryPlace(plan ? 200 : 60, () => {
        const reach = () => (tries < 60 ? rng.range(0.35, 0.62) : rng.range(0.15, 0.85))
        const [sx, sz] = plan?.corner ?? [rng.sign(), rng.sign()] // 走廊：放在轉角（兩面牆接起來的那個角）
        const x = mid.x + sx * hw * reach()
        const z = mid.z + sz * hd * reach()
        tries++
        const yaw = rng.range(0, Math.PI * 2)
        const pieces = place({ ...fire, circles: [{ x: 0, z: 0, r: fire.radius, top: fire.top }] }, x, z, yaw)
        if (!pieces) return false
        const matrix = makeMatrix(new THREE.Vector3(x, 0, z), { y: yaw })
        torches.push({ embers: pieces.filter((_, k) => fire.geometries[k][0] === 'ember'), shape: { geometries: fire.geometries, flame: fire.flame, yaw }, // 對準時的外框（targetOutline.js）
          position: fire.flame.clone().applyMatrix4(matrix), normal: new THREE.Vector3(0, 1, 0), size: 1.9, power: 2, name: isCampfire ? '篝火' : '火盆', isLit: !isCold })
        return true
      })
    })

    // 4. 破木頭擺設（furniture.js）；木製品（主題）：桌子、木條、木桶、木箱塞滿整個房間
    const wood = n => (theme === 'wood' ? many(n * 7) : times(n * (amount('wood') ?? 1)))
    for (let k = wood(0.8); k > 0; k--) {
      yield
      tryPlace(25, () => {
        const isWall = rng.chance(0.7)
        const p = isWall ? nearWall(0.6, 0.5) : anywhere(1.3)
        const yaw = isWall ? yawOf(p.dir) + rng.range(-0.3, 0.3) + (rng.chance(0.5) ? Math.PI : 0) : rng.range(0, Math.PI * 2)
        return place(this.props.pick('table', rng), p.x, p.z, yaw)
      })
    }
    for (let k = theme && theme !== 'wood' ? times(0.5) : wood(0.9); k > 0; k--) { // 碎木頭：每個主題都留一些
      yield
      tryPlace(20, () => {
        const p = rng.chance(0.7) ? nearWall(0.7, 0.8) : anywhere(0.7)
        return place(this.props.pick('plankPile', rng), p.x, p.z, rng.range(0, Math.PI * 2))
      })
    }
    for (let k = wood(0.7); k > 0; k--) {
      yield
      tryPlace(20, () => {
        const p = nearWall(0.45, 0)
        if (isByHole(p, 0.4) || isByDoor(p, 0.75)) return false // 木板寬約 1 m：門口、破洞前面都不能靠
        if (torches.some(t => Math.hypot(t.position.x - p.x, t.position.z - p.z) < 1.2)) return false
        return place(this.props.pick('leaningPlanks', rng), p.x + p.dir.x * 0.36, p.z + p.dir.z * 0.36, yawOf(p.dir)) // 原點退回牆腳
      })
    }
    // 破木桶：有藥水的圖塊一定要有
    for (let k = cells.filter(c => c.needsBarrel).length; k > 0; k--) {
      yield
      const barrel = this.props.get('barrel', rng.chance(0.5) ? 3 : 7)
      tryPlace(300, () => {
        const p = nearWall(0.5, 0.4)
        return place(barrel, p.x, p.z, rng.range(0, Math.PI * 2))
      })
    }
    yield
    // 木桶、木箱：2 ~ 4 個聚在一起
    for (let k = wood(0.8); k > 0; k--) {
      yield
      tryPlace(20, () => {
        const p = nearWall(0.5, 0.1)
        if (!isFree(p.x, p.z, 0.45)) return false
        for (let n = rng.int(2, 4); n > 0; n--) {
          tryPlace(8, () => {
            const prop = rng.chance(0.6)
              ? this.props.pick('barrel', rng)
              : this.props.pick('crate', rng)
            return place(prop, p.x + rng.range(-1, 1), p.z + rng.range(-1, 1), rng.range(0, Math.PI * 2))
          })
        }
        return true
      })
    }

    // 木製品（主題）：再把空的地方塞滿木桶、木箱、木條堆、破桌子（走道還是留著）
    if (theme === 'wood') {
      const kinds = [
        () => this.props.pick('barrel', rng),
        () => this.props.pick('crate', rng),
        () => this.props.pick('plankPile', rng),
        () => this.props.pick('table', rng),
      ]
      for (let k = many(16); k > 0; k--) {
        yield
        tryPlace(6, () => {
          const p = rng.chance(0.55) ? nearWall(0.5, 2.5) : anywhere(0.7)
          return place(rng.pick(kinds)(), p.x, p.z, rng.range(0, Math.PI * 2))
        })
      }
    }

    yield
    // 圖書館（主題）：書架沿著牆排（高的：不擋牆上的火把、破洞），書斜桌、破碎的書堆擺滿房間；其他房間偶爾有一堆破書
    if (theme === 'library') {
      for (let k = many(4.5); k > 0; k--) {
        yield
        tryPlace(40, () => {
          const p = nearWall(0.41, 0) // 書架放大了（library.js 的 LIBRARY_SCALE）：深約 0.57 m
          if (isByHole(p, 1.25) || isByDoor(p, 1.3)) return false
          return place(this.props.pick('bookshelf', rng), p.x, p.z, yawOf(p.dir))
        })
      }
      for (let k = many(1.8); k > 0; k--) {
        yield
        tryPlace(30, () => {
          const p = anywhere(0.8)
          return place(this.props.pick('readingDesk', rng), p.x, p.z, rng.chance(0.7) ? Math.round(rng.range(0, 4)) * (Math.PI / 2) + rng.range(-0.15, 0.15) : rng.range(0, Math.PI * 2))
        })
      }
      for (let k = many(3); k > 0; k--) {
        yield
        tryPlace(20, () => {
          const p = rng.chance(0.5) ? nearWall(0.55, 1.5) : anywhere(0.6)
          return place(this.props.pick('bookPile', rng), p.x, p.z, rng.range(0, Math.PI * 2))
        })
      }
      // 再放幾張木桌、碎木板（跟一般房間的一樣）
      for (let k = many(0.7); k > 0; k--) {
        yield
        tryPlace(25, () => {
          const p = rng.chance(0.4) ? nearWall(0.6, 0.5) : anywhere(1.3)
          return place(this.props.pick('table', rng), p.x, p.z, p.dir ? yawOf(p.dir) + rng.range(-0.3, 0.3) : rng.range(0, Math.PI * 2))
        })
      }
      for (let k = many(0.9); k > 0; k--) {
        yield
        tryPlace(20, () => {
          const p = rng.chance(0.6) ? nearWall(0.7, 0.8) : anywhere(0.7)
          return place(this.props.pick('plankPile', rng), p.x, p.z, rng.range(0, Math.PI * 2))
        })
      }
    } else if (!theme && !cell.isCenter && !exit) {
      for (let k = perCell(0.25); k > 0; k--) {
        yield
        tryPlace(20, () => {
          const p = nearWall(0.45, 1)
          return place(this.props.pick('bookPile', rng), p.x, p.z, rng.range(0, Math.PI * 2))
        })
      }
    }

    yield
    // 5. 崩塌的碎石堆：靠牆或在角落，大小石頭堆成一堆，夾著幾片掉下來的天花板石板
    // 石堆（主題）：碎石堆很多、更大，房間的 2 ~ 3 個角落堆滿（底下是跟牆一樣的大方石，上面的石頭都壓在東西上，不會浮在半空中）
    const isRubble = theme === 'rubble'
    const grow = isRubble ? 1 + 0.35 * (Math.min(...R.size) - 1) : 1 // 房間越大，角落的石堆越大（2 塊寬 = 1.35 倍、3 塊寬 = 1.7 倍）
    const heaps = isRubble ? many(4) : Math.round(rng.range(0.6, 2.2) * area * 0.7 * (theme ? 0.5 : 1))
    const heapCorners = isRubble ? rng.shuffle([[1, 1], [1, -1], [-1, 1], [-1, -1]]).slice(0, rng.int(2, 3)) : []
    const blockLook = { hasBack: true, open: ['+x', '-x', '+y', '-y'], relief: 1.4, grid: 0.36, wear: 0.9 } // 石堆底下的大方石：跟牆一樣的石塊，六面都露出來
    for (let h = 0; h < heaps; h++) {
      tryPlace(30, () => {
        // 每顆石頭的形狀記下來：碰撞照石頭實際的高度做（rubbleColliders），不是一整顆圓頂（不會被沒有石頭的地方頂起來）
        const shapes = []
        const heapProp = (prop, matrix, tone) => {
          prop.hulls.forEach(points => shapes.push(rubbleShape(moveHull(points, matrix))))
          return addProp(prop, matrix, tone)
        }
        const heapBlock = (matrix, w, h, d, ...rest) => {
          shapes.push(blockShape(matrix, w, h, d))
          R.stones.block(matrix, w, h, d, ...rest)
        }
        const corner = heapCorners.shift()
        const R0 = isRubble ? rng.range(1.4, corner ? 2.7 : 2) * (corner ? grow : 1) : rng.range(0.9, 1.5)
        const p = corner ? cornerAt(corner, R0 * 0.45) : isRubble && rng.chance(0.4) ? anywhere(R0) : nearWall(R0 * 0.8, 0.3) // 石堆房：有些堆在房間中間
        if (!corner && !isFree(p.x, p.z, R0 * 0.8)) return false // 角落的石堆一定要有：蓋過其他的擺設也沒關係
        if (corner) {
          // 角落的大石堆：從牆角往房間裡攤開的四分之一圓，越靠牆角越高，全部都在房間裡
          // 底下先疊幾層跟牆一樣的大方石（越上層越靠牆角），上面的大石頭、碎石、石板都放在底下真的有東西的高度
          const [sx, sz] = corner
          const reach = R0 * 1.35
          const peak = 1.9 * Math.sqrt(grow)
          const at = (u, v, y) => new THREE.Vector3((sx > 0 ? x1 : x0) - sx * u, y, (sz > 0 ? z1 : z0) - sz * v)
          const isPath = (u, v, r) => {
            const q = at(u, v, 0)
            return paths.some(([a, b]) => distanceToSegment(q.x, q.z, a, b) < this.lane + r) || isByPartition(q.x, q.z, r) // 門口在角落旁邊：走道不能堵住；不能壓到隔牆
          }
          const tops = [] // 已經放好的東西：{ u, v, r, top }
          const cone = (u, v) => Math.max(0, 1 - Math.hypot(u, v) / reach) ** 0.8 * peak // 石堆最高堆到這裡（不會疊成一根柱子）
          const support = (u, v) => Math.min(cone(u, v), tops.reduce((y, t) => (Math.hypot(t.u - u, t.v - v) < t.r ? Math.max(y, t.top) : y), 0))
          const layers = grow > 1.3 ? [0.82, 0.64, 0.46, 0.26] : [0.78, 0.55, 0.3]
          layers.forEach((size, layer) => {
            for (let k = Math.round(14 * grow * grow); k > 0; k--) {
              const [w, d, h] = [rng.range(0.8, 1.3), rng.range(0.6, 1), rng.range(0.5, 0.62)]
              const [u, v] = [rng.range(w * 0.4, reach * size), rng.range(d * 0.4, reach * size)]
              if (Math.hypot(u, v) > reach * size || isPath(u, v, Math.max(w, d) * 0.6)) continue
              const base = tops.reduce((y, t) => (Math.hypot(t.u - u, t.v - v) < t.r ? Math.max(y, t.top) : y), 0)
              if (base < layer * 0.5 - 0.05 || base > layer * 0.6 + 0.1) continue // 下面沒東西撐著、或疊太高
              const matrix = makeMatrix(at(u, v, base + h / 2 - 0.04), { y: rng.range(-0.5, 0.5), x: rng.range(-0.08, 0.08), z: rng.range(-0.08, 0.08) })
              heapBlock(matrix, w, h, d, rng, blockLook)
              tops.push({ u, v, r: Math.min(w, d) * 0.5, top: base + h - 0.06 })
            }
          })
          for (let k = Math.round(rng.int(4, 6) * grow * grow); k > 0; k--) {
            const [u, v] = [rng.range(0.4, reach * 0.6), rng.range(0.4, reach * 0.6)]
            const r = rng.range(0.55, 0.9)
            if (isPath(u, v, r)) continue
            const boulder = this.props.pick('boulder', rng)
            const y = support(u, v) + r * boulder.flat * 0.3
            heapProp(boulder, makeMatrix(at(u, v, y), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.3, 0.3) }, r), rng.range(0.85, 1.05))
            tops.push({ u, v, r: r * 0.5, top: y + r * boulder.flat * 0.85 })
          }
          for (let k = Math.round(rng.int(70, 95) * grow * grow); k > 0; k--) {
            const [u, v] = [rng.next() * reach, rng.next() * reach]
            const r = rng.range(0.15, 0.45)
            if (Math.hypot(u, v) > reach || isPath(u, v, r * 0.5)) continue
            const [cu, cv] = [Math.max(u, r * 0.5), Math.max(v, r * 0.5)]
            const y = support(cu, cv) + r * 0.15 // 壓在下面的東西上，稍微陷進去一點
            heapProp(this.props.pick('rock', rng), makeMatrix(at(cu, cv, y), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.4, 0.4) }, r), rng.range(0.8, 1.1))
          }
          for (let k = Math.round(rng.int(4, 7) * grow); k > 0; k--) {
            const [u, v] = [rng.range(0.3, reach * 0.8), rng.range(0.3, reach * 0.8)]
            const isSlab = k % 2 === 0
            if (isPath(u, v, 0.3)) continue
            heapProp(this.props.pick(isSlab ? 'slab' : 'block', rng), makeMatrix(at(u, v, support(u, v) + 0.12), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.3, 0.3), z: rng.range(-0.3, 0.3) }))
          }
          for (let k = 0; k < 6; k++) {
            const q = at(rng.range(0.5, reach + 0.6), rng.range(0.5, reach + 0.6), 0)
            gravel(q.x, q.z, 1.4)
          }
          const center = at(reach * 0.3, reach * 0.3, 0)
          placed.push({ x: center.x, z: center.z, r: reach * 0.55 }) // 其他擺設不要放上來
          rubbleColliders(shapes, colliders, rubbleArea(shapes))
          R.heaps.push({ x: center.x, z: center.z, r: reach * 0.7 })
          return true
        }
        // 一般的石堆：中間先放的石頭比較大，後面的石頭壓在已經放好的東西上（不會浮在半空中）；石堆房的石堆底下先放幾塊大方石
        const tops = [] // 已經放好的東西：{ x, z, r, top }
        const cone = (x, z) => Math.max(0, 1 - Math.hypot(x - p.x, z - p.z) / R0) * (isRubble ? 1.1 : 0.6) // 石堆最高堆到這裡（不會疊成一根柱子）
        const support = (x, z) => Math.min(cone(x, z), tops.reduce((y, t) => (Math.hypot(t.x - x, t.z - z) < t.r ? Math.max(y, t.top) : y), 0))
        for (let k = isRubble ? rng.int(2, 4) : 0; k > 0; k--) {
          const [w, d, h] = [rng.range(0.7, 1.1), rng.range(0.55, 0.85), rng.range(0.45, 0.55)]
          const a = rng.range(0, Math.PI * 2)
          const [x, z] = [p.x + Math.cos(a) * R0 * 0.3 * rng.next(), p.z + Math.sin(a) * R0 * 0.3 * rng.next()]
          const base = tops.reduce((y, t) => (Math.hypot(t.x - x, t.z - z) < t.r ? Math.max(y, t.top) : y), 0)
          if (base > 0.1) continue // 大方石只鋪一層
          heapBlock(makeMatrix(new THREE.Vector3(x, base + h / 2 - 0.04, z), { y: rng.range(0, Math.PI), x: rng.range(-0.1, 0.1), z: rng.range(-0.1, 0.1) }), w, h, d, rng, blockLook)
          tops.push({ x, z, r: Math.min(w, d) * 0.5, top: base + h - 0.06 })
        }
        const rocks = Array.from({ length: Math.round(rng.int(10, 16) * (isRubble ? 2.2 : 1)) }, () => Math.sqrt(rng.next()) * R0).sort((a, b) => a - b)
        rocks.forEach(d => {
          const a = rng.range(0, Math.PI * 2)
          const r = rng.range(0.13, 0.46) * (1.1 - (d / R0) * 0.6)
          const [x, z] = [p.x + Math.cos(a) * d, p.z + Math.sin(a) * d]
          const y = support(x, z) + r * 0.2
          heapProp(this.props.pick('rock', rng), makeMatrix(new THREE.Vector3(x, y, z), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.3, 0.3) }, r), rng.range(0.85, 1.1))
          tops.push({ x, z, r: r * 0.55, top: y + r * 0.5 })
        })
        for (let k = rng.int(3, 6); k > 0; k--) {
          const d = rng.range(0.1, R0 * 0.85)
          const a = rng.range(0, Math.PI * 2)
          const pos = new THREE.Vector3(p.x + Math.cos(a) * d, 0, p.z + Math.sin(a) * d)
          pos.y = support(pos.x, pos.z) + 0.1
          const isSlab = k < 3
          heapProp(this.props.pick(isSlab ? 'slab' : 'block', rng), makeMatrix(pos, { y: rng.range(0, Math.PI * 2), x: rng.range(-0.45, 0.45), z: rng.range(-0.45, 0.45) }))
        }
        for (let k = 0; k < 3; k++) gravel(p.x + rng.range(-R0, R0), p.z + rng.range(-R0, R0), 1.3)
        placed.push({ x: p.x, z: p.z, r: R0 * 0.8 }) // 其他擺設不要放上來
        rubbleColliders(shapes, colliders, rubbleArea(shapes))
        R.heaps.push({ x: p.x, z: p.z, r: R0 })
        return true
      })
    }

    yield
    // 6. 大石頭：多半靠牆
    const boulders = Math.round(rng.int(2, 4) * area * (isRubble ? 3 : theme ? 0.4 : 1))
    for (let b = 0; b < boulders; b++) {
      tryPlace(30, () => {
        const r = rng.range(0.6, 1.1)
        const p = rng.chance(0.75) ? nearWall(r * 0.9, 0.6) : anywhere(r)
        if (!isFree(p.x, p.z, r * 0.9)) return false
        const boulder = this.props.pick('boulder', rng)
        const y = r * boulder.flat * 0.5
        addProp(boulder, makeMatrix(new THREE.Vector3(p.x, y, p.z), { y: rng.range(0, Math.PI * 2) }, r), rng.range(0.85, 1.08))
        keep(p.x, p.z, r * 0.9, { r, y, h: r * boulder.flat * 0.92 })
        for (let k = 0; k < 2; k++) gravel(p.x + rng.range(-r, r) * 1.1, p.z + rng.range(-r, r) * 1.1, 1)
        return true
      })
    }

    // 7. 門口邊掉下來的方石塊：在門口兩側的牆腳，走得上去
    doors.forEach(d => {
      for (let k = rng.int(1, 3); k > 0; k--) {
        const [x, z] = doorAt(d, inner - rng.range(0.1, 0.8), rng.sign() * (rng.range(2.15, 3.1) + d.extra))
        if (x < x0 || x > x1 || z < z0 || z > z1 || isByPartition(x, z, 0.3)) continue
        if (!placed.every(p => Math.hypot(p.x - x, p.z - z) > p.r + 0.3)) continue
        const block = this.props.pick('block', rng)
        addProp(block, makeMatrix(new THREE.Vector3(x, block.height * 0.8, z), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.15, 0.15), z: rng.range(-0.2, 0.2) }))
        keep(x, z, 0.3, { r: 0.36, y: 0, h: block.height * 1.7 })
        gravel(x + rng.range(-0.3, 0.3), z + rng.range(-0.3, 0.3), 1)
      }
    })

    yield
    // 8. 地上的碎石：多在牆邊、門口附近，有些聚成一小堆；很低，沒有碰撞
    const pebble = (x, z, r) => {
      const own = rng.fork()
      if (!isInRoom(x, z) || isByPartition(x, z, -0.3)) return
      if (r < 0.14 && !own.chance(this.pebbleDensity)) return // 低畫質：少一些小石子
      const prop = r > 0.12 ? this.props.pick('stone', own) : this.props.pick('pebble', own)
      const matrix = makeMatrix(new THREE.Vector3(x, r * 0.2, z), { y: own.range(0, Math.PI * 2), x: own.range(-0.2, 0.2) }, r)
      addProp(r > 0.08 ? prop : { ...prop, hulls: [] }, matrix, own.range(0.75, 1.12))
    }
    const count = Math.round(rng.int(60, 90) * area * (isRubble ? 3 : 1))
    for (let k = 0; k < count; k++) {
      yield
      const r = rng.chance(0.15) ? rng.range(0.15, 0.24) : rng.range(0.04, 0.13)
      const p = rng.chance(0.6) ? nearWall(0, 1.3) : anywhere(0.2)
      pebble(p.x, p.z, r)
    }
    const clusters = Math.round(rng.int(4, 7) * area)
    for (let c = 0; c < clusters; c++) {
      const p = rng.chance(0.5) ? nearWall(0.5, 1.5) : anywhere(0.6)
      gravel(p.x, p.z, 1.2)
      const n = rng.int(6, 12)
      for (let k = 0; k < n; k++) {
        yield
        const a = rng.range(0, Math.PI * 2)
        const d = rng.range(0, 0.6)
        pebble(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, rng.range(0.04, 0.12))
      }
    }
    doors.forEach(d => {
      for (let k = Math.round(14 * Math.min(1, tileArea * 1.6)); k > 0; k--) { // 門口附近（小圖塊少一點）
        const [x, z] = doorAt(d, inner - rng.range(-0.3, 1.2), rng.sign() * rng.range(0.6, 2.6))
        pebble(x, z, rng.range(0.04, 0.14))
      }
    })
  }
}

/** 點 (x, z) 到線段 a → b 的距離 */
function distanceToSegment(x, z, [ax, az], [bx, bz]) {
  const [dx, dz] = [bx - ax, bz - az]
  const t = THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1)
  return Math.hypot(x - ax - dx * t, z - az - dz * t)
}

/** a ~ b 扣掉缺口 { u0, u1 } 之後剩下的範圍 */
function solidSpans(a, b, gaps) {
  const list = []
  let from = a
  ;[...gaps].sort((p, q) => p.u0 - q.u0).forEach(({ u0, u1 }) => {
    if (u0 > from + 0.05) list.push([from, Math.min(u0, b)])
    from = Math.max(from, u1)
  })
  if (b > from + 0.05) list.push([from, b])
  return list
}

/** 崩塌石堆的碰撞：一格多大（公尺）、比這個高就擋住（走不上去；玩家的 stepHeight 是 1） */
const RUBBLE_GRID = 0.25
const RUBBLE_STEP = 1

/**
 * 方的碰撞（firstPersonController.js 的 onRect）：rect = 擺設座標的 { x, z, hw, hd, yaw?, top? }
 * matrix = 擺設放的位置（null = rect 已經是圖塊座標）、yaw = 擺設轉多少；top 沒填用 peak（最高點）
 */
function rectCollider(rect, matrix, yaw, peak) {
  const p = new THREE.Vector3(rect.x, 0, rect.z)
  if (matrix) p.applyMatrix4(matrix)
  const a = yaw + (rect.yaw ?? 0)
  return { type: 'rect', x: p.x, z: p.z, hw: rect.hw, hd: rect.hd, ax: Math.cos(a), az: -Math.sin(a), top: rect.top ?? peak }
}

/**
 * 石堆的碰撞照石頭實際的高度（shapes = rubbleShape 的清單；area = [minX, maxX, minZ, maxZ]），RUBBLE_GRID 一格：
 * 高的地方擋住（每一排連在一起的合成一個方框），低的邊緣是走得上去的小土丘，沒有石頭的地方什麼都沒有
 */
function rubbleColliders(shapes, colliders, [x0, x1, z0, z1]) {
  const g = RUBBLE_GRID
  for (let z = z0 + g / 2; z < z1; z += g) {
    let run = null // 連在一起的高的格子：[從, 到]
    for (let x = x0 + g / 2; x < x1 + g; x += g) {
      const h = x < x1 ? rubbleHeight(shapes, x, z) : 0
      const isTall = h > RUBBLE_STEP
      if (isTall) run = run ? [run[0], x] : [x, x]
      else if (run) {
        colliders.push({ type: 'box', minX: run[0] - g / 2, maxX: run[1] + g / 2, minZ: z - g / 2, maxZ: z + g / 2 })
        run = null
      }
      if (!isTall && h > 0.12) colliders.push({ type: 'circle', x, z, r: 0.01, dome: { r: g * 1.1, y: 0, h } })
    }
  }
}

/** 一堆石頭的範圍（每顆石頭輪廓的外框，往外多 margin）：[minX, maxX, minZ, maxZ] */
function rubbleArea(shapes, margin = 0.3) {
  return [Math.min(...shapes.map(s => s.minX)) - margin, Math.max(...shapes.map(s => s.maxX)) + margin, Math.min(...shapes.map(s => s.minZ)) - margin, Math.max(...shapes.map(s => s.maxZ)) + margin]
}

/** 一塊方石（w × h × d，matrix 擺放）的形狀：八個角 → rubbleShape */
function blockShape(matrix, w, h, d) {
  const corners = []
  for (let k = 0; k < 8; k++) corners.push(...new THREE.Vector3((k & 1 ? 0.5 : -0.5) * w, (k & 2 ? 0.5 : -0.5) * h, (k & 4 ? 0.5 : -0.5) * d).applyMatrix4(matrix).toArray())
  return rubbleShape(corners, true)
}

/** 一顆石頭從上面看的形狀：xz 的凸包（輪廓）、中心、最高、最低；isFlat = 方石（頂面是平的） */
function rubbleShape(points, isFlat = false) {
  const xz = []
  let [top, bottom] = [-Infinity, Infinity]
  for (let i = 0; i < points.length; i += 3) {
    xz.push([points[i], points[i + 2]])
    top = Math.max(top, points[i + 1])
    bottom = Math.min(bottom, points[i + 1])
  }
  // 凸包（monotone chain）
  xz.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = list => list.reduce((h, p) => {
    while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop()
    h.push(p)
    return h
  }, [])
  const ring = [...half(xz).slice(0, -1), ...half([...xz].reverse()).slice(0, -1)]
  const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length
  const cz = ring.reduce((a, p) => a + p[1], 0) / ring.length
  const xs = ring.map(p => p[0])
  const zs = ring.map(p => p[1])
  return { ring, cx, cz, top, bottom, isFlat, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
}

/** (x, z) 那裡石堆有多高：在哪顆石頭的輪廓裡，就照中心往外的距離算那顆石頭的高度（圓的往邊緣降下來，方石是平的），取最高的 */
function rubbleHeight(shapes, x, z) {
  let best = 0
  for (const s of shapes) {
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ || s.top <= best) continue
    // 從中心往 (x, z) 的方向，碰到輪廓的距離
    const [dx, dz] = [x - s.cx, z - s.cz]
    const d = Math.hypot(dx, dz)
    let edge = Infinity
    for (let k = 0; k < s.ring.length; k++) {
      const [a, b] = [s.ring[k], s.ring[(k + 1) % s.ring.length]]
      const [ex, ez] = [b[0] - a[0], b[1] - a[1]]
      const den = dx * ez - dz * ex
      if (Math.abs(den) < 1e-9) continue
      const t = ((a[0] - s.cx) * ez - (a[1] - s.cz) * ex) / den // 射線上的位置（1 = (x, z)）
      const u = ((a[0] - s.cx) * dz - (a[1] - s.cz) * dx) / den // 邊上的位置
      if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) edge = Math.min(edge, t * d)
    }
    if (d > edge) continue
    const ratio = d < 1e-6 ? 0 : d / edge
    const middle = (s.top + s.bottom) / 2
    const h = s.isFlat ? s.top : middle + (s.top - middle) * Math.sqrt(Math.max(0, 1 - ratio * ratio))
    best = Math.max(best, h)
  }
  return best
}
