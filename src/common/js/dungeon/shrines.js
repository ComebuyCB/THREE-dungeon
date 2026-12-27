import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { makeMatrix, rockGeometry } from './geometry.js'
import { solid, plank } from './parts.js'

/**
 * 特殊雕像前面的東西：水池、書台桌；出口的樓梯與鐵柵欄
 * 水池、書台桌回傳 { parts, circles, focus }（格式見 monuments.js），原點在地板上、+z = 正面
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const TABLE_TOP = 0.96 // 書台桌的桌面高度
/** 書台桌上放瓶子的位置（離桌子中央；x 負 = 生命土壤、正 = 聖水） */
export const LECTERN_SLOTS = { lifeSoil: V(-0.52, TABLE_TOP, 0.02), holyWater: V(0.52, TABLE_TOP, 0.02) }

/** 書台桌上的書擺在哪裡（書台桌的座標） */
export const BOOK_POSE = makeMatrix(V(0, TABLE_TOP + 0.137, -0.005), { x: 0.55 })

/** 打開的書：封面、左右兩疊微微拱起的書頁；書頁朝上（+y），寬 w（x）、高 h（z） */
export function openBook(w, h) {
  const cover = new THREE.BoxGeometry(w, 0.012, h)
  const pages = [-1, 1].map(s => {
    const g = new THREE.BoxGeometry(w * 0.47, 0.03, h * 0.93, 8, 1, 1)
    const pos = g.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getX(i) * s) / (w * 0.47) + 0.5 // 0 = 書背、1 = 外側
      pos.setY(i, pos.getY(i) + (pos.getY(i) > 0 ? Math.sin(Math.min(1, t * 1.3) * Math.PI) * 0.016 - t * 0.012 : 0))
    }
    return g.translate(s * w * 0.24, 0.02, 0)
  })
  return [cover, ...pages]
}

/** 小水池：八角形的石盆，盆裡有水（微微發光）或只剩乾掉的碎石 */
export function poolParts(rng, hasWater) {
  const parts = []
  const stone = (g, options = {}) => parts.push(['statue', solid(g, { tone: rng.range(0.85, 1), ...options }), !!options.isSolid])
  const profile = [[0, 0], [0.5, 0], [0.52, 0.05], [0.46, 0.1], [0.42, 0.2], [0.5, 0.36], [0.58, 0.42], [0.6, 0.5], [0.57, 0.54], [0.47, 0.54], [0.44, 0.48], [0.4, 0.34], [0, 0.31]].map(p => new THREE.Vector2(...p))
  stone(new THREE.LatheGeometry(profile, 8).rotateY(Math.PI / 8))
  // 盆邊的圓釘
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2
    stone(new THREE.SphereGeometry(0.028, 10, 8).translate(Math.sin(a) * 0.545, 0.46, Math.cos(a) * 0.545), { isSmooth: true })
  }
  parts.at(0)[2] = true // 遊戲物件會碰到石盆
  if (hasWater) parts.push(['water', solid(new THREE.RingGeometry(0.001, 0.47, 8, 6).rotateX(-Math.PI / 2).rotateY(Math.PI / 8).translate(0, 0.47, 0), { shade: (x, y, z) => 1.5 - 2.2 * Math.hypot(x, z) }), false])
  else {
    parts.push(['dirt', solid(new THREE.CircleGeometry(0.4, 8).rotateX(-Math.PI / 2).rotateY(Math.PI / 8).translate(0, 0.335, 0), { tone: 0.6 }), false])
    for (let k = 0; k < 9; k++) {
      const [a, d, r] = [rng.range(0, 6.3), rng.range(0, 0.3), rng.range(0.02, 0.05)]
      stone(rockGeometry(r, rng, { detail: 0 }).translate(Math.cos(a) * d, 0.335 + r * 0.4, Math.sin(a) * d), { tone: 0.6 })
    }
  }
  return { parts, circles: [{ x: 0, z: 0, r: 0.56, top: 0.5 }], focus: V(0, 0.5, 0) }
}

/** 書台桌：厚木桌，中間斜架上是打開的魔法書（發光的文字），兩側各一個放瓶子的圓盤 */
export function lecternParts(rng) {
  const parts = []
  const wood = g => parts.push(['timber', g, true])
  const [w, d] = [1.56, 0.6]
  for (let k = 0; k < 3; k++) wood(plank(w, 0.055, d / 3 - 0.006, rng).translate(0, TABLE_TOP - 0.0275, ((k + 0.5) / 3 - 0.5) * d))
  wood(plank(w - 0.2, 0.1, 0.05, rng).translate(0, TABLE_TOP - 0.11, d / 2 - 0.07))
  wood(plank(w - 0.2, 0.1, 0.05, rng).translate(0, TABLE_TOP - 0.11, -d / 2 + 0.07))
  ;[-1, 1].forEach(s => {
    // 兩側的板腳、底座
    wood(plank(TABLE_TOP - 0.12, 0.07, d * 0.62, rng).applyMatrix4(makeMatrix(V(s * (w / 2 - 0.2), (TABLE_TOP - 0.055) / 2, 0), { z: Math.PI / 2 })))
    wood(plank(d + 0.06, 0.07, 0.13, rng).applyMatrix4(makeMatrix(V(s * (w / 2 - 0.2), 0.035, 0), { y: Math.PI / 2 })))
  })
  wood(plank(w - 0.4, 0.07, 0.06, rng).translate(0, 0.3, 0))

  // 放瓶子的圓盤：凹下去的鐵盤
  Object.values(LECTERN_SLOTS).forEach(({ x, z }) => {
    const iron = (g, tone) => parts.push(['iron', solid(g, { tone, isSmooth: true }), false])
    iron(new THREE.TorusGeometry(0.1, 0.011, 8, 32).rotateX(Math.PI / 2).translate(x, TABLE_TOP + 0.008, z), 1.5)
    iron(new THREE.CylinderGeometry(0.098, 0.098, 0.006, 28).translate(x, TABLE_TOP + 0.003, z), 0.6)
  })

  // 斜架與魔法書：書面朝前上方
  wood(plank(0.5, 0.03, 0.36, rng).applyMatrix4(makeMatrix(V(0, TABLE_TOP + 0.11, -0.02), { x: 0.55 })))
  wood(plank(0.44, 0.2, 0.05, rng).translate(0, TABLE_TOP + 0.1, -0.13))
  const pose = makeMatrix(V(0, TABLE_TOP + 0.137, -0.005), { x: 0.55 })
  const [cover, ...pages] = openBook(0.46, 0.31)
  parts.push(['dirt', solid(cover, { matrix: pose, color: new THREE.Color(0.75, 0.2, 0.85) }), false])
  pages.forEach(g => parts.push(['bone', solid(g, { matrix: pose, tone: 1.1 }), false]))
  // 發光的文字與法陣：另外做（lecternGlow），學會技能之後要熄掉
  return { parts, circles: [-0.5, 0, 0.5].map(x => ({ x, z: 0, r: 0.34, top: TABLE_TOP, isClear: true })), rects: [{ x: 0, z: 0, hw: w / 2, hd: d / 2, top: TABLE_TOP }], focus: V(0, TABLE_TOP + 0.12, 0) }
}

/**
 * 書台桌上魔法書發光的文字與法陣（書台桌的座標，跟 lecternParts 的書同一個位置）；回傳一個幾何（頂點顏色 = 亮度，配不受光的材質）
 * 跟書台桌分開：questManager.js 自己畫，學會技能之後藏起來
 */
export function lecternGlow(rng) {
  const pose = makeMatrix(V(0, TABLE_TOP + 0.137, -0.005), { x: 0.55 })
  const list = []
  const glow = g => list.push(solid(g, { matrix: pose, color: new THREE.Color(0.12, 0.42, 1.5) }))
  for (let r = 0; r < 7; r++) {
    for (let x = -0.185; x < -0.045; ) {
      const size = rng.range(0.008, 0.022)
      glow(new THREE.BoxGeometry(size, 0.002, 0.006).translate(x + size / 2, 0.0515, -0.1 + r * 0.033))
      x += size + 0.007
    }
  }
  ;[0.055, 0.04].forEach(r => glow(new THREE.TorusGeometry(r, 0.0022, 4, 28).rotateX(Math.PI / 2).translate(0.112, 0.052, 0)))
  for (let k = 0; k < 3; k++) glow(new THREE.BoxGeometry(0.076, 0.002, 0.003).rotateY((k / 3) * Math.PI).translate(0.112, 0.052, 0))
  return list
}

/** 往上的樓梯（原點在最下面一階的前緣、+z = 往上走的方向）與最上面的平台；length 長、rise 高、landing = 平台多長 */
export function stairParts(rng, { width, length, rise, landing, step = 0.19, isLastLow = false }) {
  const parts = []
  const count = Math.round(rise / step) // step = 每階多高（走路是斜坡碰撞，高一點也走得上去）
  const [run, up] = [length / count, rise / count]
  // isLastLow = 最上面一階跟下面一階一樣高（上面另外堆石頭）
  for (let k = 0; k < count; k++) {
    const h = up * (isLastLow && k === count - 1 ? k : k + 1)
    const g = new RoundedBoxGeometry(width, h, run + 0.04, 1, 0.018).translate(0, h / 2, (k + 0.5) * run)
    parts.push(['tomb', solid(g, { tone: rng.range(0.8, 1.05), shade: (x, y) => 0.72 + 0.28 * Math.min(1, Math.abs(Math.abs(x) - width / 2) / 0.5) * (y > up * k + 0.01 ? 1 : 0.8) })])
  }
  // 平台：跟最上面一階一樣高（landing = 0 = 沒有平台）
  if (landing <= 0) return parts
  const top = new RoundedBoxGeometry(width, rise, landing + 0.02, 1, 0.018).translate(0, rise / 2, length + landing / 2)
  parts.push(['tomb', solid(top, { tone: rng.range(0.8, 1.05), shade: (x, y) => 0.72 + 0.28 * Math.min(1, Math.abs(Math.abs(x) - width / 2) / 0.5) * (y > rise - 0.01 ? 1 : 0.8) })])
  return parts
}

/** 鐵柵欄：直的尖頭鐵條、橫條、鉚釘；原點在底部中央，寬沿著 x */
export function gateParts({ width, height }) {
  const list = []
  const iron = (g, tone = 1, isSmooth = false) => list.push(solid(g, { tone, isSmooth }))
  const count = Math.round(width / 0.27)
  const xs = Array.from({ length: count + 1 }, (_, k) => (k / count - 0.5) * width)
  const rows = [0.32, 1.15, 1.98, 2.81, height - 0.1]
  xs.forEach(x => {
    iron(new THREE.BoxGeometry(0.052, height - 0.16, 0.052).translate(x, height / 2 + 0.08, 0))
    iron(new THREE.ConeGeometry(0.042, 0.17, 4).rotateY(Math.PI / 4).rotateX(Math.PI).translate(x, 0.085, 0), 1.2)
  })
  rows.forEach(y => {
    iron(new THREE.BoxGeometry(width + 0.05, 0.085, 0.032).translate(0, y, 0.038), 0.95)
    xs.forEach(x => iron(new THREE.SphereGeometry(0.02, 8, 6).translate(x, y, 0.058), 1.5, true))
  })
  // 中間的鎖
  iron(new RoundedBoxGeometry(0.3, 0.34, 0.09, 2, 0.02).translate(0, 1.15, 0.07), 1.35)
  iron(new THREE.TorusGeometry(0.06, 0.014, 8, 20).translate(0, 1.2, 0.125), 0.5, true)
  return list
}
