import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { DIRS, ROOM_HEIGHT, DOOR_HEIGHT } from './layout.js'
import { StoneBatch } from './stoneBlocks.js'
import { VineBatch } from './vines.js'
import { tableParts, plankPileParts, leaningPlanksParts, barrelParts, crateParts } from './furniture.js'
import { skeletonParts } from './skeleton.js'
import { hullPoints } from './parts.js'
import { PropPool, moveHull } from './propPool.js'
import { statueParts, tombParts, shovelParts, STATUE_RADIUS, SHRINE_FRONT } from './monuments.js'
import { stairParts, gateParts } from './shrines.js'
import { poolRadius, poolParts, pillarParts, fallenParts, PLINTH } from './hall.js'
import { soilGeometry, SOIL_HEIGHT } from './soil.js'
import { torchParts, bracketParts, sconceParts, brazierParts, campfireParts, TORCH_IN_BRACKET } from './fires.js'
import { boulderParts, rockParts, blockParts, gravelParts } from './rocks.js'
import { chestParts, CHEST_SIZE } from './chest.js'
import { bookshelfParts, bookPileParts, readingDeskParts } from './library.js'
import { treeParts, TREE, HILL, hillAt } from './tree.js'
import { puddleParts, dropParts, PUDDLE_Y, GRAVITY } from './water.js'
import { stone } from './rocks.js'
import { planOpening, splitRange, DOOR_MAX, EXIT_HALF, EXIT_LINTEL } from './openings.js'
import { makeMatrix, finalize } from './geometry.js'

const UP = new THREE.Vector3(0, 1, 0)
const SHRINE_TORCH = 1.95 // 特殊雕像兩旁的火把台離雕像多遠（公尺）
const STAIRS = { half: EXIT_HALF, slope: 0.44, lintel: EXIT_LINTEL, lead: 2, escape: 3 } // 出口：通道半寬、每公尺升高多少、門口多高、天花板比樓梯提早多少開始升高、離洞口多遠算逃出去（公尺）
const LIFE_IN_GRAVEYARD = 4 // 墓碑房有幾處有生命氣息的土
const TRAP = { chance: 0.5, rise: 0.05, sink: 0.05, wall: 2 } // 陷阱石塊：幾成的圖塊有、比旁邊的石板凸出多少、踩下去陷到多低、離牆至少多遠
const START_CLEAR = 4 // 起點倒下的鐵柵欄：中心多遠以內不放地上的擺設、物件（火把不算）
const GATE = { width: 4.9, height: 4.4, depth: 0.5 } // 鐵柵欄（兩側、上面藏在石頭裡）；depth = 離牆面多深

/**
 * TileBuilder：依開口遮罩產生一個圖塊（尺寸、洞口、擺設規則見 SPEC.md）
 * 座標：圖塊原點在正中央地板上（範圍 -half ~ half），產生後由 DungeonBuilder 移到世界座標
 * 每一邊的座標框：u = 沿著牆（-half ~ half）、v = 從圖塊邊緣往內的深度（0 = 邊緣、wall = 牆內面）
 */
export class TileBuilder {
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
    layout.cells.forEach(cell => {
      cell.openings = Object.fromEntries(DIRS.filter(d => cell.mask & d.bit).map(d => [d.key, cell.gone?.has(d.key) ? this._goneOpening() : planOpening(layout, cell, d, this)]))
      // 起點（固定房）：背後（南邊，地圖的外圈）有一個跟出口一樣整齊的門，被崩塌的大石頭堵死了（假的，走不過去）
      if (cell.isStart && !(cell.mask & 4)) cell.openings.S = { ...planOpening(layout, cell, DIRS[2], this, true), isBlocked: true }
    })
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
      const [cx, cz] = [(a.x + b.x) * (inner + wall / 2), (a.z + b.z) * (inner + wall / 2)]
      splitRange(-0.06, height + 0.3, 0.5, 0.95, rng).forEach(([y0, y1]) => {
        const size = wall - 0.03
        stones.block(makeMatrix(new THREE.Vector3(cx, (y0 + y1) / 2, cz), { y: rng.range(-0.03, 0.03) }), size, y1 - y0 - 0.025, size, rng, look)
      })
      colliders.push({ type: 'box', minX: cx - wall / 2, maxX: cx + wall / 2, minZ: cz - wall / 2, maxZ: cz + wall / 2 })
    })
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
  build(cell, rng) {
    if (!cell.isCenter) return this._build(cell, rng)
    // 中央大廳：房間 1.5 倍高，牆上面多鋪幾排石頭（洞口的資料是兩塊圖塊共用的，這裡只加在自己這一邊）
    const height = this.height
    this.height = height * 1.5
    try {
      const openings = Object.fromEntries(Object.entries(cell.openings).map(([key, o]) => [key, { ...o, rows: [...o.rows, ...splitRange(height, this.height, 0.55, 0.95, rng)] }]))
      return this._build({ ...cell, openings }, rng)
    } finally {
      this.height = height
    }
  }

  // internal

  _build(cell, rng) {
    const parts = {}
    const ctx = {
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
        if (isSolid) ctx.hulls.push(hullPoints(geometry))
        ;(parts[key] ??= []).push(finalize(geometry, isSmooth))
      },
      /** 加一個已經有貼圖座標與顏色的幾何（圖塊座標） */
      addReady: (key, geometry) => (parts[key] ??= []).push(geometry),
      /** 放一個擺設樣板（propPool.js）的複製品；tone = 亮度倍率；回傳放進去的幾何 */
      addProp: ({ geometries, hulls }, matrix, tone = 1) => {
        hulls.forEach(points => ctx.hulls.push(moveHull(points, matrix)))
        return geometries.map(([key, g]) => {
          const copy = g.clone().applyMatrix4(matrix)
          if (tone !== 1) {
            const { array } = copy.getAttribute('color')
            for (let k = 0; k < array.length; k++) array[k] *= tone
          }
          ;(parts[key] ??= []).push(copy)
          return copy
        })
      },
    }
    if (cell.isExit) ctx.exit = this._exitFrame(cell)
    ctx.shrines = [] // 特殊雕像（一般一塊最多一座；教學的地圖有一塊放兩座：shrine2）
    ;[cell.shrine, cell.shrine2].filter(Boolean).forEach(kind => ctx.shrines.push({ ...this._planShrine(cell, rng, ctx.shrines.map(s => s.dir)), kind }))
    ctx.shrine = ctx.shrines[0] ?? null
    const torchPlan = this._planTorches(cell, rng, ctx)
    const extra = rng.fork() // 陷阱石塊（另外一支亂數）
    ctx.trap = this._planTrap(cell, extra, ctx)
    if (ctx.exit) this._buildExit(torchPlan, ctx)
    else DIRS.forEach(dir => this._buildSide(dir, !!(cell.mask & dir.bit) || !!cell.openings?.[dir.key]?.isBlocked, torchPlan.get(dir) ?? [], ctx))
    this._buildGoneCorners(ctx)
    let count = 0 // 教學（torchPattern = 'half'）：其他的火把輪流點亮、熄滅
    torchPlan.forEach((list, dir) => list.forEach((u, k) => {
      const shrine = ctx.shrines.find(s => s.dir === dir)
      const isShrine = !!shrine
      const isBlocked = !!cell.openings?.[dir.key]?.isBlocked
      const isToExit = this._exitDir(cell) === dir || cell.litDoor === dir.key
      const half = cell.torchPattern === 'half' ? (count++ % 2 ? 'dead' : 'lit') : undefined
      const torch = this._buildTorch(this._frame(dir), u, ctx, isShrine ? shrine.states[k] ?? half : isBlocked ? 'dead' : isToExit ? 'lit' : half)
      if (isShrine) shrine.torches.push(torch)
    }))
    this._buildProps(ctx)
    this._buildFloor(ctx)
    this._buildCeiling(ctx)

    // 同材質合併成一個網格
    const group = new THREE.Group()
    const ranges = new Map() // 合併前的幾何 → 在網格裡的哪一段
    Object.entries(parts).forEach(([key, list]) => {
      const geometry = mergeGeometries(list)
      const mesh = new THREE.Mesh(geometry, this.materials[key])
      let start = 0
      list.forEach(g => {
        const { count } = g.getAttribute('position')
        ranges.set(g, { mesh, start, count })
        start += count
        g.dispose()
      })
      mesh.name = key
      mesh.matrixAutoUpdate = false
      if (key === 'drops') mesh.frustumCulled = false // 水滴、雨的位置在 shader 裡算
      group.add(mesh)
    })
    const addBatch = (name, batch, material) => {
      if (batch.isEmpty) return
      const mesh = new THREE.Mesh(batch.toGeometry(), material)
      mesh.name = name
      mesh.matrixAutoUpdate = false
      group.add(mesh)
    }
    ctx.torches.forEach(t => (t.pieces = t.pieces?.map(g => ranges.get(g))))
    addBatch('wall', ctx.stones, this.materials.wall)
    addBatch('floor', ctx.floor, this.materials.floor)
    addBatch('ceiling', ctx.ceiling, this.materials.ceiling)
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
  _frame(dir, shift = 0) {
    const n = new THREE.Vector3(dir.x, 0, dir.z) // 往外
    const t = new THREE.Vector3(dir.z, 0, -dir.x) // 沿著牆
    const z = new THREE.Vector3().crossVectors(t, UP)
    const toLocal = (u, v, y) => new THREE.Vector3(n.x * (this.half - shift - v) + t.x * u, y, n.z * (this.half - shift - v) + t.z * u)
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
    const door = DIRS.find(d => cell.mask & d.bit)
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
    const end = half // 最上面一階 = 洞口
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
    sides.forEach(dir => this._buildSide(dir, false, [], ctx, { shift, range: along(dir, -half + wall, half) }))
    this.height = height
    // 火把：兩面牆正對面一對，每 5 m 一對，高度跟著樓梯；固定在牆上（拿不下來），第一對是一般的火，之後都是藍火
    for (let s = -half + 3, k = 0; s < end - 3; s += 5, k++) {
      sides.forEach(dir => {
        const [u] = along(dir, s, s)
        this._buildTorch(this._frame(dir, shift), u, ctx, k ? 'blue' : 'fixed', this.torchHeight + floorAt(s))
      })
    }

    stairParts(rng.fork(), { width: STAIRS.half * 2 + 0.2, length, rise, landing: 0, step: 0.3, isLastLow: true }).forEach(([key, g]) => {
      g.translate(0, 0, start).applyMatrix4(exit.matrix)
      hulls.push(hullPoints(g))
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
    // 洞口：地上堆著長了藤蔓的大石頭（擋住往下看，也擋住人）
    const own = rng.fork()
    for (let x = -STAIRS.half + 0.3; x < STAIRS.half; x += own.range(0.7, 1)) {
      const r = own.range(0.55, 0.85)
      const pos = exit.toLocal(x, end + own.range(0, 0.3)).setY(rise - r * 0.1) // 靠洞口的邊，前面那一階留給小石頭
      addProp(this.props.pick('rock', 14, own, o => rockParts(o, 4)), makeMatrix(pos, { y: own.range(0, Math.PI * 2), x: own.range(-0.3, 0.3) }, r), own.range(0.8, 1))
    }
    // 最後一階沒有做出來（跟下一階一樣高）：整階堆滿小石頭
    const run = length / Math.round(rise / 0.3)
    const low = rise - run * STAIRS.slope
    for (let s = end - run - 0.1; s < end + 0.05; s += own.range(0.16, 0.24)) {
      const isEdge = s < end - run + 0.1 // 跟下一階接起來的地方：少一點、小一點
      for (let x = -STAIRS.half + 0.1; x < STAIRS.half; x += own.range(0.2, 0.32) * (isEdge ? 1.6 : 1)) {
        const r = own.range(0.15, 0.3) * (isEdge ? 0.7 : 1)
        const pos = exit.toLocal(x + own.range(-0.08, 0.08), s + own.range(-0.05, 0.05)).setY(low + own.range(0.04, 0.22) * (isEdge ? 0.5 : 1))
        addProp(this.props.pick('rock', 14, own, o => rockParts(o, 4)), makeMatrix(pos, { y: own.range(0, Math.PI * 2), x: own.range(-0.5, 0.5), z: own.range(-0.5, 0.5) }, r), own.range(0.75, 1))
      }
    }
    this._exitVines(ctx, { end, floorAt, roof, rise, run, low })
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
    features.push({ kind: 'gate', position: new THREE.Vector3(0, 1.3, 0).applyMatrix4(matrix), matrix, collider, top: end - STAIRS.escape - at, ...GATE }) // top = 走到柵欄後面多遠算逃出去（快爬到洞口時）
  }

  /**
   * 起點背後被堵死的門（南邊的牆，門在正中間）：門口整個塞滿，大石頭從門口（快到門頂）斜斜地往房間裡攤開，堆到快到中間
   * 底下是跟牆一樣的大方石，上面是大石頭、石頭、碎石，都壓在下面真的有東西的地方；旁邊躺著一片鐵柵欄（跟出口的一樣）
   * 座標：x 橫的，s = 離牆面多遠（往房間裡）
   */
  _buildStartRubble(ctx, placed, colliders) {
    const { add, addReady, addProp, hulls } = ctx
    const own = ctx.rng.fork()
    const { half, wall } = this
    const inner = half - wall
    const depth = inner - 4.6 // 堆到離中心 4.6 m
    const peak = EXIT_LINTEL + 0.2
    const width = s => EXIT_HALF + 0.6 + (s / depth) * 2.6 // 這裡有多寬（半寬）
    const cap = (x, s) => Math.max(0, peak * THREE.MathUtils.clamp(1 - s / depth, 0, 1) ** 1.15 * (1 - Math.min(1, Math.abs(x) / width(Math.max(0, s))) ** 2.2)) // 最多堆到多高
    ctx.map.push({ shape: 'half', x: 0, z: -inner, r: depth })
    const at = (x, s, y) => new THREE.Vector3(x, y, -inner + s)
    const tops = []
    const under = (x, s) => tops.reduce((y, t) => (Math.hypot(t.x - x, t.s - s) < t.r ? Math.max(y, t.top) : y), 0)
    const support = (x, s) => Math.min(cap(x, s), under(x, s))
    const look = { hasBack: true, open: ['+x', '-x', '+y', '-y'], relief: 1.4, grid: 0.36, wear: 0.9 }
    // 門的後面：一整片牆體擋住（從縫隙看不到外面）
    add('mortar', new THREE.BoxGeometry(EXIT_HALF * 2 + 1.2, EXIT_LINTEL + 1, 0.4), new THREE.Matrix4().makeTranslation(0, (EXIT_LINTEL + 1) / 2 - 0.2, -half - 0.1))
    // 1. 大方石：只有底下兩層、少少幾塊（墊在大石頭下面，不要整堆都是方的）
    for (let layer = 0; layer < 2; layer++) {
      const reach = depth * (1 - ((layer * 0.55) / peak) ** (1 / 1.15)) // 這一層最遠能到哪裡（再遠就超過最高能堆的高度）
      for (let k = 0; k < 14; k++) {
        const [w, d, h] = [own.range(0.8, 1.4), own.range(0.6, 1.1), own.range(0.5, 0.62)]
        const s = own.range(0.3, reach * 0.8)
        const x = own.range(-1, 1) * width(Math.max(0, s))
        const base = under(x, s)
        if (base < layer * 0.5 - 0.05 || base > layer * 0.6 + 0.1 || base + h * 0.6 > cap(x, Math.max(0, s)) + 0.15) continue
        ctx.stones.block(makeMatrix(at(x, s, base + h / 2 - 0.04), { y: own.range(-0.5, 0.5), x: own.range(-0.1, 0.1), z: own.range(-0.1, 0.1) }), w, h, d, own, look)
        tops.push({ x, s, r: Math.min(w, d) * 0.5, top: base + h - 0.06 })
      }
    }
    // 門口整個塞滿：大石頭一層一層疊到門頂
    for (let y = 0.3; y < EXIT_LINTEL + 0.3; y += own.range(0.65, 0.85)) {
      for (let x = -EXIT_HALF - 0.1; x < EXIT_HALF + 0.3; x += own.range(0.7, 1)) {
        const r = own.range(0.55, 0.8)
        const boulder = this.props.pick('boulder', 10, own, boulderParts)
        addProp(boulder, makeMatrix(at(x + own.range(-0.15, 0.15), own.range(-wall * 0.7, 0.1), y), { y: own.range(0, Math.PI * 2), x: own.range(-0.4, 0.4), z: own.range(-0.4, 0.4) }, r), own.range(0.75, 1))
        tops.push({ x, s: 0.2, r: r * 0.6, top: y + r * 0.6 })
      }
    }
    // 2. 大石頭：把整個斜坡填滿（從地上一路堆到門頂，跟門洞裡的石頭接起來）；只放表面那一兩層（裡面看不到）
    for (let s = 0.15; s < depth; s += own.range(0.6, 0.8)) {
      for (let x = -width(s); x < width(s); x += own.range(0.6, 0.8)) {
        const [bx, bs] = [x + own.range(-0.2, 0.2), Math.max(0, s + own.range(-0.2, 0.2))]
        const top = cap(bx, bs)
        if (top < 0.2) continue
        for (let y = Math.max(0.15, top - 1.1); y < top - 0.1; y += own.range(0.45, 0.6)) {
          const r = Math.min(own.range(0.45, 0.75), 0.3 + top * 0.15)
          const boulder = this.props.pick('boulder', 10, own, boulderParts)
          addProp(boulder, makeMatrix(at(bx + own.range(-0.15, 0.15), bs + own.range(-0.15, 0.15), y), { y: own.range(0, Math.PI * 2), x: own.range(-0.4, 0.4), z: own.range(-0.4, 0.4) }, r), own.range(0.75, 1.05))
        }
        tops.push({ x: bx, s: bs, r: 0.45, top })
      }
    }
    for (let k = own.int(130, 165); k > 0; k--) {
      const s = own.range(-wall * 0.6, depth + 0.6)
      const x = own.range(-1, 1) * (width(Math.max(0, s)) + 0.4)
      const r = own.range(0.15, 0.5)
      addProp(this.props.pick('rock', 14, own, o => rockParts(o, 4)), makeMatrix(at(x, s, support(x, Math.max(0, s)) + r * 0.15), { y: own.range(0, Math.PI * 2), x: own.range(-0.4, 0.4) }, r), own.range(0.8, 1.1))
    }
    for (let k = own.int(5, 8); k > 0; k--) {
      const s = own.range(0.5, depth * 0.8)
      const x = own.range(-0.8, 0.8) * width(s)
      const isSlab = k % 2 === 0
      addProp(this.props.pick(isSlab ? 'slab' : 'block', 6, own, o => blockParts(o, isSlab)), makeMatrix(at(x, s, support(x, s) + 0.12), { y: own.range(0, Math.PI * 2), x: own.range(-0.3, 0.3), z: own.range(-0.3, 0.3) }))
    }
    // 3. 碰撞：門口擋死；高的地方擋住，低的邊緣走得上去
    colliders.push({ type: 'box', minX: -EXIT_HALF - 0.4, maxX: EXIT_HALF + 0.4, minZ: -half, maxZ: -inner + 1 })
    for (let s = 0.5; s < depth; s += 0.8) {
      const h = cap(0, s)
      const r = width(s) * 0.75
      colliders.push(h > 1.1 ? { type: 'circle', x: 0, z: -inner + s, r: r * 0.85, isTall: true } : { type: 'circle', x: 0, z: -inner + s, r: r * 0.6, dome: { r, y: 0, h } })
      placed.push({ x: 0, z: -inner + s, r: width(s) + 0.3 })
    }
    // 4. 倒下來的鐵柵欄：在石堆旁邊，平躺在地上；尖刺那一頭（底）朝北（離開堵死的牆、往房間裡）= 0°，往外側（柵欄在哪一邊就往哪邊）斜 15° ~ 45°
    const side = own.sign()
    const tilt = THREE.MathUtils.degToRad(own.range(15, 45))
    const spike = new THREE.Vector3(side * Math.sin(tilt), 0, Math.cos(tilt)) // 尖刺朝哪邊（+z = 北，離開堵死的牆）
    const yaw = Math.atan2(spike.x, spike.z) // 頂端 = (-sin yaw, -cos yaw) = 尖刺的反方向
    const reach = (GATE.height / 2) * Math.sin(tilt) + (GATE.width / 2) * Math.cos(tilt) // 斜放之後，往左右佔多寬（半寬）
    const center = at(side * (inner - 0.35 - reach), depth * 0.85, 0.05) // 柵欄中間：靠著側牆（斜得越多越往中間）
    const origin = center.clone().addScaledVector(spike, GATE.height / 2) // 原點 = 尖刺那一頭
    const matrix = new THREE.Matrix4().makeTranslation(origin).multiply(new THREE.Matrix4().makeRotationY(yaw)).multiply(new THREE.Matrix4().makeRotationZ(side * 0.03)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))
    gateParts(GATE).forEach(g => addReady('iron', g.applyMatrix4(matrix)))
    hulls.push(hullPoints(new THREE.BoxGeometry(GATE.width, GATE.height, 0.12).translate(0, GATE.height / 2, 0).applyMatrix4(matrix)))
    const middle = new THREE.Vector3(0, GATE.height / 2, 0).applyMatrix4(new THREE.Matrix4().makeRotationY(yaw).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)))
    placed.push({ x: origin.x + middle.x, z: origin.z + middle.z, r: START_CLEAR }) // 鐵柵欄附近 4 m 不放地上的擺設（開場站在柵欄上）
    ctx.features.push({ kind: 'fallenGate', position: new THREE.Vector3(origin.x + middle.x, 0.1, origin.z + middle.z), yaw }) // main.js：開場站的位置；物件也不放在附近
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
    const walls = DIRS.filter(d => !(cell.mask & d.bit) && !cell.openings?.[d.key]?.isBlocked && !used.includes(d)) // 起點背後崩塌的牆、已經放了雕像的牆不行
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
  _planTorches(cell, rng, { shrines }) {
    const plan = new Map()
    const inner = this.half - this.wall
    const perWall = this.half <= 8 ? 1 : this.half <= 12 ? 2 : 3
    const keepOut = this.holeHalf + this.broken + 1.2 // 離一般的洞口中心至少這麼遠
    // 不要掛在洞口、牆上的破洞旁邊（離 0.7 m 以上），同一面牆的不要太近；原本就可以的位置不動
    const isClear = (dir, u, gap) => {
      const { door, extra, holes } = cell.openings[dir.key] ?? { door: Infinity, extra: 0, holes: [] }
      return Math.abs(u - door) > keepOut + extra && holes.every(h => u < h.u0 - 0.7 || u > h.u1 + 0.7) && (plan.get(dir) ?? []).every(other => Math.abs(other - u) > gap)
    }
    const put = (dir, u) => {
      for (let k = 0; k < 90 && !isClear(dir, u, 3 - Math.floor(k / 30)); k++) u = rng.range(-inner + 0.75, inner - 0.75)
      if (isClear(dir, u, 0)) plan.set(dir, [...(plan.get(dir) ?? []), u]) // 小圖塊的牆可能被洞口、破洞佔滿：這支就不放
    }
    DIRS.forEach(dir => {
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
    if (perWall === 1) {
      const extra = rng.int(0, 2)
      rng.shuffle([...DIRS]).filter(dir => !shrines.some(s => s.dir === dir)).slice(0, extra).forEach(dir => put(dir, -Math.sign(plan.get(dir)?.[0] ?? 1) * rng.range(2.5, inner - 1.5)))
    }
    if (cell.openings?.S?.isBlocked) plan.set(DIRS[2], [-(EXIT_HALF + 2.4), EXIT_HALF + 2.4]) // 起點背後崩塌的那面牆：門的兩側固定各一支熄滅的火把
    const toExit = this._exitDir(cell)
    if (toExit) plan.set(toExit, [-(EXIT_HALF + 2.4), EXIT_HALF + 2.4]) // 通往出口的門：兩側固定各一支點亮的火把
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
   * @param {{ sizes: number[], tilt: number | ((x: number, z: number) => number), depth: number }} shape sizes = [排寬最小, 最大, 石塊長最小, 最大]；tilt = 最多歪多少（或依位置）
   * @param {object | ((x: number, z: number) => object)} options StoneBatch.block 的選項（或依位置；可以多給 depth = 這塊的厚度）
   * @param {(slab: number[]) => boolean} isSkipped 這個範圍不放石頭
   * @returns {number[][]} 每塊石頭的範圍 [x0, x1, z0, z1]
   */
  _layStones(batch, isCeiling, areas, out, { sizes: [rowMin, rowMax, min, max], tilt, depth }, options, rng, isSkipped = null) {
    const { half, height } = this
    const isAlongZ = rng.chance(0.5)
    const k = half > 10 ? 1.4 : 1 // 大房間用大一點的石板（面數、記憶體才不會太多）
    const s = isCeiling ? -1 : 1
    const slabs = []
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -s), new THREE.Vector3(0, s, 0)) // 石塊的 +z = 正面
    splitRange(-half, half, rowMin * k, rowMax * k, rng).forEach(([b0, b1]) => {
      splitRange(-half, half, min * k, max * k, rng).forEach(([a0, a1]) => {
        const [x0, x1, z0, z1] = isAlongZ ? [b0, b1, a0, a1] : [a0, a1, b0, b1]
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
      })
    })
    return slabs
  }

  /** 地板、天花板的明暗與青苔：隨機的污漬、青苔斑塊（圖塊座標的圓形範圍） */
  _flatLook(rng, stains, mosses) {
    const inner = this.half - this.wall
    const area = (this.half / 8) ** 2
    const spots = (count, min, max, low, high) => Array.from({ length: Math.round(count * area) }, () => ({ x: rng.range(-inner, inner), z: rng.range(-inner, inner), r: rng.range(min, max), amount: rng.range(low, high) }))
    const dark = spots(stains, 0.8, 2, 0.3, 0.6)
    const green = spots(mosses, 0.8, 2.2, 0.5, 1)
    const near = (p, s) => Math.max(0, 1 - ((p.x - s.x) ** 2 + (p.z - s.z) ** 2) / s.r ** 2)
    return {
      dark,
      tint: p => dark.reduce((shade, s) => shade * (1 - s.amount * near(p, s) ** 2), 1),
      moss: p => green.reduce((sum, s) => Math.max(sum, s.amount * near(p, s)), 0),
    }
  }

  /** 地板：大石板，高低差很小（走路是平的，y = 0） */
  _buildFloor(ctx) {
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
    add('joint', new THREE.PlaneGeometry(half * 2, half * 2).rotateX(-Math.PI / 2).translate(0, -0.1, 0))
    const look = this._flatLook(rng, 5, 5)
    const lim = half - wall - TRAP.wall
    const isTrap = ([x0, x1, z0, z1]) => trap && !trap.slab && x0 < trap.x && x1 > trap.x && z0 < trap.z && z1 > trap.z && x0 > -lim && x1 < lim && z0 > -lim && z1 < lim && x1 - x0 < 2.2 && z1 - z0 < 2.2 &&
      !colliders.some(c => c.type === 'circle' && Math.hypot(c.x - (x0 + x1) / 2, c.z - (z0 + z1) / 2) < c.r + Math.hypot(x1 - x0, z1 - z0) / 2) &&
      !plots.some(({ area: r }) => x1 > r[0] && x0 < r[1] && z1 > r[2] && z0 < r[3])
    this._layStones(floor, false, areas, () => rng.range(-0.025, 0.01), { sizes: [0.8, 1.35, 0.8, 1.8], tilt: 0.007, depth: 0.14 }, { tint: look.tint, moss: look.moss, relief: 0.3, grid: 0.6, jointDark: 0.045 }, rng, slab => {
      if (isTrap(slab)) {
        trap.slab = slab
        return true
      }
      // 墓地：碰到的石板都拿掉，換成土
      const plot = plots.find(({ area: r, isStone }) => slab[1] > r[0] && slab[0] < r[1] && slab[3] > r[2] && slab[2] < r[3] && !isStone?.(slab))
      if (plot) plot.slabs.push(slab)
      return !!plot
    })
    if (trap?.slab) this._buildTrap(ctx)
    plots.filter(p => p.slabs.length).forEach(({ slabs, graves, hill }) => {
      const soil = soilGeometry(slabs, graves, rng.fork(), hill)
      soil.geometries.forEach(g => addReady('dirt', g))
      hulls.push(...soil.hulls)
      slabs.forEach(([x0, x1, z0, z1]) => colliders.push({ type: 'slope', x: (x0 + x1) / 2, z: (z0 + z1) / 2, dx: 1, dz: 0, half: (x1 - x0) / 2, side: (z1 - z0) / 2, y0: SOIL_HEIGHT, y1: SOIL_HEIGHT })) // 走上去稍微高一點
    })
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
    const look = this._flatLook(rng, 6, 3)
    heaps.forEach(({ x, z, r }) => look.dark.push({ x, z, r: r * 1.5, amount: 0.8 })) // 碎石堆正上方：崩掉的地方
    const isTree = hall?.style === 'tree'
    const [allGone, halfGone] = isTree ? [2.8, 4] : [1.2, 2.2] // 破洞：多近的石塊全掉、多近的掉一半（大樹的洞比較大，從下面看得到整棵樹）
    const crack = halfGone + 1.2 // 中央大廳：洞口周圍多遠的石塊裂開
    const out = (x, z) => {
      if (heaps.some(h => Math.hypot(h.x - x, h.z - z) < h.r * 0.8)) return rng.range(-0.16, -0.08)
      if (hall && Math.hypot(x, z) < crack) return rng.chance(0.5) ? rng.range(0.3, 0.62) : rng.range(-0.12, 0.3)
      return rng.chance(0.15) ? rng.range(-0.14, -0.05) : rng.chance(0.15) ? rng.range(0.28, 0.42) : rng.range(0, 0.26)
    }
    const tilt = hall ? (x, z) => (Math.hypot(x, z) < crack ? 0.16 : 0.05) : 0.05
    if (hall) look.dark.push({ x: 0, z: 0, r: crack * 1.2, amount: 0.35 })
    // 破洞：碰到中央 1.2 m 的石塊都掉了，再外面一點的有一半掉了
    const missing = []
    const own = hall ? rng.fork() : null // 只有中央大廳用，其他圖塊的天花板不受影響
    const near = ([x0, x1, z0, z1]) => Math.hypot(Math.max(x0, Math.min(0, x1)), Math.max(z0, Math.min(0, z1))) // 石塊離中心最近的距離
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
    DIRS.filter(d => cell.openings?.[d.key]?.isGone).forEach(d => {
      const [near, far] = d.x + d.z > 0 ? [room, half] : [-half, -room] // 沒有牆的門：牆的那一條也要有天花板
      areas.push(d.x ? [near, far, -room, room] : [-room, room, near, far])
    })
    const slabs = this._layStones(ceiling, true, areas, out, { sizes: [0.7, 1.3, 0.8, 1.8], tilt, depth: 0.7 }, options, rng, isHole)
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
      const fallen = hall.style ? { parts: [], circles: [] } : fallenParts(own, rng.shuffle([...missing]), hall.R) // 大樹樣式：沒有掉下來的大石塊（中間是樹）
      fallen.parts.forEach(([key, g]) => {
        hulls.push(hullPoints(g))
        addReady(key, g)
      })
      colliders.push(...fallen.circles)
    }
    this._buildCeilingVines(slabs, torches, vines, rng.fork())
    if (isTree) this._buildTreeHall(slabs, near, allGone, halfGone, ctx)
  }

  /**
   * 大樹的中央大廳：破洞邊垂下很多藤蔓；角落附近幾塊天花板的石頭滴水，正下方積一攤水；下雨天從樹冠的縫隙落下幾滴雨（water.js）
   */
  _buildTreeHall(slabs, near, allGone, halfGone, { vines, addReady, features, hall, rng }) {
    const own = rng.fork()
    const { height } = this
    // 1. 破洞邊的藤蔓：從洞口邊的石塊內緣垂下來
    const rim = slabs.filter(slab => near(slab) > allGone - 0.2 && near(slab) < halfGone + 0.8)
    for (let k = Math.round(50 * this.vineDensity); k > 0 && rim.length; k--) {
      const [x0, x1, z0, z1] = own.pick(rim)
      const edge = new THREE.Vector3(THREE.MathUtils.clamp(0, x0, x1), 0, THREE.MathUtils.clamp(0, z0, z1))
      edge.x += own.range(-0.4, 0.4)
      edge.z += own.range(-0.4, 0.4)
      const out = edge.clone().negate().setY(0).normalize() // 朝向洞口中間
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
    features.push({ kind: 'rain', position: new THREE.Vector3(0, 0, 0), radius: halfGone + 0.3, top: hall.top + 3 })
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
  _buildSide(dir, isOpen, torchUs, ctx, { shift = 0, range = null, opening = ctx.cell.openings[dir.key], torchY = this.torchHeight } = {}) {
    const { add, rng, colliders } = ctx
    const { half, wall, height, holeHalf, protrude, joint } = this
    const f = { ...this._frame(dir, shift), torchY }
    const span = dir.z !== 0 ? half : half - wall // 南北牆包含轉角，東西牆夾在中間
    const fit = (a, b) => (range ? [Math.max(a, range[0]), Math.min(b, range[1])] : [a, b])
    const inner = half - wall
    const end = inner + joint // 石塊鋪到轉角另一面牆的石縫裡
    if (opening?.isGone) return // 整面牆都沒有：什麼都不做（轉角由旁邊兩面牆補上）
    const isGone = d => !!ctx.cell.openings?.[d.key]?.isGone
    const plus = DIRS.find(d => d.x === dir.z && d.z === -dir.x) // +u 那一端接著的牆
    const minus = DIRS.find(d => d.x === -dir.z && d.z === dir.x)
    const [lo, hi] = [isGone(minus) ? -half : -end, isGone(plus) ? half : end] // 接著的牆整面拿掉：這面牆鋪到圖塊邊緣，跟鄰居的牆連成一面
    const [coreLo, coreHi] = [isGone(minus) ? -half : -span, isGone(plus) ? half : span]
    const { door, extra, rows, voids, holes, lintel } = opening ?? { door: 0, extra: 0, rows: splitRange(-0.06, height, 0.5, 0.95, rng), voids: [], holes: [], lintel: Infinity }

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
    if (isOpen) colliders.push(f.rect(coreLo, door - holeHalf - extra, 0, wall + protrude), f.rect(door + holeHalf + extra, coreHi, 0, wall + protrude))
    else colliders.push(f.rect(...fit(coreLo, coreHi), 0, wall + protrude))

    // 2. 石塊：缺口（洞口、破洞）旁邊的貫穿牆厚，其他的只有正面
    const plants = this._planVines(isOpen, torchUs, inner, door, extra, lintel, holes, rng).filter(p => !range || (p.u > range[0] + 0.4 && p.u < range[1] - 0.4))
    const look = this._wallLook(f, torchUs, plants, inner, rng)
    const faces = [] // 每塊石頭的正面位置：{ u0, u1, y0, y1, v }，藤蔓貼著它長
    const isEdge = (gaps, u) => gaps.some(v => Math.abs(v.u0 - u) < 1e-4 || Math.abs(v.u1 - u) < 1e-4)
    rows.forEach(([y0, y1]) => {
      const gaps = voids.filter(v => Math.abs(v.y0 - y0) < 0.01)
      solidSpans(...fit(lo, hi), gaps).forEach(([a, b]) => {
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
    if (cell.isCenter || cell.isStart || ctx.exit || !rng.chance(TRAP.chance)) return null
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
    features.push({ kind: 'trap', position: new THREE.Vector3(cx, 0, cz), matrix: new THREE.Matrix4().makeTranslation(cx, 0, cz), geometry: batch.toGeometry(), size: [w, d], drop: TRAP.rise + TRAP.sink })
    floor.boxes.push({ matrix: new THREE.Matrix4().makeTranslation(cx, -TRAP.sink - h / 2, cz).multiply(basis), w, h: d, d: h }) // 物理：陷下去之後的高度
  }

  /**
   * 這面牆的藤蔓：一叢叢的位置（先決定，青苔會長在它們周圍）
   * kind：hang = 從天花板邊垂下來、climb = 從地上往上爬、door = 從洞口上緣垂下來
   */
  _planVines(isOpen, torchUs, inner, door, extra, lintel, holes, rng) {
    const plants = []
    const edge = this.holeHalf + extra + this.broken
    for (let k = Math.round((rng.int(5, 8) * inner) / 6.875); k > 0; k--) {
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
    addProp(this.props.pick('bracket', 4, rng, bracketParts), onWall)
    const matrix = onWall.clone().multiply(TORCH_IN_BRACKET)
    const prop = this.props.pick(isLit ? 'torch' : 'deadTorch', 4, rng, own => torchParts(own, isLit))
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
    const sconce = this.props.pick(isBlue ? 'blueSconce' : 'sconce', 3, rng, own => sconceParts(own, isBlue))
    addProp(sconce, onWall)
    const prop = this.props.pick('torch', 4, rng, own => torchParts(own, true))
    const matrix = onWall.clone().multiply(new THREE.Matrix4().makeTranslation(sconce.flame.x, sconce.flame.y - prop.flame.y, sconce.flame.z))
    const torch = { position: sconce.flame.clone().applyMatrix4(onWall), normal: inward, isLit: true, isTaken: false, isFixed: true, isBlue, label: isBlue ? '藍火火把（固定在牆上）' : '火把（固定在牆上）', prop, matrix, pieces: [] }
    torches.push(torch)
    return torch
  }


  /** 擺設：大石頭、墓碑、雕像（有碰撞、避開淨空區），地上的碎石（沒碰撞） */
  _buildProps(ctx) {
    const { addProp, rng, cell, colliders, placed, torches } = ctx
    const inner = this.half - this.wall - this.protrude // 牆面（含凸出）離中心多遠
    const lanes = DIRS.filter(d => cell.mask & d.bit).map(d => ({ ...d, door: cell.openings[d.key].door }))
    const paths = this._paths(cell, inner)
    // 出口圖塊：只有樓梯前面那段通道，而且只放碎石（r = 0）
    const isInRoom = (x, z, r = 0) => {
      if (!ctx.exit) return true
      const p = ctx.exit.fromLocal(x, z)
      return r === 0 && Math.abs(p.x) < STAIRS.half - 0.3 && p.s < this._exitStairs().start - 0.3
    }
    const isFree = (x, z, r, isTall = false) => {
      if (!isInRoom(x, z, r) || Math.abs(x) > inner - r || Math.abs(z) > inner - r) return false
      if (Math.hypot(x, z) < (cell.theme ? 1.2 : this.center) + r) return false // 主題房間：擺設可以多擠一點、溢到中間
      if (paths.some(([a, b]) => distanceToSegment(x, z, a, b) < (cell.theme ? 1.15 : this.lane) + r)) return false
      if (isTall && torches.some(t => Math.hypot(t.position.x - x, t.position.z - z) < r + 0.8)) return false
      return placed.every(p => Math.hypot(p.x - x, p.z - z) > p.r + r + 0.25)
    }
    // 靠牆的位置：離牆 0 ~ gap 公尺
    const nearWall = (r, gap) => {
      const d = rng.pick(DIRS)
      const u = rng.range(-inner + r, inner - r)
      const dist = inner - r - rng.range(0, gap)
      return { x: d.x * dist + d.z * u, z: d.z * dist - d.x * u, dir: d }
    }
    const anywhere = r => ({ x: rng.range(-inner + r, inner - r), z: rng.range(-inner + r, inner - r) })
    const area = (this.half / 8) ** 2 // 跟 16 m 圖塊比的面積倍數：擺設數量跟著放大
    const keep = (x, z, r, dome = null, top = 0) => {
      placed.push({ x, z, r })
      colliders.push({ type: 'circle', x, z, r, dome, top })
    }
    /** 一小片碎屑（走路、物理都不算） */
    const gravel = (x, z, scale) => {
      const own = rng.fork()
      if (Math.max(Math.abs(x), Math.abs(z)) > inner - 0.1 || !isInRoom(x, z) || !own.chance(this.pebbleDensity)) return
      if (ctx.trap && Math.hypot(x - ctx.trap.x, z - ctx.trap.z) < 1.4) return // 陷阱石塊上面不放（陷下去會浮在半空中）
      addProp(this.props.pick('gravel', 6, own, gravelParts), makeMatrix(new THREE.Vector3(x, 0, z), { y: own.range(0, Math.PI * 2) }, scale * own.range(0.8, 1.2)), own.range(0.8, 1.1))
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
      addProp(prop, matrix)
      spots.forEach(({ kind, position }) => ctx.spots.push({ kind, position: position.clone().applyMatrix4(matrix) }))
      moved.forEach(c => (c.isClear ? placed.push(c) : keep(c.x, c.z, c.r, c.dome, c.top ?? prop.peak)))
      slopes.forEach(s => colliders.push({ type: 'slope', ...move(s), dx: s.dx * Math.cos(yaw) + s.dz * Math.sin(yaw), dz: s.dz * Math.cos(yaw) - s.dx * Math.sin(yaw) }))
      return true
    }
    /** 這個位置會不會擋住牆上的破洞（高的、靠牆的擺設用） */
    const isByHole = ({ x, z, dir: d }, r) => (cell.openings[d.key]?.holes ?? []).some(h => {
      const u = x * d.z - z * d.x
      return u > h.u0 - r && u < h.u1 + r
    })
    const yawOf = dir => Math.atan2(-dir.x, -dir.z) // 背對牆、面向室內
    const times = n => Math.floor(n * area + rng.next()) // 平均 n 個（依面積放大）
    // 主題房間（questPlan.js 的 THEMES）：主角的擺設很多，其他的只留一點點（碎石、碎木頭、角落的骷髏）
    const theme = cell.theme
    const amount = (kind, base = 1) => !theme ? base : theme === kind ? null : base * 0.2 // null = 主題自己決定
    const many = n => Math.round(n * area * 1.4)

    const CHEST_LID_ROOM = 0.42 // 靠牆的寶箱離牆多遠：蓋子往後翻開才不會插進牆裡（還是不夠的話 questManager.js 會讓蓋子少翻一點）
    /** 寶箱：靠牆、正面朝向室內；contents = 裡面放什麼 */
    const placeChest = (x, z, yaw, contents = ['redPotion']) => {
      const chest = this.props.pick('chest', 4, rng, chestParts)
      if (!place({ ...chest, circles: [-1, 0, 1].map(k => ({ x: k * CHEST_SIZE.w * 0.3, z: 0, r: CHEST_SIZE.d * 0.55, top: CHEST_SIZE.h })) }, x, z, yaw)) return false // 寶箱很大：三個圓沿著長邊
      const matrix = makeMatrix(new THREE.Vector3(x, 0, z), { y: yaw })
      // 蓋子後面還有多少空間（轉軸到牆面，沿著寶箱的背後方向）：靠牆的寶箱蓋子不能翻太開，不然會插進牆裡
      const wallFace = this.half - this.wall - this.protrude
      const [hx, hz] = [x - Math.sin(yaw) * CHEST_SIZE.d / 2, z - Math.cos(yaw) * CHEST_SIZE.d / 2]
      const [bx, bz] = [-Math.sin(yaw), -Math.cos(yaw)]
      const lidRoom = Math.min(bx > 1e-3 ? (wallFace - hx) / bx : 9, bx < -1e-3 ? (wallFace + hx) / -bx : 9, bz > 1e-3 ? (wallFace - hz) / bz : 9, bz < -1e-3 ? (wallFace + hz) / -bz : 9)
      ctx.features.push({ kind: 'chest', position: new THREE.Vector3(0, CHEST_SIZE.h * 0.8, 0).applyMatrix4(matrix), matrix, lid: chest.lid, contents, lidRoom })
      ctx.map.push({ shape: 'chest', x, z, w: CHEST_SIZE.w, d: CHEST_SIZE.d, yaw })
      return true
    }
    /** 骷髏：背靠著牆（back = 背後的位置），面向 yaw；旁邊留一個放藥水的地方 */
    const addSkeleton = (back, yaw) => {
      const skeleton = this.props.pick('skeleton', 8, rng, own => {
        const { parts, ...rest } = skeletonParts(own)
        return { parts: parts.map(g => ['bone', g]), ...rest }
      })
      const { radius, center } = skeleton
      const [cx, cz] = [back.x + Math.sin(yaw) * center, back.z + Math.cos(yaw) * center]
      if (!placed.every(p => Math.hypot(p.x - cx, p.z - cz) > p.r + radius)) return false
      if (paths.some(([a, b]) => distanceToSegment(cx, cz, a, b) < (cell.theme ? 1.15 : this.lane) + radius)) return false // 不要擋住門口的通道
      addProp(skeleton, makeMatrix(back, { y: yaw }))
      keep(cx, cz, radius, null, 0.45)
      const turn = yaw + rng.sign() * 0.75
      const spot = new THREE.Vector3(cx + Math.sin(turn) * (radius + 0.22), 0.02, cz + Math.cos(turn) * (radius + 0.22))
      placed.push({ x: spot.x, z: spot.z, r: 0.15 })
      ctx.spots.push({ kind: 'skeleton', position: spot })
      return true
    }

    // 1. 特殊雕像（任務）：位置在 _planShrine 決定好了
    ctx.shrines.forEach(({ dir, u, torches: beside, kind }) => {
      const statue = this.props.get(`statue_${kind}`, 0, own => statueParts(kind, own))
      const dist = inner - STATUE_RADIUS - 0.1
      const matrix = makeMatrix(new THREE.Vector3(dir.x * dist + dir.z * u, 0, dir.z * dist - dir.x * u), { y: yawOf(dir) })
      addProp(statue, matrix)
      statue.circles.forEach(c => {
        const p = new THREE.Vector3(c.x, 0, c.z).applyMatrix4(matrix)
        keep(p.x, p.z, c.r, null, c.top)
      })
      // 雕像左右、前面與火把台下面不要放別的東西，才走得過去（往中央的方向也留一條路）
      const clear = (side, ahead, r) => {
        const p = new THREE.Vector3(side, 0, ahead).applyMatrix4(matrix)
        placed.push({ x: p.x, z: p.z, r })
      }
      ;[-1, 1].forEach(s => [0, 1, 2].forEach(ahead => clear(s * SHRINE_TORCH, ahead, 0.75)))
      ;[2.9, 4].forEach(ahead => [-1.2, 0, 1.2].forEach(side => clear(side, ahead, 0.7)))
      ctx.features.push({ kind, position: statue.focus.clone().applyMatrix4(matrix), matrix, torches: beside })
      const center = new THREE.Vector3().applyMatrix4(matrix)
      ctx.map.push({ shape: 'square', x: center.x, z: center.z, r: STATUE_RADIUS })
    })

    // 起點（固定房）：背後被堵死的門，大石頭從門口斜斜地堆到快到房間中間；旁邊躺著一片倒下來的鐵柵欄
    if (cell.openings?.S?.isBlocked) this._buildStartRubble(ctx, placed, colliders)

    // 中央大廳（大樹樣式，tree.js）：正中間一棵大樹穿過天花板的破洞，樹下是一片土，樹根旁邊散著石頭
    if (cell.isCenter && this.hallStyle !== 'pool') {
      const own = rng.fork()
      const tree = treeParts(own, this.height, ctx.canopy)
      tree.parts.forEach(([key, g, isSolid]) => {
        if (isSolid) ctx.hulls.push(hullPoints(g))
        ctx.addReady(key, g)
      })
      colliders.push(...tree.circles)
      const stones = (count, from, to, min, max, isSolid) => {
        for (let k = count; k > 0; k--) {
          const a = own.range(0, Math.PI * 2)
          const d = own.range(from, to)
          const s = own.range(min, max)
          const [x, z] = [Math.sin(a) * d, Math.cos(a) * d]
          const g = stone(own, { size: [s * 1.2, s * 0.7, s], cuts: own.int(8, 11), sharp: 40, rough: 0.035, uvScale: 0.3, matrix: makeMatrix(new THREE.Vector3(x, hillAt(x, z) + s * 0.22, z), { y: own.range(0, 6), x: own.range(-0.3, 0.3), z: own.range(-0.3, 0.3) }) })
          if (isSolid) {
            ctx.hulls.push(hullPoints(g))
            colliders.push({ type: 'circle', x, z, r: s * 0.5, dome: { r: s * 0.6, y: hillAt(x, z), h: s * 0.6 } })
          }
          ctx.addReady('rock', g)
        }
      }
      stones(own.int(8, 12), 2.2, 5, 0.28, 0.55, true) // 中型的石頭（踩得上去）
      stones(own.int(50, 70), 1.6, 5.6, 0.05, 0.2, false) // 碎石
      placed.push({ x: 0, z: 0, r: TREE.soil })
      const S = TREE.soil
      ctx.plots.push({ area: [-S, S, -S, S], slabs: [], graves: [], hill: hillAt }) // 樹下是一片土（不鋪石板），越靠樹越高
      colliders.push({ type: 'circle', x: 0, z: 0, r: 0.01, dome: { ...HILL } }) // 走在土堆上
      // 角落附近 3 ~ 4 處天花板滴水，地上積一攤水（先佔好位置，家具不會擺在上面）
      const corners = own.shuffle([[1, 1], [1, -1], [-1, 1], [-1, -1]])
      const drips = corners.slice(0, own.int(3, 4)).map(([sx, sz]) => ({ x: sx * (inner - own.range(1.8, 3.8)), z: sz * (inner - own.range(1.8, 3.8)), r: own.range(0.8, 1.3) }))
      drips.forEach(({ x, z, r }) => placed.push({ x, z, r: r + 0.3 }))
      ctx.hall = { R: TREE.radius, style: 'tree', top: tree.top, drips }
      ctx.map.push({ shape: 'tree', x: 0, z: 0, r: TREE.radius })
      // 雨聲（main.js）：樹根周圍、樹冠周圍各幾個地方一起發聲
      for (let k = 0; k < 8; k++) {
        const isTop = k % 2 === 1
        const a = (k / 8) * Math.PI * 2 + own.range(-0.3, 0.3)
        const d = isTop ? own.range(3, 4.5) : own.range(2, 4)
        ctx.features.push({ kind: 'hallSound', position: new THREE.Vector3(Math.sin(a) * d, isTop ? this.height + 2 : 0.6, Math.cos(a) * d) })
      }
    }
    // 中央大廳（水池樣式）：大水池與斷掉的石柱（hall.js），周圍留一圈走道
    if (cell.isCenter && this.hallStyle === 'pool') {
      const R = poolRadius(inner)
      const own = rng.fork()
      const pool = poolParts(own, R)
      const pillar = pillarParts(own, ROOM_HEIGHT * 2) // 石柱的高度照兩倍高的房間算（斷口離天花板近一點）
      ;[...pool.parts, ...pillar.parts].forEach(([key, g, isSolid]) => {
        if (isSolid) ctx.hulls.push(hullPoints(g))
        ctx.addReady(key, g)
      })
      pool.circles.forEach(c => colliders.push({ type: 'circle', ...c }))
      colliders.push({ type: 'circle', x: 0, z: 0, r: PLINTH.half * 1.2, top: PLINTH.height }, { type: 'circle', x: 0, z: 0, r: pillar.radius })
      placed.push({ x: 0, z: 0, r: R + 1.3 })
      ctx.hall = { R }
    }

    // 一般的雕像（先放，比較挑位置）：靠牆、面向室內；大圖塊可能有 2 座（中央大廳沒有）
    // 雕像群（主題）：沿著牆一整排，中間再站幾座（不會有任務的雕像）
    // 雕像房：一共 圖塊邊長 / 2 座（24 m = 12 座，含拿劍的雕像）
    const statues = theme === 'statues' ? Math.round(this.half) - (cell.shrine ? 1 : 0) : theme ? 0 : cell.shrine || cell.isCenter ? 0 : (rng.chance(0.55) ? 1 : 0) + (area > 2 && rng.chance(0.5) ? 1 : 0)
    for (let k = 0; k < statues; k++) {
      const kind = rng.chance(0.5) ? 'knight' : 'monk'
      const statue = this.props.pick(`statue_${kind}`, 3, rng, (own, variant) => statueParts(kind, own, variant))
      const isMiddle = theme === 'statues' && k % 3 === 2
      tryPlace(isMiddle ? 60 : 40, () => {
        const mark = (p, isPlaced) => {
          if (isPlaced) ctx.map.push({ shape: 'square', x: p.x, z: p.z, r: STATUE_RADIUS })
          return isPlaced
        }
        if (isMiddle) {
          const p = anywhere(2)
          return mark(p, place(statue, p.x, p.z, rng.range(0, Math.PI * 2)))
        }
        const p = nearWall(STATUE_RADIUS, 0.2)
        if (isByHole(p, 0.5)) return false
        return mark(p, place(statue, p.x, p.z, yawOf(p.dir)))
      })
    }

    // 2. 墓地：一組 2 ~ 4 個墓碑排成一排，插在一整片土裡（soil.js），面向室內；放不下就少幾個
    // 墓碑房：整間都是土（一整片，見下面），墓碑比較多
    const isGraveyard = theme === 'graveyard'
    const roomGraves = []
    const graveRows = isGraveyard ? many(5) : theme ? 0 : times(0.55)
    for (let g = Math.max(graveRows, cell.hasLife ? 1 : 0); g > 0; g--) {
      let count = isGraveyard ? rng.int(3, 6) : rng.int(2, 4)
      tryPlace(cell.hasLife ? 600 : theme === 'graveyard' ? 200 : 120, () => {
        if (count > 1 && rng.chance(0.03)) count--
        const anchor = anywhere(0.6)
        // 對齊石板（90 度的倍數），朝向中央的那兩個方向挑一個
        const yaw = rng.chance(0.5) ? (anchor.x > 0 ? -Math.PI / 2 : Math.PI / 2) : anchor.z > 0 ? Math.PI : 0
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
          const tomb = this.props.pick('tomb', 18, rng, tombParts)
          addProp(tomb, makeMatrix(new THREE.Vector3(g.x, 0, g.z), { y: g.yaw }))
          tomb.circles.forEach(c => keep(g.x, g.z, c.r, null, tomb.peak))
          ;[0.62, 1.25].forEach(d => placed.push({ x: g.x + Math.sin(g.yaw) * d, z: g.z + Math.cos(g.yaw) * d, r: 0.4 })) // 墳上不放別的東西（可以走）
          ctx.spots.push({ kind: 'tomb', position: new THREE.Vector3(g.x + Math.sin(g.yaw) * 0.36, SOIL_HEIGHT + 0.08, g.z + Math.cos(g.yaw) * 0.36) })
        })
        if (cell.hasLife && ctx.features.filter(f => f.kind === 'lifeSoil').length < (isGraveyard ? LIFE_IN_GRAVEYARD : 1)) {
          // 有生命氣息的土：其中一座墳（墓碑房有好幾處，一排最多一處）
          const g = rng.pick(graves)
          ctx.features.push({ kind: 'lifeSoil', position: new THREE.Vector3(g.x + Math.sin(g.yaw) * 0.95, SOIL_HEIGHT + 0.13, g.z + Math.cos(g.yaw) * 0.95) })
        }
        if (rng.chance(0.35)) {
          const g = rng.pick(graves)
          const [side, front] = [rng.sign() * rng.range(0.1, 0.3), rng.range(0.7, 1.3)]
          const at = new THREE.Vector3(g.x + Math.sin(yaw) * front + Math.cos(yaw) * side, SOIL_HEIGHT + 0.08, g.z + Math.cos(yaw) * front - Math.sin(yaw) * side)
          addProp(this.props.pick('shovel', 3, rng, shovelParts), makeMatrix(at, { y: rng.range(0, Math.PI * 2) }))
        }
        // 墓地範圍：整排墓碑，後面留一點、前面到墳的尾端
        const corners = [-1, 1].flatMap(s => [-0.5, 1.75].map(d => {
          const across = s * (((count - 1) / 2) * gap + 0.5)
          return [anchor.x + Math.cos(yaw) * across + Math.sin(yaw) * d, anchor.z - Math.sin(yaw) * across + Math.cos(yaw) * d]
        }))
        const xs = corners.map(c => c[0])
        const zs = corners.map(c => c[1])
        if (isGraveyard) roomGraves.push(...graves)
        else ctx.plots.push({ area: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], slabs: [], graves })
        return true
      })
    }
    if (isGraveyard) {
      // 整間一片土；只有門口的通道、中央留一些斷斷續續的石板
      const own = rng.fork()
      const isStone = ([x0, x1, z0, z1]) => {
        const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2]
        const nearPath = paths.some(([a, b]) => distanceToSegment(x, z, a, b) < 1.1) && Math.max(Math.abs(x), Math.abs(z)) > inner - 4
        return (nearPath || Math.hypot(x, z) < 2.2) && own.chance(0.6)
      }
      ctx.plots.push({ area: [-this.half, this.half, -this.half, this.half], slabs: [], graves: roomGraves, isStone })
    }

    // 骷髏：倒在角落，背靠著牆角
    const corners = rng.shuffle([[1, 1], [1, -1], [-1, 1], [-1, -1]])
    const skeletons = theme === 'rubble' && !cell.needsSkeleton ? 0 : (rng.chance(0.5) || cell.needsSkeleton ? 1 : 0) + (area > 2 && rng.chance(0.5) ? 1 : 0) // 石堆的房間：角落留給石堆
    const isEmpty = ([sx, sz]) => isInRoom(sx * inner, sz * inner) && placed.every(p => Math.hypot(p.x - sx * (inner - 0.5), p.z - sz * (inner - 0.5)) > p.r + 0.6) // 雕像先放了
    corners.filter(isEmpty).slice(0, skeletons).forEach(([sx, sz]) => {
      const yaw = Math.atan2(-sx, -sz) + rng.range(-0.25, 0.25) // 面向室內
      addSkeleton(new THREE.Vector3(sx * (inner - 0.19), 0, sz * (inner - 0.19)), yaw)
    })

    // 寶藏（主題）：一面牆前面排一堆寶箱，旁邊倒著一小群骷髏（想偷寶藏的人）；其他房間偶爾有一個寶箱
    if (theme === 'treasure') {
      const wall = rng.pick(DIRS.filter(d => !(cell.mask & d.bit))) ?? rng.pick(DIRS)
      const dist = inner - CHEST_SIZE.d * 0.6 - CHEST_LID_ROOM // 碰撞圓要整個在房間裡；離牆遠一點，蓋子才翻得開
      let chests = 0
      for (let u = -inner + CHEST_SIZE.w * 0.6; u < inner - CHEST_SIZE.w * 0.6 && chests < many(2.2); u += CHEST_SIZE.w + rng.range(0.25, 0.6)) {
        if (placeChest(wall.x * dist + wall.z * u, wall.z * dist - wall.x * u, yawOf(wall) + rng.range(-0.12, 0.12))) chests++
      }
      for (let k = many(1); k > 0; k--) tryPlace(30, () => {
        const p = rng.chance(0.7) ? nearWall(CHEST_SIZE.d * 0.6 + CHEST_LID_ROOM, 0.15) : anywhere(CHEST_SIZE.w * 0.6)
        return placeChest(p.x, p.z, p.dir ? yawOf(p.dir) + rng.range(-0.3, 0.3) : rng.range(0, Math.PI * 2))
      })
      // 骷髏：寶箱附近，背靠著牆
      for (let k = rng.int(3, 5); k > 0; k--) tryPlace(30, () => {
        const u = rng.range(-inner + 0.8, inner - 0.8)
        const d = rng.chance(0.6) ? wall : rng.pick(DIRS)
        const back = new THREE.Vector3(d.x * (inner - 0.19) + d.z * u, 0, d.z * (inner - 0.19) - d.x * u)
        return addSkeleton(back, yawOf(d) + rng.range(-0.5, 0.5))
      })
    } else if (!cell.isCenter && !ctx.exit && !theme && rng.chance(0.3)) { // 只有普通房：特殊房的東西很擠，寶箱會被圍住、埋住
      tryPlace(40, () => {
        const p = nearWall(CHEST_SIZE.d * 0.6 + CHEST_LID_ROOM, 0.15)
        if (isByHole(p, CHEST_SIZE.w * 0.5)) return false
        return placeChest(p.x, p.z, yawOf(p.dir) + rng.range(-0.25, 0.25))
      })
    }

    // 3. 火堆（篝火、火盆）：questPlan.js 決定哪些圖塊有（每塊最多 1 個）；放在某個象限的中間，放不下就往中間、牆邊找
    // 沒有任務的小地圖（教學）cell.fire = undefined：照舊隨機（大圖塊 1 ~ 3 個；16 m 圖塊約三分之一有一個）
    const plan = cell.fire
    const fires = plan === undefined ? (area > 4.5 ? 3 : area > 3 ? 2 : area > 2 ? 1 : rng.chance(0.35) ? 1 : 0) : plan ? 1 : 0
    for (let k = 0; k < fires; k++) {
      const isCampfire = plan ? plan.kind === 'campfire' : rng.chance(0.5)
      const isCold = plan ? !plan.isLit : rng.next() < this.coldFires && isCampfire // 熄滅的一定是篝火（火盆一定有火）
      const fire = isCampfire ? this.props.pick(isCold ? 'coldCampfire' : 'campfire', 3, rng, own => campfireParts(own, !isCold)) : this.props.pick('brazier', 2, rng, brazierParts)
      let tries = 0
      tryPlace(plan ? 200 : 60, () => {
        const reach = tries++ < 60 ? rng.range(0.35, 0.62) : rng.range(0.15, 0.85)
        const x = rng.sign() * inner * reach
        const z = rng.sign() * inner * (tries < 60 ? rng.range(0.35, 0.62) : rng.range(0.15, 0.85))
        const yaw = rng.range(0, Math.PI * 2)
        if (!place({ ...fire, circles: [{ x: 0, z: 0, r: fire.radius, top: fire.top }] }, x, z, yaw)) return false
        torches.push({ position: fire.flame.clone().applyMatrix4(makeMatrix(new THREE.Vector3(x, 0, z), { y: yaw })), normal: new THREE.Vector3(0, 1, 0), size: 1.9, power: 2, name: isCampfire ? '篝火' : '火盆', isLit: !isCold })
        return true
      })
    }

    // 4. 破木頭擺設（furniture.js）；木製品（主題）：桌子、木條、木桶、木箱塞滿整個房間
    const wood = n => (theme === 'wood' ? many(n * 7) : times(n * (amount('wood') ?? 1)))
    for (let k = wood(0.8); k > 0; k--) {
      tryPlace(25, () => {
        const isWall = rng.chance(0.7)
        const p = isWall ? nearWall(0.6, 0.5) : anywhere(1.3)
        const yaw = isWall ? yawOf(p.dir) + rng.range(-0.3, 0.3) + (rng.chance(0.5) ? Math.PI : 0) : rng.range(0, Math.PI * 2)
        return place(this.props.pick('table', 12, rng, (own, k) => tableParts(['collapsed', 'toppled', 'whole', 'broken'][k % 4], own)), p.x, p.z, yaw)
      })
    }
    for (let k = theme && theme !== 'wood' ? times(0.5) : wood(0.9); k > 0; k--) { // 碎木頭：每個主題都留一些
      tryPlace(20, () => {
        const p = rng.chance(0.7) ? nearWall(0.7, 0.8) : anywhere(0.7)
        return place(this.props.pick('plankPile', 6, rng, plankPileParts), p.x, p.z, rng.range(0, Math.PI * 2))
      })
    }
    for (let k = wood(0.7); k > 0; k--) {
      tryPlace(20, () => {
        const p = nearWall(0.45, 0)
        if (isByHole(p, 0.4)) return false
        if (torches.some(t => Math.hypot(t.position.x - p.x, t.position.z - p.z) < 1.2)) return false
        return place(this.props.pick('leaningPlanks', 6, rng, leaningPlanksParts), p.x + p.dir.x * 0.36, p.z + p.dir.z * 0.36, yawOf(p.dir)) // 原點退回牆腳
      })
    }
    // 破木桶：有藥水的圖塊一定要有
    const makeBarrel = (own, k) => barrelParts(['standing', 'toppled', 'standing', 'broken'][k % 4], own)
    if (cell.needsBarrel) {
      const barrel = this.props.get('barrel', rng.chance(0.5) ? 3 : 7, makeBarrel)
      tryPlace(300, () => {
        const p = nearWall(0.5, 0.4)
        return place(barrel, p.x, p.z, rng.range(0, Math.PI * 2))
      })
    }
    // 木桶、木箱：2 ~ 4 個聚在一起
    for (let k = wood(0.8); k > 0; k--) {
      tryPlace(20, () => {
        const p = nearWall(0.5, 0.1)
        if (!isFree(p.x, p.z, 0.45)) return false
        for (let n = rng.int(2, 4); n > 0; n--) {
          tryPlace(8, () => {
            const prop = rng.chance(0.6)
              ? this.props.pick('barrel', 8, rng, makeBarrel)
              : this.props.pick('crate', 6, rng, crateParts)
            return place(prop, p.x + rng.range(-1, 1), p.z + rng.range(-1, 1), rng.range(0, Math.PI * 2))
          })
        }
        return true
      })
    }

    // 木製品（主題）：再把空的地方塞滿木桶、木箱、木條堆、破桌子（走道還是留著）
    if (theme === 'wood') {
      const kinds = [
        () => this.props.pick('barrel', 8, rng, makeBarrel),
        () => this.props.pick('crate', 6, rng, crateParts),
        () => this.props.pick('plankPile', 6, rng, plankPileParts),
        () => this.props.pick('table', 12, rng, (own, k) => tableParts(['collapsed', 'toppled', 'whole', 'broken'][k % 4], own)),
      ]
      for (let k = many(16); k > 0; k--) {
        tryPlace(6, () => {
          const p = rng.chance(0.55) ? nearWall(0.5, 2.5) : anywhere(0.7)
          return place(rng.pick(kinds)(), p.x, p.z, rng.range(0, Math.PI * 2))
        })
      }
    }

    // 圖書館（主題）：書架沿著牆排（高的：不擋牆上的火把、破洞），書斜桌、破碎的書堆擺滿房間；其他房間偶爾有一堆破書
    if (theme === 'library') {
      for (let k = many(4.5); k > 0; k--) {
        tryPlace(40, () => {
          const p = nearWall(0.41, 0) // 書架放大了（library.js 的 LIBRARY_SCALE）：深約 0.57 m
          if (isByHole(p, 1.25)) return false
          return place(this.props.pick('bookshelf', 8, rng, bookshelfParts), p.x, p.z, yawOf(p.dir))
        })
      }
      for (let k = many(1.8); k > 0; k--) {
        tryPlace(30, () => {
          const p = anywhere(0.8)
          return place(this.props.pick('readingDesk', 6, rng, readingDeskParts), p.x, p.z, rng.chance(0.7) ? Math.round(rng.range(0, 4)) * (Math.PI / 2) + rng.range(-0.15, 0.15) : rng.range(0, Math.PI * 2))
        })
      }
      for (let k = many(3); k > 0; k--) {
        tryPlace(20, () => {
          const p = rng.chance(0.5) ? nearWall(0.55, 1.5) : anywhere(0.6)
          return place(this.props.pick('bookPile', 8, rng, bookPileParts), p.x, p.z, rng.range(0, Math.PI * 2))
        })
      }
      // 再放幾張木桌、碎木板（跟一般房間的一樣）
      for (let k = many(0.7); k > 0; k--) {
        tryPlace(25, () => {
          const p = rng.chance(0.4) ? nearWall(0.6, 0.5) : anywhere(1.3)
          return place(this.props.pick('table', 12, rng, (own, n) => tableParts(['collapsed', 'toppled', 'whole', 'broken'][n % 4], own)), p.x, p.z, p.dir ? yawOf(p.dir) + rng.range(-0.3, 0.3) : rng.range(0, Math.PI * 2))
        })
      }
      for (let k = many(0.9); k > 0; k--) {
        tryPlace(20, () => {
          const p = rng.chance(0.6) ? nearWall(0.7, 0.8) : anywhere(0.7)
          return place(this.props.pick('plankPile', 6, rng, plankPileParts), p.x, p.z, rng.range(0, Math.PI * 2))
        })
      }
    } else if (!theme && !cell.isCenter && !ctx.exit && rng.chance(0.25)) {
      tryPlace(20, () => {
        const p = nearWall(0.45, 1)
        return place(this.props.pick('bookPile', 8, rng, bookPileParts), p.x, p.z, rng.range(0, Math.PI * 2))
      })
    }

    // 5. 崩塌的碎石堆：靠牆或在角落，大小石頭堆成一堆，夾著幾片掉下來的天花板石板
    // 石堆（主題）：碎石堆很多、更大，2 ~ 3 個角落堆滿（底下是跟牆一樣的大方石，上面的石頭都壓在東西上，不會浮在半空中）
    const isRubble = theme === 'rubble'
    const heaps = isRubble ? many(4) : Math.round(rng.range(0.6, 2.2) * area * 0.7 * (theme ? 0.5 : 1))
    const heapCorners = isRubble ? rng.shuffle([[1, 1], [1, -1], [-1, 1], [-1, -1]]).slice(0, rng.int(2, 3)) : []
    const blockLook = { hasBack: true, open: ['+x', '-x', '+y', '-y'], relief: 1.4, grid: 0.36, wear: 0.9 } // 石堆底下的大方石：跟牆一樣的石塊，六面都露出來
    for (let h = 0; h < heaps; h++) {
      tryPlace(30, () => {
        const corner = heapCorners.shift()
        const R = isRubble ? rng.range(1.4, corner ? 2.7 : 2) : rng.range(0.9, 1.5)
        const p = corner ? { x: corner[0] * (inner - R * 0.45), z: corner[1] * (inner - R * 0.45) } : nearWall(R * 0.8, 0.3)
        if (!corner && !isFree(p.x, p.z, R)) return false // 角落的石堆一定要有：蓋過其他的擺設也沒關係
        if (corner) {
          // 角落的大石堆：從牆角往房間裡攤開的四分之一圓，越靠牆角越高（快到 2 m），全部都在房間裡
          // 底下先疊幾層跟牆一樣的大方石（越上層越靠牆角），上面的大石頭、碎石、石板都放在底下真的有東西的高度
          const [sx, sz] = corner
          const reach = R * 1.35
          const at = (u, v, y) => new THREE.Vector3(sx * (inner - u), y, sz * (inner - v))
          const isPath = (u, v, r) => paths.some(([a, b]) => distanceToSegment(sx * (inner - u), sz * (inner - v), a, b) < this.lane + r) // 洞口在角落旁邊：走道不能堵住
          const tops = [] // 已經放好的東西：{ u, v, r, top }
          const cone = (u, v) => Math.max(0, 1 - Math.hypot(u, v) / reach) ** 0.8 * 1.9 // 石堆最高堆到這裡（不會疊成一根柱子）
          const support = (u, v) => Math.min(cone(u, v), tops.reduce((y, t) => (Math.hypot(t.u - u, t.v - v) < t.r ? Math.max(y, t.top) : y), 0))
          ;[0.78, 0.55, 0.3].forEach((size, layer) => {
            for (let k = 0; k < 14; k++) {
              const [w, d, h] = [rng.range(0.8, 1.3), rng.range(0.6, 1), rng.range(0.5, 0.62)]
              const [u, v] = [rng.range(w * 0.4, reach * size), rng.range(d * 0.4, reach * size)]
              if (Math.hypot(u, v) > reach * size || isPath(u, v, Math.max(w, d) * 0.6)) continue
              const base = tops.reduce((y, t) => (Math.hypot(t.u - u, t.v - v) < t.r ? Math.max(y, t.top) : y), 0)
              if (base < layer * 0.5 - 0.05 || base > layer * 0.6 + 0.1) continue // 下面沒東西撐著、或疊太高
              const center = at(u, v, base + h / 2 - 0.04)
              const matrix = makeMatrix(center, { y: rng.range(-0.5, 0.5), x: rng.range(-0.08, 0.08), z: rng.range(-0.08, 0.08) })
              ctx.stones.block(matrix, w, h, d, rng, blockLook)
              tops.push({ u, v, r: Math.min(w, d) * 0.5, top: base + h - 0.06 })
            }
          })
          for (let k = rng.int(4, 6); k > 0; k--) {
            const [u, v] = [rng.range(0.4, reach * 0.6), rng.range(0.4, reach * 0.6)]
            const r = rng.range(0.55, 0.9)
            if (isPath(u, v, r)) continue
            const boulder = this.props.pick('boulder', 10, rng, boulderParts)
            const y = support(u, v) + r * boulder.flat * 0.3
            addProp(boulder, makeMatrix(at(u, v, y), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.3, 0.3) }, r), rng.range(0.85, 1.05))
            tops.push({ u, v, r: r * 0.5, top: y + r * boulder.flat * 0.85 })
          }
          for (let k = rng.int(70, 95); k > 0; k--) {
            const [u, v] = [rng.next() * reach, rng.next() * reach]
            const r = rng.range(0.15, 0.45)
            if (Math.hypot(u, v) > reach || isPath(u, v, r * 0.5)) continue
            const [cu, cv] = [Math.max(u, r * 0.5), Math.max(v, r * 0.5)]
            const y = support(cu, cv) + r * 0.15 // 壓在下面的東西上，稍微陷進去一點
            addProp(this.props.pick('rock', 14, rng, own => rockParts(own, 4)), makeMatrix(at(cu, cv, y), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.4, 0.4) }, r), rng.range(0.8, 1.1))
          }
          for (let k = rng.int(4, 7); k > 0; k--) {
            const [u, v] = [rng.range(0.3, reach * 0.8), rng.range(0.3, reach * 0.8)]
            const isSlab = k % 2 === 0
            if (isPath(u, v, 0.3)) continue
            addProp(this.props.pick(isSlab ? 'slab' : 'block', 6, rng, own => blockParts(own, isSlab)), makeMatrix(at(u, v, support(u, v) + 0.12), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.3, 0.3), z: rng.range(-0.3, 0.3) }))
          }
          for (let k = 0; k < 6; k++) gravel(sx * (inner - rng.range(0.5, reach + 0.6)), sz * (inner - rng.range(0.5, reach + 0.6)), 1.4)
          const mid = at(reach * 0.3, reach * 0.3, 0)
          keep(mid.x, mid.z, reach * 0.55, { r: reach * 0.75, y: 0, h: 1.6 })
          ctx.heaps.push({ x: mid.x, z: mid.z, r: reach * 0.7 })
          return true
        }
        // 一般的石堆：中間先放的石頭比較大，後面的石頭壓在已經放好的東西上（不會浮在半空中）；石堆房的石堆底下先放幾塊大方石
        const tops = [] // 已經放好的東西：{ x, z, r, top }
        const cone = (x, z) => Math.max(0, 1 - Math.hypot(x - p.x, z - p.z) / R) * (isRubble ? 1.1 : 0.6) // 石堆最高堆到這裡（不會疊成一根柱子）
        const support = (x, z) => Math.min(cone(x, z), tops.reduce((y, t) => (Math.hypot(t.x - x, t.z - z) < t.r ? Math.max(y, t.top) : y), 0))
        for (let k = isRubble ? rng.int(2, 4) : 0; k > 0; k--) {
          const [w, d, h] = [rng.range(0.7, 1.1), rng.range(0.55, 0.85), rng.range(0.45, 0.55)]
          const a = rng.range(0, Math.PI * 2)
          const [x, z] = [p.x + Math.cos(a) * R * 0.3 * rng.next(), p.z + Math.sin(a) * R * 0.3 * rng.next()]
          const base = tops.reduce((y, t) => (Math.hypot(t.x - x, t.z - z) < t.r ? Math.max(y, t.top) : y), 0)
          if (base > 0.1) continue // 大方石只鋪一層
          ctx.stones.block(makeMatrix(new THREE.Vector3(x, base + h / 2 - 0.04, z), { y: rng.range(0, Math.PI), x: rng.range(-0.1, 0.1), z: rng.range(-0.1, 0.1) }), w, h, d, rng, blockLook)
          tops.push({ x, z, r: Math.min(w, d) * 0.5, top: base + h - 0.06 })
        }
        const rocks = Array.from({ length: Math.round(rng.int(10, 16) * (isRubble ? 2.2 : 1)) }, () => Math.sqrt(rng.next()) * R).sort((a, b) => a - b)
        rocks.forEach(d => {
          const a = rng.range(0, Math.PI * 2)
          const r = rng.range(0.13, 0.46) * (1.1 - (d / R) * 0.6)
          const [x, z] = [p.x + Math.cos(a) * d, p.z + Math.sin(a) * d]
          const y = support(x, z) + r * 0.2
          addProp(this.props.pick('rock', 14, rng, own => rockParts(own, 4)), makeMatrix(new THREE.Vector3(x, y, z), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.3, 0.3) }, r), rng.range(0.85, 1.1))
          tops.push({ x, z, r: r * 0.55, top: y + r * 0.5 })
        })
        for (let k = rng.int(3, 6); k > 0; k--) {
          const d = rng.range(0.1, R * 0.85)
          const a = rng.range(0, Math.PI * 2)
          const pos = new THREE.Vector3(p.x + Math.cos(a) * d, 0, p.z + Math.sin(a) * d)
          pos.y = support(pos.x, pos.z) + 0.1
          const isSlab = k < 3
          addProp(this.props.pick(isSlab ? 'slab' : 'block', 6, rng, own => blockParts(own, isSlab)), makeMatrix(pos, { y: rng.range(0, Math.PI * 2), x: rng.range(-0.45, 0.45), z: rng.range(-0.45, 0.45) }))
        }
        for (let k = 0; k < 3; k++) gravel(p.x + rng.range(-R, R), p.z + rng.range(-R, R), 1.3)
        keep(p.x, p.z, R * 0.8, { r: R, y: 0, h: isRubble ? 1 : 0.6 })
        ctx.heaps.push({ x: p.x, z: p.z, r: R })
        return true
      })
    }

    // 6. 大石頭：多半靠牆
    const boulders = Math.round(rng.int(2, 4) * area * (isRubble ? 3 : theme ? 0.4 : 1))
    for (let b = 0; b < boulders; b++) {
      tryPlace(30, () => {
        const r = rng.range(0.6, 1.1)
        const p = rng.chance(0.75) ? nearWall(r * 0.9, 0.6) : anywhere(r)
        if (!isFree(p.x, p.z, r * 0.9)) return false
        const boulder = this.props.pick('boulder', 10, rng, boulderParts)
        const y = r * boulder.flat * 0.5
        addProp(boulder, makeMatrix(new THREE.Vector3(p.x, y, p.z), { y: rng.range(0, Math.PI * 2) }, r), rng.range(0.85, 1.08))
        keep(p.x, p.z, r * 0.9, { r, y, h: r * boulder.flat * 0.92 })
        for (let k = 0; k < 2; k++) gravel(p.x + rng.range(-r, r) * 1.1, p.z + rng.range(-r, r) * 1.1, 1)
        return true
      })
    }

    // 7. 洞口邊掉下來的方石塊：在洞口兩側的牆腳，走得上去
    lanes.forEach(d => {
      for (let k = rng.int(1, 3); k > 0; k--) {
        const u = d.door + rng.sign() * (rng.range(2.15, 3.1) + cell.openings[d.key].extra)
        const dist = inner - rng.range(0.1, 0.8)
        const [x, z] = [d.x * dist + d.z * u, d.z * dist - d.x * u]
        if (!placed.every(p => Math.hypot(p.x - x, p.z - z) > p.r + 0.3)) continue
        const block = this.props.pick('block', 6, rng, own => blockParts(own, false))
        addProp(block, makeMatrix(new THREE.Vector3(x, block.height * 0.8, z), { y: rng.range(0, Math.PI * 2), x: rng.range(-0.15, 0.15), z: rng.range(-0.2, 0.2) }))
        keep(x, z, 0.3, { r: 0.36, y: 0, h: block.height * 1.7 })
        gravel(x + rng.range(-0.3, 0.3), z + rng.range(-0.3, 0.3), 1)
      }
    })

    // 8. 地上的碎石：多在牆邊、洞口附近，有些聚成一小堆；很低，沒有碰撞
    const pebble = (x, z, r) => {
      const own = rng.fork()
      if (!isInRoom(x, z)) return
      if (r < 0.14 && !own.chance(this.pebbleDensity)) return // 低畫質：少一些小石子
      const prop = r > 0.12 ? this.props.pick('stone', 14, own, o => rockParts(o, 3)) : this.props.pick('pebble', 18, own, o => rockParts(o, 1))
      const matrix = makeMatrix(new THREE.Vector3(x, r * 0.2, z), { y: own.range(0, Math.PI * 2), x: own.range(-0.2, 0.2) }, r)
      addProp(r > 0.08 ? prop : { ...prop, hulls: [] }, matrix, own.range(0.75, 1.12))
    }
    const count = Math.round(rng.int(80, 120) * area * (isRubble ? 3 : 1))
    for (let k = 0; k < count; k++) {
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
        const a = rng.range(0, Math.PI * 2)
        const d = rng.range(0, 0.6)
        pebble(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, rng.range(0.04, 0.12))
      }
    }
    lanes.forEach(d => {
      for (let k = 0; k < 14; k++) {
        const u = d.door + rng.sign() * rng.range(0.6, 2.6)
        const dist = inner - rng.range(-0.3, 1.2)
        pebble(d.x * dist + d.z * u, d.z * dist - d.x * u, rng.range(0.04, 0.14))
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
