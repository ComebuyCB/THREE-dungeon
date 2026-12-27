import * as THREE from 'three'
import { makeMatrix } from './geometry.js'
import { plank, paint, solid } from './parts.js'

/**
 * 廢墟裡的破木頭擺設：長桌、木板堆、靠牆的木板、木桶、木箱
 * 每個函式回傳（原點在地板上，+z = 正面）：
 *   parts：[材質名稱, 幾何, 遊戲物件會不會碰到][]
 *   circles：碰撞的圓 [{ x, z, r, dome?, top? }]，top = 跳上去站多高（不填 = 最高點）；只有 isClear = 不擋路，但其他擺設不能放在這裡（方的東西：圓只用來排位置、標 isClear，碰撞用 rects）
 *   rects：方的碰撞 [{ x, z, hw, hd, yaw?, top? }]（中心、x 與 z 方向的半長、再轉多少；top 同上）
 *   slopes：走得上去的斜面 [{ x, z, dx, dz, half, side, y0, y1 }]（見 firstPersonController.js）
 *   spots：可以放東西的地方 [{ kind, position }]（itemManager.js 用）；kind：'table' = 完整的桌面、'barrel' = 破木桶裡面、'top' = 其他平面
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)

const spot = (kind, x, y, z) => ({ kind, position: V(x, y, z) })

const pack = (timber, iron = []) => [...timber.map(g => ['timber', g, true]), ...iron.map(g => ['iron', solid(g, { isSmooth: true }), false])]

/**
 * 長木桌；kind：'collapsed' = 一邊的桌腳斷了、桌面斜倒在地上；'toppled' = 整張側翻；'broken' = 還站著，但缺一角、少一隻腳；'whole' = 完整的
 */
export function tableParts(kind, rng) {
  const l = rng.range(2.2, 2.8)
  const h = 0.76
  const thick = 0.055
  const boards = 4
  const bw = 0.21
  const width = boards * bw
  const parts = []
  const at = (g, p, r) => parts.push(g.applyMatrix4(makeMatrix(p, r)))

  // 桌面：4 條木板，角落的 2 條斷掉
  const side = rng.sign()
  for (let k = 0; k < boards; k++) {
    const order = side > 0 ? k : boards - 1 - k // 0 = 缺角的那一側
    const cut = kind === 'whole' ? 0 : order === 0 ? rng.range(0.45, 0.8) : order === 1 ? rng.range(0.15, 0.4) : 0
    const len = l - cut + rng.range(-0.02, 0.02)
    at(plank(len, thick, bw - 0.012, rng, { breakB: cut ? 0.2 : 0 }), V(-cut / 2, h - thick / 2, (k + 0.5) * bw - width / 2))
  }

  // 桌面下的橫木、桌腳、兩邊桌腳之間的橫桿
  const legX = l / 2 - 0.3
  ;[-legX, legX].forEach(x => at(plank(width - 0.06, 0.06, 0.09, rng), V(x, h - thick - 0.03, 0), { y: Math.PI / 2 }))
  const legH = h - thick - 0.06
  const isMissing = (sx, sz) => kind !== 'whole' && sx > 0 && (kind === 'collapsed' || sz === -side)
  ;[[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([sx, sz]) => {
    const isBroken = isMissing(sx, sz)
    const len = isBroken ? rng.range(0.12, 0.22) : legH
    at(plank(len, 0.085, 0.085, rng, { breakA: isBroken ? 0.09 : 0 }), V(sx * legX, h - thick - 0.06 - len / 2, sz * (width / 2 - 0.1)), { z: Math.PI / 2 })
  })
  if (kind !== 'collapsed') at(plank(legX * 2, 0.06, 0.07, rng), V(0, 0.3, 0))

  // 擺成倒下的樣子
  let pose = new THREE.Matrix4()
  const spots = []
  if (kind === 'collapsed') {
    // 以還在的桌腳底部為軸，往斷腳那邊倒，桌面的邊碰到地板
    const tilt = Math.atan2(h - 0.03, l / 2 + legX - 0.35)
    pose = new THREE.Matrix4().makeTranslation(-legX, 0, 0).multiply(new THREE.Matrix4().makeRotationZ(-tilt)).multiply(new THREE.Matrix4().makeTranslation(legX, 0, 0))
  } else if (kind === 'toppled') {
    pose = makeMatrix(V(0, width / 2, -h / 2), { x: Math.PI / 2 + rng.range(-0.04, 0.04) })
  } else {
    const name = kind === 'whole' ? 'table' : 'top'
    spots.push(spot(name, -l * 0.28, h, 0), spot(name, -l * 0.1, h, 0.1 * side), spot(name, -l * 0.18, h, -0.15))
  }
  parts.forEach(g => g.applyMatrix4(pose))

  // 掉在旁邊的斷腳
  for (let k = { collapsed: 2, whole: 0 }[kind] ?? 1; k > 0; k--) {
    parts.push(plank(rng.range(0.4, 0.55), 0.085, 0.085, rng, { breakB: 0.1 }).applyMatrix4(makeMatrix(V(l * rng.range(0.1, 0.4), 0.05, rng.sign() * rng.range(0.55, 0.75)), { y: rng.range(0, 3) })))
  }
  const circles = [-l / 3, 0, l / 3].map(x => ({ x, z: 0, r: 0.45 }))
  if (kind !== 'collapsed') return { parts: pack(parts), circles: circles.map(c => ({ ...c, isClear: true })), rects: [{ x: 0, z: 0, hw: l / 2, hd: kind === 'toppled' ? h / 2 : width / 2 }], spots }
  // 斜倒的桌面可以走上去：從桌面碰到地板的地方（低）到另一端（高），低的那端前面要留空位
  const high = V(-l / 2, h, 0).applyMatrix4(pose)
  const end = V(l / 2, h, 0).applyMatrix4(pose)
  const low = high.clone().lerp(end, Math.min(1, high.y / (high.y - end.y)))
  const slope = { x: (low.x + high.x) / 2, z: 0, dx: -1, dz: 0, half: (low.x - high.x) / 2, side: width / 2, y0: low.y, y1: high.y }
  return { parts: pack(parts), circles: [...circles.map(c => ({ ...c, isClear: true })), { x: low.x + 0.45, z: 0, r: 0.35, isClear: true }], slopes: [slope], spots }
}

/** 倒成一堆的木板 */
export function plankPileParts(rng) {
  const timber = []
  for (let k = 0, count = rng.int(6, 10); k < count; k++) {
    const layer = Math.floor(k / 2.5)
    const g = plank(rng.range(0.8, 1.7), rng.range(0.03, 0.045), rng.range(0.14, 0.22), rng, { breakB: rng.chance(0.5) ? rng.range(0.1, 0.25) : 0, breakA: rng.chance(0.2) ? 0.12 : 0 })
    const spread = 0.32 - layer * 0.05
    const position = V(rng.range(-0.2, 0.2), 0.03 + layer * 0.055 + rng.range(0, 0.02), rng.range(-spread, spread))
    timber.push(g.applyMatrix4(makeMatrix(position, { y: rng.range(-0.45, 0.45), z: rng.range(-0.04, 0.04), x: rng.range(-0.08, 0.08) })))
  }
  return { parts: pack(timber), circles: [{ x: 0, z: 0, r: 0.65, dome: { r: 0.75, y: 0, h: 0.22 } }], spots: [] }
}

/** 靠在牆上的幾片木板；原點在牆腳，+z = 往室內 */
export function leaningPlanksParts(rng) {
  const timber = []
  const count = rng.int(2, 4)
  const stand = new THREE.Matrix4().makeBasis(V(0, 1, 0), V(0, 0, 1), V(1, 0, 0)) // 木板立起來、寬面朝室內
  for (let k = 0; k < count; k++) {
    const len = rng.range(1.5, 2.3)
    const lean = rng.range(0.2, 0.32) // 往牆的方向斜多少（弧度）
    const g = plank(len, 0.04, rng.range(0.16, 0.24), rng, { breakB: rng.chance(0.6) ? rng.range(0.12, 0.3) : 0 })
    g.applyMatrix4(stand).applyMatrix4(new THREE.Matrix4().makeRotationZ(rng.range(-0.12, 0.12)))
    timber.push(g.applyMatrix4(makeMatrix(V((k - (count - 1) / 2) * 0.27, (Math.cos(lean) * len) / 2, (Math.sin(lean) * len) / 2 + 0.05), { x: -lean })))
  }
  const reach = Math.max(...timber.map(g => (g.computeBoundingBox(), g.boundingBox.max.z)))
  const wide = ((count - 1) / 2) * 0.27 + 0.13
  return { parts: pack(timber), circles: [{ x: 0, z: 0.35, r: 0.4, isClear: true }], rects: [{ x: 0, z: reach / 2, hw: wide, hd: reach / 2 }], spots: [] }
}

/** 木桶；kind：'standing'、'toppled'（倒在地上）、'broken'（站著，上半部的木條斷了、沒有蓋子） */
export function barrelParts(kind, rng) {
  const timber = []
  const iron = []
  const h = rng.range(0.8, 0.95)
  const R = rng.range(0.27, 0.32)
  const staves = 14
  const rows = 5
  const radius = y => R * (1 + 0.16 * (1 - (2 * y - 1) ** 2)) // 中間鼓起來
  for (let k = 0; k < staves; k++) {
    const a0 = (k / staves) * Math.PI * 2
    const a1 = a0 + (Math.PI * 2) / staves - 0.02
    const top = kind === 'broken' && rng.chance(0.7) ? rng.range(0.45, 0.8) : 0.9
    const positions = []
    const uvs = []
    const offV = rng.next()
    const p = (a, t, inset) => {
      const r = radius(t * top) - inset
      return [Math.cos(a) * r, t * top * h, Math.sin(a) * r]
    }
    const quad = (a, b, c, d, u0, u1) => {
      positions.push(...a, ...b, ...c, ...a, ...c, ...d)
      uvs.push(u0, offV, u1, offV, u1, offV + 0.13, u0, offV, u1, offV + 0.13, u0, offV + 0.13)
    }
    for (let j = 0; j < rows; j++) {
      const [t0, t1] = [j / rows, (j + 1) / rows]
      quad(p(a0, t0, 0), p(a0, t1, 0), p(a1, t1, 0), p(a1, t0, 0), t0 * 0.6, t1 * 0.6) // 外面
      quad(p(a1, t0, 0.025), p(a1, t1, 0.025), p(a0, t1, 0.025), p(a0, t0, 0.025), t0 * 0.6, t1 * 0.6) // 裡面
    }
    quad(p(a0, 1, 0), p(a0, 1, 0.025), p(a1, 1, 0.025), p(a1, 1, 0), 0, 0.03) // 上緣
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    timber.push(paint(g, new THREE.Color(1, 0.96, 0.9).multiplyScalar(rng.range(0.65, 1.05))))
  }

  // 底、蓋子：幾條長短不同的木板拼成圓
  ;(kind === 'broken' ? [0.06] : [0.06, h - 0.05]).forEach(y => {
    for (let k = 0; k < 7; k++) {
      const z = ((k + 0.5) / 7 - 0.5) * 2 * R * 0.95
      const edge = Math.abs(z) + (R * 1.9) / 14 // 木板的外緣（角不能凸出桶外）
      timber.push(plank(Math.sqrt((R * 1.02) ** 2 - edge * edge) * 2, 0.025, (R * 1.9) / 7 - 0.005, rng).translate(0, y, z))
    }
  })
  // 鐵箍
  ;[0.12, 0.36, 0.64, 0.88].forEach(t => {
    if (kind === 'broken' && t > 0.6) return
    const r = radius(t) + 0.006
    iron.push(new THREE.CylinderGeometry(r, r, 0.045, staves * 2, 1, true).translate(0, t * h, 0))
  })
  if (kind === 'toppled') {
    const pose = new THREE.Matrix4().makeTranslation(0, R * 1.16 + 0.01, h / 2).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).multiply(new THREE.Matrix4().makeRotationY(rng.range(0, 6)))
    ;[...timber, ...iron].forEach(g => g.applyMatrix4(pose))
  }
  const rects = kind === 'toppled' ? [{ x: 0, z: 0, hw: R * 1.16, hd: h / 2 }] : undefined // 倒下的桶：側面看是長方形
  return { parts: pack(timber, iron), circles: [{ x: 0, z: 0, r: kind === 'toppled' ? 0.48 : 0.38, isClear: kind === 'toppled' }], rects, spots: { standing: [spot('top', 0, h, 0)], broken: [spot('barrel', 0, 0.08, 0)] }[kind] ?? [] }
}

/** 木箱：角柱 + 橫木板；可能少幾片板子、沒有蓋子 */
export function crateParts(rng) {
  const timber = []
  const s = rng.range(0.55, 0.75)
  const rows = 4
  ;[[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([x, z]) => {
    timber.push(plank(s, 0.06, 0.06, rng).applyMatrix4(makeMatrix(V(x * (s / 2 - 0.03), s / 2, z * (s / 2 - 0.03)), { z: Math.PI / 2 })))
  })
  for (let side = 0; side < 4; side++) {
    for (let k = 0; k < rows; k++) {
      if (rng.chance(0.14)) continue // 少一片
      const isBroken = rng.chance(0.15)
      const g = plank(isBroken ? s * 0.6 : s, s / rows - 0.012, 0.025, rng, { breakB: isBroken ? 0.12 : 0 })
      g.translate(isBroken ? -s * 0.2 : 0, ((k + 0.5) * s) / rows, s / 2 + 0.005)
      timber.push(g.rotateY((side * Math.PI) / 2))
    }
  }
  const isOpen = rng.chance(0.4)
  for (let k = 0; k < rows; k++) {
    const z = ((k + 0.5) / rows - 0.5) * s
    timber.push(plank(s, 0.025, s / rows - 0.01, rng).translate(0, 0.03, z))
    if (!isOpen) timber.push(plank(s + 0.03, 0.028, s / rows - 0.01, rng).translate(0, s + 0.014, z))
  }
  return { parts: pack(timber), circles: [{ x: 0, z: 0, r: s * 0.62, isClear: true }], rects: [{ x: 0, z: 0, hw: s / 2 + 0.02, hd: s / 2 + 0.02 }], spots: isOpen ? [] : [spot('top', 0, s + 0.03, 0)] }
}
