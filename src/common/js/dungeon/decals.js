import * as THREE from 'three'

/**
 * 貼花：貼在牆、地板、天花板表面的半透明四邊形，讓表面不那麼整齊（廢墟感）
 * 一張 2 × 2 的圖集（canvas）：裂痕、污漬、（空）、碎石；另一張蜘蛛網
 * 圖集是白色 + 透明度，實際顏色由頂點顏色決定（同一張圖可以是黑色裂縫、深色水漬、煙燻）
 * 每個圖塊的貼花合併成一個網格（DecalBatch），不增加多少 draw call
 */

const SIZE = 1024
const CELL = SIZE / 2

/** 圖集裡的格子 */
export const DECAL = { crack: 0, stain: 1, gravel: 3 } // 2 號格子空著（原本的抹痕已移除）

/**
 * 貼花的材質（全部圖塊共用）
 * @param {ReturnType<import('./random.js').createRandom>} rng
 * @returns {{ decal: THREE.MeshStandardMaterial, web: THREE.MeshStandardMaterial }}
 */
export function createDecalMaterials(rng) {
  const toTexture = canvas => {
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    return texture
  }
  return {
    decal: new THREE.MeshStandardMaterial({
      map: toTexture(drawAtlas(rng)),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      roughness: 1,
      metalness: 0,
    }),
    web: new THREE.MeshStandardMaterial({
      map: toTexture(drawWeb(rng)),
      color: 0xcfcac2,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      roughness: 1,
      metalness: 0,
    }),
  }
}

/** 收集四邊形 / 三角形，最後合成一個幾何 */
export class DecalBatch {
  constructor() {
    this.positions = []
    this.normals = []
    this.uvs = []
    this.colors = []
  }

  get isEmpty() {
    return this.positions.length === 0
  }

  /**
   * 一張貼花（正方形或長方形，貼在表面上稍微浮起一點）
   * @param {THREE.Vector3} center 中心
   * @param {THREE.Vector3} normal 表面朝外的方向
   * @param {THREE.Vector3} tangent 貼花的「寬」方向（要跟 normal 垂直）
   * @param {number} w 寬（公尺）
   * @param {number} h 高（公尺）
   * @param {number} cell DECAL 的格子
   * @param {number[]} rgba 顏色與透明度（0 ~ 1）
   */
  quad(center, normal, tangent, w, h, cell, rgba) {
    const t = tangent.clone().normalize().multiplyScalar(w / 2)
    const b = new THREE.Vector3().crossVectors(normal, tangent).normalize().multiplyScalar(h / 2)
    const c = center.clone().addScaledVector(normal, 0.012)
    const u0 = (cell % 2) * 0.5
    const v0 = 1 - (Math.floor(cell / 2) + 1) * 0.5
    const corner = ([x, y]) => ({ p: c.clone().addScaledVector(t, x).addScaledVector(b, y), uv: [u0 + ((x + 1) / 2) * 0.5, v0 + ((y + 1) / 2) * 0.5] })
    const [p0, p1, p2, p3] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(corner)
    this._triangle(p0, p1, p2, normal, rgba)
    this._triangle(p0, p2, p3, normal, rgba)
  }

  /**
   * 一個三角形（蜘蛛網用）：a、b 對應貼圖上緣的左右角，c 對應下緣中間
   */
  triangle(a, b, c) {
    const normal = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize()
    this._triangle({ p: a, uv: [0, 1] }, { p: b, uv: [1, 1] }, { p: c, uv: [0.5, 0] }, normal, [1, 1, 1, 1])
  }

  toGeometry() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 4))
    return geometry
  }

  // internal

  _triangle(a, b, c, normal, rgba) {
    ;[a, b, c].forEach(({ p, uv }) => {
      this.positions.push(p.x, p.y, p.z)
      this.normals.push(normal.x, normal.y, normal.z)
      this.uvs.push(uv[0], uv[1])
      this.colors.push(...rgba)
    })
  }
}

// ================= 畫圖 =================

/** 2 × 2 圖集：左上裂痕、右上污漬、左下空著、右下碎石 */
function drawAtlas(rng) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d')
  const cells = [drawCrackCell, drawStainCell, () => {}, drawGravelCell]
  cells.forEach((draw, k) => {
    ctx.save()
    ctx.translate((k % 2) * CELL, Math.floor(k / 2) * CELL)
    ctx.beginPath()
    ctx.rect(4, 4, CELL - 8, CELL - 8) // 留邊，避免貼圖取樣時混到隔壁格子
    ctx.clip()
    draw(ctx, rng)
    ctx.restore()
  })
  return canvas
}

/** 裂痕：從中間往外分岔的折線，越往外越細 */
function drawCrackCell(ctx, rng) {
  const c = CELL / 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const branch = (x, y, angle, width, length, depth) => {
    const points = [[x, y]]
    const steps = Math.round(length / 12)
    for (let s = 0; s < steps; s++) {
      angle += rng.range(-0.45, 0.45)
      x += Math.cos(angle) * 12
      y += Math.sin(angle) * 12
      if (Math.hypot(x - c, y - c) > c - 20) break
      points.push([x, y])
      if (depth < 3 && rng.chance(0.12)) branch(x, y, angle + rng.sign() * rng.range(0.5, 1.1), width * 0.6, length * 0.5, depth + 1)
    }
    // 外圈淡淡的暗邊 + 中間的黑縫
    ;[
      [width * 3.5, 0.18],
      [width, 0.95],
    ].forEach(([lineWidth, alpha]) => {
      ctx.strokeStyle = `rgba(255,255,255,${alpha})`
      ctx.lineWidth = lineWidth
      ctx.beginPath()
      points.forEach(([px, py], k) => (k === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)))
      ctx.stroke()
    })
  }
  const arms = rng.int(2, 3)
  const start = rng.range(0, Math.PI * 2)
  for (let k = 0; k < arms; k++) branch(c, c, start + (k / arms) * Math.PI * 2 + rng.range(-0.4, 0.4), rng.range(4, 6), rng.range(160, 230), 0)
}

/** 污漬：很多疊在一起的柔邊圓斑，邊緣不規則 */
function drawStainCell(ctx, rng) {
  const c = CELL / 2
  for (let k = 0; k < 70; k++) {
    const a = rng.range(0, Math.PI * 2)
    const d = Math.pow(rng.next(), 0.7) * 150
    const x = c + Math.cos(a) * d
    const y = c + Math.sin(a) * d
    const r = rng.range(25, 90) * (1 - d / 260)
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, `rgba(255,255,255,${rng.range(0.08, 0.2)})`)
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
}

/** 碎石：一圈灰塵 + 很多小石子（有自己的顏色與陰影），越往外越稀 */
function drawGravelCell(ctx, rng) {
  const c = CELL / 2
  const dust = ctx.createRadialGradient(c, c, 0, c, c, c - 20)
  dust.addColorStop(0, 'rgba(70,62,52,0.55)')
  dust.addColorStop(0.6, 'rgba(70,62,52,0.3)')
  dust.addColorStop(1, 'rgba(70,62,52,0)')
  ctx.fillStyle = dust
  ctx.fillRect(0, 0, CELL, CELL)
  for (let k = 0; k < 420; k++) {
    const a = rng.range(0, Math.PI * 2)
    const d = Math.pow(rng.next(), 0.8) * (c - 30)
    const x = c + Math.cos(a) * d
    const y = c + Math.sin(a) * d
    const r = rng.range(2, 9) * (1 - (d / c) * 0.5)
    const v = rng.range(40, 95)
    const rot = rng.range(0, Math.PI)
    ctx.fillStyle = 'rgba(15,12,10,0.6)'
    ctx.beginPath()
    ctx.ellipse(x + r * 0.35, y + r * 0.35, r, r * 0.75, rot, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = `rgb(${v * 1.05},${v},${v * 0.9})`
    ctx.beginPath()
    ctx.ellipse(x, y, r, r * 0.75, rot, 0, Math.PI * 2)
    ctx.fill()
  }
}

/** 蜘蛛網：三角形（上緣兩角 + 下緣中間），中心往外放射的絲 + 一圈圈下垂的橫絲 */
function drawWeb(rng) {
  const S = 512
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = S
  const ctx = canvas.getContext('2d')
  const tri = [[0, 0], [S, 0], [S / 2, S]]
  // 淡淡的一層網膜
  ctx.fillStyle = 'rgba(255,255,255,0.05)'
  ctx.beginPath()
  tri.forEach(([x, y], k) => (k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
  ctx.fill()
  // 放射絲：從中心連到三角形的邊
  const hub = [S / 2 + rng.range(-20, 20), S * 0.36]
  const ends = []
  const spokes = rng.int(10, 14)
  for (let k = 0; k < spokes; k++) {
    const t = (k + rng.range(0.2, 0.8)) / spokes
    const edge = Math.floor(t * 3)
    const f = t * 3 - edge
    const [ax, ay] = tri[edge]
    const [bx, by] = tri[(edge + 1) % 3]
    ends.push([ax + (bx - ax) * f, ay + (by - ay) * f])
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.75)'
  ctx.lineWidth = 1.6
  ends.forEach(([x, y]) => {
    ctx.beginPath()
    ctx.moveTo(hub[0], hub[1])
    ctx.lineTo(x, y)
    ctx.stroke()
  })
  // 橫絲：每一圈連接相鄰的放射絲，往中心下垂；有些斷掉
  ctx.lineWidth = 1.1
  for (let ring = 1; ring <= 9; ring++) {
    const f = ring / 10 + rng.range(-0.02, 0.02)
    ctx.strokeStyle = `rgba(255,255,255,${rng.range(0.4, 0.7)})`
    ends.forEach(([x, y], k) => {
      if (rng.chance(0.15)) return
      const [nx, ny] = ends[(k + 1) % ends.length]
      const p = [hub[0] + (x - hub[0]) * f, hub[1] + (y - hub[1]) * f]
      const q = [hub[0] + (nx - hub[0]) * f, hub[1] + (ny - hub[1]) * f]
      const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
      const sag = 0.18
      ctx.beginPath()
      ctx.moveTo(p[0], p[1])
      ctx.quadraticCurveTo(mid[0] + (hub[0] - mid[0]) * sag, mid[1] + (hub[1] - mid[1]) * sag, q[0], q[1])
      ctx.stroke()
    })
  }
  return canvas
}
