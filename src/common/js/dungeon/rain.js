import * as THREE from 'three'

/**
 * 中央大廳（大樹）的雨：從樹冠上面落下，穿過天花板的破洞
 * - 碰到什麼就在那裡濺起小水花：先把大廳裡所有東西的三角形「由上往下」畫成一張高度圖（建好地下城時算一次），
 *   每一滴雨落到那個高度就停；樹葉、藤蔓只擋住一部分（從葉縫漏下來）；也會打在玩家身上
 * - 雨滴是一條細線，水花是幾個小點，位置每個畫面在 JS 裡算（數量不多）
 * 天氣不是下雨就不下；下雨天一直在下（離大廳很遠也看得到，例如從走廊遠遠看過去）
 */

const CELL = 0.1 // 高度圖每一格（公尺）
const SPEED = 9 // 雨滴落下的速度（公尺 / 秒，差不多是終端速度）
const STREAK = 0.32 // 雨滴拉長的長度
const MAX_DROPS = 700
const MAX_SPLASH = 1400
const SPLASH_LIFE = 0.32
const LEAF_STOP = 0.55 // 落到樹葉、藤蔓上被擋住的機率

export class Rain {
  constructor(options) {
    const def = {
      scene: null,
      rate: 260, // 每秒落下幾滴
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. internal state
    this.isRaining = true
    this.area = null // { center, radius, top, n, solid, leaf }
    this.drops = []
    this.splashes = []
    this.carry = 0
    this.lines = this._createLines()
    this.points = this._createPoints()
    this.group = new THREE.Group()
    this.group.name = 'rain'
    this.group.add(this.lines, this.points)
    this.scene.add(this.group)
  }

  // public

  /**
   * 建好地下城之後：找到大樹的大廳，算高度圖
   * @param {{ group: THREE.Group, cell: object }} tile 中央大廳的圖塊（沒有 = 不下雨）
   * @param {{ position: THREE.Vector3, radius: number, top: number } | undefined} feature tileBuilder 的 'rain'（世界座標）
   */
  setArea(tile, feature) {
    this.drops = []
    this.splashes = []
    this.area = null
    this.scan = null
    const tiles = [tile].flat().filter(Boolean) // 中央大廳（C4）的四塊：破洞跨過交界
    if (!tiles.length || !feature) return
    this.scan = this._scan(tiles, feature)
  }

  /** 每一格雨會停在多高：全部的網格看過一遍約 0.1 秒，在 update 分好幾個畫面做，做完才開始下雨 */
  *_scan(tiles, feature) {
    const { radius, top } = feature
    const reach = radius + 0.6
    const n = Math.ceil((reach * 2) / CELL)
    const solid = new Float32Array(n * n).fill(-Infinity)
    const leaf = new Float32Array(n * n).fill(-Infinity)
    const center = feature.position.clone().setY(0) // 雨的中心（世界座標）
    const toLocal = new THREE.Matrix4().makeTranslation(-center.x, 0, -center.z)
    for (const { group } of tiles) {
      group.updateMatrixWorld(true)
      for (const obj of group.children) {
        if (!obj.isMesh || obj.name === 'drops' || obj.name === 'puddle' || obj.name === 'joint') continue
        const isLeaf = obj.name === 'canopy' || obj.name === 'vine'
        yield* rasterize(obj, new THREE.Matrix4().multiplyMatrices(toLocal, obj.matrixWorld), isLeaf ? leaf : solid, reach, n)
      }
    }
    this.area = { center, radius, top, reach, n, solid, leaf }
  }

  /** 每個畫面；player = 玩家的腳底與頭頂（打在身上也會濺起水花） */
  update(delta, player) {
    const dt = Math.min(delta, 0.05)
    if (this.scan) {
      const end = performance.now() + 2
      while (this.scan && performance.now() < end) if (this.scan.next().done) this.scan = null
    }
    const area = this.area
    if (area && this.isRaining) {
      this.carry += this.rate * dt
      for (; this.carry >= 1; this.carry--) this._spawn()
    } else this.carry = 0
    // 雨滴：落到停的高度、或打到玩家就濺起水花
    this.drops = this.drops.filter(d => {
      d.y -= SPEED * dt
      const isHit = player && Math.hypot(d.x - player.x, d.z - player.z) < player.radius && d.y < player.top && d.y > player.bottom
      if (d.y > d.stop && !isHit) return true
      this._splash(d.x, Math.max(d.y, d.stop), d.z, isHit ? 2 : 4)
      return false
    })
    this.splashes = this.splashes.filter(s => {
      s.life -= dt
      s.vy -= 9.8 * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.z += s.vz * dt
      return s.life > 0
    })
    this._draw()
    this.group.visible = this.drops.length + this.splashes.length > 0
  }

  // internal

  _spawn() {
    if (this.drops.length >= MAX_DROPS) return
    const { center, radius, top, reach, n, solid, leaf } = this.area
    const a = Math.random() * Math.PI * 2
    const r = radius * Math.sqrt(Math.random())
    const [lx, lz] = [Math.sin(a) * r, Math.cos(a) * r]
    const i = Math.min(n - 1, Math.max(0, Math.floor((lx + reach) / CELL)))
    const j = Math.min(n - 1, Math.max(0, Math.floor((lz + reach) / CELL)))
    const k = j * n + i
    let stop = solid[k] === -Infinity ? 0 : solid[k]
    if (leaf[k] > stop && Math.random() < LEAF_STOP) stop = leaf[k]
    this.drops.push({ x: center.x + lx, y: top + Math.random() * SPEED * 0.3, z: center.z + lz, stop })
  }

  _splash(x, y, z, count) {
    for (let k = 0; k < count && this.splashes.length < MAX_SPLASH; k++) {
      const a = Math.random() * Math.PI * 2
      const out = 0.3 + Math.random() * 0.5
      this.splashes.push({ x, y: y + 0.01, z, vx: Math.sin(a) * out, vy: 0.7 + Math.random() * 0.8, vz: Math.cos(a) * out, life: SPLASH_LIFE * (0.6 + Math.random() * 0.4) })
    }
  }

  _draw() {
    const line = this.lines.geometry.getAttribute('position')
    this.drops.forEach((d, k) => {
      line.setXYZ(k * 2, d.x, d.y + STREAK, d.z)
      line.setXYZ(k * 2 + 1, d.x, d.y, d.z)
    })
    line.needsUpdate = true
    this.lines.geometry.setDrawRange(0, this.drops.length * 2)
    const point = this.points.geometry.getAttribute('position')
    this.splashes.forEach((s, k) => point.setXYZ(k, s.x, s.y, s.z))
    point.needsUpdate = true
    this.points.geometry.setDrawRange(0, this.splashes.length)
  }

  _createLines() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_DROPS * 6), 3).setUsage(THREE.DynamicDrawUsage))
    const material = new THREE.LineBasicMaterial({ color: 0x8f9ea8, transparent: true, opacity: 0.35, depthWrite: false })
    const lines = new THREE.LineSegments(geometry, material)
    lines.frustumCulled = false
    return lines
  }

  _createPoints() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SPLASH * 3), 3).setUsage(THREE.DynamicDrawUsage))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    const ctx = canvas.getContext('2d')
    const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 32, 32)
    const material = new THREE.PointsMaterial({ color: 0x9fb0bc, size: 0.035, map: new THREE.CanvasTexture(canvas), transparent: true, opacity: 0.7, depthWrite: false })
    const points = new THREE.Points(geometry, material)
    points.frustumCulled = false
    return points
  }
}

/** 把一個網格的三角形由上往下畫進高度圖（每格留最高的那個高度）；範圍 = 圖塊中心 ± reach */
function* rasterize(mesh, matrix, map, reach, n) {
  const pos = mesh.geometry.getAttribute('position')
  const index = mesh.geometry.index
  const count = index ? index.count : pos.count
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const at = k => (index ? index.getX(k) : k)
  for (let t = 0; t < count; t += 3) {
    if (t % 6000 === 5997) yield
    a.fromBufferAttribute(pos, at(t)).applyMatrix4(matrix)
    b.fromBufferAttribute(pos, at(t + 1)).applyMatrix4(matrix)
    c.fromBufferAttribute(pos, at(t + 2)).applyMatrix4(matrix)
    const x0 = Math.min(a.x, b.x, c.x)
    const x1 = Math.max(a.x, b.x, c.x)
    const z0 = Math.min(a.z, b.z, c.z)
    const z1 = Math.max(a.z, b.z, c.z)
    if (x1 < -reach || x0 > reach || z1 < -reach || z0 > reach) continue
    const i0 = Math.max(0, Math.floor((x0 + reach) / CELL))
    const i1 = Math.min(n - 1, Math.floor((x1 + reach) / CELL))
    const j0 = Math.max(0, Math.floor((z0 + reach) / CELL))
    const j1 = Math.min(n - 1, Math.floor((z1 + reach) / CELL))
    const area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)
    if (Math.abs(area) < 1e-9) {
      // 幾乎垂直的三角形（樹幹、石頭的側面）：整個範圍用最高點
      const top = Math.max(a.y, b.y, c.y)
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) map[j * n + i] = Math.max(map[j * n + i], top)
      continue
    }
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const [x, z] = [-reach + (i + 0.5) * CELL, -reach + (j + 0.5) * CELL]
        const u = ((b.x - x) * (c.z - z) - (c.x - x) * (b.z - z)) / area
        const v = ((c.x - x) * (a.z - z) - (a.x - x) * (c.z - z)) / area
        const w = 1 - u - v
        const pad = -0.08 // 格子比三角形小一點的時候也算到（細的樹枝、樹葉）
        if (u < pad || v < pad || w < pad) continue
        const y = u * a.y + v * b.y + w * c.y
        if (y > map[j * n + i]) map[j * n + i] = y
      }
    }
  }
}
