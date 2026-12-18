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
import { stairParts } from './shrines.js'
import { soilGeometry, SOIL_HEIGHT } from './soil.js'
import { torchParts, bracketParts, brazierParts, campfireParts, TORCH_IN_BRACKET } from './fires.js'
import { boulderParts, rockParts, blockParts, gravelParts } from './rocks.js'
import { planOpening, splitRange, DOOR_MAX } from './openings.js'
import { makeMatrix, finalize } from './geometry.js'

const UP = new THREE.Vector3(0, 1, 0)
const SHRINE_TORCH = 1.95 // 特殊雕像兩旁的火把台離雕像多遠（公尺）
const STAIRS = { half: 2.05, start: 1.9, length: 8.2, slope: 0.44, lintel: 4.15 } // 出口：通道半寬、樓梯從哪裡開始、最長多長、每公尺升高多少，柵欄的洞口多高（公尺）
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
  }

  // public

  /** 全部圖塊有洞口的邊：洞口的輪廓與牆上的破洞（openings.js），存在 cell.openings（方向 → 資料）；build 之前要先算好 */
  planOpenings(layout) {
    layout.cells.forEach(cell => {
      cell.openings = Object.fromEntries(DIRS.filter(d => cell.mask & d.bit).map(d => [d.key, planOpening(layout, cell, d, this)]))
    })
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
    const parts = {}
    const ctx = {
      rng,
      cell,
      colliders: [],
      torches: [],
      hulls: [], // 擺設的物理形狀（凸包的點，圖塊座標）：Float32Array[]
      spots: [], // 可以放東西的地方：{ kind, position }[]
      features: [],
      placed: [], // 已放的擺設（圓）：{ x, z, r }
      plots: [], // 墓地：{ area: [x0, x1, z0, z1], graves }（這裡不鋪石板，改成土）
      heaps: [], // 崩塌的碎石堆（正上方的天花板變暗、缺石塊）：{ x, z, r }
      stones: new StoneBatch(this.stoneDetail), // 牆的石塊
      floor: new StoneBatch(this.stoneDetail),
      ceiling: new StoneBatch(this.stoneDetail),
      vines: new VineBatch(),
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
    if (cell.shrine) ctx.shrine = this._planShrine(cell, rng)
    const torchPlan = this._planTorches(cell, rng, ctx)
    if (ctx.exit) this._buildExit(torchPlan, ctx)
    else DIRS.forEach(dir => this._buildSide(dir, !!(cell.mask & dir.bit), torchPlan.get(dir) ?? [], ctx))
    torchPlan.forEach((list, dir) => list.forEach((u, k) => {
      const isShrine = ctx.shrine?.dir === dir
      const torch = this._buildTorch(this._frame(dir), u, ctx, isShrine ? ctx.shrine.states[k] : undefined)
      if (isShrine) ctx.shrine.torches.push(torch)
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
    // 天花板的石頭不用一塊塊算，一片平的就好（往上丟的東西不會飛出去）
    const ceilingBox = { matrix: new THREE.Matrix4().makeTranslation(0, this.height + 0.35, 0), w: this.half * 2, h: 1, d: this.half * 2 }
    return { group, colliders: ctx.colliders, torches: ctx.torches, spots: ctx.spots, features: ctx.features, solids: { boxes: [...ctx.stones.boxes, ...ctx.floor.boxes, ceilingBox], hulls: ctx.hulls } }
  }

  // internal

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

  /** 出口圖塊的座標：門在 door 那一邊，x = 橫的、s = 從門往裡面（牆面與柵欄在 s = 0，後半塊都是牆） */
  _exitFrame(cell) {
    const door = DIRS.find(d => cell.mask & d.bit)
    const yaw = Math.atan2(-door.x, -door.z)
    const matrix = makeMatrix(new THREE.Vector3(), { y: yaw })
    const toLocal = (x, s) => new THREE.Vector3(x, 0, s).applyMatrix4(matrix)
    return {
      door,
      matrix,
      toLocal,
      /** 圖塊座標 → s */
      depth: (x, z) => -(x * door.x + z * door.z),
      /** 長方形 → 圖塊座標的範圍 [x0, x1, z0, z1] */
      area: (x0, x1, s0, s1) => {
        const [a, b] = [toLocal(x0, s0), toLocal(x1, s1)]
        return [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z)]
      },
    }
  }

  /**
   * 出口：後半塊是實心的牆，中央一個洞口通往往上的樓梯，洞口裡有鐵柵欄（柵欄會動，由 quests/questManager.js 做）
   * 看得到的只有前半塊的三面牆、中間的牆面、樓梯通道的兩面牆
   */
  _buildExit(torchPlan, ctx) {
    const { exit, rng, addReady, colliders, hulls, features } = ctx
    const { half, wall, height, holeHalf } = this
    const back = DIRS.find(d => d.x === -exit.door.x && d.z === -exit.door.z)
    const sides = DIRS.filter(d => d !== exit.door && d !== back)
    const length = Math.min(STAIRS.length, half - STAIRS.start - 0.5) // 小圖塊的樓梯短一點
    const rise = length * STAIRS.slope
    const end = STAIRS.start + length
    // 側面的牆沿著 u 從 s0 到 s1 的範圍
    const along = (dir, s0, s1) => [s0, s1].map(s => -s * (dir.z * exit.door.x - dir.x * exit.door.z)).sort((a, b) => a - b)
    this._buildSide(exit.door, true, torchPlan.get(exit.door) ?? [], ctx)
    sides.forEach(dir => {
      const range = along(dir, -half, 0.3)
      const us = (torchPlan.get(dir) ?? []).filter(u => u > range[0] + 1 && u < range[1] - 1.2)
      torchPlan.set(dir, us)
      this._buildSide(dir, false, us, ctx, { range })
    })
    torchPlan.delete(back)

    // 中間的牆面：洞口兩側參差不齊
    const lower = splitRange(-0.06, STAIRS.lintel, 0.5, 0.95, rng)
    const upper = splitRange(STAIRS.lintel, height, 0.5, 0.8, rng)
    const edge = () => STAIRS.half + rng.range(-0.12, 0.08)
    const voids = lower.map(([y0, y1]) => ({ u0: -edge(), u1: edge(), y0, y1 }))
    const shift = half - wall
    const torchUs = [-3.7, 3.7]
    this._buildSide(back, true, torchUs, ctx, { shift, opening: { door: 0, extra: STAIRS.half - holeHalf, rows: [...lower, ...upper], voids, holes: [], lintel: STAIRS.lintel } })
    torchUs.forEach(u => this._buildTorch(this._frame(back, shift), u, ctx, 'lit'))

    // 樓梯通道：兩面牆、火把、樓梯
    sides.forEach(dir => {
      const inner = { shift: half - wall - STAIRS.half, range: along(dir, 1, half - 0.4) }
      const [u] = along(dir, 4, 4)
      this._buildSide(dir, false, [u], ctx, { ...inner, torchY: this.torchHeight + 1 })
      this._buildTorch(this._frame(dir, inner.shift), u, ctx, 'lit', this.torchHeight + 1)
    })
    stairParts(rng.fork(), { width: STAIRS.half * 2 + 0.2, length, rise, ceiling: height }).forEach(([key, g]) => {
      g.translate(0, 0, STAIRS.start).applyMatrix4(exit.matrix)
      if (key !== 'ember') hulls.push(hullPoints(g))
      addReady(key, g)
    })
    const box = (...range) => {
      const [minX, maxX, minZ, maxZ] = exit.area(...range)
      const collider = { type: 'box', minX, maxX, minZ, maxZ }
      colliders.push(collider)
      return collider
    }
    box(-half, half, end - 0.4, half)
    const middle = exit.toLocal(0, STAIRS.start + length / 2)
    colliders.push({ type: 'slope', x: middle.x, z: middle.z, dx: -exit.door.x, dz: -exit.door.z, half: length / 2, side: STAIRS.half + 0.1, y0: 0, y1: rise })
    const collider = box(-STAIRS.half - 0.3, STAIRS.half + 0.3, GATE.depth - 0.12, GATE.depth + 0.12)
    const matrix = exit.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, GATE.depth))
    features.push({ kind: 'gate', position: new THREE.Vector3(0, 1.3, 0).applyMatrix4(matrix), matrix, collider, ...GATE })
  }

  /** 特殊雕像放在哪裡：沒有洞口的牆前面，不擋住走道；兩旁各一個火把台，任務要點亮的那幾座有一個沒有火（熄滅的火把，或是空的） */
  _planShrine(cell, rng) {
    const inner = this.half - this.wall - this.protrude
    const walls = DIRS.filter(d => !(cell.mask & d.bit))
    const paths = this._paths(cell, inner)
    const spot = { dir: walls[0], u: 0 }
    for (let k = 0; k < 400; k++) {
      const dir = rng.pick(walls)
      const u = rng.range(-1, 1) * (inner - 3.1)
      const gap = this.lane * (k < 250 ? 1 : 0.5) // 放不下：走道可以窄一點
      const isClear = [[0, 1], [SHRINE_FRONT, 0.95]].every(([ahead, r]) => {
        const dist = inner - STATUE_RADIUS - ahead
        const [x, z] = [dir.x * dist + dir.z * u, dir.z * dist - dir.x * u]
        return paths.every(([a, b]) => distanceToSegment(x, z, a, b) > gap + r)
      })
      if (!isClear) continue
      Object.assign(spot, { dir, u })
      break
    }
    const states = cell.shrine === 'swordKnight' ? ['lit', 'lit'] : rng.shuffle(['lit', rng.chance(0.5) ? 'dead' : 'empty'])
    return { ...spot, states, torches: [] }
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
  _planTorches(cell, rng, { shrine }) {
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
      if (shrine?.dir === dir) {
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
      rng.shuffle([...DIRS]).filter(dir => dir !== shrine?.dir).slice(0, extra).forEach(dir => put(dir, -Math.sign(plan.get(dir)?.[0] ?? 1) * rng.range(2.5, inner - 1.5)))
    }
    return plan
  }

  /**
   * 鋪一層石塊（地板、天花板）：一排排大石塊，排的方向隨機
   * @param {StoneBatch} batch
   * @param {boolean} isCeiling 天花板（正面朝下）
   * @param {number[][]} areas 要鋪的範圍 [x0, x1, z0, z1]（沒碰到任何一個範圍的石塊不放）
   * @param {(x: number, z: number) => number} out 石面比基準面凸出多少
   * @param {{ sizes: number[], tilt: number, depth: number }} shape sizes = [排寬最小, 最大, 石塊長最小, 最大]
   * @param {object} options StoneBatch.block 的選項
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
        const gap = rng.range(0.02, 0.045)
        const matrix = new THREE.Matrix4().makeTranslation(x, (isCeiling ? height : 0) + s * (o - depth / 2), z).multiply(basis)
        matrix.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rng.range(-tilt, tilt), rng.range(-tilt, tilt), rng.range(-0.012, 0.012))))
        batch.block(matrix, x1 - x0 - gap, z1 - z0 - gap, depth, rng, { ...options, grid: options.grid * k })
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
  _buildFloor({ add, addReady, rng, cell, floor, plots, hulls, colliders, exit }) {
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
    this._layStones(floor, false, areas, () => rng.range(-0.025, 0.01), { sizes: [0.8, 1.35, 0.8, 1.8], tilt: 0.007, depth: 0.14 }, { tint: look.tint, moss: look.moss, relief: 0.3, grid: 0.6, jointDark: 0.045 }, rng, slab => {
      // 墓地：碰到的石板都拿掉，換成土
      const plot = plots.find(({ area: r }) => slab[1] > r[0] && slab[0] < r[1] && slab[3] > r[2] && slab[2] < r[3])
      if (plot) plot.slabs.push(slab)
      return !!plot
    })
    plots.forEach(({ slabs, graves }) => {
      const soil = soilGeometry(slabs, graves, rng.fork())
      soil.geometries.forEach(g => addReady('dirt', g))
      hulls.push(...soil.hulls)
      slabs.forEach(([x0, x1, z0, z1]) => colliders.push({ type: 'slope', x: (x0 + x1) / 2, z: (z0 + z1) / 2, dx: 1, dz: 0, half: (x1 - x0) / 2, side: (z1 - z0) / 2, y0: SOIL_HEIGHT, y1: SOIL_HEIGHT })) // 走上去稍微高一點
    })
  }

  /** 房間裡面要鋪石頭的範圍；出口圖塊只有前半塊與樓梯的通道 */
  _roomAreas(room, exit) {
    if (!exit) return [[-room, room, -room, room]]
    return [exit.area(-room, room, -room, 0.2), exit.area(-STAIRS.half - 0.1, STAIRS.half + 0.1, 0, room)]
  }

  /** 天花板：凹凸比牆明顯，有的石塊垂下來快掉了，有的已經掉了一半（往上陷） */
  _buildCeiling({ add, rng, ceiling, heaps, torches, vines, exit }) {
    const { half, wall, joint, height } = this
    const room = half - wall + joint
    const base = 0.22 // 石縫多深
    add('joint', new THREE.PlaneGeometry(half * 2, half * 2).rotateX(Math.PI / 2).translate(0, height + base, 0))
    const look = this._flatLook(rng, 6, 3)
    heaps.forEach(({ x, z, r }) => look.dark.push({ x, z, r: r * 1.5, amount: 0.8 })) // 碎石堆正上方：崩掉的地方
    const out = (x, z) => {
      if (heaps.some(h => Math.hypot(h.x - x, h.z - z) < h.r * 0.8)) return rng.range(-0.16, -0.08)
      return rng.chance(0.15) ? rng.range(-0.14, -0.05) : rng.chance(0.15) ? rng.range(0.28, 0.42) : rng.range(0, 0.26)
    }
    const slabs = this._layStones(ceiling, true, this._roomAreas(room, exit), out, { sizes: [0.7, 1.3, 0.8, 1.8], tilt: 0.05, depth: 0.7 }, { tint: look.tint, moss: look.moss, relief: 1.5, grid: 0.55, jointDark: 0.085 }, rng)
    this._buildCeilingVines(slabs, torches, vines, rng.fork())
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
    const { door, extra, rows, voids, holes, lintel } = opening ?? { door: 0, extra: 0, rows: splitRange(-0.06, height, 0.5, 0.95, rng), voids: [], holes: [], lintel: Infinity }

    const bottom = -0.15 // 牆體上下多一點，接到地板、天花板石縫後面
    const top = height + 0.3

    // 1. 石塊後面的牆體（避開洞口、破洞，邊緣再往內縮，藏在石頭裡）、碰撞（含凸出的石塊；洞口兩側算到洞口邊）
    const core = (u0, u1, y0, y1) => add('mortar', new THREE.BoxGeometry(u1 - u0, y1 - y0, wall - joint), f.matrix((u0 + u1) / 2, (wall - joint) / 2, (y0 + y1) / 2))
    const cuts = voids.map(v => ({ u0: v.u0 - 0.42, u1: v.u1 + 0.42, y0: v.y0 - 0.17, y1: v.y1 + 0.17 }))
    const levels = [...new Set([bottom, top, ...cuts.flatMap(c => [c.y0, c.y1])])].filter(y => y >= bottom && y <= top).sort((a, b) => a - b)
    levels.slice(1).forEach((y1, k) => {
      const y0 = levels[k]
      solidSpans(...fit(-span, span), cuts.filter(c => c.y0 < y1 - 1e-4 && c.y1 > y0 + 1e-4)).forEach(([u0, u1]) => core(u0, u1, y0, y1))
    })
    if (isOpen) colliders.push(f.rect(-span, door - holeHalf - extra, 0, wall + protrude), f.rect(door + holeHalf + extra, span, 0, wall + protrude))
    else colliders.push(f.rect(...fit(-span, span), 0, wall + protrude))

    // 2. 石塊：缺口（洞口、破洞）旁邊的貫穿牆厚，其他的只有正面
    const plants = this._planVines(isOpen, torchUs, inner, door, extra, lintel, holes, rng).filter(p => !range || (p.u > range[0] + 0.4 && p.u < range[1] - 0.4))
    const look = this._wallLook(f, torchUs, plants, inner, rng)
    const faces = [] // 每塊石頭的正面位置：{ u0, u1, y0, y1, v }，藤蔓貼著它長
    const isEdge = (gaps, u) => gaps.some(v => Math.abs(v.u0 - u) < 1e-4 || Math.abs(v.u1 - u) < 1e-4)
    rows.forEach(([y0, y1]) => {
      const gaps = voids.filter(v => Math.abs(v.y0 - y0) < 0.01)
      solidSpans(...fit(-end, end), gaps).forEach(([a, b]) => {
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
   * state = 'lit'、'dead'（熄滅）、'empty'（只有火把台）；預設有火 : 沒火 = 2 : 1
   */
  _buildTorch(f, u, { addProp, rng, torches }, state = rng.chance(2 / 3) ? 'lit' : 'dead', y = this.torchHeight) {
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

  /** 擺設：大石頭、墓碑、雕像（有碰撞、避開淨空區），地上的碎石（沒碰撞） */
  _buildProps(ctx) {
    const { addProp, rng, cell, colliders, placed, torches } = ctx
    const inner = this.half - this.wall - this.protrude // 牆面（含凸出）離中心多遠
    const lanes = DIRS.filter(d => cell.mask & d.bit).map(d => ({ ...d, door: cell.openings[d.key].door }))
    const paths = this._paths(cell, inner)
    const isInRoom = (x, z, r = 0) => !ctx.exit || ctx.exit.depth(x, z) < -this.protrude - r // 出口圖塊的後半是牆
    const isFree = (x, z, r, isTall = false) => {
      if (!isInRoom(x, z, r) || Math.abs(x) > inner - r || Math.abs(z) > inner - r) return false
      if (Math.hypot(x, z) < this.center + r) return false
      if (paths.some(([a, b]) => distanceToSegment(x, z, a, b) < this.lane + r)) return false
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

    // 1. 特殊雕像（任務）：位置在 _planShrine 決定好了
    if (ctx.shrine) {
      const { dir, u, torches: beside } = ctx.shrine
      const statue = this.props.get(`statue_${cell.shrine}`, 0, own => statueParts(cell.shrine, own))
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
      ctx.features.push({ kind: cell.shrine, position: statue.focus.clone().applyMatrix4(matrix), matrix, torches: beside })
    }

    // 一般的雕像（先放，比較挑位置）：靠牆、面向室內；大圖塊可能有 2 座
    const statues = cell.shrine ? 0 : (rng.chance(0.55) ? 1 : 0) + (area > 2 && rng.chance(0.5) ? 1 : 0)
    for (let k = 0; k < statues; k++) {
      const kind = rng.chance(0.5) ? 'knight' : 'monk'
      const statue = this.props.pick(`statue_${kind}`, 3, rng, (own, variant) => statueParts(kind, own, variant))
      tryPlace(40, () => {
        const p = nearWall(STATUE_RADIUS, 0.2)
        if (isByHole(p, 0.5)) return false
        return place(statue, p.x, p.z, yawOf(p.dir))
      })
    }

    // 2. 墓地：一組 2 ~ 4 個墓碑排成一排，插在一整片土裡（soil.js），面向室內；放不下就少幾個
    for (let g = Math.max(times(0.55), cell.hasLife ? 1 : 0); g > 0; g--) {
      let count = rng.int(2, 4)
      tryPlace(cell.hasLife ? 600 : 120, () => {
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
        if (cell.hasLife && !ctx.features.length) {
          // 有生命氣息的土：其中一座墳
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
        ctx.plots.push({ area: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], slabs: [], graves })
        return true
      })
    }

    // 骷髏：倒在角落，背靠著牆角
    const corners = rng.shuffle([[1, 1], [1, -1], [-1, 1], [-1, -1]])
    const skeletons = (rng.chance(0.5) || cell.needsSkeleton ? 1 : 0) + (area > 2 && rng.chance(0.5) ? 1 : 0)
    const isEmpty = ([sx, sz]) => isInRoom(sx * inner, sz * inner) && placed.every(p => Math.hypot(p.x - sx * (inner - 0.5), p.z - sz * (inner - 0.5)) > p.r + 0.6) // 雕像先放了
    corners.filter(isEmpty).slice(0, skeletons).forEach(([sx, sz]) => {
      const yaw = Math.atan2(-sx, -sz) + rng.range(-0.25, 0.25) // 面向室內
      const back = new THREE.Vector3(sx * (inner - 0.19), 0, sz * (inner - 0.19))
      const skeleton = this.props.pick('skeleton', 8, rng, own => {
        const { parts, ...rest } = skeletonParts(own)
        return { parts: parts.map(g => ['bone', g]), ...rest }
      })
      const { radius, center } = skeleton
      addProp(skeleton, makeMatrix(back, { y: yaw }))
      keep(back.x + Math.sin(yaw) * center, back.z + Math.cos(yaw) * center, radius, null, 0.45)
      // 旁邊可以放藥水的地方
      const turn = yaw + rng.sign() * 0.75
      const spot = new THREE.Vector3(back.x + Math.sin(yaw) * center + Math.sin(turn) * (radius + 0.22), 0.02, back.z + Math.cos(yaw) * center + Math.cos(turn) * (radius + 0.22))
      placed.push({ x: spot.x, z: spot.z, r: 0.15 })
      ctx.spots.push({ kind: 'skeleton', position: spot })
    })

    // 3. 火盆、營火：牆上的火把照不到房間中間，在四個象限的中間放（大圖塊 1 ~ 3 個；16 m 圖塊約三分之一有一個）
    const fires = area > 4.5 ? 3 : area > 3 ? 2 : area > 2 ? 1 : rng.chance(0.35) ? 1 : 0
    for (let k = 0; k < fires; k++) {
      const isCampfire = rng.chance(0.5)
      const fire = isCampfire ? this.props.pick('campfire', 3, rng, campfireParts) : this.props.pick('brazier', 2, rng, brazierParts)
      tryPlace(60, () => {
        const x = rng.sign() * inner * rng.range(0.35, 0.62)
        const z = rng.sign() * inner * rng.range(0.35, 0.62)
        const yaw = rng.range(0, Math.PI * 2)
        if (!place({ ...fire, circles: [{ x: 0, z: 0, r: fire.radius, top: fire.top }] }, x, z, yaw)) return false
        torches.push({ position: fire.flame.clone().applyMatrix4(makeMatrix(new THREE.Vector3(x, 0, z), { y: yaw })), normal: new THREE.Vector3(0, 1, 0), size: 1.9, power: 1.6, name: isCampfire ? '篝火' : '火盆' })
        return true
      })
    }

    // 4. 破木頭擺設（furniture.js）
    for (let k = times(0.8); k > 0; k--) {
      tryPlace(25, () => {
        const isWall = rng.chance(0.7)
        const p = isWall ? nearWall(0.6, 0.5) : anywhere(1.3)
        const yaw = isWall ? yawOf(p.dir) + rng.range(-0.3, 0.3) + (rng.chance(0.5) ? Math.PI : 0) : rng.range(0, Math.PI * 2)
        return place(this.props.pick('table', 12, rng, (own, k) => tableParts(['collapsed', 'toppled', 'whole', 'broken'][k % 4], own)), p.x, p.z, yaw)
      })
    }
    for (let k = times(0.9); k > 0; k--) {
      tryPlace(20, () => {
        const p = rng.chance(0.7) ? nearWall(0.7, 0.8) : anywhere(0.7)
        return place(this.props.pick('plankPile', 6, rng, plankPileParts), p.x, p.z, rng.range(0, Math.PI * 2))
      })
    }
    for (let k = times(0.7); k > 0; k--) {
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
    for (let k = times(0.8); k > 0; k--) {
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

    // 5. 崩塌的碎石堆：靠牆或在角落，大小石頭堆成一堆，夾著幾片掉下來的天花板石板
    const heaps = Math.round(rng.range(0.6, 2.2) * area * 0.7)
    for (let h = 0; h < heaps; h++) {
      tryPlace(30, () => {
        const R = rng.range(0.9, 1.5)
        const p = nearWall(R * 0.8, 0.3)
        if (!isFree(p.x, p.z, R)) return false
        const rocks = rng.int(10, 16)
        for (let k = 0; k < rocks; k++) {
          const d = Math.sqrt(rng.next()) * R
          const a = rng.range(0, Math.PI * 2)
          const r = rng.range(0.13, 0.46) * (1.1 - (d / R) * 0.6)
          const pos = new THREE.Vector3(p.x + Math.cos(a) * d, (1 - d / R) * 0.42 + r * 0.25, p.z + Math.sin(a) * d)
          addProp(this.props.pick('rock', 14, rng, own => rockParts(own, 4)), makeMatrix(pos, { y: rng.range(0, Math.PI * 2), x: rng.range(-0.3, 0.3) }, r), rng.range(0.85, 1.1))
        }
        for (let k = rng.int(3, 6); k > 0; k--) {
          const d = rng.range(0.1, R * 0.85)
          const a = rng.range(0, Math.PI * 2)
          const pos = new THREE.Vector3(p.x + Math.cos(a) * d, 0.1 + (1 - d / R) * 0.4, p.z + Math.sin(a) * d)
          const isSlab = k < 3
          addProp(this.props.pick(isSlab ? 'slab' : 'block', 6, rng, own => blockParts(own, isSlab)), makeMatrix(pos, { y: rng.range(0, Math.PI * 2), x: rng.range(-0.45, 0.45), z: rng.range(-0.45, 0.45) }))
        }
        for (let k = 0; k < 3; k++) gravel(p.x + rng.range(-R, R), p.z + rng.range(-R, R), 1.3)
        keep(p.x, p.z, R * 0.8, { r: R, y: 0, h: 0.6 })
        ctx.heaps.push({ x: p.x, z: p.z, r: R })
        return true
      })
    }

    // 6. 大石頭：多半靠牆
    const boulders = Math.round(rng.int(2, 4) * area)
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
    const count = Math.round(rng.int(80, 120) * area)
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
