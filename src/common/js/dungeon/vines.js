import * as THREE from 'three'
import { packInt8, packColors } from './stoneBlocks.js'

/**
 * VineBatch：常春藤（細莖 + 很多立體的葉子），最後合成一個幾何（頂點顏色，不用貼圖）
 * 葉子很密，會蓋住莖：遠看是一片綠葉，不是一條條的線
 */

// 葉子的半邊輪廓（寬、長；葉柄在 (0, 0)、葉尖在 (0, 1)），另一半左右對稱
const LEAF = [[0, 0], [0.42, -0.06], [0.5, 0.32], [0.26, 0.5], [0, 1]]
const LEAF_CENTER = [0, 0.32]
const LEAF_SHADES = [0.55, 1.05, 1.05] // 葉脈中間深、邊緣淺
const UP = new THREE.Vector3(0, 1, 0)

export class VineBatch {
  constructor() {
    this.positions = []
    this.normals = []
    this.colors = []
  }

  get isEmpty() {
    return this.positions.length === 0
  }

  /**
   * 一條藤蔓
   * @param {THREE.Vector3[]} path 從根部到尾端的位置（已經離牆面有一點距離）
   * @param {THREE.Vector3} out 牆面朝外（往室內）的方向
   * @param {ReturnType<import('./random.js').createRandom>} rng
   * @param {number} leafSize 根部的葉子大小（公尺），往尾端變小
   */
  strand(path, out, rng, leafSize) {
    const stem = new THREE.Color().setHSL(rng.range(0.1, 0.16), 0.3, 0.045) // 要暗：光禿的莖太亮會像一條條奇怪的線
    const hue = rng.range(0.28, 0.35)
    const wither = rng.chance(0.2) ? 0.7 : 0.1 // 枯葉的比例：有些整條都快枯了
    const side = new THREE.Vector3().crossVectors(UP, out)
    let turn = rng.sign()
    for (let k = 0; k < path.length - 1; k++) {
      const t = k / (path.length - 1)
      this._stem(path[k], path[k + 1], out, 0.011 * (1 - t * 0.6), stem)
      const isEnd = k >= path.length - 3 // 尾端一定有葉子，不要露出一截細枝
      const leaves = !isEnd && rng.chance(0.06 + wither * 0.12) ? 0 : rng.chance(0.6) ? 2 : 1 // 有些葉子掉了
      for (let n = 0; n < leaves; n++) {
        turn = -turn
        const size = leafSize * (1 - t * 0.45) * rng.range(0.7, 1.2)
        // 葉尖往下、往兩側張開；葉面大致朝室內，各自歪一點
        const tip = side.clone().multiplyScalar(turn * rng.range(0.3, 1)).addScaledVector(UP, -rng.range(0.4, 1)).addScaledVector(out, rng.range(0, 0.35)).normalize()
        const normal = out.clone().addScaledVector(side, rng.range(-0.5, 0.5)).addScaledVector(UP, rng.range(-0.1, 0.6))
        normal.addScaledVector(tip, -normal.dot(tip)).normalize()
        const base = path[k].clone().lerp(path[k + 1], rng.next()).addScaledVector(side, turn * rng.range(0, 0.05)).addScaledVector(out, rng.range(0.005, 0.04))
        const color = rng.chance(wither) ? new THREE.Color().setHSL(rng.range(0.12, 0.18), rng.range(0.2, 0.35), rng.range(0.035, 0.08)) : new THREE.Color().setHSL(hue + rng.range(-0.025, 0.025), rng.range(0.3, 0.5), rng.range(0.04, 0.09))
        this._leaf(base, tip, normal, size, color)
      }
    }
  }

  /** 一片葉子（大樹的樹冠用，tree.js）：葉柄在 base、葉尖朝 tip、葉面朝 normal */
  leaf(base, tip, normal, size, color) {
    this._leaf(base, tip, normal, size, color)
  }

  toGeometry() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', packInt8(this.normals))
    geometry.setAttribute('color', packColors(this.colors))
    return geometry
  }

  // internal

  /** 莖的一段：兩個面的小屋脊形 */
  _stem(a, b, out, radius, color) {
    const across = new THREE.Vector3().subVectors(b, a).cross(out).normalize()
    const corner = (p, x, z) => p.clone().addScaledVector(across, x * radius).addScaledVector(out, z * radius)
    ;[-1, 1].forEach(s => {
      const [a0, b0, a1, b1] = [corner(a, s, 0), corner(b, s, 0), corner(a, 0, 1), corner(b, 0, 1)]
      const normal = out.clone().addScaledVector(across, s).normalize()
      if (s > 0) this._push([a0, a1, b1, a0, b1, b0], normal, color)
      else this._push([a0, b1, a1, a0, b0, b1], normal, color)
    })
  }

  /** 葉子：沿中間的葉脈折成 V 形的兩半，邊緣顏色比較淺 */
  _leaf(base, tip, normal, size, color) {
    const across = new THREE.Vector3().crossVectors(tip, normal) // across × tip = normal
    const at = ([x, y], s) => base.clone().addScaledVector(across, s * x * size).addScaledVector(tip, y * size).addScaledVector(normal, (Math.abs(x) * 0.35 - y * y * 0.2) * size)
    const center = at(LEAF_CENTER, 1)
    ;[1, -1].forEach(s => {
      const n = normal.clone().addScaledVector(across, -s * 0.35).normalize()
      const edge = LEAF.map(point => at(point, s))
      for (let k = 0; k < edge.length - 1; k++) {
        this._push(s > 0 ? [center, edge[k], edge[k + 1]] : [center, edge[k + 1], edge[k]], n, color, LEAF_SHADES)
      }
    })
  }

  _push(points, normal, color, shades = null) {
    points.forEach((p, k) => {
      const shade = shades ? shades[k] : 1
      this.positions.push(p.x, p.y, p.z)
      this.normals.push(normal.x, normal.y, normal.z, 0)
      this.colors.push(color.r * shade, color.g * shade, color.b * shade, 1)
    })
  }
}
