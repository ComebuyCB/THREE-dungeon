import * as THREE from 'three'

/**
 * StoneBatch：牆、地板、天花板用的立體大石塊（每塊都是真的幾何，不是貼圖），最後合成一個幾何
 * 每塊石頭：方塊 + 倒角，8 個角各自歪一點、正面微凸、有些角被磕掉
 * - 法線在同一塊石頭裡是平滑的（倒角看起來是磨圓的邊）
 * - 貼圖座標每塊隨機偏移，所以每塊的紋路、裂痕都不同；側面的貼圖接著正面往後延伸
 * - faceNormal 屬性：石面原本的朝向（不含倒角、裂痕），材質用它擋掉從背後穿牆來的光（textures.js 的 useFaceNormal）
 * - 頂點顏色：每塊深淺不同、石縫深處變暗、tint 回呼可再加污漬與煙燻；第 4 個數是額外的青苔（moss 回呼）
 */

const UV_SCALE = 1 / 3 // 貼圖每 3 公尺重複一次
const SEAL = 0.045 // 物理的外框每塊放大多少（公尺）：補滿石縫（畫面上的縫 0.02 ~ 0.045），小東西才不會卡進去；只往旁邊放大，石面的位置不變
const JOINT_DARK = 0.13 // 側面離正面這麼深就幾乎全黑（沒有影子，不壓暗的話火光會照進石縫變成亮線）

export class StoneBatch {
  /** @param {number} detail 正面格子的大小倍率（大 = 面數少，畫質設定用） */
  constructor(detail = 1) {
    this.detail = detail
    this.boxes = [] // 每塊石頭的外框 { matrix, w, h, d }（遊戲物件的物理碰撞用）
    this.positions = []
    this.normals = []
    this.faceNormals = []
    this.uvs = []
    this.colors = [] // r, g, b, 青苔
    this.indices = []
    this.waiting = [] // 還沒算幾何的石塊（block 的參數）
  }

  get isEmpty() {
    return this.indices.length === 0 && !this.waiting.length
  }

  /** 把排好的石塊一塊塊算出來；每算幾塊停一下（yield），可以分好幾個畫面做 */
  *steps() {
    for (let k = 0; k < this.waiting.length; k++) {
      this._build(...this.waiting[k])
      if (k % 4 === 3) yield
    }
    this.waiting = []
  }

  /**
   * 加一塊石頭（先記下來，幾何在 steps、toGeometry 才算）；石頭座標：原點在中心，+z = 正面
   * @param {THREE.Matrix4} matrix 石頭座標 → 圖塊座標（只有旋轉與位移）
   * @param {number} w 寬
   * @param {number} h 高
   * @param {number} d 深
   * @param {ReturnType<import('./random.js').createRandom>} rng
   * @param {{ hasBack?: boolean, open?: string[], tint?: (p: THREE.Vector3) => number, moss?: (p: THREE.Vector3) => number, relief?: number, grid?: number }} options
   *   hasBack = 背面看得到（洞口的石頭）；open = 除了正面、背面還有哪些面露在外面（'+x' '-x' '+y' '-y'），其他面在石縫裡；tint = 圖塊座標 → 亮度倍率；
   *   moss = 圖塊座標 → 額外的青苔（0 ~ 1）；relief = 歪斜、起伏、缺角的程度（1 = 牆、小 = 平整）；grid = 正面大約每幾公尺一格；
   *   wear = 角被磕掉的機率；jointDark = 側面離正面多深就全黑（小 = 石縫比較黑）
   */
  block(matrix, w, h, d, rng, options = {}) {
    this.boxes.push({ matrix, w: w + SEAL, h: h + SEAL, d })
    this.waiting.push([matrix, w, h, d, rng.fork(), options])
  }

  _build(matrix, w, h, d, rng, { hasBack = false, open = [], tint = null, moss = null, relief = 1, grid = 0.36, jointDark = JOINT_DARK, wear = 0.4 }) {
    grid *= this.detail
    const r = Math.min(rng.range(0.025, 0.06), w * 0.2, h * 0.2, d * 0.2)
    const xs = gridLines(w, r, grid)
    const ys = gridLines(h, r, grid)
    const zs = hasBack ? gridLines(d, r, grid) : [-d / 2, d / 2 - Math.min(jointDark, d * 0.7), d / 2 - r, d / 2]
    const size = [xs.length, ys.length, zs.length]

    // 1. 表面的格點（同一個格點在相鄰的面之間共用位置與法線）
    const skew = Array.from({ length: 8 }, () => [rng.range(-0.025, 0.025), rng.range(-0.025, 0.025), rng.range(-0.035, 0.035) * relief])
    const bulge = rng.range(0, 0.035) * relief
    const chips = []
    for (let k = rng.chance(wear) ? rng.int(1, wear > 0.5 ? 4 : 2) : 0; k > 0; k--) {
      chips.push({ at: new THREE.Vector3((rng.sign() * w) / 2, (rng.sign() * h) / 2, ((hasBack ? rng.sign() : 1) * d) / 2), radius: rng.range(0.2, 0.4), amount: rng.range(0.05, 0.13) * Math.min(1, relief) })
    }
    const points = new Map()
    const point = (i, j, k) => {
      const id = (i * size[1] + j) * size[2] + k
      let item = points.get(id)
      if (item) return item
      const p = new THREE.Vector3(xs[i], ys[j], zs[k])
      // 倒角：縮到內部的方塊再往外推 r
      const c = new THREE.Vector3(
        THREE.MathUtils.clamp(p.x, r - w / 2, w / 2 - r),
        THREE.MathUtils.clamp(p.y, r - h / 2, h / 2 - r),
        THREE.MathUtils.clamp(p.z, hasBack ? r - d / 2 : -d / 2, d / 2 - r),
      )
      const out = p.clone().sub(c)
      if (out.lengthSq() > 0) p.copy(c).addScaledVector(out.normalize(), r)
      // 8 個角的歪斜（內插）
      const fx = p.x / w + 0.5
      const fy = p.y / h + 0.5
      const fz = p.z / d + 0.5
      const flat = p.clone()
      skew.forEach((s, n) => {
        const weight = (n & 1 ? fx : 1 - fx) * (n & 2 ? fy : 1 - fy) * (n & 4 ? fz : 1 - fz)
        p.x += s[0] * weight
        p.y += s[1] * weight
        p.z += s[2] * weight
      })
      // 正面微凸、表面起伏
      p.z += fz * bulge * (1 - (fx * 2 - 1) ** 2) * (1 - (fy * 2 - 1) ** 2)
      p.x += rng.range(-0.008, 0.008)
      p.y += rng.range(-0.008, 0.008)
      p.z += rng.range(-0.012, 0.012) * relief
      // 磕掉的角：往石頭中心縮
      chips.forEach(({ at, radius, amount }) => {
        const near = 1 - flat.distanceTo(at) / radius
        if (near > 0) p.addScaledVector(flat.clone().normalize(), -amount * near)
      })
      item = { p, n: new THREE.Vector3(), depth: d / 2 - flat.z }
      points.set(id, item)
      return item
    }

    // 2. 每個面的格子；貼圖座標從正面往側面延伸
    const [mx, my, mz] = size.map(n => n - 1)
    const faces = [
      { n: [0, 0, 1], a: mx, b: my, at: (i, j) => point(i, j, mz), uv: (i, j) => [xs[i], ys[j]] },
      { side: '+x', n: [1, 0, 0], a: mz, b: my, at: (i, j) => point(mx, j, mz - i), uv: (i, j) => [w / 2 + d / 2 - zs[mz - i], ys[j]] },
      { side: '-x', n: [-1, 0, 0], a: mz, b: my, at: (i, j) => point(0, j, i), uv: (i, j) => [-w / 2 - d / 2 + zs[i], ys[j]] },
      { side: '+y', n: [0, 1, 0], a: mx, b: mz, at: (i, j) => point(i, my, mz - j), uv: (i, j) => [xs[i], h / 2 + d / 2 - zs[mz - j]] },
      { side: '-y', n: [0, -1, 0], a: mx, b: mz, at: (i, j) => point(i, 0, j), uv: (i, j) => [xs[i], -h / 2 - d / 2 + zs[j]] },
    ]
    if (hasBack) faces.push({ n: [0, 0, -1], a: mx, b: my, at: (i, j) => point(mx - i, j, 0), uv: (i, j) => [xs[mx - i] + 1.3, ys[j]] })

    const edge1 = new THREE.Vector3()
    const edge2 = new THREE.Vector3()
    const addNormal = (a, b, c) => {
      const n = edge1.subVectors(b.p, a.p).cross(edge2.subVectors(c.p, a.p)) // 長度 = 面積，大的面影響大
      a.n.add(n)
      b.n.add(n)
      c.n.add(n)
    }
    const offU = rng.next()
    const offV = rng.next()
    const vertices = []
    const base = this.positions.length / 3
    faces.forEach(({ side, n, a, b, at, uv }) => {
      // 石縫裡的面只照得到牆前面的光，所以用正面的朝向
      const isHidden = !!side && !open.includes(side)
      const face = new THREE.Vector3(...(isHidden ? [0, 0, 1] : n)).transformDirection(matrix)
      for (let j = 0; j <= b; j++) {
        for (let i = 0; i <= a; i++) vertices.push({ point: at(i, j), uv: uv(i, j), face, dim: isHidden && hasBack ? 0.25 : 1 })
      }
      const row = a + 1
      const first = vertices.length - row * (b + 1)
      for (let j = 0; j < b; j++) {
        for (let i = 0; i < a; i++) {
          const v0 = first + j * row + i
          const [v1, v2, v3] = [v0 + 1, v0 + row + 1, v0 + row]
          ;[[v0, v1, v2], [v0, v2, v3]].forEach(([p, q, s]) => {
            addNormal(vertices[p].point, vertices[q].point, vertices[s].point)
            this.indices.push(base + p, base + q, base + s)
          })
        }
      }
    })

    // 3. 轉到圖塊座標、上色
    const tone = rng.range(0.75, 1.15)
    const warm = rng.range(0.95, 1.06)
    points.forEach(item => {
      item.p.applyMatrix4(matrix)
      item.n.normalize().transformDirection(matrix)
      const joint = hasBack ? 1 : 1 - 0.97 * THREE.MathUtils.smoothstep(item.depth, 0, jointDark) // 石縫深處比較暗
      item.shade = tone * joint * (tint ? tint(item.p) : 1)
      item.moss = moss ? moss(item.p) * joint : 0
    })
    vertices.forEach(({ point: { p, n, shade, moss: mossy }, uv, face, dim }) => {
      this.positions.push(p.x, p.y, p.z)
      this.normals.push(n.x, n.y, n.z, 0)
      this.faceNormals.push(face.x, face.y, face.z, 0)
      this.uvs.push(uv[0] * UV_SCALE + offU, uv[1] * UV_SCALE + offV)
      this.colors.push(shade * dim * warm, shade * dim, (shade * dim) / warm, mossy * COLOR_RANGE)
    })
  }

  toGeometry() {
    for (const _ of this.steps()); // 還沒算完的
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', packInt8(this.normals))
    geometry.setAttribute('faceNormal', packInt8(this.faceNormals))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2))
    geometry.setAttribute('color', packColors(this.colors))
    geometry.setIndex(this.indices)
    return geometry
  }
}

/** 頂點顏色存的是「亮度 / COLOR_RANGE」，材質的顏色要乘回來（textures.js） */
export const COLOR_RANGE = 1.25

/** 法線（每個頂點 4 個數，最後一個補 0）壓成 8 位元：頂點很多，省顯示卡記憶體 */
export function packInt8(values) {
  const data = new Int8Array(values.length)
  for (let k = 0; k < data.length; k++) data[k] = Math.round(values[k] * 127)
  return new THREE.BufferAttribute(data, 4, true)
}

/** 顏色（每個頂點 4 個數）壓成 16 位元（8 位元在暗處會有色階） */
export function packColors(values) {
  const data = new Uint16Array(values.length)
  const scale = 65535 / COLOR_RANGE
  for (let k = 0; k < data.length; k++) data[k] = Math.min(65535, values[k] * scale)
  return new THREE.BufferAttribute(data, 4, true)
}

/** 一個方向的格線：兩端、倒角的內緣、中間平均分 */
function gridLines(length, r, grid) {
  const inner = length - r * 2
  const n = THREE.MathUtils.clamp(Math.round(inner / grid), 1, 5)
  return [-length / 2, ...Array.from({ length: n + 1 }, (_, k) => -inner / 2 + (inner * k) / n), length / 2]
}
