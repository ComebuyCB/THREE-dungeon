import * as THREE from 'three'

// Recast（WASM）第一次生成時才載入、初始化一次；載入失敗不影響遊戲（史萊姆改用 dungeon.soundPath 的洞口走）
let recastReady = null
const loadRecast = async () => {
  const [core, generators] = await Promise.all([import('@recast-navigation/core'), import('@recast-navigation/generators')])
  await core.init()
  return { ...core, ...generators }
}
/** 先下載、初始化（按下開始時在背景做）；失敗 = null，下次再試 */
export const prepareRecast = () => (recastReady ??= loadRecast()).catch(err => {
  console.warn('[Navigation] Recast 載入失敗', err)
  recastReady = null
  return null
})

const TALL = 2.5 // 擋路的東西（牆、太高的擺設）做成多高的柱子（公尺；比 halfExtents.y 高，上面那一面不會被當成地板）

/**
 * DungeonNavigation：地下城的導航網格（Recast / Detour，recast-navigation-js；參考 THREE-SF6 的 engine/world/navigation.js）
 * - 不用畫面上的石頭模型（面太多），用碰撞資料拼出簡單的形狀：每塊圖塊的地板 = 一片方形，牆、擺設 = 方柱、八角柱，斜坡 = 坡面
 *   矮的石頭、土丘（頂端不到 agent.climb）不算障礙，跟走路一樣爬過去
 * - findPath(from, to)：最短路徑的轉折點（含起點），到不了時走到最接近的地方（isComplete = false）
 * - 圖塊之間沒有任何特別的處理：同一間房間沒有牆的交界就是一片連在一起的地板
 */
export class DungeonNavigation {
  constructor(options) {
    const def = {
      // 走的那隻（史萊姆）：radius 半徑、height 高度、climb 能直接爬上去的高度差、slope 能走的最大坡度（度）
      agent: { radius: 0.4, height: 0.7, climb: 0.4, slope: 45 },
      voxel: { cs: 0.2, ch: 0.1, tileSize: 64 }, // 體素大小（公尺）：cs 水平、ch 垂直；tileSize = 每塊幾個體素
      halfExtents: { x: 1.5, y: 0.8, z: 1.5 }, // 起點 / 終點找最近的可走位置時，各方向找多遠（公尺）
      completeGap: 0.6, // 路徑終點離目標水平差多少以內算「到得了」（公尺）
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
    this.navMesh = null
    this.query = null
  }

  // public

  /** 有沒有可以用的導航網格 */
  get isReady() {
    return !!this.query
  }

  /** 依地下城（dungeonBuilder.js）的碰撞生成導航網格，一次做完；舊的丟掉 */
  async build(dungeon) {
    const recast = await prepareRecast()
    if (recast) for (const _ of this.steps(dungeon, recast));
  }

  /**
   * 同 build，但一格一格做（12.8 m 一格，每格約 2 ms），每格停一下（yield），可以分好幾個畫面做；全部做完 isReady 才是 true
   * 跟 recast-navigation 的 generateTiledNavMesh 做的事一樣
   */
  *steps(dungeon, recast) {
    this.clear()
    const { positions, indices } = this._collectGeometry(dungeon)
    const { radius, height, climb, slope } = this.agent
    const { cs, ch, tileSize } = this.voxel
    const t0 = performance.now()
    const config = {
      ...recast.tiledNavMeshGeneratorConfigDefaults,
      cs,
      ch,
      tileSize,
      walkableSlopeAngle: slope,
      // 下面三個是體素數（不是公尺）
      walkableHeight: Math.ceil(height / ch),
      walkableClimb: Math.floor(climb / ch),
      walkableRadius: Math.ceil(radius / cs),
      maxEdgeLen: 40,
      maxSimplificationError: 1.3,
      minRegionArea: 8,
      mergeRegionArea: 20,
      maxVertsPerPoly: 6,
      detailSampleDist: 2,
      detailSampleMaxError: 0.2,
    }
    const { bbMin, bbMax } = recast.getBoundingBox(positions, indices)
    const { config: rc, tileWidth, tileHeight, tcs, orig, maxTiles, maxPolysPerTile } = recast.buildTiledNavMeshRcConfig({ recastConfig: config, navMeshBounds: [bbMin, bbMax] })
    const navMesh = new recast.NavMesh()
    const vertices = new recast.VerticesArray()
    const triangles = new recast.TrianglesArray()
    const chunks = new recast.RecastChunkyTriMesh()
    const context = new recast.RecastBuildContext()
    try {
      vertices.copy(positions)
      triangles.copy(indices)
      const isOk = navMesh.initTiled(recast.NavMeshParams.create({ orig, tileWidth: tcs, tileHeight: tcs, maxTiles, maxPolys: maxPolysPerTile })) && chunks.init(vertices, triangles, indices.length / 3, config.chunkyTriMeshTrisPerChunk)
      if (!isOk) {
        console.warn('[Navigation] 導航網格生成失敗')
        return
      }
      yield
      for (let y = 0; y < tileHeight; y++) {
        for (let x = 0; x < tileWidth; x++) {
          const tile = { x, y, bmin: [bbMin[0] + x * tcs, bbMin[1], bbMin[2] + y * tcs], bmax: [bbMin[0] + (x + 1) * tcs, bbMax[1], bbMin[2] + (y + 1) * tcs] }
          const { success, data } = recast.generateTileNavMeshData(vertices, triangles, rc, chunks, tile, { buildBvTree: config.buildBvTree }, false, context)
          if (success && data) {
            const { status } = navMesh.addTile(data, recast.Detour.DT_TILE_FREE_DATA, 0)
            if (recast.statusFailed(status)) data.destroy()
          }
          yield
        }
      }
      this.navMesh = navMesh
      this.query = new recast.NavMeshQuery(navMesh)
    } finally {
      ;[vertices, triangles, chunks, context].forEach(item => item.destroy())
      if (this.navMesh !== navMesh) navMesh.destroy() // 失敗、途中換了地下城
    }
    console.info(`[Navigation] 導航網格生成完成：${indices.length / 3} 個三角形，${Math.round(performance.now() - t0)} ms（含等待畫面）`)
  }

  /** 丟掉目前的導航網格（換地下城時） */
  clear() {
    this.query?.destroy()
    this.navMesh?.destroy()
    this.query = null
    this.navMesh = null
  }

  /**
   * 最短路徑
   * @param {THREE.Vector3} from 起點（腳底）
   * @param {THREE.Vector3} to 目標
   * @returns {{ points: THREE.Vector3[], isComplete: boolean } | null} points 含起點；找不到可走的位置 = null
   */
  findPath(from, to) {
    if (!this.query) return null
    const res = this.query.computePath(from, to, { halfExtents: this.halfExtents })
    if (!res.success || !res.path.length) return null
    const points = res.path.map(p => new THREE.Vector3(p.x, p.y, p.z))
    const end = points[points.length - 1]
    return { points, isComplete: Math.hypot(end.x - to.x, end.z - to.z) <= this.completeGap }
  }

  // internal

  /** 碰撞資料 → 三角形（世界座標）：地板、方柱、八角柱、坡面 */
  _collectGeometry(dungeon) {
    const positions = []
    const indices = []
    const { climb } = this.agent
    const half = dungeon.layout.tileSize / 2
    const vertex = (x, y, z) => positions.push(x, y, z) / 3 - 1
    const quad = (a, b, c, d) => indices.push(a, b, c, a, c, d) // 逆時針（從正面看）
    // 一根柱子：底面的頂點（跟地板同一個繞的方向）往上拉到 tops（每個點的高度，坡面用）
    // isWalkable = 頂面能走（坡面）；不能走的（牆、擺設）頂面朝下，Recast 只當成實心、不會變成一塊走不到的小島
    const prism = (ring, tops, isWalkable = false) => {
      const low = ring.map(([x, z]) => vertex(x, 0, z))
      const high = ring.map(([x, z], k) => vertex(x, tops[k], z))
      for (let k = 1; k + 1 < ring.length; k++) indices.push(...(isWalkable ? [high[0], high[k], high[k + 1]] : [high[0], high[k + 1], high[k]]))
      ring.forEach((_, k) => {
        const n = (k + 1) % ring.length
        quad(low[k], low[n], high[n], high[k])
      })
    }
    dungeon.tiles.forEach(({ cell, colliders }) => {
      if (cell.isVoid) return
      // 地板：整塊（牆是方柱，會把牆裡面擋掉）
      const [x0, x1, z0, z1] = [cell.x - half, cell.x + half, cell.z - half, cell.z + half]
      quad(vertex(x0, 0, z0), vertex(x0, 0, z1), vertex(x1, 0, z1), vertex(x1, 0, z0))
      colliders.forEach(c => {
        if (c.type === 'box') {
          prism([[c.minX, c.minZ], [c.minX, c.maxZ], [c.maxX, c.maxZ], [c.maxX, c.minZ]], [TALL, TALL, TALL, TALL])
          return
        }
        if (c.type === 'circle') {
          const top = c.dome ? c.dome.y + c.dome.h : c.top || TALL
          if (top <= climb) return // 矮的：爬過去
          const r = Math.max(c.r, (c.dome?.r ?? 0) * 0.8)
          const ring = Array.from({ length: 8 }, (_, k) => [c.x + Math.cos((-k * Math.PI) / 4) * r, c.z + Math.sin((-k * Math.PI) / 4) * r])
          prism(ring, ring.map(() => Math.max(top, TALL)))
          return
        }
        if (c.type === 'rect') {
          const top = c.top || TALL
          if (top <= climb) return
          const { x, z, hw, hd, ax, az } = c
          const at = (u, v) => [x + ax * u - az * v, z + az * u + ax * v]
          prism([at(-hw, -hd), at(-hw, hd), at(hw, hd), at(hw, -hd)], [0, 0, 0, 0].map(() => Math.max(top, TALL)))
          return
        }
        if (c.type === 'slope') {
          // 坡面：沿著 (dx, dz) 從 y0 升到 y1，兩側往下到地板
          const { x, z, dx, dz, half: h, side, y0, y1 } = c
          const at = (a, s) => [x + dx * a - dz * s, z + dz * a + dx * s]
          prism([at(-h, -side), at(-h, side), at(h, side), at(h, -side)], [y0, y0, y1, y1].map(y => Math.max(y, 0.01)), true)
        }
      })
    })
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
  }
}
