import { createRandom, mixSeed } from './random.js'

/** 房間的高度（公尺）：天花板、洞口（洞口上緣高低不平，這是最低的地方）；圖塊、髒污、火把透光共用 */
export const ROOM_HEIGHT = 5.7
export const DOOR_HEIGHT = 3.8
/** 隔牆一面的厚度 = 一般的牆 × 這個比例（1 = 跟一般的牆一樣厚；0.5 = 一半） */
export const PARTITION_WALL = 1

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

/**
 * 房間：一塊塊圖塊（10 m）拼成的長方形，同一間的圖塊之間整面牆都沒有（cell.gone，隔牆除外），地板、天花板、牆的石塊連在一起（tileBuilder.js）
 * 大小（寬 × 長，可以轉向；沒有規定的都是 2 × 2）：中央大廳 4 × 4、起點 3 × 2、出口房 3 × 2 + 樓梯 1 × 2、
 *   圖書館 3 × 3、墓碑房 2 × 3 / 2 × 4、寶藏房 2 × 3、雕像房 / 石堆房 / 木頭房 2 × 2、普通房 2 × 2（1 ~ 3 間）
 * 房間可以貼在一起（有一定的機率隔一格），沒有用到的格子當走廊（1 × 1）；一段走廊最多 CORRIDOR_MAX 格連在一起
 */
export const GRAVE_SIZES = [[2, 3], [2, 4]] // 墓碑房的大小
const PLAIN_ROOMS = [1, 3] // 普通房（沒有主題，2 × 2）幾間
const DEAD_END_KEEP = 0.1 // 死路的走廊留下來的機率（留下來的也少最後一格；其他的拿掉變空地）
const IRON_FAR = 10 // 雕像房 ↔ 石堆房：至少有兩塊相隔這麼遠（拿劍的雕像、鐵甲騎士；questPlan.js）
const HALL = 4 // 中央大廳一邊幾塊
const CORRIDOR_MAX = 4 // 一段走廊（連在一起的走廊格子）最多幾格：房間之間不會繞很遠的路，死路也不會太長
const ZONE_LONGER = 4 // 「田」字通路（linkZones）開的走廊可以比 CORRIDOR_MAX 多長幾格

/** 這一塊所在房間的全部圖塊（X 點亮整間房間；走廊 = 自己一塊） */
export function roomOf(cell) {
  return cell.room?.cells ?? [cell]
}

export const THEME_NAMES = { library: '圖書館', statues: '雕像房', graveyard: '墓碑房', rubble: '石堆房', wood: '木頭房', treasure: '寶藏房' }
const KIND_NAMES = { hall: '中央大廳', start: '起點房', exit: '出口房', stairs: '出口樓梯', camp: '安全房', corridor: '走廊', room: '普通房' }

/** 這一塊所在房間的名稱（不含大小） */
export function roomTitle(cell) {
  const { room } = cell
  return (room.kind === 'room' && THEME_NAMES[cell.theme]) || KIND_NAMES[room.kind] || '房間'
}

/** 這一塊所在房間的名稱與大小（小地圖下面顯示）：例如「圖書館 3 × 3」、「走廊」 */
export function roomName(cell) {
  const room = cell.room
  if (!room) return '—'
  const name = roomTitle(cell)
  return room.kind === 'corridor' ? name : `${name} ${room.w} × ${room.h}`
}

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
 * 產生地下城的拼接（見 SPEC.md「生成規則」）：外圍封住、相鄰的邊一致、全部連通
 * 1. 中央大廳（正中間 4 × 4）、起點（最下面一排 3 × 2）、出口（最上面一排）先放，再放 6 間特殊房、1 ~ 3 間普通房（有時隔一格、有時貼著）
 * 2. 房間裡面的邊全部打開；其他的格子當走廊。中央大廳四面各一個門，隨機生成樹把全部連起來，再隨機多開幾條（環路）
 *    - 一段走廊最多 CORRIDOR_MAX 格；連不上的走廊拿掉（空地 isVoid：不生成、進不去）
 *    - 不能有「2 × 2 四條邊都開著、又不是同一間房間」的地方（看起來像一間大房間中間多一根柱子）：
 *      兩間貼著的房間，同一邊的門要隔一格；房間同一邊的兩個門通到兩格相鄰的走廊，這兩格走廊之間是牆
 * 出發點（start）= 起點房最下面一排正中間那一塊（背後的南牆是地圖外圈，有一個被堵死的門）
 * entry（起點房背後那道門）：'gate' = 開著的門，走進來之後鐵柵欄關上（entryStairs.js）；'rubble' = 被崩塌的石頭堵死，從倒下的柵欄上站起來
 * hallStyle（中央大廳）：'tree' = 大樹、'pool' = 大水池；只帶給 dungeonBuilder.js，不影響格局
 * 出口（exit）= 樓梯（1 × 2）接著出口房的那一格（往外的長樓梯從這一格蓋到下一格，isStairsPart）
 * hasCamp = 還有下一層：同樣的 1 × 2 改成安全房（kind = 'camp'、isCamp，平的房間，camp.js），其他的格局都一樣
 * 走廊只留連得到的；死路的走廊大部分拿掉（留下來的也少一格），變成空地；中央大廳每一面的門、起點房旁邊都不會是死路；房間不會是死路（至少 2 個門）
 * @returns {{ size, tileSize, seed, start, exit, center, cells, rooms, entry, hallStyle }}
 *   cells 依編號排列（n = j × size + i + 1）：{ i, j, n, mask, type, rotation, x, z, isStart, isCenter, isVoid, isStairsPart, gone, room }；x / z = 圖塊中心的世界座標
 *   room = { id, kind: 'hall' | 'start' | 'exit' | 'stairs' | 'room' | 'corridor', w, h, cells }
 */
export function generateLayout(options = {}) {
  const seed = options.seed ?? 1
  // 放不下、連不起來：換一組亂數再來（最後一次不限制走廊的長度，一定連得起來）
  for (let attempt = 0; attempt < 40; attempt++) {
    const plan = planLayout(options, createRandom(attempt ? mixSeed(seed, 5000 + attempt) : seed), attempt < 39)
    if (plan) return { ...assemble({ size: 12, tileSize: 10, seed, ...options }, addPartitions(plan, createRandom(mixSeed(seed, 7300)))), entry: options.entry ?? 'rubble', hallStyle: options.hallStyle ?? 'tree', hasCamp: !!options.hasCamp }
  }
  return null
}

function planLayout({ size = 12, loopChance = 0.25, gapChance = 0.5 }, rng, isStrict) {
  const index = (i, j) => j * size + i
  const ids = new Array(size * size).fill(-1) // 每格屬於哪一個 unit
  const units = [] // { kind, i0, j0, w, h }
  const fits = (i0, j0, w, h, gap = 0) => {
    if (i0 < 0 || j0 < 0 || i0 + w > size || j0 + h > size) return false
    for (let j = j0 - gap; j < j0 + h + gap; j++) for (let i = i0 - gap; i < i0 + w + gap; i++) if (i >= 0 && j >= 0 && i < size && j < size && ids[index(i, j)] >= 0) return false
    return true
  }
  const put = (kind, i0, j0, w, h) => {
    for (let j = j0; j < j0 + h; j++) for (let i = i0; i < i0 + w; i++) ids[index(i, j)] = units.length
    units.push({ kind, i0, j0, w, h })
    return units.at(-1)
  }
  const shapes = list => list.flatMap(([w, h]) => (w === h ? [[w, h]] : [[w, h], [h, w]]))
  const gap = () => (rng.chance(gapChance) ? 1 : 0) // 房間之間有時隔一格

  // 1. 中央大廳：正中間
  const hs = Math.min(HALL, size - 4)
  const h0 = Math.floor((size - hs) / 2)
  put('hall', h0, h0, hs, hs)

  // 2. 起點：3 × 2（3 那一邊貼著最下面一排）；出發點 = 南牆正中間那一塊（背後是崩塌的入口）
  const starts = rng.shuffle(Array.from({ length: size - 2 }, (_, i) => [i, 0, 3, 2])).filter(r => fits(...r, 1))
  if (!starts.length) return null
  const startRoom = put('start', ...starts[0])
  const startCell = index(startRoom.i0 + 1, 0)

  // 3. 出口：出口房 3 × 2 + 樓梯（或安全房）1 × 2，從出口房北邊正中間那一塊往北，貼著地圖最北邊（起點在最南邊）；東西向的位置隨機
  const exits = []
  DIRS.filter(d => d.key === 'N').forEach(d => {
    const [w, h] = d.dj ? [3, 2] : [2, 3]
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      if (!fits(i, j, w, h)) continue // 可以貼著中央大廳（中間一定是牆，見 usable），不然只放得進左右兩個角落
      const [mi, mj] = d.dj ? [i + 1, d.dj > 0 ? j + 1 : j] : [d.di > 0 ? i + 1 : i, j + 1] // 出口房裡接著樓梯的那一塊
      const [oi, oj, fi, fj] = [mi + d.di, mj + d.dj, mi + d.di * 2, mj + d.dj * 2]
      if (!fits(oi, oj, 1, 1) || !fits(fi, fj, 1, 1) || fj !== size - 1) continue
      exits.push({ room: [i, j, w, h], o: [oi, oj], f: [fi, fj], d })
    }
  })
  if (!exits.length) return null
  const pick = rng.pick(exits)
  put('exit', ...pick.room)
  const { d } = pick
  const [[oi, oj], [fi, fj]] = [pick.o, pick.f]
  put('stairs', Math.min(oi, fi), Math.min(oj, fj), d.di ? 2 : 1, d.dj ? 2 : 1)
  const exit = index(oi, oj) // 樓梯的入口（門口兩側的火把、鐵柵欄）
  const far = index(fi, fj) // 樓梯往上延伸到的那一格
  const stairsCells = new Set([exit, far])

  // 4. 特殊房（大小固定：圖書館 3 × 3、墓碑房 2 × 3 / 2 × 4、寶藏房 2 × 3、其他 2 × 2），再放 1 ~ 3 間普通房（2 × 2）；剩下的格子當走廊、空地
  //    雕像房、石堆房要離得夠遠（拿劍的雕像 ↔ 鐵甲騎士至少 IRON_FAR 格）
  const placeRoom = (sizes, theme = null, test = null) => {
    const space = gap()
    for (const g of space ? [1, 0] : [0]) {
      const spots = []
      shapes(sizes).forEach(([w, h]) => {
        for (let j = 0; j + h <= size; j++) for (let i = 0; i + w <= size; i++) if (fits(i, j, w, h, g) && (!test || test(i, j, w, h))) spots.push([i, j, w, h])
      })
      if (spots.length) return Object.assign(put('room', ...rng.pick(spots)), { theme })
    }
    return null
  }
  const cellsOf = u => Array.from({ length: u.w * u.h }, (_, k) => [u.i0 + (k % u.w), u.j0 + Math.floor(k / u.w)])
  if (!placeRoom([[3, 3]], 'library') || !placeRoom(GRAVE_SIZES, 'graveyard') || !placeRoom([[2, 3]], 'treasure')) return null
  const statues = placeRoom([[2, 2]], 'statues')
  if (!statues) return null
  const isFar = (i, j, w, h) => cellsOf({ i0: i, j0: j, w, h }).some(([a, b]) => cellsOf(statues).some(([c, e]) => Math.abs(a - c) + Math.abs(b - e) >= IRON_FAR))
  if (!placeRoom([[2, 2]], 'rubble', isFar) || !placeRoom([[2, 2]], 'wood')) return null
  const plain = rng.int(PLAIN_ROOMS[0], PLAIN_ROOMS[1])
  for (let k = 0; k < plain; k++) if (!placeRoom([[2, 2]]) && k < PLAIN_ROOMS[0]) return null
  for (let k = 0; k < size * size; k++) if (ids[k] < 0) put('corridor', k % size, Math.floor(k / size), 1, 1)

  // 5. 邊
  const edges = []
  const edgeAt = new Map() // 'a,b'（a < b）→ edge
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const add = (b, bitA, bitB) => {
        const edge = { a: index(i, j), b, bitA, bitB, isOpen: false }
        edges.push(edge)
        edgeAt.set(`${edge.a},${b}`, edge)
      }
      if (i + 1 < size) add(index(i + 1, j), 2, 8)
      if (j + 1 < size) add(index(i, j + 1), 1, 4)
    }
  }
  const between = (a, b) => edgeAt.get(a < b ? `${a},${b}` : `${b},${a}`)
  rng.shuffle(edges)
  const kindOf = k => units[ids[k]].kind
  const isCorridor = k => kindOf(k) === 'corridor'
  const parent = Array.from({ length: size * size }, (_, k) => k)
  const find = k => (parent[k] === k ? k : (parent[k] = find(parent[k])))
  const join = edge => {
    const [ra, rb] = [find(edge.a), find(edge.b)]
    if (ra === rb) return false
    parent[ra] = rb
    return true
  }
  // 走廊：連在一起的走廊（只算走廊之間開著的邊）有幾格
  const lane = Array.from({ length: size * size }, (_, k) => k)
  const laneSize = new Array(size * size).fill(1)
  const findLane = k => (lane[k] === k ? k : (lane[k] = findLane(lane[k])))
  // 2 × 2 的四條邊都開著、又不是同一間房間：不行（像多了一根柱子）
  const isPillar = edge => {
    const [ai, aj, bi, bj] = [edge.a % size, Math.floor(edge.a / size), edge.b % size, Math.floor(edge.b / size)]
    const sides = ai === bi ? [-1, 1].map(s => [index(ai + s, aj), index(bi + s, bj), ai + s]) : [-1, 1].map(s => [index(ai, aj + s), index(bi, bj + s), aj + s])
    return sides.some(([c, e, t]) => {
      if (t < 0 || t >= size) return false
      const others = [between(edge.a, c), between(edge.b, e), between(c, e)]
      return others.every(o => o?.isOpen) && new Set([edge.a, edge.b, c, e].map(k => ids[k])).size > 1
    })
  }
  const canOpen = (edge, longer = 0) => {
    if (isPillar(edge)) return false
    if (!isStrict || !isCorridor(edge.a) || !isCorridor(edge.b)) return true
    const [la, lb] = [findLane(edge.a), findLane(edge.b)]
    return la === lb || laneSize[la] + laneSize[lb] <= CORRIDOR_MAX + longer
  }
  const open = edge => {
    edge.isOpen = true
    if (!isCorridor(edge.a) || !isCorridor(edge.b)) return
    const [la, lb] = [findLane(edge.a), findLane(edge.b)]
    if (la === lb) return
    lane[la] = lb
    laneSize[lb] += laneSize[la]
  }
  const isInside = edge => ids[edge.a] === ids[edge.b]
  edges.filter(edge => isInside(edge) && !stairsCells.has(edge.a)).forEach(edge => {
    // 同一間房間的圖塊之間：一律打開（不能只開成樹，不然會留下中間的牆）
    join(edge)
    open(edge)
  })
  const stairsLink = between(exit, far) // 樓梯的兩格：中間沒有牆
  const stairsEdge = between(exit, index(oi - d.di, oj - d.dj)) // 樓梯 ↔ 出口房
  ;[stairsLink, stairsEdge].forEach(edge => join(edge) && open(edge))
  const isHallToExit = edge => [edge.a, edge.b].map(kindOf).sort().join() === 'exit,hall' // 出口房貼著中央大廳：不能直接走過去
  const usable = edges.filter(edge => !isInside(edge) && !stairsCells.has(edge.a) && !stairsCells.has(edge.b) && !isHallToExit(edge))
  // 中央大廳：四面一定都有門
  const isHall = k => kindOf(k) === 'hall'
  DIRS.forEach(dir => {
    const doors = usable.filter(edge => isHall(edge.a) !== isHall(edge.b) && (isHall(edge.a) ? edge.bitA : edge.bitB) === dir.bit)
    const door = doors.find(canOpen)
    if (door && join(door)) open(door)
  })
  usable.forEach(edge => !edge.isOpen && canOpen(edge) && join(edge) && open(edge))
  // 每一間房間（含起點、出口）都要連到中央大廳
  const hub = find(ids.indexOf(0))
  if (find(exit) !== hub || units.some(u => !['corridor', 'stairs'].includes(u.kind) && find(index(u.i0, u.j0)) !== hub)) return null
  // 環路：房間多開幾個門、走廊多接幾條（一樣不能有柱子、走廊不能太長）
  usable.forEach(edge => {
    if (edge.isOpen || find(edge.a) !== hub || find(edge.b) !== hub) return
    const isRoom = !isCorridor(edge.a) || !isCorridor(edge.b)
    if (rng.chance(loopChance * (isRoom ? 0.35 : 0.5)) && canOpen(edge)) open(edge)
  })

  // 死路的走廊：先全部拿掉（一格一格往回拿，連不到別的地方的走廊），再挑少數幾條（DEAD_END_KEEP）放回去、但最後一格不放（死路少一格）
  //   接在中央大廳、起點房的死路一律不放回去（大廳每一面的門、起點的左右兩側都一定通到別的房間）
  const other = (edge, k) => (edge.a === k ? edge.b : edge.a)
  const openOf = k => edges.filter(edge => edge.isOpen && (edge.a === k || edge.b === k))
  const removed = new Set()
  for (let isChanged = true; isChanged; ) {
    isChanged = false
    for (let k = 0; k < size * size; k++) {
      if (!isCorridor(k) || removed.has(k) || find(k) !== hub) continue
      if (openOf(k).filter(edge => !removed.has(other(edge, k))).length > 1) continue
      removed.add(k)
      isChanged = true
    }
  }
  const seen = new Set()
  const deadEnds = new Set() // 放回去的死路走廊
  ;[...removed].forEach(k => {
    if (seen.has(k)) return
    const branch = [k]
    seen.add(k)
    for (let n = 0; n < branch.length; n++) openOf(branch[n]).map(edge => other(edge, branch[n])).filter(o => removed.has(o) && !seen.has(o)).forEach(o => (seen.add(o), branch.push(o)))
    const roots = branch.flatMap(c => openOf(c).map(edge => other(edge, c)).filter(o => !removed.has(o)))
    if (roots.length !== 1 || ['hall', 'start'].includes(kindOf(roots[0])) || !rng.chance(DEAD_END_KEEP)) return
    branch.filter(c => openOf(c).filter(edge => removed.has(other(edge, c)) || other(edge, c) === roots[0]).length > 1).forEach(c => (removed.delete(c), deadEnds.add(c))) // 末端（只接一邊的）不放
  })
  edges.forEach(edge => (removed.has(edge.a) || removed.has(edge.b)) && (edge.isOpen = false))
  linkZones({ size, ids, units, edges, usable, canOpen: edge => canOpen(edge, ZONE_LONGER), open, removed, isMain: k => !removed.has(k) && !deadEnds.has(k) && find(k) === hub, isLinked: k => find(k) === hub, rng })
  // 中央大廳每一面都要有門通到留下來的地方（那一面的門通到拿掉的死路：改開那一面別的門）
  for (const dir of DIRS) {
    const doors = usable.filter(edge => isHall(edge.a) !== isHall(edge.b) && (isHall(edge.a) ? edge.bitA : edge.bitB) === dir.bit)
    if (doors.some(edge => edge.isOpen)) continue
    const door = doors.find(edge => {
      const out = isHall(edge.a) ? edge.b : edge.a
      return !removed.has(out) && find(out) === hub && canOpen(edge)
    })
    if (door) open(door)
    else if (isStrict) return null
  }
  // 房間不會是死路：每一間（樓梯以外）至少 2 個門，通到不是死路的地方；不夠就再開
  const isMain = k => !removed.has(k) && !deadEnds.has(k) && find(k) === hub
  for (let id = 0; id < units.length; id++) {
    if (['corridor', 'stairs'].includes(units[id].kind)) continue
    const outs = edges.filter(edge => edge.isOpen && (ids[edge.a] === id) !== (ids[edge.b] === id))
    for (let count = outs.filter(edge => isMain(ids[edge.a] === id ? edge.b : edge.a) || stairsCells.has(edge.a) || stairsCells.has(edge.b)).length; count < 2; count++) {
      const isDoor = edge => !edge.isOpen && (ids[edge.a] === id) !== (ids[edge.b] === id)
      const outOf = edge => (ids[edge.a] === id ? edge.b : edge.a)
      const door = usable.find(edge => isDoor(edge) && isMain(outOf(edge)) && canOpen(edge))
      if (door) {
        open(door)
        continue
      }
      // 隔一格拿掉的走廊：門 → 那一格 → 不是死路的地方，兩條一起開、那一格放回來
      const path = usable.filter(edge => isDoor(edge) && removed.has(outOf(edge)) && canOpen(edge)).map(edge => {
        const c = outOf(edge)
        open(edge)
        const next = usable.find(e => !e.isOpen && (e.a === c || e.b === c) && ids[other(e, c)] !== id && isMain(other(e, c)) && canOpen(e))
        edge.isOpen = false
        return next && [edge, next, c]
      }).find(Boolean)
      if (path) {
        removed.delete(path[2])
        path.slice(0, 2).forEach(open)
      } else if (isStrict) return null
      else break
    }
  }

  // 6. 連不上、拿掉的走廊：空地（不生成、進不去）
  const empty = new Set()
  for (let k = 0; k < size * size; k++) {
    if (isCorridor(k) && (find(k) !== hub || removed.has(k))) empty.add(k)
  }
  return { size, ids, units, edges, empty, startCell, exit, far }
}

/**
 * 「田」字通路：地圖切成 3 × 3 區（中間那一區 = 中央大廳），相鄰兩區（橫的 6 條、直的 6 條）盡量有一條只走這兩區的路
 *   左上 - 中上 - 右上
 *    |      |      |
 *   左中 - 中央 - 右中
 *    |      |      |
 *   左下 - 中下 - 右下
 * 一間房間跨到別區：整間都算這兩區的（房間裡面一定走得通）
 * 還沒通：從 A 區走得到的地方往外，在這兩區裡挑關著的邊打開（一樣不能有柱子、走廊不能太長），直到走到 B 區；開不了就算了（大概率會通）
 */
function linkZones({ size, ids, units, edges, usable, canOpen, open, removed, isMain, isLinked, rng }) {
  const zoneOf = k => Math.min(2, Math.floor(((k % size) * 3) / size)) + Math.min(2, Math.floor((Math.floor(k / size) * 3) / size)) * 3
  const unitZones = units.map(() => new Set())
  for (let k = 0; k < size * size; k++) unitZones[ids[k]].add(zoneOf(k))
  const links = []
  for (let z = 0; z < 9; z++) {
    if (z % 3 < 2) links.push([z, z + 1])
    if (z < 6) links.push([z, z + 3])
  }
  const near = new Map() // 格子 → 碰到它的邊
  edges.forEach(edge => [edge.a, edge.b].forEach(k => near.set(k, [...(near.get(k) ?? []), edge])))
  const other = (edge, k) => (edge.a === k ? edge.b : edge.a)
  const distance = (a, b) => Math.abs((a % size) - (b % size)) + Math.abs(Math.floor(a / size) - Math.floor(b / size))
  rng.shuffle(links).forEach(([za, zb]) => {
    const allowed = k => isLinked(k) && ([za, zb].includes(zoneOf(k)) || unitZones[ids[k]].has(za) || unitZones[ids[k]].has(zb)) // 從來沒連上的走廊不算（會變空地）
    const starts = []
    const goals = []
    for (let k = 0; k < size * size; k++) {
      if (!isMain(k)) continue
      if (zoneOf(k) === za) starts.push(k)
      else if (zoneOf(k) === zb) goals.push(k)
    }
    if (!starts.length || !goals.length) return
    const isGoal = new Set(goals)
    const gap = k => Math.min(...goals.map(c => distance(c, k))) // 離 B 區幾格
    const opened = []
    for (let tries = 0; tries < size * size; tries++) {
      // 從 A 區沿著開著的邊走（只走這兩區）；拿掉的走廊只有這一次開的邊接得到
      const from = new Map(starts.map(k => [k, -1]))
      const queue = [...starts]
      let goal = -1
      while (queue.length && goal < 0) {
        const k = queue.shift()
        if (isGoal.has(k)) goal = k
        ;(near.get(k) ?? []).forEach(edge => {
          const o = other(edge, k)
          if (edge.isOpen && allowed(o) && !from.has(o)) (from.set(o, k), queue.push(o))
        })
      }
      if (goal >= 0) {
        for (let k = goal; k >= 0; k = from.get(k)) removed.delete(k) // 路上拿掉的走廊放回來
        break
      }
      // 開一個往外的門：離 B 區近的優先（不然會在 A 區裡亂開），近的裡面隨機
      const candidates = usable.filter(edge => !edge.isOpen && from.has(edge.a) !== from.has(edge.b) && allowed(edge.a) && allowed(edge.b) && canOpen(edge))
      if (!candidates.length) break
      const score = edge => gap(from.has(edge.a) ? edge.b : edge.a) + rng.next() * 2
      const edge = candidates.map(e => [score(e), e]).sort((a, b) => a[0] - b[0])[0][1]
      open(edge)
      opened.push(edge)
    }
    // 沒用到的（接到還是拿掉的走廊）關起來
    opened.forEach(edge => (removed.has(edge.a) || removed.has(edge.b)) && (edge.isOpen = false))
  })
}

/**
 * 隔牆：普通房、特殊房（kind = 'room'；固定房不加）裡面留幾道牆（一道 = 兩塊圖塊之間的一整面），至多 (寬 - 1)(長 - 1) - 1 道
 * （2 × 2 = 0、2 × 3 = 1、2 × 4 = 2、3 × 3 = 3、3 × 4 = 5），0 ~ 至多 隨機；整間還是要走得通（每一塊都連得到）
 */
function addPartitions(plan, rng) {
  const { size, ids, units, edges } = plan
  units.forEach((unit, id) => {
    const most = (unit.w - 1) * (unit.h - 1) - 1
    if (unit.kind !== 'room' || most <= 0) return
    const cells = []
    for (let k = 0; k < size * size; k++) if (ids[k] === id) cells.push(k)
    const inside = edges.filter(edge => ids[edge.a] === id && ids[edge.b] === id)
    const isConnected = () => {
      const seen = new Set([cells[0]])
      const queue = [cells[0]]
      while (queue.length) {
        const k = queue.pop()
        inside.forEach(({ a, b, isOpen }) => {
          const next = a === k ? b : b === k ? a : -1
          if (isOpen && next >= 0 && !seen.has(next)) {
            seen.add(next)
            queue.push(next)
          }
        })
      }
      return seen.size === cells.length
    }
    let count = rng.int(0, most)
    rng.shuffle([...inside]).forEach(edge => {
      if (!count) return
      edge.isOpen = false
      if (isConnected()) count--
      else edge.isOpen = true
    })
  })
  return plan
}

/** 拼接的結果 → cells、rooms（教學的固定地圖也用這個） */
function assemble({ size, tileSize, seed, hasCamp = false }, { ids, units, edges, empty, startCell, exit, far }) {
  const masks = new Array(size * size).fill(0)
  edges.filter(edge => edge.isOpen).forEach(edge => {
    masks[edge.a] |= edge.bitA
    masks[edge.b] |= edge.bitB
  })
  const cells = masks.map((mask, k) => {
    const i = k % size
    const j = Math.floor(k / size)
    const kind = units[ids[k]]?.kind
    return { i, j, n: k + 1, mask, ...classifyMask(mask), x: -i * tileSize, z: j * tileSize, isStart: k === startCell, isCenter: kind === 'hall', isVoid: empty.has(k) || ids[k] < 0, isStairsPart: k === far && !hasCamp, isCamp: hasCamp && kind === 'stairs', gone: new Set() }
  })
  const rooms = units.map(({ kind, w, h, theme = null }, id) => ({ id, kind: hasCamp && kind === 'stairs' ? 'camp' : kind, w, h, theme, cells: [] }))
  cells.forEach((cell, k) => {
    if (cell.isVoid) return
    const room = rooms[ids[k]]
    room.cells.push(cell)
    cell.room = room
  })
  cells.forEach(cell => cell.room && DIRS.forEach(d => cell.mask & d.bit && cell.room.cells.some(o => o.i === cell.i + d.di && o.j === cell.j + d.dj) && cell.gone.add(d.key)))
  // 隔牆（addPartitions）：同一間房間相鄰、中間有牆的兩塊 { a, b }
  rooms.forEach(room => (room.partitions = []))
  edges.filter(edge => !edge.isOpen && ids[edge.a] === ids[edge.b] && ids[edge.a] >= 0 && !empty.has(edge.a) && !empty.has(edge.b)).forEach(edge => rooms[ids[edge.a]].partitions.push({ a: cells[edge.a], b: cells[edge.b] }))
  const center = cells.find(cell => cell.isCenter) ?? null
  return { size, tileSize, seed, start: cells[startCell], exit: cells[exit] ?? null, center, cells, rooms: rooms.filter(r => r.cells.length) }
}

/** 標題畫面的小地圖（ui/titleScene.js）：一間房間，正面（南牆）一個跟出口一樣整齊的洞口通往走道；其他是空地 */
export function generateTitleLayout({ tileSize, seed }) {
  const [ROOM, HALL] = [2, 0] // 2 × 2 格的 (0, 1)、(0, 0)
  const units = [{ kind: 'room', w: 1, h: 1 }, { kind: 'corridor', w: 1, h: 1 }]
  const edges = [{ a: ROOM, b: HALL, bitA: 4, bitB: 1, isOpen: true }]
  return assemble({ size: 2, tileSize, seed }, { ids: [1, -1, 0, -1], units, edges, empty: new Set(), startCell: -1, exit: HALL, far: -1 })
}

/** 進入地下城的樓梯（entryStairs.js）：借用出口的做法，(0, 0) 門外的房間（不產生）→ (0, 1) 門、樓梯 → (0, 2) 往上延伸 */
export function generateStairsLayout({ tileSize, seed }) {
  const [ROOM, DOOR, TOP] = [0, 3, 6] // 3 × 3 格的 (0, 0)、(0, 1)、(0, 2)
  const units = [{ kind: 'room', w: 1, h: 1 }, { kind: 'stairs', w: 1, h: 2 }]
  const edges = [{ a: ROOM, b: DOOR, bitA: 1, bitB: 4, isOpen: true }, { a: DOOR, b: TOP, bitA: 1, bitB: 4, isOpen: true }]
  const layout = assemble({ size: 3, tileSize, seed }, { ids: [0, -1, -1, 1, -1, -1, 1, -1, -1], units, edges, empty: new Set(), startCell: -1, exit: DOOR, far: TOP })
  layout.exit.isExit = true
  return layout
}

/**
 * 教學的固定地圖（6 × 6 的格子，只用到一部分）：起點房 → 走廊 → 出口房 → 樓梯
 *   j
 *   5  .  .  樓 .  .      樓 = 樓梯（1 × 2：(2, 4) 入口、(2, 5) 往上延伸）
 *   4  .  .  樓 .  .
 *   3  .  出 出 出 .      出 = 出口房（3 × 2，樓梯在北牆正中間）
 *   2  .  出 出 出 走     走 = 走廊：(3, 1) → (4, 1) → (4, 2) 接到出口房
 *   1  起 起 起 走 走     起 = 起點房（3 × 2，出發點在 (1, 0)：南牆正中間）
 *   0  起 起 起 .  .
 *      0  1  2  3  4  i
 * 任務的東西固定放（questPlan.js 的 planTutorial）；isTutorial = true
 */
export function generateTutorialLayout({ tileSize = 10, seed = 1 } = {}) {
  const size = 6
  const index = (i, j) => j * size + i
  const ids = new Array(size * size).fill(-1)
  const units = []
  const put = (kind, i0, j0, w, h) => {
    for (let j = j0; j < j0 + h; j++) for (let i = i0; i < i0 + w; i++) ids[index(i, j)] = units.length
    units.push({ kind, i0, j0, w, h })
  }
  put('start', 0, 0, 3, 2)
  put('exit', 1, 2, 3, 2)
  put('stairs', 2, 4, 1, 2)
  ;[[3, 1], [4, 1], [4, 2]].forEach(([i, j]) => put('corridor', i, j, 1, 1))
  const edges = []
  const link = ([ai, aj], [bi, bj]) => {
    const d = DIRS.find(d => ai + d.di === bi && aj + d.dj === bj)
    const back = DIRS.find(o => o.di === -d.di && o.dj === -d.dj)
    edges.push({ a: index(ai, aj), b: index(bi, bj), bitA: d.bit, bitB: back.bit, isOpen: true })
  }
  // 房間裡面：全部打開
  units.filter(u => u.kind !== 'corridor').forEach(({ i0, j0, w, h }) => {
    for (let j = j0; j < j0 + h; j++) for (let i = i0; i < i0 + w; i++) {
      if (i + 1 < i0 + w) link([i, j], [i + 1, j])
      if (j + 1 < j0 + h) link([i, j], [i, j + 1])
    }
  })
  link([2, 1], [3, 1])
  link([3, 1], [4, 1])
  link([4, 1], [4, 2])
  link([4, 2], [3, 2])
  link([2, 3], [2, 4]) // 出口房 → 樓梯
  const layout = assemble({ size, tileSize, seed }, { ids, units, edges, empty: new Set(), startCell: index(1, 0), exit: index(2, 4), far: index(2, 5) })
  return { ...layout, isTutorial: true }
}
