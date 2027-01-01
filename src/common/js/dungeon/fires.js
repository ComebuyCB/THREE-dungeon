import * as THREE from 'three'
import { rockGeometry } from './geometry.js'
import { stone } from './rocks.js'
import { solid, paint, surface, tube, log } from './parts.js'

/**
 * 火具：牆上的火把、三腳火盆、地上的營火（火焰本身見 flames.js）
 * 每個函式回傳 { parts: [材質名稱, 幾何][], flame: 火焰底部的位置, radius: 碰撞半徑, top: 跳上去站多高 }（托架沒有火焰；牆上的火把沒有碰撞）
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z)

/** 燒紅的炭：大部分是黑的，縫隙透出橘光（材質 ember 不受光，顏色就是亮度） */
const BLUE_GLOW = new THREE.Color(0.25, 1.1, 2.4) // 藍火的炭（銅鹽的火）
function coal(position, r, rng, heat = 1, color = new THREE.Color(2.4, 0.5, 0.06)) {
  const phase = rng.range(0, 6)
  const glow = rng.range(0.3, 1) * heat
  const g = solid(rockGeometry(r, rng, { detail: 1, flat: 0.75 }), { matrix: at(position.x, position.y, position.z) })
  return paint(g, color, {
    shade: (x, y, z) => 0.012 + glow * Math.max(0, Math.sin(x * 90 + phase) * Math.sin(y * 80 + phase * 2) * Math.sin(z * 85)) ** 0.7,
  })
}

// 火把插在牆上托架裡的位置與斜度（torchParts 的座標 → 托架的座標）
const STICK_FOOT = V(0, -0.2, 0.165)
const STICK_AXIS = V(0, 0.96, 0.28).normalize()
export const TORCH_IN_BRACKET = new THREE.Matrix4().compose(STICK_FOOT, new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), STICK_AXIS), V(1, 1, 1))

/** 牆上的火把托架：有鉚釘的鐵背板、彎曲的托架、套住木柄的兩個鐵環；原點在牆面上，+z = 往室內 */
export function bracketParts(rng) {
  const parts = []
  const iron = (g, tone = 1, isSmooth = true) => parts.push(['iron', solid(g, { tone: tone * rng.range(0.8, 1.15), isSmooth })])

  // 背板：上下尖的盾形鐵片、鉚釘
  const shape = new THREE.Shape()
  shape.moveTo(0, -0.24)
  ;[[0.055, -0.17], [0.075, -0.1], [0.06, 0], [0.075, 0.1], [0.055, 0.17], [0, 0.24], [-0.055, 0.17], [-0.075, 0.1], [-0.06, 0], [-0.075, -0.1], [-0.055, -0.17]].forEach(p => shape.lineTo(...p))
  iron(new THREE.ExtrudeGeometry(shape, { depth: 0.014, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1 }), 1, false)
  ;[[0, 0.18], [0, -0.18], [0.042, 0.1], [-0.042, 0.1], [0.042, -0.1], [-0.042, -0.1]].forEach(([x, y]) => iron(new THREE.SphereGeometry(0.011, 8, 6).translate(x, y, 0.022), 1.3))

  // 托架：下面一條大彎、尾端捲起來；上面一條短的
  iron(tube([V(0, -0.14, 0.02), V(0, -0.19, 0.1), V(0, -0.15, 0.2), V(0, -0.04, 0.245), V(0, 0.03, 0.215), V(0, 0.02, 0.17), V(0, -0.02, 0.175)], t => 0.0125 - t * 0.005, { steps: 24 }))
  iron(tube([V(0, 0.07, 0.02), V(0, 0.1, 0.1), V(0, 0.12, 0.2)], 0.01, { steps: 8 }))

  ;[[0.036, 0.008, 0.33], [0.033, 0.007, 0.02]].forEach(([r, t, y]) => iron(new THREE.TorusGeometry(r, t, 6, 14).rotateX(Math.PI / 2).translate(0, y, 0).applyMatrix4(TORCH_IN_BRACKET)))
  return { parts }
}

/**
 * 出口的固定火把座（拿不下來）：厚鐵背板有凸起的邊框與大鉚釘，兩支斜撐托住一個鐵杯，杯裡插著火把（isBlue = 藍火）；原點在牆面上，+z = 往室內
 * 回傳的 flame = 火焰底部（座的座標）
 */
export function sconceParts(rng, isBlue = true) {
  const parts = []
  const metal = (key, g, tone = 1, isSmooth = true) => parts.push([key, solid(g, { tone: tone * rng.range(0.9, 1.1), isSmooth })])
  // 背板：圓角長方形 + 一圈凸起的框 + 上下的尖飾
  const plate = new THREE.Shape()
  const [w, h, r] = [0.13, 0.36, 0.05]
  plate.moveTo(-w + r, -h)
  plate.lineTo(w - r, -h)
  plate.quadraticCurveTo(w, -h, w, -h + r)
  plate.lineTo(w, h - r)
  plate.quadraticCurveTo(w, h, w - r, h)
  plate.lineTo(-w + r, h)
  plate.quadraticCurveTo(-w, h, -w, h - r)
  plate.lineTo(-w, -h + r)
  plate.quadraticCurveTo(-w, -h, -w + r, -h)
  metal('iron', new THREE.ExtrudeGeometry(plate, { depth: 0.03, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2 }), 0.85, false)
  const frame = [V(-w + 0.02, -h + 0.02, 0.045), V(w - 0.02, -h + 0.02, 0.045), V(w - 0.02, h - 0.02, 0.045), V(-w + 0.02, h - 0.02, 0.045), V(-w + 0.02, -h + 0.02, 0.045)]
  for (let k = 0; k < 4; k++) metal('steel', tube([frame[k], frame[k + 1]], 0.011, { segments: 6, steps: 2 }), 1.1)
  ;[-1, 1].forEach(s => metal('steel', new THREE.ConeGeometry(0.035, 0.12, 6).rotateZ(s > 0 ? 0 : Math.PI).translate(0, s * (h + 0.05), 0.02), 1.05))
  ;[[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -0.45], [0, 0.45]].forEach(([x, y]) => metal('steel', new THREE.SphereGeometry(0.018, 10, 8).scale(1, 1, 0.6).translate(x * (w - 0.045), y * (h - 0.05), 0.05), 1.3))
  // 托架：一條粗的弧形主臂 + 兩支斜撐，接到鐵杯
  const cup = V(0, -0.02, 0.27)
  metal('iron', tube([V(0, -0.22, 0.04), V(0, -0.24, 0.14), V(0, -0.15, 0.25), cup.clone().setY(-0.08)], 0.018, { steps: 16 }))
  ;[-1, 1].forEach(s => metal('iron', tube([V(s * 0.09, -0.3, 0.04), V(s * 0.07, -0.2, 0.18), V(s * 0.05, -0.08, cup.z)], 0.011, { steps: 10 })))
  metal('iron', tube([V(0, 0.2, 0.04), V(0, 0.22, 0.16), V(0, 0.1, cup.z - 0.02)], 0.013, { steps: 10 }))
  // 鐵杯：外擴的杯身 + 上下兩圈箍
  const profile = [[0.035, -0.09], [0.06, -0.06], [0.07, 0.04], [0.085, 0.07]].map(([x, y]) => new THREE.Vector2(x, y))
  metal('iron', new THREE.LatheGeometry(profile, 16).translate(cup.x, cup.y, cup.z), 0.9)
  ;[[0.064, -0.045], [0.083, 0.06]].forEach(([rr, y]) => metal('steel', new THREE.TorusGeometry(rr, 0.008, 6, 20).rotateX(Math.PI / 2).translate(cup.x, cup.y + y, cup.z), 1.15))
  // 火把：直直插在杯裡（固定），頭部纏布 + 藍色的炭
  const foot = cup.clone().setY(cup.y - 0.32)
  const torch = torchParts(rng, true, isBlue ? BLUE_GLOW : undefined)
  torch.parts.forEach(([key, g]) => parts.push([key, g.translate(foot.x, foot.y, foot.z)]))
  return { parts, flame: torch.flame.clone().add(foot) }
}

/** 火把本身（可以從牆上拿下來）：木柄、鐵籠裡纏著燒黑的布；原點在木柄底部，+y = 火焰的方向；glow = 炭的顏色 */
export function torchParts(rng, isLit, glow = undefined) {
  const parts = []
  const iron = g => parts.push(['iron', solid(g, { tone: rng.range(0.8, 1.15), isSmooth: true })])
  parts.push(['timber', log(V(0, 0, 0), V(0, 0.56, 0), 0.026, rng, { tone: 0.8, char: t => THREE.MathUtils.smoothstep(t, 0.6, 1) })])

  // 火把頭：一圈圈纏著的布（燒黑），外面是 5 根鐵條的籠子
  for (let k = 0; k < 6; k++) {
    const r = 0.034 + 0.016 * Math.sin(((k + 0.8) / 6.6) * Math.PI)
    const wrap = new THREE.TorusGeometry(r, 0.016, 7, 14).rotateX(Math.PI / 2).rotateZ(rng.range(-0.2, 0.2)).translate(rng.range(-0.003, 0.003), 0.44 + k * 0.022, 0)
    parts.push(['dirt', solid(wrap, { tone: isLit ? 0.22 - k * 0.025 : 0.5 - k * 0.06, isSmooth: true })])
  }
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3
    const c = (r, y) => V(Math.cos(a) * r, y, Math.sin(a) * r)
    iron(tube([c(0.032, 0.36), c(0.062, 0.41), c(0.077, 0.49), c(0.082, 0.57), c(0.098, 0.615)], t => 0.0065 * (1 - t * 0.45), { segments: 6, steps: 10 }))
  }
  ;[[0.07, 0.445], [0.08, 0.55]].forEach(([r, y]) => iron(new THREE.TorusGeometry(r, 0.0055, 6, 20).rotateX(Math.PI / 2).translate(0, y, 0)))
  if (isLit) for (let k = 0; k < 6; k++) parts.push(['ember', coal(V(rng.range(-0.035, 0.035), 0.565, rng.range(-0.035, 0.035)), rng.range(0.015, 0.024), rng, 1, glow)])
  return { parts, flame: V(0, 0.56, 0) }
}

/** 物理形狀（凸包的點）：一圈一圈的 [離中心多遠, 高度] */
const rings = (...list) => Float32Array.from(list.flatMap(([r, y]) => Array.from({ length: 12 }, (_, k) => [Math.cos((k / 12) * Math.PI * 2) * r, y, Math.sin((k / 12) * Math.PI * 2) * r]).flat()))

/** 三腳火盆：彎曲的鐵腳、有箍與鉚釘的厚鐵盆，盆裡是燒紅的炭與木柴；高約 1 m，原點在底部中央 */
export function brazierParts(rng) {
  const parts = []
  const iron = (g, tone = 1, isSmooth = true) => parts.push(['iron', solid(g, { tone: tone * rng.range(0.85, 1.15), isSmooth })])
  const ring = (r, y, t) => iron(new THREE.TorusGeometry(r, t, 8, 36).rotateX(Math.PI / 2).translate(0, y, 0))
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2
    const c = (r, y) => V(Math.cos(a) * r, y, Math.sin(a) * r)
    iron(tube([c(0.33, 0.86), c(0.3, 0.72), c(0.16, 0.5), c(0.17, 0.3), c(0.34, 0.08), c(0.43, 0.025), c(0.47, 0.07), c(0.44, 0.1)], t => 0.022 - 0.008 * Math.max(0, t - 0.75) * 4, { steps: 34 }))
    // 物理：每隻腳上下兩段（中間空的，小東西滾得過去）
    const leg = (...at) => Float32Array.from(at.flatMap(([r, y]) => [[-0.025, -0.025], [0.025, -0.025], [0.025, 0.025], [-0.025, 0.025]].flatMap(([u, v]) => c(r + u, y).add(V(-Math.sin(a) * v, 0, Math.cos(a) * v)).toArray())))
    parts.at(-1).push(leg([0.32, 0.82], [0.29, 0.7], [0.16, 0.48]))
    iron(new THREE.SphereGeometry(0.032, 12, 8).translate(Math.cos(a) * 0.155, 0.42, Math.sin(a) * 0.155), 1.2)
    parts.at(-1).push(leg([0.16, 0.42], [0.18, 0.28], [0.44, 0.02], [0.47, 0.07]))
    // 盆邊掛著的鐵環
    const b = a + Math.PI / 3
    iron(new THREE.TorusGeometry(0.045, 0.008, 6, 18).rotateY(Math.PI / 2 - b).translate(Math.cos(b) * 0.43, 0.87, Math.sin(b) * 0.43), 1.1)
  }
  ring(0.155, 0.42, 0.014)
  ring(0.25, 0.19, 0.011)
  const bowl = [[0, 0.72], [0.1, 0.725], [0.22, 0.76], [0.33, 0.83], [0.39, 0.92], [0.405, 0.98], [0.425, 0.985], [0.425, 1.005], [0.37, 1.005], [0.35, 0.94], [0.25, 0.87], [0, 0.85]].map(p => new THREE.Vector2(...p))
  iron(new THREE.LatheGeometry(bowl, 40))
  parts.at(-1).push(rings([0.12, 0.72], [0.33, 0.83], [0.425, 0.985], [0.425, 1.005], [0.25, 1.03])) // 物理：整個盆連炭是實心的，東西會停在上面
  ring(0.415, 0.995, 0.016)
  ring(0.365, 0.875, 0.01)
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2
    iron(new THREE.SphereGeometry(0.014, 8, 6).translate(Math.cos(a) * 0.403, 0.945, Math.sin(a) * 0.403), 1.35)
  }
  fuel(parts, rng, { y: 0.93, r: 0.3, coals: 34, logs: 4 })
  return { parts, flame: V(0, 1.0, 0), radius: 0.5, top: 1.08 }
}

/**
 * 固定的燈座（中央大廳）：兩層石頭底座埋在土裡、粗鐵柱、上面一個提燈：六根小柱子圍住火、中間一圈鐵箍、尖屋頂；火跟火把一樣大
 * 高約 2.2 m（柱子長、籠子矮），原點在底部中央（底座往下多 0.15 m，埋在土裡）
 */
export function lampPostParts(rng) {
  const parts = []
  const metal = (g, tone = 1, key = 'iron', hull, isSmooth = true) => parts.push([key, solid(g, { tone: tone * rng.range(0.85, 1.12), isSmooth }), hull])
  const polar = (a, r, y) => V(Math.cos(a) * r, y, Math.sin(a) * r)
  const [low, high, r] = [1.4, 1.79, 0.172] // 籠子的底、頂、半徑
  const lathe = (list, n = 20) => new THREE.LatheGeometry(list.map(p => new THREE.Vector2(...p)), n)
  // 石頭底座：下面一塊大的、上面一塊小的，邊角磨掉
  const block = (w, h, y) => {
    const g = new THREE.BoxGeometry(w, h, w, 5, 3, 5)
    const pos = g.getAttribute('position')
    const seed = rng.range(0, 9)
    for (let k = 0; k < pos.count; k++) {
      const [px, py, pz] = [pos.getX(k), pos.getY(k), pos.getZ(k)]
      const edge = [Math.abs(px) / (w / 2), Math.abs(py) / (h / 2), Math.abs(pz) / (w / 2)].filter(v => v > 0.99).length // 1 = 面、2 = 邊、3 = 角
      const pull = edge > 2 ? 0.93 : edge > 1 ? 0.97 : 1
      const bump = 0.004 * Math.sin(px * 37 + seed) * Math.cos(pz * 41 + py * 29 + seed)
      pos.setXYZ(k, px * pull + bump, py * (edge > 1 ? 0.96 : 1) + bump, pz * pull - bump)
    }
    parts.push(['rock', solid(g.translate(0, y + h / 2, 0), { tone: rng.range(0.85, 1) }), true])
  }
  block(0.58, 0.3, -0.15)
  block(0.42, 0.13, 0.145)
  // 粗鐵柱：底下一個寬的座、四顆大鉚釘、中間兩節凸起
  const post = [[0, 0.27], [0.15, 0.27], [0.15, 0.295], [0.1, 0.31], [0.07, 0.36], [0.052, 0.42], [0.05, 0.74], [0.068, 0.76], [0.076, 0.79], [0.068, 0.82], [0.05, 0.84], [0.047, low - 0.17], [0.066, low - 0.14], [0.09, low - 0.1], [0.15, low - 0.06], [0.19, low - 0.04], [0.2, low - 0.025], [0.2, low], [0, low]]
  metal(lathe(post, 24), 0.95, 'iron', rings([0.09, 0.27], [0.06, low - 0.07]))
  for (let k = 0; k < 4; k++) metal(new THREE.SphereGeometry(0.016, 10, 8).translate(...polar((k / 4 + 0.125) * Math.PI * 2, 0.125, 0.298)), 1.3, 'steel')
  // 撐住燈的彎鐵條
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2
    metal(tube([polar(a, 0.05, low - 0.33), polar(a, 0.11, low - 0.27), polar(a, 0.15, low - 0.16), polar(a, 0.175, low - 0.04)], 0.011, { steps: 14 }))
  }
  // 燈：六根小柱子（上下有節）圍住火，中間一圈箍
  const [tall, half] = [high - low, (high - low) / 2]
  for (let k = 0; k < 6; k++) {
    const p = polar((k / 6) * Math.PI * 2, r, 0)
    const bar = [[0, 0], [0.02, 0], [0.02, 0.022], [0.0105, 0.045], [0.0105, half - 0.02], [0.0165, half], [0.0105, half + 0.02], [0.0105, tall - 0.045], [0.02, tall - 0.022], [0.02, tall], [0, tall]]
    metal(lathe(bar, 10).translate(p.x, low, p.z), 1.05)
  }
  metal(new THREE.TorusGeometry(r + 0.004, 0.009, 8, 36).rotateX(Math.PI / 2).translate(0, low + half, 0), 1.1)
  // 屋頂：外擴的簷、尖頂、一顆圓球；下面是空的（看得到裡面）
  const roof = [[0.17, high + 0.012], [0.225, high - 0.012], [0.235, high], [0.22, high + 0.02], [0.17, high + 0.06], [0.11, high + 0.13], [0.06, high + 0.18], [0.036, high + 0.2], [0.036, high + 0.225], [0.016, high + 0.24], [0.026, high + 0.262], [0.03, high + 0.28], [0.02, high + 0.302], [0, high + 0.34]]
  metal(lathe(roof, 24), 0.9)
  metal(lathe([[0, high + 0.012], [0.172, high + 0.01]].reverse(), 24), 0.7) // 屋頂的底
  parts.at(-1)[2] = rings([0.2, low - 0.04], [0.2, high], [0.22, high + 0.02], [0.03, high + 0.3]) // 物理：整個燈
  // 裡面：淺淺的油盤，燒紅的炭與布芯
  metal(lathe([[0, low + 0.005], [0.08, low + 0.005], [0.115, low + 0.025], [0.12, low + 0.045], [0.108, low + 0.045], [0.085, low + 0.025], [0, low + 0.02]], 20), 0.8)
  for (let k = 0; k < 14; k++) {
    const d = Math.sqrt(rng.next()) * 0.08
    const a = rng.range(0, Math.PI * 2)
    parts.push(['ember', coal(V(Math.cos(a) * d, low + 0.034 + (1 - d / 0.08) * 0.02, Math.sin(a) * d), rng.range(0.016, 0.027), rng, 1.05 - d * 5)])
  }
  return { parts, flame: V(0, low + 0.035, 0), radius: 0.34 }
}

/**
 * 鐵燭台（目前沒有放在地圖上，留著之後用）：三隻捲腳、有節的長桿、上面一圈鐵環伸出 5 支彎臂，加上中間高一點的一支；每支一個滴蠟盤與融了一半的蠟燭
 * 高約 1.55 m，原點在底部中央；wicks = 每根蠟燭燭芯頂端（火焰的位置，scale = 火焰大小），flame = 燈光的位置
 */
export function candelabraParts(rng) {
  const parts = []
  const metal = (g, tone = 1, key = 'iron', hull) => parts.push([key, solid(g, { tone: tone * rng.range(0.85, 1.15), isSmooth: true }), hull])
  const polar = (a, r, y) => V(Math.cos(a) * r, y, Math.sin(a) * r)
  // 腳：從桿子彎出來、尾端捲起
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2
    metal(tube([polar(a, 0.015, 0.34), polar(a, 0.09, 0.27), polar(a, 0.16, 0.12), polar(a, 0.26, 0.02), polar(a, 0.32, 0.05), polar(a, 0.29, 0.09)], t => 0.017 - 0.006 * t, { steps: 24 }))
    metal(new THREE.SphereGeometry(0.02, 10, 8).translate(Math.cos(a) * 0.287, 0.09, Math.sin(a) * 0.287), 1.2)
  }
  metal(new THREE.TorusGeometry(0.15, 0.008, 6, 28).rotateX(Math.PI / 2).translate(0, 0.14, 0)) // 把三隻腳箍在一起
  // 長桿：車出來的節
  const pole = [[0, 0.2], [0.018, 0.22], [0.03, 0.3], [0.045, 0.34], [0.03, 0.38], [0.016, 0.42], [0.015, 0.7], [0.03, 0.73], [0.036, 0.76], [0.03, 0.79], [0.015, 0.82], [0.014, 1.08], [0.03, 1.11], [0.044, 1.15], [0.03, 1.19], [0.013, 1.22], [0.012, 1.38], [0, 1.38]]
  metal(new THREE.LatheGeometry(pole.map(p => new THREE.Vector2(...p)), 14), 0.95, 'iron', rings([0.05, 0.02], [0.05, 1.38])) // 物理：桿子
  const wicks = []
  const candle = (x, y, z, height, r) => {
    const dish = [[0, 0], [0.03, 0.002], [0.05, 0.012], [0.055, 0.024], [0.05, 0.024], [0.026, 0.01], [0, 0.01]]
    metal(new THREE.LatheGeometry(dish.map(p => new THREE.Vector2(...p)), 16).translate(x, y, z), 1.05, 'steel')
    // 蠟燭：上緣融得不平，旁邊流下幾道蠟
    const lean = rng.range(0, 6)
    const body = surface(14, 6, (u, v, p) => {
      const a = u * Math.PI * 2
      const wide = v > 0.99 ? 0.35 : 1
      p.set(Math.sin(a) * r * wide, y + 0.01 + v * height + (v > 0.8 ? Math.sin(a + lean) * 0.006 : 0), Math.cos(a) * r * wide)
      p.x += x
      p.z += z
    })
    const wax = new THREE.Color(1.5, 1.32, 0.98)
    parts.push(['bone', solid(body, { isSmooth: true, color: wax })])
    for (let k = rng.int(2, 4); k > 0; k--) {
      const a = rng.range(0, 6.28)
      const low = y + 0.012 + height * rng.range(0, 0.55)
      const [dx, dz] = [Math.sin(a) * r, Math.cos(a) * r]
      parts.push(['bone', solid(tube([V(x + dx * 0.9, y + height, z + dz * 0.9), V(x + dx * 1.05, (y + height + low) / 2, z + dz * 1.05), V(x + dx * 1.05, low, z + dz * 1.05)], t => 0.003 + 0.003 * t, { segments: 6, steps: 6 }), { isSmooth: true, color: wax })])
    }
    parts.push(['timber', solid(new THREE.CylinderGeometry(0.0025, 0.0025, 0.022, 5).translate(x, y + height + 0.016, z), { tone: 0.1 })])
    wicks.push(Object.assign(V(x, y + height + 0.018, z), { scale: rng.range(0.26, 0.34) }))
  }
  // 彎臂：從桿子往外、往上；外面一圈細鐵環接起來
  const count = 5
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + 0.3
    metal(tube([polar(a, 0.012, 1.15), polar(a, 0.09, 1.09), polar(a, 0.18, 1.12), polar(a, 0.215, 1.22), polar(a, 0.215, 1.3)], t => 0.011 - 0.003 * t, { steps: 20 }))
    const p = polar(a, 0.215, 1.3)
    candle(p.x, p.y, p.z, rng.range(0.09, 0.17), rng.range(0.017, 0.021))
  }
  metal(new THREE.TorusGeometry(0.2, 0.007, 6, 36).rotateX(Math.PI / 2).translate(0, 1.17, 0), 1.1, 'iron', rings([0.23, 1.14], [0.27, 1.3], [0.25, 1.42])) // 物理：上面整圈
  candle(0, 1.38, 0, rng.range(0.13, 0.17), 0.024)
  return { parts, wicks, flame: V(0, 1.5, 0), radius: 0.3 }
}

/** 地上的營火：一圈石頭、灰燼、交疊的木柴（中間燒黑）、燒紅的炭；原點在地板上 */
/** 營火；isLit = false：沒有火，炭是黑的（玩家可以用燒著的火把點燃） */
export function campfireParts(rng, isLit = true) {
  const parts = []
  const count = rng.int(10, 12)
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + rng.range(-0.08, 0.08)
    const r = rng.range(0.1, 0.15)
    const d = 0.53 + rng.range(-0.02, 0.04)
    const matrix = new THREE.Matrix4().makeRotationY(rng.range(0, 6)).setPosition(Math.cos(a) * d, r * 0.45, Math.sin(a) * d)
    // 朝火的那面燻黑
    parts.push(['rock', stone(rng, { size: [r * 1.1, r * 0.85, r], detail: 4, uvScale: 0.6, matrix, shade: (x, y, z) => THREE.MathUtils.smoothstep(Math.hypot(x, z), 0.4, 0.62) * 0.75 + 0.15 }), true])
  }
  // 灰燼：微微隆起
  const ash = surface(28, 7, (u, v, p) => {
    const r = (1 - v) * 0.5
    const a = u * Math.PI * 2
    p.set(Math.sin(a) * r, 0.015 + 0.055 * v + rng.range(-0.006, 0.006), Math.cos(a) * r)
    return 0.45 - v * 0.3
  })
  parts.push(['dirt', solid(ash, { isSmooth: true, color: new THREE.Color(0.8, 0.95, 1.2) })])
  parts.at(-1).push(rings([0.45, 0], [0.4, 0.06], [0.28, 0.16], [0.06, 0.32]), 'timber') // 物理：灰燼、炭、木柴一整堆；打到 = 木頭的聲音
  fuel(parts, rng, { y: 0.07, r: 0.3, coals: 36, logs: 6, heat: isLit ? 1 : 0 })
  return { parts, flame: V(0, 0.1, 0), radius: 0.62, top: 0.3 }
}

/** 炭火堆與斜靠在一起的木柴 */
function fuel(parts, rng, { y, r, coals, logs, heat = 1 }) {
  for (let k = 0; k < coals; k++) {
    const d = Math.sqrt(rng.next()) * r
    const a = rng.range(0, Math.PI * 2)
    parts.push(['ember', coal(V(Math.cos(a) * d, y + (1 - d / r) * 0.06, Math.sin(a) * d), rng.range(0.025, 0.048), rng, heat * (1.15 - (d / r) * 0.7))])
  }
  for (let k = 0; k < logs; k++) {
    const a = (k / logs) * Math.PI * 2 + rng.range(-0.25, 0.25)
    const out = r * rng.range(1.15, 1.35)
    const from = V(Math.cos(a) * out, y + 0.03, Math.sin(a) * out)
    const to = V(-Math.cos(a) * r * 0.15, y + rng.range(0.16, 0.28), -Math.sin(a) * r * 0.15)
    parts.push(['timber', log(from, to, rng.range(0.028, 0.042), rng, { tone: 0.85, char: t => THREE.MathUtils.smoothstep(t, 0.1, 0.6) })])
  }
}
