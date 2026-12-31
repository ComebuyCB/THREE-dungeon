import * as THREE from 'three'
import { hullPoints } from './parts.js'

/**
 * 地上的石頭：大石頭、碎石、掉下來的方石塊、碎屑
 * 形狀 = 很多個平面切出來的多面體（像岩石沿著裂面斷開），稜線磨圓一點；三角形的邊對齊稜線（alignToRidges），面少也有清楚的稜角；
 * 顏色寫進頂點：稜線磨損比較淺、凹處與貼地的地方比較暗、每顆深淺與冷暖不同
 */

const { smoothstep, lerp } = THREE.MathUtils
const SPHERES = [] // 細分程度 → 球面上的方向與三角形

function sphere(detail) {
  if (SPHERES[detail]) return SPHERES[detail]
  const pos = new THREE.IcosahedronGeometry(1, detail).getAttribute('position')
  const ids = new Map()
  const dirs = []
  const index = []
  const p = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).normalize()
    const key = `${Math.round(p.x * 5000)},${Math.round(p.y * 5000)},${Math.round(p.z * 5000)}`
    if (!ids.has(key)) {
      ids.set(key, dirs.length)
      dirs.push(p.clone())
    }
    index.push(ids.get(key))
  }
  // 每個點用在哪些三角形、所有的邊（alignToRidges 用）
  const around = dirs.map(() => [])
  const edges = new Map()
  for (let i = 0; i < index.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [index[i + k], index[i + ((k + 1) % 3)]]
      around[a].push(i)
      edges.set(a < b ? a * dirs.length + b : b * dirs.length + a, [a, b])
    }
  }
  return (SPHERES[detail] = { dirs, index, around, edges: [...edges.values()] })
}

/**
 * 把跨過稜線的三角形拉正：稜線兩邊的點，挑近的那個移到稜線上（三個面交會的地方移到尖角）
 * 不這樣做的話稜線會變成鋸齒，貼圖、明暗也會在三角形中間換面
 * @returns {{ dirs: THREE.Vector3[], faceOf: (i: number) => number }} 移過的方向、第 i 個索引開始的三角形屬於哪個裂面
 */
function alignToRidges({ dirs: from, index, around, edges }, planes, detail) {
  const dirs = from.map(d => d.clone())
  const cuts = planes.map(({ n, d }) => n.clone().divideScalar(d)) // 方向 · cut 最大的 = 那個方向的表面在哪個裂面上
  const topOf = dir => cuts.reduce((best, cut, k) => (dir.dot(cut) > dir.dot(cuts[best]) ? k : best), 0)
  const owners = dirs.map(d => [topOf(d)]) // 每個點在哪些裂面上（稜線上 2 個、尖角 3 個）
  const reach = (1.107 / (detail + 1)) * 0.8 // 最多移多遠（正二十面體的邊 = 1.107 弧度）
  const [ab, ac, normal] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const volume = i => normal.crossVectors(dirs[index[i]], dirs[index[i + 1]]).dot(dirs[index[i + 2]])
  const minimum = volume(0) * 0.12 // 三角形不能被壓扁、翻面

  const move = (v, owner) => {
    if (owners[v].length > 2) return false
    const list = [...owners[v], owner]
    const [p, q, r] = list.map(k => cuts[k])
    const before = dirs[v]
    const to = before.clone()
    ab.subVectors(p, q)
    if (r) {
      to.crossVectors(ab, ac.subVectors(p, r))
      if (to.dot(before) < 0) to.negate()
    } else to.addScaledVector(ab, -to.dot(ab) / ab.lengthSq())
    to.normalize()
    if (!(to.distanceTo(from[v]) < reach) || to.dot(p) < to.dot(cuts[topOf(to)]) - 1e-4) return false // 太遠，或那條稜線被別的裂面切掉了
    dirs[v] = to
    if (around[v].some(i => volume(i) < minimum)) {
      dirs[v] = before
      return false
    }
    owners[v] = list
    return true
  }
  for (let pass = 0; pass < 2; pass++) {
    edges.forEach(([a, b]) => {
      if (owners[a].some(k => owners[b].includes(k))) return
      const gap = (v, other) => ab.subVectors(cuts[owners[v][0]], cuts[other]).normalize().dot(dirs[v]) ** 2
      const tries = [...owners[b].map(k => [a, k, gap(a, k)]), ...owners[a].map(k => [b, k, gap(b, k)])].sort((x, y) => x[2] - y[2])
      tries.some(([v, k]) => move(v, k))
    })
  }
  const faceOf = i => {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]]
    return owners[a].find(k => owners[b].includes(k) && owners[c].includes(k)) ?? topOf(normal.copy(dirs[a]).add(dirs[b]).add(dirs[c]))
  }
  return { dirs, faceOf }
}

/**
 * 一顆石頭（原點在中心）
 * @param {ReturnType<import('./random.js').createRandom>} rng
 * @param {object} options
 *   size = 三個方向的半徑（公尺）；cuts = 幾個裂面；isBlock = 從方塊開始切（掉下來的牆石）；
 *   detail = 細分（越大越細）；sharp = 稜線多銳利；rough = 表面起伏；uvScale = 貼圖密度；
 *   soft = 稜線附近的明暗多圓滑（0 = 每個裂面都是平的，1 = 整顆平滑）；matrix = 擺放；shade = (x, y, z) → 亮度倍率（擺放後的座標）
 */
export function stone(rng, { size, cuts = 13, isBlock = false, detail = 3, sharp = 22, rough = 0.03, uvScale = 0.25, soft = 0.45, matrix = null, shade = null }) {
  // 1. 裂面：方向盡量分散，離中心遠近不同
  const planes = []
  if (isBlock) {
    ;[[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].forEach(([x, y, z]) => {
      planes.push({ n: new THREE.Vector3(x + rng.range(-0.07, 0.07), y + rng.range(-0.05, 0.05), z + rng.range(-0.07, 0.07)).normalize(), d: rng.range(0.94, 1) })
    })
  }
  for (let k = 0; k < cuts; k++) {
    let best = null
    for (let t = 0; t < 8; t++) {
      const n = new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize()
      const near = planes.reduce((max, p) => Math.max(max, p.n.dot(n)), -1)
      if (!best || near < best.near) best = { n, near }
    }
    planes.push({ n: best.n, d: isBlock ? rng.range(1.12, 1.5) : rng.range(0.66, 1) })
  }
  const limit = isBlock ? 1.75 : 1.12

  // 2. 每個方向的半徑：平面的柔和交集；順便得到法線與「離稜線多近」
  const ball = sphere(detail)
  const { index } = ball
  const { dirs, faceOf } = alignToRidges(ball, planes, detail)
  const worn = 0.24 * Math.min(1, detail / 7) // 稜線磨損變淺：面少的石頭整片都會變淺，少一點
  const waves = Array.from({ length: 7 }, (_, k) => ({
    n: new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize().multiplyScalar(2.5 + k * 1.9),
    phase: rng.range(0, 6),
    amount: 1 / (1 + k * 0.45),
  }))
  const scale = new THREE.Vector3(...size)
  const tone = rng.range(0.82, 1.12)
  const warm = rng.range(0.95, 1.06)
  const points = dirs.map(dir => {
    let sum = (1 / limit) ** sharp
    let [first, second] = [0, 0]
    const normal = dir.clone().multiplyScalar(sum)
    planes.forEach(({ n, d }) => {
      const c = dir.dot(n) / d
      if (c <= 0) return
      const w = c ** sharp
      sum += w
      normal.addScaledVector(n, w / d)
      if (c > first) [first, second] = [c, first]
      else if (c > second) second = c
    })
    const wave = waves.reduce((s, { n, phase, amount }) => s + Math.sin(dir.dot(n) + phase) * amount, 0) / 3
    const r = sum ** (-1 / sharp) * (1 + wave * rough)
    const edge = smoothstep(first > 0 ? second / first : 0, 0.9, 1) // 1 = 在稜線上
    const ground = lerp(0.45, 1, smoothstep(dir.y * r, -0.5, 0.25)) // 貼地的地方暗
    return {
      p: dir.clone().multiplyScalar(r).multiply(scale),
      n: normal.divide(scale).normalize(),
      shade: tone * ground * (0.88 + wave * 0.1 + edge * worn),
    }
  })

  // 3. 不共用頂點的幾何
  const g = new THREE.BufferGeometry()
  // 貼圖座標：順著裂面貼（不會拉長），接縫剛好落在稜線上
  const faces = planes.map(({ n }) => {
    const normal = n.clone().divide(scale).normalize()
    const v = new THREE.Vector3(0, 1, 0)
    if (Math.abs(normal.y) > 0.8) v.set(0, 0, 1)
    const u = new THREE.Vector3().crossVectors(v, normal).normalize()
    return { normal, u, v: new THREE.Vector3().crossVectors(normal, u) }
  })
  const position = new Float32Array(index.length * 3)
  const normals = new Float32Array(index.length * 3)
  const uv = new Float32Array(index.length * 2)
  const [du, dv] = [rng.next(), rng.next()]
  const mixed = new THREE.Vector3()
  for (let i = 0; i < index.length; i += 3) {
    const face = faces[faceOf(i)]
    for (let k = i; k < i + 3; k++) {
      const { p, n } = points[index[k]]
      p.toArray(position, k * 3)
      mixed.copy(face.normal).lerp(n, soft).normalize().toArray(normals, k * 3)
      uv.set([p.dot(face.u) * uvScale + du, p.dot(face.v) * uvScale + dv], k * 2)
    }
  }
  g.setAttribute('position', new THREE.BufferAttribute(position, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  if (matrix) g.applyMatrix4(matrix)
  const pos = g.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  index.forEach((id, i) => {
    const k = points[id].shade * (shade ? shade(pos.getX(i), pos.getY(i), pos.getZ(i)) : 1)
    colors.set([k * warm, k, k / warm], i * 3)
  })
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return g
}

/** 同一顆石頭：細的拿來畫，粗的拿來算物理（點少，計算快） */
function rock(rng, options, detail) {
  const seed = rng.next() * 1e9
  return ['rock', stone(rng.from(seed), { ...options, detail }), hullPoints(stone(rng.from(seed), { ...options, detail: 2 }))]
}

/** 大石頭：半徑約 1（放的時候再縮放），上下壓扁成 flat */
export function boulderParts(rng) {
  const size = [rng.range(0.9, 1.05), rng.range(0.66, 0.8), rng.range(0.8, 1)]
  return { parts: [rock(rng, { size, cuts: rng.int(13, 19), sharp: 36, rough: 0.035 }, 9)], flat: size[1] }
}

/** 碎石：半徑約 1（放的時候再縮放）；detail = 細分 */
export function rockParts(rng, detail) {
  const size = [rng.range(0.85, 1.15), rng.range(0.5, 0.8), rng.range(0.65, 1)]
  return { parts: [rock(rng, { size, cuts: rng.int(7, 11), sharp: 60, rough: 0.02, uvScale: 0.18, soft: detail < 3 ? 0.15 : 0.35 }, detail)] }
}

/** 掉下來的方石塊（牆、天花板的石頭），角都磕掉了；isSlab = 扁的石板；detail = 細分；height = 一半的高度 */
export function blockParts(rng, isSlab = false, detail = 7) {
  const size = isSlab
    ? [rng.range(0.32, 0.55), rng.range(0.06, 0.09), rng.range(0.22, 0.4)]
    : [rng.range(0.2, 0.34), rng.range(0.13, 0.2), rng.range(0.15, 0.24)]
  return { parts: [rock(rng, { size, cuts: rng.int(5, 9), isBlock: true, sharp: 34, rough: 0.02, uvScale: 0.3 }, detail)], height: size[1] }
}

/** 一小片碎屑：很多顆小石粒，中間密、外圍疏（半徑約 0.5 m） */
export function gravelParts(rng) {
  const parts = Array.from({ length: 26 }, () => {
    const d = rng.next() ** 0.8 * 0.5
    const a = rng.range(0, Math.PI * 2)
    const r = rng.range(0.007, 0.026) * (1.2 - d)
    const matrix = new THREE.Matrix4().makeRotationY(rng.range(0, 6)).setPosition(Math.cos(a) * d, r * 0.3, Math.sin(a) * d)
    return ['rock', stone(rng, { size: [r * 1.2, r * 0.75, r], cuts: 8, detail: 0, soft: 0, uvScale: 2, matrix })]
  })
  return { parts }
}
