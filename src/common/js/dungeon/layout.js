import { createRandom } from './random.js'

/** 房間的高度（公尺）：天花板、洞口（洞口上緣高低不平，這是最低的地方）；圖塊、髒污、火把透光共用 */
export const ROOM_HEIGHT = 5.7
export const DOOR_HEIGHT = 3.8

/**
 * 四個方向（見 SPEC.md「單位與座標」）：北 = +z、東 = -x
 * bit = 開口遮罩的位元；x / z = 往外的世界方向；di / dj = 格子座標的鄰居（i 往東、j 往北）
 */
export const DIRS = [
  { key: 'N', bit: 1, x: 0, z: 1, di: 0, dj: 1 },
  { key: 'E', bit: 2, x: -1, z: 0, di: 1, dj: 0 },
  { key: 'S', bit: 4, x: 0, z: -1, di: 0, dj: -1 },
  { key: 'W', bit: 8, x: 1, z: 0, di: -1, dj: 0 },
]

/** 4 種圖塊不轉向時的開口遮罩 */
export const TILE_TYPES = {
  X: 1 | 2 | 4 | 8, // 十字：4 個開口
  T: 1 | 2 | 8, // T：北、東、西（南邊封住）
  I: 1 | 4, // 直通：北、南
  L: 1 | 2, // 轉角：北、東
}

// 繞 +y 轉 +90°（rotation.y += π/2）時開口的方向：N → W → S → E → N
const ROTATE_ORDER = [1, 8, 4, 2]

/** 開口遮罩轉 steps 次 90° */
export function rotateMask(mask, steps) {
  let out = 0
  ROTATE_ORDER.forEach((bit, k) => {
    if (mask & bit) out |= ROTATE_ORDER[(k + steps) % 4]
  })
  return out
}

/** 開口遮罩 → { type, rotation }（4 種圖塊之一 + 轉幾次 90°）；開口不到 2 個（死路、出口）= null */
export function classifyMask(mask) {
  for (const [type, base] of Object.entries(TILE_TYPES)) {
    for (let rotation = 0; rotation < 4; rotation++) {
      if (rotateMask(base, rotation) === mask) return { type, rotation }
    }
  }
  return null
}

/** 開口數 */
export function countOpenings(mask) {
  return DIRS.filter(d => mask & d.bit).length
}

/**
 * 產生地下城的拼接（見 SPEC.md「生成規則」）：外圍封住、相鄰的邊一致、每塊 1 ~ 4 個開口、全部連通
 * 死路（只有 1 個開口，不算出口）最多 deadEnds 處
 * 出發點（start）在最下面一排（4 × 4 以上隨機一塊，更小的在中間）：背後（南邊）一定是地圖的外圈
 * 4 × 4 以上另外有一塊出口（exit，只有 1 個開口），離出發點遠一點；正中央一塊大廳（center，四面都打開），出口不會在它旁邊
 * 5 × 5 以上有 voids 塊空地（isVoid：不生成、進不去，四周的鄰居在那一邊是牆），剩下的圖塊一定全部連通
 * @returns {{ size, tileSize, seed, start: object, exit: object | null, center: object | null, cells: { i, j, n, mask, type, rotation, x, z, isStart, isCenter, isVoid }[] }}
 *   cells 依編號排列（n = j × size + i + 1）；x / z = 圖塊中心的世界座標
 */
export function generateLayout({ size = 5, tileSize = 24, seed = 1, loopChance = 0.25, voids = 2, deadEnds = 1 } = {}) {
  const rng = createRandom(seed)
  const index = (i, j) => j * size + i

  // 1. 內部的邊：往東（a 的東邊 = b 的西邊）、往北（a 的北邊 = b 的南邊）
  const edges = []
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      if (i + 1 < size) edges.push({ a: index(i, j), b: index(i + 1, j), bitA: 2, bitB: 8, isOpen: false })
      if (j + 1 < size) edges.push({ a: index(i, j), b: index(i, j + 1), bitA: 1, bitB: 4, isOpen: false })
    }
  }
  rng.shuffle(edges)

  // 中央大廳：正中間那塊（偶數邊長取偏西南的那塊）
  const mid = Math.floor((size - 1) / 2)
  const center = size >= 4 ? index(mid, mid) : -1
  const start = index(size >= 4 ? rng.int(0, size - 1) : mid, 0)
  const startI = start % size
  // 出口：只開一條邊。不能在角落旁邊（角落會只剩 1 個開口），也不能是中央大廳或它的鄰居；在離出發點遠的那幾塊裡挑
  // 出口的樓梯一路往上、比別的圖塊高，不會被擋住，所以不一定在最外圈
  const isCorner = (i, j) => (i === 0 || i === size - 1) && (j === 0 || j === size - 1)
  const far = ([i, j]) => Math.abs(i - startI) + j
  const allowed = Array.from({ length: size * size }, (_, k) => [k % size, Math.floor(k / size)])
    .filter(([i, j]) => !DIRS.some(d => isCorner(i + d.di, j + d.dj)) && Math.abs(i - mid) + Math.abs(j - mid) > 1 && index(i, j) !== start)
  const places = allowed.filter(p => far(p) >= 2) // 離出發點至少 2 格（不用挑最遠的那幾塊）
  const exit = size >= 4 && places.length ? index(...rng.pick(places)) : -1

  // 空地：不能是出發點、中央大廳（和它四周，大廳四面都要打開）、出口；剩下的要全部連得起來，出口也要有鄰居可以接
  const empty = new Set()
  const keep = new Set([start, center, exit, ...DIRS.map(d => index(mid + d.di, mid + d.dj))].filter(k => k >= 0))
  const neighbors = k => DIRS.map(d => [(k % size) + d.di, Math.floor(k / size) + d.dj]).filter(([i, j]) => i >= 0 && j >= 0 && i < size && j < size).map(([i, j]) => index(i, j))
  // 出口只有 1 個開口（死路），不能當通道：不經過出口也要全部連得起來，出口旁邊至少要有一塊不是空地
  const isConnected = () => {
    const seen = new Set([start])
    const queue = [start]
    while (queue.length) neighbors(queue.pop()).forEach(k => !empty.has(k) && k !== exit && !seen.has(k) && (seen.add(k), queue.push(k)))
    const hasExitDoor = exit < 0 || neighbors(exit).some(k => !empty.has(k))
    // 只能接到 1 塊（其他都是外圈、空地、出口）的圖塊一定是死路：不能超過 deadEnds 處
    const forced = seen.size ? [...seen].filter(k => neighbors(k).filter(o => !empty.has(o) && o !== exit).length < 2).length : 0
    return hasExitDoor && forced <= deadEnds && seen.size === size * size - empty.size - (exit >= 0 ? 1 : 0)
  }
  const candidates = rng.shuffle(Array.from({ length: size * size }, (_, k) => k).filter(k => !keep.has(k)))
  for (const k of candidates) {
    if (size < 5 || empty.size >= voids) break
    empty.add(k)
    if (!isConnected()) empty.delete(k)
  }
  const isVoidEdge = edge => empty.has(edge.a) || empty.has(edge.b)
  edges.splice(0, edges.length, ...edges.filter(edge => !isVoidEdge(edge)))
  const isExitEdge = edge => edge.a === exit || edge.b === exit

  // 2. 隨機生成樹：保證全部連通（中央大廳的四條邊先接上）
  const parent = Array.from({ length: size * size }, (_, k) => k)
  const find = k => (parent[k] === k ? k : (parent[k] = find(parent[k])))
  const isCenterEdge = edge => edge.a === center || edge.b === center
  ;[...edges.filter(isCenterEdge), ...edges.filter(edge => !isCenterEdge(edge))].filter(edge => !isExitEdge(edge)).forEach(edge => {
    const ra = find(edge.a)
    const rb = find(edge.b)
    if (ra === rb) return
    parent[ra] = rb
    edge.isOpen = true
  })

  // 3. 其他的邊有機率打開：形成環路
  edges.forEach(edge => {
    if (!edge.isOpen && !isExitEdge(edge) && rng.chance(loopChance)) edge.isOpen = true
  })
  if (exit >= 0) edges.find(isExitEdge).isOpen = true // 已經打亂過，第一條就是隨機的

  // 4. 死路（只有 1 個開口，不算出口）最多 deadEnds 處：多的再打開一條通往鄰居的邊（優先接到另一個死路）
  const masks = new Array(size * size).fill(0)
  const openEdge = edge => {
    edge.isOpen = true
    masks[edge.a] |= edge.bitA
    masks[edge.b] |= edge.bitB
  }
  edges.filter(edge => edge.isOpen).forEach(openEdge)
  const isDead = k => k !== exit && !empty.has(k) && countOpenings(masks[k]) < 2
  const stuck = new Set() // 打不開別的邊（旁邊都是外圈、空地、出口）
  for (let dead = rng.shuffle(masks.map((_, k) => k).filter(isDead)); dead.length > deadEnds; dead = dead.filter(isDead)) {
    const k = dead.find(k => !stuck.has(k)) // 打不開的死路也算在數量裡
    if (k === undefined) break
    const closed = edges.filter(edge => !edge.isOpen && !isExitEdge(edge) && (edge.a === k || edge.b === k))
    const other = edge => (edge.a === k ? edge.b : edge.a)
    const needy = closed.filter(edge => isDead(other(edge)))
    if (!closed.length) stuck.add(k)
    else openEdge(rng.pick(needy.length ? needy : closed))
  }

  // 5. 每塊的種類、轉向、世界座標
  const cells = masks.map((mask, k) => {
    const i = k % size
    const j = Math.floor(k / size)
    return { i, j, n: k + 1, mask, ...classifyMask(mask), x: -i * tileSize, z: j * tileSize }
  })
  cells.forEach((cell, k) => Object.assign(cell, { isStart: k === start, isCenter: k === center, isVoid: empty.has(k) }))
  return { size, tileSize, seed, start: cells[start], exit: cells[exit] ?? null, center: cells[center] ?? null, cells }
}

/**
 * 教學的固定地圖：2 × 2 四塊，逆時針走到出口：起點（西南）→ 北 → 東北（對角）→ 出口（起點的東邊，門朝北接對角那一塊，樓梯往南出去）
 *   (0, 0) 起點：北；(0, 1)：南、東；(1, 1)：西、南（接出口）；(1, 0) 出口：北（起點跟出口之間是牆）
 * 任務的東西固定放（questPlan.js 的 planTutorial）；isTutorial = true
 */
export function generateTutorialLayout({ tileSize = 24, seed = 1 } = {}) {
  const size = 2
  const masks = [1, 1, 4 | 2, 4 | 8] // 依編號：(0, 0)、(1, 0)、(0, 1)、(1, 1)
  const cells = masks.map((mask, k) => {
    const i = k % size
    const j = Math.floor(k / size)
    return { i, j, n: k + 1, mask, ...classifyMask(mask), x: -i * tileSize, z: j * tileSize, isStart: k === 0, isCenter: false, isVoid: false }
  })
  return { size, tileSize, seed, start: cells[0], exit: cells[1], center: null, cells, isTutorial: true }
}
