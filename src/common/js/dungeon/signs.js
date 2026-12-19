import * as THREE from 'three'
import { solid } from './parts.js'

/**
 * 門口旁邊刻在牆上的方位字（N、E、S、W = 這個洞口通往哪一邊）
 * 跟墓碑上的刻字一樣是深色的刻痕，而且斷斷續續、歪歪的：看起來像圖形，但同一個方向的形狀都一樣（有規律）
 * 座標：x = 看的人的右邊、y = 上、+z = 朝向看的人；原點 = 字的中心
 */

// 每個字的筆畫：線段的端點（-0.5 ~ 0.5 的方格），故意做成有稜角的古文字
const GLYPHS = {
  N: [[[-0.38, -0.5], [-0.38, 0.5]], [[-0.38, 0.5], [0.38, -0.5]], [[0.38, -0.5], [0.38, 0.5]]],
  S: [[[0.38, 0.5], [-0.38, 0.5]], [[-0.38, 0.5], [-0.38, 0.02]], [[-0.38, 0.02], [0.38, -0.02]], [[0.38, -0.02], [0.38, -0.5]], [[0.38, -0.5], [-0.38, -0.5]]],
  E: [[[-0.36, -0.5], [-0.36, 0.5]], [[-0.36, 0.5], [0.38, 0.5]], [[-0.36, 0], [0.22, 0]], [[-0.36, -0.5], [0.38, -0.5]]],
  W: [[[-0.5, 0.5], [-0.25, -0.5]], [[-0.25, -0.5], [0, 0.2]], [[0, 0.2], [0.25, -0.5]], [[0.25, -0.5], [0.5, 0.5]]],
}

/**
 * @param {ReturnType<import('./random.js').createRandom>} rng
 * @param {'N'|'E'|'S'|'W'} letter
 * @param {number} size 字高（公尺）
 * @param {number} tone 深淺（頂點顏色的亮度倍率）
 * @returns {THREE.BufferGeometry[]}
 */
export function signParts(rng, letter, size, tone = 0.16) {
  const list = []
  const width = size * 0.1 // 筆畫粗細
  const depth = 0.05 // 一半埋進石頭裡：石面凹凸不平，有的地方就看不到（更斷斷續續）
  GLYPHS[letter].forEach(([[x0, y0], [x1, y1]]) => {
    const length = Math.hypot(x1 - x0, y1 - y0) * size
    const angle = Math.atan2(y1 - y0, x1 - x0)
    // 一筆切成好幾段，有的段不見（風化剝落）、每段稍微歪一點
    for (let s = 0; s < length; ) {
      const piece = Math.min(length - s, size * rng.range(0.12, 0.3))
      if (rng.chance(0.78)) {
        const t = (s + piece / 2) / length
        const cx = (x0 + (x1 - x0) * t) * size + rng.range(-0.01, 0.01)
        const cy = (y0 + (y1 - y0) * t) * size + rng.range(-0.01, 0.01)
        const g = new THREE.BoxGeometry(piece + width * 0.6, width * rng.range(0.7, 1.15), depth)
          .rotateZ(angle + rng.range(-0.08, 0.08))
          .translate(cx, cy, rng.range(-0.006, 0.006))
        list.push(solid(g, { tone: tone * rng.range(0.8, 1.2) }))
      }
      s += piece + size * rng.range(0, 0.06)
    }
  })
  return list
}
