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
function coal(position, r, rng, heat = 1) {
  const phase = rng.range(0, 6)
  const glow = rng.range(0.3, 1) * heat
  const g = solid(rockGeometry(r, rng, { detail: 1, flat: 0.75 }), { matrix: at(position.x, position.y, position.z) })
  return paint(g, new THREE.Color(2.4, 0.5, 0.06), {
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

/** 火把本身（可以從牆上拿下來）：木柄、鐵籠裡纏著燒黑的布；原點在木柄底部，+y = 火焰的方向 */
export function torchParts(rng, isLit) {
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
  if (isLit) for (let k = 0; k < 6; k++) parts.push(['ember', coal(V(rng.range(-0.035, 0.035), 0.565, rng.range(-0.035, 0.035)), rng.range(0.015, 0.024), rng)])
  return { parts, flame: V(0, 0.56, 0) }
}

/** 三腳火盆：彎曲的鐵腳、有箍與鉚釘的厚鐵盆，盆裡是燒紅的炭與木柴；高約 1 m，原點在底部中央 */
export function brazierParts(rng) {
  const parts = []
  const iron = (g, tone = 1, isSmooth = true) => parts.push(['iron', solid(g, { tone: tone * rng.range(0.85, 1.15), isSmooth })])
  const ring = (r, y, t) => iron(new THREE.TorusGeometry(r, t, 8, 36).rotateX(Math.PI / 2).translate(0, y, 0))
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2
    const c = (r, y) => V(Math.cos(a) * r, y, Math.sin(a) * r)
    iron(tube([c(0.33, 0.86), c(0.3, 0.72), c(0.16, 0.5), c(0.17, 0.3), c(0.34, 0.08), c(0.43, 0.025), c(0.47, 0.07), c(0.44, 0.1)], t => 0.022 - 0.008 * Math.max(0, t - 0.75) * 4, { steps: 34 }))
    iron(new THREE.SphereGeometry(0.032, 12, 8).translate(Math.cos(a) * 0.155, 0.42, Math.sin(a) * 0.155), 1.2)
    // 盆邊掛著的鐵環
    const b = a + Math.PI / 3
    iron(new THREE.TorusGeometry(0.045, 0.008, 6, 18).rotateY(Math.PI / 2 - b).translate(Math.cos(b) * 0.43, 0.87, Math.sin(b) * 0.43), 1.1)
  }
  ring(0.155, 0.42, 0.014)
  ring(0.25, 0.19, 0.011)
  const bowl = [[0, 0.72], [0.1, 0.725], [0.22, 0.76], [0.33, 0.83], [0.39, 0.92], [0.405, 0.98], [0.425, 0.985], [0.425, 1.005], [0.37, 1.005], [0.35, 0.94], [0.25, 0.87], [0, 0.85]].map(p => new THREE.Vector2(...p))
  iron(new THREE.LatheGeometry(bowl, 40))
  ring(0.415, 0.995, 0.016)
  ring(0.365, 0.875, 0.01)
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2
    iron(new THREE.SphereGeometry(0.014, 8, 6).translate(Math.cos(a) * 0.403, 0.945, Math.sin(a) * 0.403), 1.35)
  }
  fuel(parts, rng, { y: 0.93, r: 0.3, coals: 34, logs: 4 })
  return { parts, flame: V(0, 1.0, 0), radius: 0.5, top: 1.08 }
}

/** 地上的營火：一圈石頭、灰燼、交疊的木柴（中間燒黑）、燒紅的炭；原點在地板上 */
export function campfireParts(rng) {
  const parts = []
  const count = rng.int(10, 12)
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + rng.range(-0.08, 0.08)
    const r = rng.range(0.1, 0.15)
    const d = 0.53 + rng.range(-0.02, 0.04)
    const matrix = new THREE.Matrix4().makeRotationY(rng.range(0, 6)).setPosition(Math.cos(a) * d, r * 0.45, Math.sin(a) * d)
    // 朝火的那面燻黑
    parts.push(['rock', stone(rng, { size: [r * 1.1, r * 0.85, r], detail: 4, uvScale: 0.6, matrix, shade: (x, y, z) => THREE.MathUtils.smoothstep(Math.hypot(x, z), 0.4, 0.62) * 0.75 + 0.15 })])
  }
  // 灰燼：微微隆起
  const ash = surface(28, 7, (u, v, p) => {
    const r = (1 - v) * 0.5
    const a = u * Math.PI * 2
    p.set(Math.sin(a) * r, 0.015 + 0.055 * v + rng.range(-0.006, 0.006), Math.cos(a) * r)
    return 0.45 - v * 0.3
  })
  parts.push(['dirt', solid(ash, { isSmooth: true, color: new THREE.Color(0.8, 0.95, 1.2) })])
  fuel(parts, rng, { y: 0.07, r: 0.3, coals: 36, logs: 6 })
  return { parts, flame: V(0, 0.1, 0), radius: 0.62, top: 0.3 }
}

/** 炭火堆與斜靠在一起的木柴 */
function fuel(parts, rng, { y, r, coals, logs }) {
  for (let k = 0; k < coals; k++) {
    const d = Math.sqrt(rng.next()) * r
    const a = rng.range(0, Math.PI * 2)
    parts.push(['ember', coal(V(Math.cos(a) * d, y + (1 - d / r) * 0.06, Math.sin(a) * d), rng.range(0.025, 0.048), rng, 1.15 - (d / r) * 0.7)])
  }
  for (let k = 0; k < logs; k++) {
    const a = (k / logs) * Math.PI * 2 + rng.range(-0.25, 0.25)
    const out = r * rng.range(1.15, 1.35)
    const from = V(Math.cos(a) * out, y + 0.03, Math.sin(a) * out)
    const to = V(-Math.cos(a) * r * 0.15, y + rng.range(0.16, 0.28), -Math.sin(a) * r * 0.15)
    parts.push(['timber', log(from, to, rng.range(0.028, 0.042), rng, { tone: 0.85, char: t => THREE.MathUtils.smoothstep(t, 0.1, 0.6) })])
  }
}
