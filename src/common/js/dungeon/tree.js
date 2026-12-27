import * as THREE from 'three'
import { surface, paint } from './parts.js'

/**
 * 中央大廳的大樹（hallStyle 'tree'）：從正中間的土裡長出來，穿過天花板的破洞，上面是一整片茂密的樹冠
 * 人在下面往上看：穿過破洞看到樹幹往上分枝、整個樹冠襯著夜空
 * - 樹幹、樹根：材質 timber（木紋沿著長邊，火把照得到）
 * - 天花板上面的樹枝：材質 canopyWood、葉子：另一個 VineBatch（材質 canopy），跟藤蔓一樣是立體的葉子
 *   火把照不到那裡：月光的明暗直接畫在頂點顏色上（不受光的材質），襯著夜空才看得出輪廓
 * 原點 = 圖塊中央的地板
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
export const TREE = { radius: 1.25, soil: 6 } // 樹幹底部的半徑、樹下那片土的範圍（正方形的半邊）
/** 樹下的土堆：越靠樹越高（中間約 0.55 m）；跟玩家走路用的 dome 碰撞同一個形狀 */
export const HILL = { r: 5.6, y: -0.3, h: 0.85 }
export const hillAt = (x, z) => Math.max(0, HILL.y + HILL.h * Math.sqrt(Math.max(0, 1 - (x * x + z * z) / HILL.r ** 2)))
const MOON = new THREE.Vector3(0.4, 1, 0.3).normalize() // 月光從哪裡照下來（只用來畫明暗）

/**
 * @param {ReturnType<import('./random.js').createRandom>} rng
 * @param {number} ceiling 天花板高度
 * @param {import('./vines.js').VineBatch} leaves 葉子加在這裡
 * @returns {{ parts: [string, THREE.BufferGeometry, boolean][], circles: object[], top: number }}
 */
export function* treeSteps(rng, ceiling, leaves) {
  const parts = []
  const bark = new THREE.Color(0.62, 0.52, 0.42)
  const add = (points, radius, isSolid = false, tone = 1, key = 'timber', bumps = 0) => parts.push([key, barkTube(points, radius, bark.clone().multiplyScalar(tone * rng.range(0.85, 1.05)), key === 'canopyWood', bumps, rng), isSolid])

  // 1. 樹幹：微微彎曲，往上越來越細，穿過天花板之後再長一段
  const top = ceiling + rng.range(4.5, 5.5)
  const lean = new THREE.Vector2(rng.range(-0.5, 0.5), rng.range(-0.5, 0.5))
  const trunk = Array.from({ length: 9 }, (_, k) => {
    const t = k / 8
    const bend = Math.sin(t * Math.PI * 1.3 + rng.range(0, 1)) * 0.35
    return V(lean.x * t * t + bend * 0.4, -0.3 + t * (top + 0.3), lean.y * t * t + bend * 0.25)
  })
  // 天花板下面（火把照得到）與上面（月光）分成兩段，接在一起的地方重疊一點
  const trunkRadius = t => TREE.radius * (1 - t * 0.55) * (1 + 0.35 * Math.max(0, 1 - t * 8)) // 根部張開一點
  const cut = Math.ceil(((ceiling + 0.3 + 0.3) / (top + 0.3)) * 8) // 第一個在天花板上面的點
  add(trunk.slice(0, cut + 1), t => trunkRadius((t * cut) / 8), true, 1, 'timber', 0.12)
  add(trunk.slice(cut - 1), t => trunkRadius((cut - 1 + t * (9 - cut)) / 8) * 0.99, false, 0.12, 'canopyWood', 0.12)
  const trunkAt = y => {
    const k = THREE.MathUtils.clamp((y + 0.3) / (top + 0.3), 0, 1) * 8
    const a = trunk[Math.floor(k)]
    const b = trunk[Math.min(8, Math.floor(k) + 1)]
    return a.clone().lerp(b, k - Math.floor(k))
  }

  // 2. 樹根：從樹幹底部往外爬，一半埋在土裡
  const circles = [{ type: 'circle', x: 0, z: 0, r: TREE.radius * 1.05 }]
  const roots = rng.int(13, 17)
  for (let k = roots; k > 0; k--) {
    if (k % 4 === 0) yield
    const a = (k / roots) * Math.PI * 2 + rng.range(-0.2, 0.2)
    const length = rng.range(2, 4.4) * (k % 2 ? 1 : 0.65)
    const dir = V(Math.sin(a), 0, Math.cos(a))
    const points = Array.from({ length: 6 }, (_, n) => {
      const t = n / 5
      const side = V(dir.z, 0, -dir.x).multiplyScalar(Math.sin(t * 3 + k) * 0.25)
      const p = dir.clone().multiplyScalar(TREE.radius * 0.6 + t * length).add(side)
      return p.setY(hillAt(p.x, p.z) + 0.5 * (1 - t) ** 1.5 - 0.05)
    })
    const r = rng.range(0.36, 0.55) * (k % 2 ? 1 : 0.75) // 起點很粗，往外很快變細
    add(points, t => r * (1 - 0.85 * t ** 0.6), false, 0.9, 'timber', 0.3) // 不圓：截面凹凸不平
    const mid = points[2]
    circles.push({ type: 'circle', x: mid.x, z: mid.z, r: r * 1.2, dome: { r: r * 1.4, y: hillAt(mid.x, mid.z), h: r * 1.2 } }) // 樹根踩得上去
  }

  // 3. 樹枝：天花板上面分出幾根大枝，再分小枝；枝頭與枝上長滿葉子
  const clusters = []
  const branch = (from, dir, length, radius, depth) => {
    const points = Array.from({ length: 5 }, (_, n) => {
      const t = n / 4
      return from.clone().addScaledVector(dir, t * length).add(V(0, Math.sin(t * Math.PI) * length * 0.08, 0))
    })
    add(points, t => radius * (1 - t * 0.7), false, 0.12, 'canopyWood', 0.1)
    const end = points[4]
    clusters.push({ at: end, r: 1.1 + depth * 0.4 })
    if (depth > 0) {
      for (let k = rng.int(2, 3); k > 0; k--) {
        const t = rng.range(0.45, 0.85)
        const start = from.clone().addScaledVector(dir, t * length)
        const next = dir.clone().add(V(rng.range(-0.8, 0.8), rng.range(0, 0.6), rng.range(-0.8, 0.8))).normalize()
        branch(start, next, length * rng.range(0.45, 0.65), radius * 0.55, depth - 1)
      }
    } else clusters.push({ at: points[2], r: 0.9 })
  }
  const count = rng.int(8, 10)
  for (let k = 0; k < count; k++) {
    const y = ceiling + 0.8 + (k / count) * (top - ceiling - 1.2)
    const a = (k / count) * Math.PI * 2 * 1.6 + rng.range(-0.4, 0.4)
    const dir = V(Math.sin(a), rng.range(0.35, 0.8), Math.cos(a)).normalize()
    branch(trunkAt(y), dir, rng.range(4, 6), TREE.radius * 0.32, 1)
    yield
  }
  clusters.push({ at: V(trunk[8].x, top + 0.6, trunk[8].z), r: 2 }) // 樹頂
  // 再補幾團把樹冠填滿：整個樹冠是一個扁的圓球
  const middle = V(trunk[8].x * 0.6, (ceiling + top) / 2 + 1.2, trunk[8].z * 0.6)
  for (let k = 0; k < 44; k++) {
    const a = rng.range(0, Math.PI * 2)
    const d = Math.sqrt(rng.next()) * 7
    clusters.push({ at: middle.clone().add(V(Math.sin(a) * d, rng.range(-1.6, 2.6) * (1 - d / 10), Math.cos(a) * d)), r: rng.range(1.4, 2) })
  }
  // 天花板下面：一兩根枯掉的短枝
  for (let k = rng.int(1, 2); k > 0; k--) {
    const a = rng.range(0, Math.PI * 2)
    const start = trunkAt(rng.range(3.5, ceiling - 1.5))
    add([start, start.clone().add(V(Math.sin(a) * 0.7, 0.35, Math.cos(a) * 0.7)), start.clone().add(V(Math.sin(a) * 1.3, 0.5, Math.cos(a) * 1.3))], t => 0.09 * (1 - t * 0.8), false, 0.8)
  }

  // 4. 葉子：每一團是一個球，裡面隨機撒葉子（外面多、裡面少）
  for (const [c, { at, r }] of clusters.entries()) {
    if (c % 8 === 7) yield
    const n = Math.round(r * r * 45)
    for (let k = 0; k < n; k++) {
      const dir = V(rng.range(-1, 1), rng.range(-0.6, 1), rng.range(-1, 1)).normalize()
      const base = at.clone().addScaledVector(dir, r * Math.cbrt(rng.range(0.25, 1)))
      const tip = V(rng.range(-1, 1), rng.range(-1, 0.4), rng.range(-1, 1)).normalize()
      const normal = dir.clone().addScaledVector(tip, -dir.dot(tip)).normalize()
      if (normal.lengthSq() < 0.01) continue
      const light = 0.45 + 0.75 * Math.abs(normal.dot(MOON)) // 正對月光的葉子亮
      const inside = 0.55 + 0.45 * ((base.distanceTo(at) / r) ** 2) // 樹冠裡面暗
      const color = new THREE.Color().setHSL(rng.range(0.25, 0.38), rng.range(0.15, 0.3), rng.range(0.012, 0.026) * light * inside)
      leaves.leaf(base, tip, normal, rng.range(0.22, 0.38), color)
    }
  }
  return { parts, circles, top }
}

/**
 * 樹皮的管子：木紋沿著長邊（貼圖的 u 沿著長邊、v 繞一圈）
 * bumps = 截面不圓的程度（幾個起伏疊在一起，沿著長度慢慢扭轉；樹根、樹幹用）
 */
function barkTube(points, radius, color, isMoonlit, bumps, rng) {
  const steps = Math.max(8, points.length * 3)
  const segments = bumps ? 16 : 12
  const curve = new THREE.CatmullRomCurve3(points)
  const { normals, binormals } = curve.computeFrenetFrames(steps)
  const waves = Array.from({ length: 3 }, (_, k) => ({ n: k + 2, phase: rng.range(0, 6.3), twist: rng.range(-2, 2), amp: rng.range(0.5, 1) / (k + 1) }))
  const g = surface(segments, steps + 2, (u, v, p) => {
    const row = Math.round(v * (steps + 2))
    const k = THREE.MathUtils.clamp(row - 1, 0, steps)
    const t = k / steps
    const a = u * Math.PI * 2
    const shape = 1 + bumps * waves.reduce((sum, w) => sum + w.amp * Math.sin(w.n * a + w.phase + w.twist * t), 0) * 0.6
    const r = row === 0 || row === steps + 2 ? 0 : radius(t) * shape
    p.copy(curve.getPointAt(t)).addScaledVector(normals[k], Math.cos(a) * r).addScaledVector(binormals[k], Math.sin(a) * r)
  })
  const length = new THREE.CatmullRomCurve3(points).getLength()
  const uv = g.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * length * 0.5, uv.getX(i) * 0.9)
  g.computeVertexNormals()
  const flat = g.toNonIndexed() // 平滑法線留著；先拆開，明暗才對得上頂點的順序
  g.dispose()
  const normal = flat.getAttribute('normal')
  const shade = isMoonlit ? (x, y, z, i) => 0.5 + 0.7 * Math.max(0, normal.getX(i) * MOON.x + normal.getY(i) * MOON.y + normal.getZ(i) * MOON.z) : null
  return paint(flat, color, { isSmooth: true, shade })
}
