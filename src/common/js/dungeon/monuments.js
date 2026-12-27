import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { makeMatrix, rockGeometry } from './geometry.js'
import { solid, surface, tube, log } from './parts.js'
import { poolParts, lecternParts, openBook } from './shrines.js'

/**
 * 石雕：雕像（騎士、戴面罩的兜帽修士）、墓碑、鏟子；墓碑下面整片的土見 soil.js
 * 每個函式回傳（原點在地板上，+z = 正面）：
 *   parts：[材質名稱, 幾何, 遊戲物件會不會碰到][]；circles：碰撞的圓 [{ x, z, r, dome?, top?, isTall?, isClear? }]，top = 跳上去站多高（不填 = 最高點）；rects：方的碰撞（格式見 furniture.js），被它取代的圓標 isClear（只用來排位置）
 * variant = 第幾款（propPool.js），決定哪一種墓碑、雕像的頭有沒有斷
 * 沒有影子，所以凹處（衣褶、頭盔的縫、碑面的凹版）直接用頂點顏色壓暗
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const { smoothstep, lerp, clamp } = THREE.MathUtils
const TAU = Math.PI * 2
export const STATUE_SCALE = 1.28 // 雕像整座放大多少（下面的數字是 2.6 m 高的尺寸）
export const STATUE_RADIUS = 0.7 * STATUE_SCALE // 碰撞半徑
export const SHRINE_FRONT = 1.72 // 水池、書台桌的中心在雕像前面多遠（公尺）

/** 依 [高度比例 0 ~ 1, 值] 的表內插 */
function curve(table) {
  return t => {
    let k = 0
    while (k < table.length - 2 && t > table[k + 1][0]) k++
    const [[t0, a], [t1, b]] = [table[k], table[k + 1]]
    return lerp(a, b, smoothstep(clamp((t - t0) / (t1 - t0), 0, 1), 0, 1))
  }
}

/**
 * 繞一圈的布料：y0 ~ y1，rx / rz = 高度比例 → 半徑，fold = 高度比例 → 衣褶深度
 * 褶子的凹處比較暗
 */
function cloth(y0, y1, rx, rz, fold, rng, { pleats = 9, z = () => 0 } = {}) {
  const [p1, p2, p3] = [rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)]
  return surface(84, 30, (u, v, p) => {
    const a = u * TAU
    const w = Math.sin(a * 2 + p3 + v * 2) * 0.35 + v * 0.5 // 褶子不是完全直的
    const wave = 0.65 * Math.cos(a * pleats + p1 + w) + 0.35 * Math.cos(a * (pleats * 2 - 1) + p2 - w * 2)
    const f = fold(v)
    p.set(Math.sin(a) * (rx(v) + wave * f), lerp(y0, y1, v), Math.cos(a) * (rz(v) + wave * f) + z(v))
    return 1 - clamp((0.25 - wave) * f * 16, 0, 0.72)
  })
}

// ================= 雕像 =================

/**
 * 雕像：刻著線腳的台座 + 石像，高約 3.3 m；kind：
 *   'knight'：雙手拄著石劍的騎士、'swordKnight'：手裡是真的鐵劍（遊戲物件，這裡沒有劍）、'ironKnight'：鐵做的盔甲、手裡沒有劍
 *   'monk'：祈禱的修士，前面有乾的水池、'fountain'：水池有水、'scholar'：拿著書的修士，前面有書台桌
 * 騎士、修士有些頭斷了，掉在台座旁邊（variant % 3 === 2）
 * 另外回傳 focus：互動的位置（劍柄、水面、桌面的中央）
 */
export function statueParts(kind, rng, variant = 0) {
  const parts = []
  const isIron = kind === 'ironKnight'
  const add = (geometry, { isSmooth = true, tone = 1, isSolid = false, matrix = null, key = 'statue' } = {}) => parts.push([key, solid(geometry, { matrix, tone: tone * rng.range(0.93, 1.05), isSmooth }), isSolid])
  const box = (w, h, d, x, y, z, options) => add(new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.14).translate(x, y, z), { isSmooth: false, ...options })

  // 台座：兩階、腰身、上面的線腳；正面一塊凹下去的銘牌
  box(1.18, 0.16, 1.18, 0, 0.08, 0, { isSolid: true })
  box(1.04, 0.1, 1.04, 0, 0.21, 0)
  box(0.86, 0.36, 0.86, 0, 0.42, 0, { isSolid: true, tone: 0.92 })
  box(0.94, 0.06, 0.94, 0, 0.6, 0)
  box(1.02, 0.08, 1.02, 0, 0.67, 0, { isSolid: true })
  frame(box, 0.6, 0.26, 0.42, 0.435)
  inscription(rng, 0.46, 0.15, 0.42, 0.434).forEach(g => parts.push(['statue', g, false]))

  const top = new THREE.Matrix4().makeTranslation(0, 0.71, 0)
  const put = (geometry, options = {}) => add(geometry, { ...options, matrix: options.matrix ? top.clone().multiply(options.matrix) : top })
  const isKnight = kind.toLowerCase().includes('knight')
  const isBroken = ['knight', 'monk'].includes(kind) && variant % 3 === 2
  const head = isKnight ? knight(put, rng, { hasSword: kind === 'knight', key: isIron ? 'steel' : 'statue' }) : monk(put, rng, kind === 'scholar')
  const circles = [{ x: 0, z: 0, r: 0.7, top: 0.71, isTall: true, isClear: true }, { x: 0, z: 0, r: 0.24, top: 2.5 }] // 台座（方的，見 rects）站得上去，中間的石像會擋住
  const rects = [{ x: 0, z: 0, hw: 0.59, hd: 0.59, top: 0.71 }].map(c => ({ ...c, hw: c.hw * STATUE_SCALE, hd: c.hd * STATUE_SCALE, top: c.top * STATUE_SCALE }))
  if (isBroken) {
    // 斷頭：脖子留下粗糙的斷面，頭滾在台座前面
    put(rockGeometry(0.085, rng, { detail: 1, flat: 0.5 }), { matrix: makeMatrix(V(0, 1.5, 0.01)), isSmooth: false, tone: 1.15 })
    const side = rng.sign()
    const at = V(side * 0.32, 0.15, 0.82)
    const fallen = makeMatrix(at, { y: side * rng.range(0.2, 0.9), z: side * 1.35, x: rng.range(-0.2, 0.2) }).multiply(new THREE.Matrix4().makeTranslation(0, -1.68, 0))
    head.forEach(([g, options]) => add(g, { ...options, matrix: fallen }))
    circles.push({ x: at.x, z: at.z, r: 0.2, top: 0.28 })
    for (let k = 0; k < 5; k++) add(rockGeometry(rng.range(0.025, 0.06), rng, { detail: 0 }), { isSmooth: false, matrix: makeMatrix(V(at.x + rng.range(-0.35, 0.3), 0.02, at.z + rng.range(-0.12, 0.2))) })
  } else head.forEach(([g, options]) => put(g, options))
  parts.forEach(([, g]) => g.scale(STATUE_SCALE, STATUE_SCALE, STATUE_SCALE))
  const all = circles.map(c => ({ ...c, x: c.x * STATUE_SCALE, z: c.z * STATUE_SCALE, r: c.r * STATUE_SCALE, top: c.top * STATUE_SCALE }))
  if (isKnight) return { parts, circles: all, rects, focus: V(0, 1.79, 0.35).multiplyScalar(STATUE_SCALE) }
  // 修士前面的水池、書台桌
  const front = kind === 'scholar' ? lecternParts(rng) : poolParts(rng, kind === 'fountain')
  front.parts.forEach(([key, g, isSolid]) => parts.push([key, g.translate(0, 0, SHRINE_FRONT), isSolid]))
  front.circles.forEach(c => all.push({ ...c, z: c.z + SHRINE_FRONT }))
  front.rects?.forEach(c => rects.push({ ...c, z: c.z + SHRINE_FRONT }))
  return { parts, circles: all, rects, focus: front.focus.clone().setZ(front.focus.z + SHRINE_FRONT) }
}

/** 騎士（腳底 y = 0，高約 1.9 m）；回傳頭的零件 [幾何, 選項][] */
function knight(putPart, rng, { hasSword, key }) {
  const put = (geometry, options = {}) => putPart(geometry, { key, ...options })
  // 戰袍的下襬、腳、腰帶
  put(cloth(0.06, 1.04, curve([[0, 0.29], [0.6, 0.235], [1, 0.185]]), curve([[0, 0.23], [0.6, 0.185], [1, 0.14]]), v => 0.026 * (1 - v) ** 0.7, rng), { isSolid: true })
  ;[-1, 1].forEach(s => {
    put(new THREE.SphereGeometry(1, 16, 10).scale(0.068, 0.06, 0.16).rotateY(s * 0.25).translate(s * 0.12, 0.045, 0.2))
    for (let k = 0; k < 4; k++) put(new THREE.TorusGeometry(0.052 - k * 0.006, 0.008, 6, 14).scale(1.25, 1.05, 1).rotateY(s * 0.25).translate(s * (0.125 + k * 0.009), 0.045, 0.22 + k * 0.032), { tone: 0.8 })
  })
  put(new THREE.TorusGeometry(0.175, 0.022, 8, 36).rotateX(Math.PI / 2).scale(1.06, 1.3, 0.83).translate(0, 1.03, 0), { tone: 0.85 })
  // 胸甲：中間一道稜線
  const rx = curve([[0, 0.18], [0.55, 0.245], [0.85, 0.22], [1, 0.1]])
  const rz = curve([[0, 0.135], [0.5, 0.175], [0.85, 0.135], [1, 0.085]])
  put(surface(48, 18, (u, v, p) => {
    const a = u * TAU
    const ridge = Math.exp(-((Math.atan2(Math.sin(a), Math.cos(a)) / 0.16) ** 2)) * 0.02 * Math.sin(v * Math.PI)
    p.set(Math.sin(a) * rx(v), lerp(1.02, 1.53, v), Math.cos(a) * rz(v) + ridge)
    return 1 - 0.35 * smoothstep(v, 0.85, 1)
  }), { isSolid: true })
  // 披風：背後一整片，外側有褶、內側貼著身體
  const [c1, c2] = [rng.range(0, 6), rng.range(0, 6)]
  put(surface(72, 26, (u, v, p) => {
    const isOuter = u <= 0.5
    const s = isOuter ? u * 2 : 2 - u * 2 // 0 → 1 = 右邊 → 左邊
    const a = Math.PI * (0.42 + s * 1.16)
    const wave = Math.cos(s * 34 + c1 + v) * 0.6 + Math.cos(s * 55 + c2) * 0.4
    const grow = (1 - v) ** 1.2
    const r = isOuter ? 0 : 0.028
    p.set(Math.sin(a) * (0.285 + grow * 0.1 - r + wave * 0.024 * grow), lerp(0.03, 1.47, v), Math.cos(a) * (0.2 + grow * 0.13 - r + wave * 0.024 * grow) - 0.01)
    return isOuter ? 1 - clamp((0.2 - wave) * grow * 0.55, 0, 0.65) : 0.3
  }))
  // 肩甲：三片疊起來；手臂、手肘、手
  ;[-1, 1].forEach(s => {
    for (let k = 0; k < 3; k++) {
      put(new THREE.SphereGeometry(0.115 - k * 0.012, 20, 10, 0, TAU, 0, Math.PI * 0.55).scale(1, 0.85, 1.08).rotateZ(-s * (0.35 + k * 0.28)).translate(s * (0.25 + k * 0.032), 1.39 - k * 0.055, 0.005), { tone: 1 - k * 0.12 })
    }
    put(tube([V(s * 0.3, 1.36, 0), V(s * 0.345, 1.2, 0.03), V(s * 0.32, 1.1, 0.11), V(s * 0.19, 1.09, 0.25), V(s * 0.055, 1.115, 0.325)], t => 0.066 - t * 0.02, { segments: 14, steps: 22 }))
    put(new THREE.SphereGeometry(0.07, 14, 10).scale(1, 1, 0.9).translate(s * 0.332, 1.12, 0.075))
    put(tube([V(s * 0.16, 1.095, 0.27), V(s * 0.09, 1.11, 0.31)], t => 0.066 - t * 0.016, { segments: 14, steps: 4 }), { tone: 0.9 }) // 護腕
    // 手指：四根繞過劍柄
    for (let f = 0; f < 4; f++) {
      const y = 1.145 - f * 0.021 - (s > 0 ? 0 : 0.085) + 0.02
      put(tube([V(s * 0.06, y, 0.315), V(s * 0.042, y, 0.375), V(-s * 0.012, y - 0.003, 0.39), V(-s * 0.035, y - 0.004, 0.365)], 0.0125, { segments: 8, steps: 8 }))
    }
    put(new THREE.SphereGeometry(0.045, 12, 8).scale(0.8, 1.05, 0.9).translate(s * 0.05, (s > 0 ? 1.135 : 1.05), 0.325))
  })
  // 劍：菱形劍身插在台座上、護手兩端有球、握柄、劍首
  if (hasSword) {
    const blade = new THREE.CylinderGeometry(0.052, 0.034, 0.93, 4).rotateY(Math.PI / 4).scale(1, 1, 0.34)
    put(blade.translate(0, 0.47, 0.35), { isSmooth: false, tone: 0.95 })
    put(tube([V(-0.17, 0.925, 0.35), V(-0.08, 0.945, 0.35), V(0.08, 0.945, 0.35), V(0.17, 0.925, 0.35)], 0.019, { steps: 10 }))
    ;[-1, 1].forEach(s => put(new THREE.SphereGeometry(0.028, 12, 8).translate(s * 0.175, 0.925, 0.35)))
    put(new THREE.CylinderGeometry(0.018, 0.02, 0.28, 10).translate(0, 1.08, 0.35))
    put(new THREE.SphereGeometry(0.036, 14, 10).scale(1, 1, 0.65).translate(0, 1.235, 0.35))
  }

  // 頭盔：桶形、正面有稜、一道黑色的眼縫、透氣孔
  const head = []
  const wide = curve([[0, 0.118], [0.15, 0.125], [0.7, 0.128], [0.88, 0.1], [1, 0.0]])
  head.push([surface(72, 40, (u, v, p) => {
    const a = u * TAU
    const front = Math.atan2(Math.sin(a), Math.cos(a))
    const y = lerp(1.5, 1.86, v)
    const slit = (1 - smoothstep(Math.abs(y - 1.715), 0.008, 0.016)) * (1 - smoothstep(Math.abs(front), 0.95, 1.1)) * smoothstep(Math.abs(front), 0.05, 0.12)
    const rim = Math.exp(-(((y - 1.715) / 0.03) ** 2)) * 0.007 * (Math.abs(front) < 1.25 ? 1 : 0)
    const r = wide(v) + rim - slit * 0.03
    p.set(Math.sin(a) * r, y, Math.cos(a) * r * 1.15 + Math.exp(-((front / 0.2) ** 2)) * 0.02 * (1 - smoothstep(v, 0.75, 1)))
    return 1 - slit * 0.97
  }), {}])
  head.push([new RoundedBoxGeometry(0.02, 0.27, 0.016, 2, 0.005).rotateX(-0.03).translate(0, 1.64, 0.163), { isSmooth: false, tone: 1.08 }])
  head.push([new THREE.TorusGeometry(0.121, 0.011, 8, 32).rotateX(Math.PI / 2).scale(1, 1, 1.16).translate(0, 1.515, 0.004), {}])
  for (let k = 0; k < 10; k++) {
    const [c, r] = [k % 5, Math.floor(k / 5)]
    const a = (r ? 1 : -1) * (0.28 + (c % 3) * 0.17 + (c > 2 ? 0.08 : 0))
    head.push([new THREE.SphereGeometry(0.0075, 6, 5).translate(Math.sin(a) * 0.127, 1.6 + (c > 2 ? 0.032 : 0), Math.cos(a) * 0.146 + 0.004), { tone: 0.05 }])
  }
  return head.map(([g, options]) => [g, { key, ...options }])
}

/** 兜帽修士（高約 1.85 m），雙手合十或捧著一本打開的書；回傳頭的零件 */
function monk(put, rng, hasBook = false) {
  put(cloth(0, 1.46, curve([[0, 0.36], [0.35, 0.27], [0.7, 0.225], [0.88, 0.255], [1, 0.1]]), curve([[0, 0.31], [0.35, 0.235], [0.7, 0.185], [0.88, 0.165], [1, 0.1]]), v => 0.036 * (1 - v) ** 0.8 + 0.004 * (1 - v), rng, { pleats: 10 }), { isSolid: true })
  put(tube(Array.from({ length: 13 }, (_, k) => {
    const a = (k / 12) * TAU
    return V(Math.sin(a) * 0.252, 0.93 + Math.cos(a) * -0.012, Math.cos(a) * 0.212)
  }), 0.015, { steps: 48 }), { tone: 0.9 }) // 腰繩
  ;[0.03, 0.065].forEach((x, k) => put(tube([V(x, 0.92, 0.215), V(x + 0.01, 0.7, 0.262), V(x + 0.005, 0.5 + k * 0.08, 0.292)], t => 0.011 + (t > 0.93 ? 0.01 : 0), { steps: 16 }), { tone: 0.9 }))
  if (hasBook) {
    // 兩手往前捧著書
    ;[-1, 1].forEach(s => {
      put(tube([V(s * 0.13, 1.35, -0.01), V(s * 0.26, 1.28, 0), V(s * 0.31, 1.12, 0.07), V(s * 0.25, 1.02, 0.2), V(s * 0.15, 1.04, 0.31)], t => 0.05 + 0.035 * smoothstep(t, 0, 0.3) + t * 0.004, { segments: 18, steps: 20 }))
      put(tube([V(s * 0.23, 1, 0.2), V(s * 0.2, 0.85, 0.2), V(s * 0.18, 0.74, 0.2)], t => 0.066 * (1 - t) + 0.012, { segments: 12, steps: 10 }), { tone: 0.85 })
      put(new THREE.SphereGeometry(1, 14, 10).scale(0.034, 0.02, 0.06).translate(s * 0.13, 1.065, 0.36))
      for (let f = 0; f < 4; f++) put(tube([V(s * 0.15, 1.05, 0.35 + f * 0.02), V(s * 0.18, 1.08, 0.37 + f * 0.02), V(s * 0.165, 1.115, 0.375 + f * 0.02)], 0.0095, { segments: 7, steps: 4 }))
    })
    openBook(0.3, 0.2).forEach(g => put(g.applyMatrix4(makeMatrix(V(0, 1.09, 0.375), { x: 0.5 })), { isSmooth: false, tone: 1.12 }))
  } else {
    // 寬袖子垂下來，雙手合十
    ;[-1, 1].forEach(s => {
      put(tube([V(s * 0.13, 1.35, -0.01), V(s * 0.25, 1.29, 0), V(s * 0.3, 1.14, 0.06), V(s * 0.23, 1.04, 0.18), V(s * 0.085, 1.1, 0.275)], t => 0.05 + 0.035 * smoothstep(t, 0, 0.3) + t * 0.006, { segments: 18, steps: 20 }))
      put(tube([V(s * 0.21, 1.02, 0.18), V(s * 0.17, 0.87, 0.19), V(s * 0.15, 0.76, 0.2)], t => 0.066 * (1 - t) + 0.012, { segments: 12, steps: 10 }), { tone: 0.85 }) // 垂下的袖口
      put(new THREE.SphereGeometry(0.062, 12, 8).scale(1, 1, 0.3).rotateY(s * 1.1).translate(s * 0.074, 1.105, 0.29), { tone: 0.12 }) // 袖口裡面
      put(new THREE.SphereGeometry(1, 14, 10).scale(0.02, 0.062, 0.04).rotateX(0.35).translate(s * 0.02, 1.16, 0.315))
      for (let f = 0; f < 4; f++) put(tube([V(s * 0.016, 1.19, 0.305 + f * 0.015), V(s * 0.013, 1.265 - Math.abs(f - 1.4) * 0.01, 0.335 + f * 0.013)], 0.0095, { segments: 7, steps: 4 }))
    })
  }

  // 兜帽：前面開口凹進去、很暗；裡面是沒有五官的面罩
  const bow = makeMatrix(V(0, 1.48, 0), { x: 0.24 }).multiply(new THREE.Matrix4().makeTranslation(0, -1.48, 0))
  const head = []
  head.push([surface(64, 44, (u, v, p) => {
    const a = u * TAU
    const front = Math.atan2(Math.sin(a), Math.cos(a))
    const lat = (v - 0.5) * Math.PI
    const c = Math.cos(lat)
    let x = Math.sin(a) * c * 0.165
    let y = Math.sin(lat) * 0.215
    let z = Math.cos(a) * c * 0.185
    if (z < 0 && y > 0) y += -z * 0.25 // 後面尖起來
    const rim = Math.hypot(x / 0.098, (y + 0.02) / 0.135)
    const hole = Math.abs(front) < 1.5 && z > 0 ? 1 - smoothstep(rim, 0.82, 1) : 0
    if (z > 0) z += Math.exp(-(((rim - 1.1) / 0.16) ** 2)) * 0.028 // 帽沿往前
    z -= hole * 0.15
    const fold = Math.sin(y * 70 + a * 3) * 0.004 * (z < 0.05 ? 1 : 0)
    p.set(x + x * fold * 4, y + 1.63, z + fold)
    return (1 - hole * 0.93) * (y < -0.15 ? 0.75 : 1)
  }).applyMatrix4(bow), {}])
  head.push([surface(40, 32, (u, v, p) => {
    const a = u * TAU
    const lat = (v - 0.5) * Math.PI
    const x = Math.sin(a) * Math.cos(lat) * 0.092
    const y = Math.sin(lat) * 0.128
    let z = Math.cos(a) * Math.cos(lat) * 0.075
    if (z > 0) z += Math.exp(-((x / 0.016) ** 2)) * 0.012 * Math.cos(lat) // 中間一道稜線
    const edge = Math.hypot(x / 0.092, y / 0.128)
    p.set(x, y + 1.61, z + 0.062)
    return 0.72 - 0.4 * smoothstep(edge, 0.75, 1) // 越靠近帽子越暗
  }).applyMatrix4(bow), {}])
  // 面罩的邊框與兩側的鉚釘
  head.push([tube(Array.from({ length: 25 }, (_, k) => {
    const a = (k / 24) * TAU
    return V(Math.sin(a) * 0.077, 1.61 + Math.cos(a) * 0.108, 0.1)
  }), 0.0065, { segments: 6, steps: 48 }).applyMatrix4(bow), { tone: 0.8 }])
  ;[-1, 1].forEach(s => head.push([new THREE.SphereGeometry(0.0095, 10, 8).translate(s * 0.066, 1.61, 0.112).applyMatrix4(bow), { tone: 0.95 }]))
  return head
}

// ================= 墓碑 =================

/** 碑面的外框：四條邊，中心 (0, y)，貼在 z 這個平面上 */
function frame(box, w, h, y, z) {
  ;[-1, 1].forEach(s => {
    box(0.03, h, 0.022, (s * (w - 0.03)) / 2, y, z)
    box(w, 0.03, 0.022, 0, y + (s * (h - 0.03)) / 2, z)
  })
}

/** 刻的字：一行行長短不一的深色刻痕（看不懂的古文），範圍 w × h、中心 (0, y)，貼在 z 這個平面上 */
function inscription(rng, w, h, y, z) {
  const list = []
  const rows = Math.max(1, Math.round(h / 0.052))
  for (let r = 0; r < rows; r++) {
    const line = w * rng.range(0.65, 1)
    for (let x = -line / 2; x < line / 2; ) {
      const size = rng.range(0.008, 0.022)
      if (rng.chance(0.84)) {
        const cy = y + h / 2 - ((r + 0.5) * h) / rows
        const stroke = (sw, sh, dx, dy) => list.push(solid(new THREE.BoxGeometry(sw, sh, 0.004).translate(x + size / 2 + dx, cy + dy, z), { tone: 0.13 }))
        stroke(0.0055, 0.028, -size / 2 + 0.003, 0)
        if (rng.chance(0.65)) stroke(size, 0.0055, 0, rng.pick([-0.011, 0, 0.011]))
        if (rng.chance(0.4)) stroke(0.0055, rng.range(0.014, 0.028), size / 2 - 0.003, 0)
      }
      x += size + 0.011
    }
  }
  return list
}

const TOMB_KINDS = ['round', 'round', 'gothic', 'gothic', 'celtic', 'broken']

/** 墓碑：圓頂、尖拱、凱爾特十字（有圓環）、斷掉的；有底座、凹版、刻字；底座有一半埋在土裡（soil.js） */
export function tombParts(rng, variant) {
  const parts = []
  const kind = TOMB_KINDS[variant % TOMB_KINDS.length]
  const lean = makeMatrix(V(0, -0.02, 0), { x: rng.range(-0.1, 0.05), z: rng.range(-0.07, 0.07) })
  const tone = rng.range(0.8, 1.1)
  const add = (geometry, options = {}) => parts.push(['tomb', solid(geometry, { matrix: lean, tone, ...options }), !!options.isSolid])
  const box = (w, h, d, x, y, z, options) => add(new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.16).translate(x, y, z), options)
  const letters = (...args) => inscription(rng, ...args).forEach(g => parts.push(['tomb', g.applyMatrix4(lean), false]))
  const w = rng.range(0.54, 0.66)
  const depth = rng.range(0.13, 0.17)
  box(w + 0.16, 0.14, depth + 0.14, 0, 0.07, 0, { isSolid: true })
  box(w + 0.07, 0.06, depth + 0.07, 0, 0.17, 0)

  if (kind === 'celtic') {
    const z = depth / 2
    box(0.17, 1.12, depth, 0, 0.74, 0, { isSolid: true })
    box(0.62, 0.16, depth, 0, 0.98, 0, { isSolid: true })
    add(new THREE.TorusGeometry(0.2, 0.034, 8, 40).scale(1, 1, 1.2).translate(0, 0.98, 0), { isSmooth: true })
    // 中央的圓盤、十字上的邊線與圓釘
    add(new THREE.CylinderGeometry(0.062, 0.07, 0.03, 24).rotateX(Math.PI / 2).translate(0, 0.98, z + 0.008))
    add(new THREE.SphereGeometry(0.03, 12, 8).translate(0, 0.98, z + 0.02), { isSmooth: true })
    ;[-1, 1].forEach(s => {
      box(0.013, 0.6, 0.014, s * 0.062, 0.54, z + 0.003)
      box(0.17, 0.012, 0.014, s * 0.2, 1.038, z + 0.003)
      box(0.17, 0.012, 0.014, s * 0.2, 0.922, z + 0.003)
    })
    letters(0.09, 0.5, 0.54, z + 0.002)
  } else {
    const h = kind === 'broken' ? rng.range(0.5, 0.65) : rng.range(0.8, 1)
    const y0 = 0.18
    const breaks = Array.from({ length: 8 }, () => rng.range(-0.07, 0.07))
    const slope = rng.range(-0.18, 0.18)
    // 外形：inset = 往內縮多少（凹版的邊框用同一個形狀縮小）
    const outline = (path, inset) => {
      const half = w / 2 - inset
      path.moveTo(-half, y0 + inset)
      if (kind === 'broken') {
        for (let k = 0; k <= 7; k++) path.lineTo(-half + (half * 2 * k) / 7, y0 + h + breaks[k] + slope * (k / 3.5 - 1) - inset)
      } else if (kind === 'gothic') {
        // 尖拱：兩段圓弧在頂端相交
        const rise = y0 + h - w * 0.78
        path.lineTo(-half, rise)
        for (let k = 1; k <= 12; k++) {
          const a = (k / 12) * (Math.PI / 3)
          path.lineTo(half - Math.cos(a) * half * 2, rise + Math.sin(a) * half * 2)
        }
        for (let k = 11; k >= 0; k--) {
          const a = (k / 12) * (Math.PI / 3)
          path.lineTo(-half + Math.cos(a) * half * 2, rise + Math.sin(a) * half * 2)
        }
      } else {
        const rise = y0 + h - w / 2
        for (let k = 0; k <= 24; k++) {
          const a = Math.PI * (1 - k / 24)
          path.lineTo(Math.cos(a) * half, rise + Math.sin(a) * half)
        }
      }
      path.lineTo(half, y0 + inset)
      path.closePath()
      return path
    }
    const bevel = { bevelThickness: 0.014, bevelSize: 0.014, bevelSegments: 2 }
    add(new THREE.ExtrudeGeometry(outline(new THREE.Shape(), 0.014), { depth: depth - 0.06, ...bevel }).translate(0, 0, -depth / 2), { isSolid: true, tone: tone * 0.86 })
    // 凸起的邊框（中間就是凹版）
    const rim = outline(new THREE.Shape(), 0.014)
    rim.holes.push(outline(new THREE.Path(), kind === 'broken' ? 0.07 : 0.075))
    add(new THREE.ExtrudeGeometry(rim, { depth: 0.022, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1 }).translate(0, 0, depth / 2 - 0.034))
    const z = depth / 2 - 0.044
    if (kind !== 'broken') {
      // 上面一個浮雕十字，下面刻字
      const cy = y0 + h - w * 0.5
      box(0.04, 0.24, 0.03, 0, cy, z + 0.006)
      box(0.15, 0.04, 0.03, 0, cy + 0.035, z + 0.006)
      letters(w - 0.22, Math.max(0.1, h - w * 0.5 - 0.27), y0 + 0.1 + Math.max(0.1, h - w * 0.5 - 0.27) / 2, z + 0.001)
    } else {
      letters(w - 0.22, 0.2, y0 + 0.2, z + 0.001)
      // 斷下來的上半塊，躺在旁邊靠著碑
      const piece = new THREE.Shape()
      for (let k = 0; k <= 7; k++) piece.lineTo(-w * 0.38 + (w * 0.76 * k) / 7, breaks[k] * 0.8)
      for (let k = 1; k < 14; k++) piece.lineTo(Math.cos((k / 14) * Math.PI) * w * 0.38, 0.05 + Math.sin((k / 14) * Math.PI) * w * 0.38)
      const g = new THREE.ExtrudeGeometry(piece, { depth: depth - 0.04, ...bevel }).translate(0, 0, -depth / 2)
      parts.push(['tomb', solid(g, { tone, matrix: makeMatrix(V(rng.sign() * 0.1, 0.09, -depth - 0.14), { x: -1.35, y: rng.range(-0.3, 0.3) }) }), true])
    }
  }

  // 碰撞：底座的長方形（斷掉的碑：上半截倒在後面，往後多算一段）
  const back = kind === 'broken' ? depth + 0.5 : (depth + 0.14) / 2
  const front = (depth + 0.14) / 2 + 0.02
  return { parts, circles: [{ x: 0, z: 0, r: 0.38, isClear: true }], rects: [{ x: 0, z: (front - back) / 2, hw: (w + 0.16) / 2 + 0.02, hd: (front + back) / 2 }] }
}

/** 斜插在土裡的鏟子；原點在插進去的地方 */
export function shovelParts(rng) {
  const parts = []
  const pose = makeMatrix(V(0, 0, 0), { x: rng.range(0.16, 0.3) })
  parts.push(['timber', log(V(0, 0.12, 0), V(0, 1.02, 0), 0.016, rng).applyMatrix4(pose), false])
  parts.push(['timber', log(V(-0.065, 1.02, 0), V(0.065, 1.02, 0), 0.014, rng).applyMatrix4(pose), false])
  const blade = surface(12, 12, (u, v, p) => {
    const s = u * 2 - 1
    const wide = 0.105 * Math.sqrt(clamp(v * 2.4, 0, 1))
    p.set(s * wide, v * 0.28 - 0.1, 0.028 * s * s)
  })
  const back = blade.clone()
  back.setIndex([...back.index.array].reverse())
  ;[blade, back].forEach(g => parts.push(['iron', solid(g, { matrix: pose, isSmooth: true }), false]))
  parts.push(['iron', solid(tube([V(0, 0.08, 0.004), V(0, 0.27, 0)], t => 0.018 + t * 0.003, { steps: 4 }), { matrix: pose, isSmooth: true }), false])
  return { parts, circles: [] }
}
