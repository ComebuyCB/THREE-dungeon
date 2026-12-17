import * as THREE from 'three'
import { hullPoints } from './parts.js'

/**
 * 地上的石頭：大石頭、碎石、掉下來的方石塊、碎屑
 * 形狀 = 很多個平面切出來的多面體（像岩石沿著裂面斷開），稜線磨圓一點；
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
  return (SPHERES[detail] = { dirs, index })
}

/**
 * 一顆石頭（原點在中心）
 * @param {ReturnType<import('./random.js').createRandom>} rng
 * @param {object} options
 *   size = 三個方向的半徑（公尺）；cuts = 幾個裂面；isBlock = 從方塊開始切（掉下來的牆石）；
 *   detail = 細分（越大越細）；sharp = 稜線多銳利；rough = 表面起伏；uvScale = 貼圖密度；
 *   isFlat = 平面著色（小碎石：格子粗，平面才有稜角）；matrix = 擺放；shade = (x, y, z) → 亮度倍率（擺放後的座標）
 */
export function stone(rng, { size, cuts = 13, isBlock = false, detail = 3, sharp = 22, rough = 0.03, uvScale = 0.25, isFlat = false, matrix = null, shade = null }) {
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
  const { dirs, index } = sphere(detail)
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
    let [first, second, face] = [0, 0, null]
    const normal = dir.clone().multiplyScalar(sum)
    planes.forEach(({ n, d }) => {
      const c = dir.dot(n) / d
      if (c <= 0) return
      const w = c ** sharp
      sum += w
      normal.addScaledVector(n, w / d)
      if (c > first) [first, second, face] = [c, first, n]
      else if (c > second) second = c
    })
    const wave = waves.reduce((s, { n, phase, amount }) => s + Math.sin(dir.dot(n) + phase) * amount, 0) / 3
    const r = sum ** (-1 / sharp) * (1 + wave * rough)
    const edge = smoothstep(first > 0 ? second / first : 0, 0.9, 1) // 1 = 在稜線上
    const ground = lerp(0.45, 1, smoothstep(dir.y * r, -0.5, 0.25)) // 貼地的地方暗
    return {
      p: dir.clone().multiplyScalar(r).multiply(scale),
      n: normal.divide(scale).normalize(),
      face, // 在哪個裂面上
      shade: tone * ground * (0.88 + wave * 0.1 + edge * 0.24),
    }
  })

  // 3. 不共用頂點的幾何
  const g = new THREE.BufferGeometry()
  const spread = key => {
    const list = new Float32Array(index.length * 3)
    index.forEach((id, i) => points[id][key].toArray(list, i * 3))
    return new THREE.BufferAttribute(list, 3)
  }
  g.setAttribute('position', spread('p'))
  if (isFlat) g.computeVertexNormals()
  else g.setAttribute('normal', spread('n'))
  // 貼圖座標：同一個裂面用同一個投影方向，接縫才會剛好落在稜線上
  const uv = new Float32Array(index.length * 2)
  const [du, dv] = [rng.next(), rng.next()]
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [points[index[i]], points[index[i + 1]], points[index[i + 2]]]
    const n = (a.face === b.face || a.face === c.face ? a.face : b.face) ?? a.n
    const [x, y, z] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)]
    ;[a, b, c].forEach(({ p }, k) => {
      const [u, v] = y >= x && y >= z ? [p.x, p.z] : x >= z ? [p.z, p.y] : [p.x, p.y]
      uv.set([u * uvScale + du, v * uvScale + dv], (i + k) * 2)
    })
  }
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
  return { parts: [rock(rng, { size, cuts: rng.int(7, 11), sharp: 60, rough: 0.02, uvScale: 0.11, isFlat: detail < 3 }, detail)] }
}

/** 掉下來的方石塊（牆、天花板的石頭），角都磕掉了；isSlab = 扁的石板；height = 一半的高度 */
export function blockParts(rng, isSlab = false) {
  const size = isSlab
    ? [rng.range(0.32, 0.55), rng.range(0.06, 0.09), rng.range(0.22, 0.4)]
    : [rng.range(0.2, 0.34), rng.range(0.13, 0.2), rng.range(0.15, 0.24)]
  return { parts: [rock(rng, { size, cuts: rng.int(5, 9), isBlock: true, sharp: 34, rough: 0.02, uvScale: 0.3 }, 7)], height: size[1] }
}

/** 一小片碎屑：很多顆小石粒，中間密、外圍疏（半徑約 0.5 m） */
export function gravelParts(rng) {
  const parts = Array.from({ length: 26 }, () => {
    const d = rng.next() ** 0.8 * 0.5
    const a = rng.range(0, Math.PI * 2)
    const r = rng.range(0.007, 0.026) * (1.2 - d)
    const matrix = new THREE.Matrix4().makeRotationY(rng.range(0, 6)).setPosition(Math.cos(a) * d, r * 0.3, Math.sin(a) * d)
    return ['rock', stone(rng, { size: [r * 1.2, r * 0.75, r], cuts: 8, detail: 0, isFlat: true, uvScale: 2, matrix })]
  })
  return { parts }
}
