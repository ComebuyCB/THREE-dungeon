import * as THREE from 'three'
import { finalize } from './geometry.js'

/**
 * 擺設用的零件：有自己的貼圖座標與頂點顏色（木板的木紋要沿著長邊，不能用世界座標投影）
 * 每個函式回傳不共用頂點、有 position / normal / uv / color 的幾何，同材質的可以直接合併
 */

/** 換成不共用頂點、補上法線與顏色；isSmooth = 保留平滑法線；shade = (x, y, z) → 亮度倍率 */
export function paint(geometry, color, { matrix = null, isSmooth = false, shade = null } = {}) {
  if (matrix) geometry.applyMatrix4(matrix)
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  if (g !== geometry) geometry.dispose()
  if (!isSmooth) g.computeVertexNormals()
  const pos = g.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  const own = g.getAttribute('shade')
  for (let i = 0; i < pos.count; i++) {
    const k = (shade ? shade(pos.getX(i), pos.getY(i), pos.getZ(i), i) : 1) * (own ? own.getX(i) : 1)
    colors.set([color.r * k, color.g * k, color.b * k], i * 3)
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  g.deleteAttribute('shade')
  return g
}

/**
 * 一塊木板：長 l（x）、厚 t（y）、寬 w（z），原點在中心；木紋沿著 x
 * @param {{ breakA?: number, breakB?: number }} options -x / +x 那端斷掉的鋸齒有多深（公尺，0 = 平整）
 */
export function plank(l, t, w, rng, { breakA = 0, breakB = 0 } = {}) {
  const across = breakA || breakB ? 6 : 1
  const g = new THREE.BoxGeometry(l, t, w, 3, 1, across).toNonIndexed()
  const pos = g.getAttribute('position')
  const normal = g.getAttribute('normal')
  const uv = new Float32Array(pos.count * 2)
  const jag = () => Array.from({ length: across + 1 }, () => rng.next())
  const [jagA, jagB] = [jag(), jag()]
  const bow = rng.range(-0.012, 0.012)
  const skew = rng.range(-0.01, 0.01)
  const [offU, offV] = [rng.next(), rng.next()]
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i)
    let y = pos.getY(i)
    let z = pos.getZ(i)
    const k = Math.round((z / w + 0.5) * across)
    if (x < -l / 2 + 0.001) x += breakA * jagA[k]
    else if (x > l / 2 - 0.001) x -= breakB * jagB[k]
    if (Math.abs(normal.getX(i)) > 0.5) uv.set([offU + y * 0.8, offV + z * 1.2], i * 2)
    else if (Math.abs(normal.getY(i)) > 0.5) uv.set([offU + x * 0.7, offV + z * 1.2], i * 2)
    else uv.set([offU + x * 0.7, offV + y * 1.2 + 0.3], i * 2)
    const f = x / l
    y += bow * (1 - 4 * f * f)
    z += skew * f * 2
    pos.setXYZ(i, x, y, z)
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  const color = new THREE.Color().setRGB(1.04, 1, 0.94).multiplyScalar(rng.range(0.7, 1.1))
  // 斷掉的那端露出裡面比較淺的木頭
  return paint(g, color, { shade: x => ((breakB && x > l / 2 - breakB) || (breakA && x < -l / 2 + breakA) ? 1.35 : 1) })
}

/**
 * 石頭、鐵件的零件：貼圖用方塊投影（finalize），加上頂點顏色
 * tone = 亮度倍率；幾何有 shade 屬性（surface() 的回傳值，凹處比較暗）就一起乘上去
 */
export function solid(geometry, { matrix = null, tone = 1, color = WHITE, isSmooth = false, shade = null } = {}) {
  if (matrix) geometry.applyMatrix4(matrix)
  const g = finalize(geometry, isSmooth)
  return paint(g, color.clone().multiplyScalar(tone), { isSmooth: true, shade })
}

const WHITE = new THREE.Color(1, 1, 1)

/**
 * 參數曲面：u、v 各 0 ~ 1，at(u, v, 輸出的位置) 回傳這一點的明暗（不回傳 = 1）
 * 正面 = u 往右、v 往上時朝著自己的那一面；貼圖座標先放 (u, v)
 */
export function surface(nu, nv, at) {
  const positions = []
  const shades = []
  const uvs = []
  const indices = []
  const p = new THREE.Vector3()
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      shades.push(at(i / nu, j / nv, p) ?? 1)
      positions.push(p.x, p.y, p.z)
      uvs.push(i / nu, j / nv)
      if (i === nu || j === nv) continue
      const a = j * (nu + 1) + i
      indices.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  g.setAttribute('shade', new THREE.Float32BufferAttribute(shades, 1))
  g.setIndex(indices)
  return g
}

/** 沿著曲線的管子，粗細可變：radius(t) 或固定值；兩端封口 */
export function tube(points, radius, { segments = 8, steps = 16 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points)
  const { normals, binormals } = curve.computeFrenetFrames(steps)
  const at = typeof radius === 'function' ? radius : () => radius
  return surface(segments, steps + 2, (u, v, p) => {
    const row = Math.round(v * (steps + 2))
    const k = THREE.MathUtils.clamp(row - 1, 0, steps)
    const r = row === 0 || row === steps + 2 ? 0 : at(k / steps)
    const a = u * Math.PI * 2
    p.copy(curve.getPointAt(k / steps)).addScaledVector(normals[k], Math.cos(a) * r).addScaledVector(binormals[k], Math.sin(a) * r)
  })
}

/** 原木、木柄：a → b，粗細不均勻，木紋沿著長邊；char = (0 ~ 1 沿著長度) → 燒黑的程度 */
export function log(a, b, radius, rng, { tone = 1, char = null } = {}) {
  const dir = new THREE.Vector3().subVectors(b, a)
  const length = dir.length()
  const matrix = new THREE.Matrix4().compose(a, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()), new THREE.Vector3(1, 1, 1))
  const phase = rng.range(0, 6)
  const [offU, offV] = [rng.next(), rng.next()]
  const rows = 8
  const g = surface(9, rows + 2, (u, v, p) => {
    const row = Math.round(v * (rows + 2))
    const t = THREE.MathUtils.clamp(row - 1, 0, rows) / rows
    const angle = -u * Math.PI * 2
    const r = row === 0 || row === rows + 2 ? 0 : radius * (1 + 0.1 * Math.sin(angle * 3 + phase + t * 4) + 0.06 * Math.sin(t * 17 + phase))
    p.set(Math.cos(angle) * r, t * length, Math.sin(angle) * r)
    return char ? 1 - 0.93 * char(t) : 1
  })
  const uv = g.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, offU + uv.getY(i) * length * 0.8, offV + uv.getX(i) * 0.22)
  g.computeVertexNormals()
  return paint(g, new THREE.Color(1.04, 1, 0.94).multiplyScalar(tone * rng.range(0.75, 1.05)), { matrix, isSmooth: true })
}

/**
 * 兩點之間的骨頭：中間細、兩端有關節
 * jag = 在 b 端斷掉：沒有關節，斷口是尖銳不齊的（傳入亂數）
 */
export function bone(a, b, radius, color, { knob = 1.7, segments = 8, jag = null } = {}) {
  const dir = new THREE.Vector3().subVectors(b, a)
  const length = dir.length()
  const k = radius * knob
  const end = jag
    ? [[radius * 0.95, length - k], [radius, length], [radius * 0.5, length - radius], [0, length - radius * 1.4]]
    : [[radius, length - k * 2], [k * 0.8, length - k * 0.9], [k, length - k * 0.2], [k * 0.75, length + k * 0.35], [0, length + k * 0.6]]
  const profile = [
    [0, -k * 0.6], [k * 0.75, -k * 0.35], [k, k * 0.2], [k * 0.8, k * 0.9], [radius, k * 2],
    [radius * 0.85, length / 2],
    ...end,
  ].map(([x, y]) => new THREE.Vector2(x, y))
  const g = new THREE.LatheGeometry(profile, segments)
  if (jag) {
    const pos = g.getAttribute('position')
    const teeth = Array.from({ length: segments }, () => jag.range(-1.6, 2.2) * radius)
    const row = profile.length
    for (let i = 0; i <= segments; i++) pos.setY(i * row + row - 3, length + teeth[i % segments])
    g.computeVertexNormals()
  }
  const matrix = new THREE.Matrix4().compose(a, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()), new THREE.Vector3(1, 1, 1))
  return paint(g, color, { matrix, isSmooth: true, shade: boneGrime })
}

/** 骨頭上一塊一塊的髒污（位置 → 亮度倍率） */
export function boneGrime(x, y, z) {
  return 0.78 + 0.22 * Math.sin(x * 61 + y * 43) * Math.sin(y * 57 - z * 49 + 1.3)
}

/** 幾何的頂點 → 物理用的凸包點（去掉重複的點） */
export function hullPoints(geometry, material) {
  const pos = geometry.getAttribute('position')
  const seen = new Set()
  const points = []
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)]
    const key = ((Math.round(x * 500) + 65536) * 131072 + Math.round(y * 500) + 65536) * 131072 + Math.round(z * 500)
    if (seen.has(key)) continue
    seen.add(key)
    points.push(x, y, z)
  }
  return Object.assign(new Float32Array(points), { material }) // material = 材質名稱（textures.js），打到時決定聲音
}
