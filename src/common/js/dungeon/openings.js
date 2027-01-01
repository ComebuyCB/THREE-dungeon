import { createRandom, mixSeed } from './random.js'

/**
 * 有洞口的那一邊：洞口的輪廓、牆上掉了石頭的破洞（看得到隔壁）
 * 兩塊相鄰的圖塊各有半面牆，破洞要對在一起，所以每條邊只算一次（種子 + 邊的編號），兩邊各自換成自己的 u
 */

export const DOOR_MAX = 2.75 // 洞口最寬的地方離洞口中心多遠（公尺）
const WIDE_EXTRA = 1.5 // 中央大廳的門兩倍寬：洞口每一側再多開多少
export const EXIT_HALF = 2.05 // 出口的門（= 整條通道）半寬：兩側的石頭比一般的門整齊，鐵柵欄藏在裡面
export const EXIT_PAD = { x: 3.25, z: 2.65, r: 0.72 } // 鐵柵欄兩側的石座（quests/questManager.js）：左右離中心、在柵欄前面多遠、半徑；tileBuilder.js 不在這裡放擺設
export const EXIT_LINTEL = 4.15 // 出口的門多高（鐵柵欄的上緣藏在石頭裡）
const CORNER = 1.7 // 洞口再怎麼偏，跟牆角之間至少留一塊大石頭的寬度
const MARGIN = 0.6 // 洞口與破洞之間至少留多寬的石頭

/**
 * @param {{ seed: number, exit: object, center: object }} layout
 * @param {{ i: number, j: number }} cell
 * @param {object} dir layout.js 的 DIRS
 * @param {{ half: number, wall: number, height: number, holeHalf: number, holeHeight: number }} size TileBuilder 的尺寸
 * @returns {{ door: number, extra: number, rows: number[][], lintel: number, voids: object[], holes: object[] }}
 *   door：洞口中心的 u（0 = 牆的正中間，每個洞口隨機偏移；出口、中央大廳的門固定在正中間）；extra：每一側比一般的洞口寬多少；rows：每排石頭的 [y0, y1]；lintel：洞口上緣；voids：沒有石頭的長方形 { u0, u1, y0, y1 }（洞口也是一排一個）；
 *   holes：破洞的外框（火光、看得到哪些圖塊用）；u = 這個圖塊自己的座標框（tileBuilder.js 的 _frame）
 */
export function planOpening({ seed, exit, cells, size }, cell, dir, { half, wall, height, holeHalf, holeHeight }, isExitLike = false, plan = null) {
  // 同一條邊：我的南 / 西邊 = 鄰居的北 / 東邊；兩邊的 u 方向相反
  const isOwn = dir.bit <= 2
  const [i, j] = isOwn ? [cell.i, cell.j] : [cell.i + dir.di, cell.j + dir.dj]
  const rng = createRandom(mixSeed(seed, 5000 + (j * 64 + i) * 2 + (dir.x ? 1 : 0)))
  const isNear = tile => tile && [cell, { i: cell.i + dir.di, j: cell.j + dir.dj }].some(c => c.i === tile.i && c.j === tile.j)
  const next = cells?.[(cell.j + dir.dj) * size + cell.i + dir.di]
  const isWide = !!(cell.isCenter || (next && cell.j + dir.dj >= 0 && cell.j + dir.dj < size && cell.i + dir.di >= 0 && cell.i + dir.di < size && next.isCenter)) // 中央大廳的門
  const isExit = isNear(exit) || isExitLike // 出口的門：固定寬度、正中間（起點背後被堵死的門也一樣）
  const extra = isWide ? WIDE_EXTRA : 0
  const most = isWide || isExit ? 0 : Math.max(0, half - wall - DOOR_MAX - CORNER)
  const door = rng.range(-most, most)
  // 下面的 u 先以洞口中心為 0，最後再一起移過去
  // 每排石頭的高度：plan = 同一條牆線共用的（tileBuilder.js 的 planOpenings，大房間的牆一排排接得起來）
  const lintel = plan?.lintel ?? (isExit ? EXIT_LINTEL : holeHeight + rng.range(0.05, 0.25))
  const lower = plan ? plan.rows.filter(([y0]) => y0 < lintel - 1e-4) : splitRange(-0.06, lintel, 0.5, 0.95, rng) // 最下面一排埋進地板一點
  const upper = plan ? plan.rows.filter(([y0]) => y0 >= lintel - 1e-4) : splitRange(lintel, height, 0.5, 0.8, rng)
  const voids = []

  // 1. 洞口兩側：有的石頭凸出來、有的整塊不見，越上面缺得越多
  let last = [0, 0]
  lower.forEach(([y0, y1]) => {
    const t = (y0 + y1) / 2 / lintel
    last = last.map(before => {
      const kind = rng.next()
      if (isExit) return EXIT_HALF + rng.range(-0.08, 0.14) // 出口：跟通道一樣寬，只有一點參差
      const u = kind < 0.24 ? rng.range(1.32, 1.46) : kind < 0.56 ? rng.range(2.05, DOOR_MAX - 0.22) : holeHalf + rng.range(0.04, 0.3) + t * rng.range(0, 0.45)
      return Math.abs(u - before) < 0.12 ? u + 0.22 : u // 不要連續兩排對齊，邊緣才會參差不齊
    })
    voids.push({ u0: -last[0] - extra, u1: last[1] + extra, y0, y1 })
  })
  // 洞口上緣：常常掉了一塊
  if (rng.chance(0.75) && !isExit) {
    const w = rng.range(0.6, 1.3)
    const u0 = rng.range(-1.5, 1.5 - w)
    voids.push({ u0, u1: u0 + w, y0: upper[0][0], y1: upper[0][1] })
  }

  // 2. 破洞：洞口左右各最多一處，1 ~ 3 塊石頭的大小，高度在眼睛附近
  const holes = []
  const from = DOOR_MAX + MARGIN
  const level = lower.map((_, k) => k).filter(k => lower[k][0] > 0.6 && lower[k][0] < 1.65)
  const roomOn = side => half - wall - 0.6 - side * door // 這一側到牆角有多遠
  const wide = [-1, 1].filter(side => roomOn(side) - from > 1.9) // 洞口偏到一邊時，窄的那側放不下
  const sides = isWide || isExit ? [] : rng.chance(0.6) || wide.length < 2 ? wide : [rng.pick(wide)]
  sides.forEach(side => {
    const to = roomOn(side)
    const w = rng.range(0.95, 1.4)
    const extra = rng.chance(0.8) ? rng.range(0.25, 0.45) : 0 // 上下排那塊偏出去多少
    const span = w + extra
    // 靠洞口或靠牆角（另一頭留給火把）；大房間隨便放
    const start = half > 8 ? rng.range(from, to - span) : rng.chance(0.5) ? from + rng.range(0, 0.15) : to - span - rng.range(0, 0.15)
    const row = rng.pick(level)
    const stones = [{ a: start, b: start + w, row }]
    if (extra) stones.push({ a: start + span - rng.range(0.7, 1.05), b: start + span, row: row < 2 || rng.chance(0.6) ? row + 1 : row - 1 })
    if (rng.chance(0.4)) {
      const other = stones[1]?.row === row + 1 ? row - 1 : row + 1
      if (other > 0) stones.push({ a: start + 0.05, b: start + rng.range(0.55, 0.8), row: other })
    }
    const list = stones
      .filter(s => s.row < lower.length)
      .map(({ a, b, row: k }) => ({ u0: side > 0 ? a : -b, u1: side > 0 ? b : -a, y0: lower[k][0], y1: lower[k][1] }))
    voids.push(...list)
    holes.push({ u0: Math.min(...list.map(v => v.u0)), u1: Math.max(...list.map(v => v.u1)), y0: Math.min(...list.map(v => v.y0)), y1: Math.max(...list.map(v => v.y1)) })
  })
  const move = ({ u0, u1, ...v }) => (isOwn ? { ...v, u0: u0 + door, u1: u1 + door } : { ...v, u0: -u1 - door, u1: -u0 - door })
  return { door: isOwn ? door : -door, extra, rows: [...lower, ...upper], lintel, voids: voids.map(move), holes: holes.map(move) }
}

/**
 * 沒有洞口的牆（隔壁是地塊）：有 WALL_HOLE_CHANCE 的機率掉了幾塊石頭，開一兩個小破洞（看得到隔壁）
 * 每條邊只算一次（種子 + 邊的編號），兩塊各自換成自己的 u；rows = 這面牆的每排高度（兩面共用，tileBuilder.js 的 _planWalls）
 */
export const WALL_HOLE_CHANCE = 0.6
const edgeKey = (cell, dir) => {
  const [i, j] = dir.bit <= 2 ? [cell.i, cell.j] : [cell.i + dir.di, cell.j + dir.dj]
  return (j * 64 + i) * 2 + (dir.x ? 1 : 0)
}
/** 這條邊（沒有洞口的牆）有沒有小破洞 */
export function hasWallHole({ seed }, cell, dir) {
  return createRandom(mixSeed(seed, 8800 + edgeKey(cell, dir))).chance(WALL_HOLE_CHANCE)
}
/** @returns {{ voids: object[], holes: object[] } | null} 跟 planOpening 一樣：voids = 掉了的石頭、holes = 破洞的外框（這個圖塊的 u） */
export function planWallHoles({ seed }, cell, dir, { half, wall }, rows) {
  const rng = createRandom(mixSeed(seed, 8900 + edgeKey(cell, dir)))
  const level = rows.map((_, k) => k).filter(k => rows[k][0] > 0.6 && rows[k][0] < 1.65 && k + 1 < rows.length)
  if (!level.length) return null
  const most = half - wall - 1.3 // 離牆角至少一塊石頭
  const voids = []
  const holes = []
  const count = half > 4.5 && rng.chance(0.35) ? 2 : 1
  for (let n = 0, tries = 0; n < count && tries < 20; tries++) {
    const w = rng.range(0.95, 1.4)
    const extra = rng.chance(0.6) ? rng.range(0.25, 0.45) : 0 // 上下排那塊偏出去多少
    const span = w + extra
    if (most * 2 < span) break
    const start = rng.range(-most, most - span)
    if (holes.some(h => start < h.u1 + 1 && start + span > h.u0 - 1)) continue
    const row = rng.pick(level)
    const stones = [{ a: start, b: start + w, row }]
    if (extra) stones.push({ a: start + span - rng.range(0.7, 1.05), b: start + span, row: row + 1 })
    const list = stones.map(({ a, b, row: k }) => ({ u0: a, u1: b, y0: rows[k][0], y1: rows[k][1] }))
    voids.push(...list)
    holes.push({ u0: Math.min(...list.map(v => v.u0)), u1: Math.max(...list.map(v => v.u1)), y0: Math.min(...list.map(v => v.y0)), y1: Math.max(...list.map(v => v.y1)) })
    n++
  }
  if (!holes.length) return null
  const move = ({ u0, u1, ...v }) => (dir.bit <= 2 ? { ...v, u0, u1 } : { ...v, u0: -u1, u1: -u0 })
  return { voids: voids.map(move), holes: holes.map(move) }
}

/** 把 a ~ b 切成一段段，每段長 min ~ max（最後剩下太短就併進前一段） */
export function splitRange(a, b, min, max, rng) {
  const list = []
  let from = a
  while (from < b - 1e-6) {
    let to = from + rng.range(min, max)
    if (b - to < min) to = b - from > max * 1.15 ? (from + b) / 2 : b
    list.push([from, to])
    from = to
  }
  return list
}
