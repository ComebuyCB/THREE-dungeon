import { DIRS } from '../dungeon/layout.js'

/**
 * Minimap：左上角的小地圖（北在上、東在右）
 * - 平常（local）：以玩家為中心，只畫進去過的圖塊（走進一個圖塊就整塊點亮，一直留著）；
 *   跟它們相通、還沒進去過的圖塊畫成深色（可以去、還沒去過），其他的一律不畫
 *   地形：深褐色 = 土（墓碑房、大樹下面）、白灰色方塊 = 雕像、橘褐色小長方形 = 寶箱、深灰色半圓 = 起點堵住門的落石堆、深色圓 = 中央的大樹
 *   紅點 = 地上的紅藥水、白圈 = 任務的地點、黃點 = 任務的道具（鐵劍、空瓶、聖水瓶、土壤瓶）、白色叉叉 = 玩家自己刻的記號
 * - 除錯（full，按 O 切換）：整張地圖、圖塊編號、全部的點
 */
export class Minimap {
  constructor(options) {
    const def = {
      canvas: null, // <canvas>
      padding: 6,
      roomColor: 'rgba(214, 176, 120, .28)',
      currentColor: 'rgba(232, 184, 112, .55)',
      unknownColor: 'rgba(70, 56, 40, .55)', // 相通、還沒進去過的圖塊
      exitColor: 'rgba(150, 200, 255, .6)', // 出口（進去過）：淡藍色
      exitUnknownColor: 'rgba(150, 200, 255, .25)', // 出口（相通、還沒進去過）：半透明的淡藍色
      soilColor: 'rgba(96, 66, 40, .8)', // 土（墓碑房、大樹下面）：跟土一樣的深褐色
      statueColor: 'rgba(205, 202, 194, .85)', // 雕像：白灰色的方塊
      rubbleColor: 'rgba(78, 76, 72, .9)', // 起點的落石堆：深灰色的半圓
      treeColor: 'rgba(58, 40, 24, .95)', // 中央的大樹（樹幹）
      chestColor: 'rgba(196, 140, 60, .95)', // 寶箱：木頭的橘褐色
      wallColor: 'rgba(232, 184, 112, .65)',
      playerColor: '#ffd59a',
      view: 6.6, // 平常的小地圖看得到幾個圖塊寬
      wall: 1.125, // 牆厚（TileBuilder 的 wall）
      holeHalf: 1.5, // 洞口半寬（TileBuilder 的 holeHalf）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.ctx = this.canvas.getContext('2d')

    // 4. setup runtime state
    this.layout = null
    this.isFull = false // 除錯用：整張地圖
    this.explored = new Set() // 進去過的圖塊
  }

  // public

  /** tiles = DungeonBuilder.tiles（每個圖塊的 soil、map：小地圖上的地形） */
  setLayout(layout, tiles = []) {
    this.layout = layout
    this.tiles = tiles
    this.explored = new Set()
  }

  /** 切換整張地圖（除錯） */
  toggle() {
    this.isFull = !this.isFull
  }

  /**
   * 重畫
   * @param {{ x: number, z: number, yaw: number }} player 世界座標
   * @param {object} current 玩家所在的圖塊
   * @param {{ potions: object[], quests: object[], items: object[], marks: object[] }} dots 世界座標的 { x, z }
   */
  draw(player, current, dots = {}) {
    if (!this.layout) return
    if (current) this.explored.add(current)
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    if (this.isFull) this._drawFull(player, current, dots)
    else this._drawLocal(player, current, dots)
  }

  // internal

  /** 以玩家為中心：進去過的圖塊照實際大小畫（牆的厚度留空，洞口打開）；點只畫在進去過的圖塊裡 */
  _drawLocal(player, current, dots) {
    const { ctx, canvas, layout } = this
    const { tileSize } = layout
    const W = canvas.width
    const H = canvas.height
    const s = W / (tileSize * this.view) // 每公尺幾像素
    const at = (x, z) => [W / 2 - (x - player.x) * s, H / 2 - (z - player.z) * s]
    const half = tileSize / 2
    const inner = half - this.wall
    const reach = tileSize * (this.view / 2 + 1)
    const { size } = layout
    const next = new Set() // 跟進去過的圖塊相通、還沒進去過的
    this.explored.forEach(c => DIRS.forEach(d => {
      const other = c.mask & d.bit ? layout.cells[(c.j + d.dj) * size + c.i + d.di] : null
      if (other && !this.explored.has(other)) next.add(other)
    }))
    layout.cells.forEach(c => {
      const isKnown = this.explored.has(c)
      if ((!isKnown && !next.has(c)) || Math.abs(c.x - player.x) > reach || Math.abs(c.z - player.z) > reach) return
      ctx.fillStyle = c.isExit ? (isKnown ? this.exitColor : this.exitUnknownColor) : !isKnown ? this.unknownColor : this.currentColor // 進去過的都跟正在探索的一樣亮
      const [x0, y0] = at(c.x + inner, c.z + inner)
      ctx.fillRect(x0, y0, inner * 2 * s, inner * 2 * s)
      // 洞口：從房間一直畫到圖塊的邊（鄰居畫另一半）
      DIRS.forEach(d => {
        if (!(c.mask & d.bit)) return
        const { door, extra } = c.openings[d.key]
        const w = this.holeHalf + extra
        const point = (dist, u) => at(c.x + d.x * dist + d.z * u, c.z + d.z * dist - d.x * u)
        const corners = [point(inner - 0.05, door - w), point(half + 0.05, door + w)]
        const xs = corners.map(p => p[0])
        const ys = corners.map(p => p[1])
        ctx.fillRect(Math.min(...xs), Math.min(...ys), Math.abs(xs[1] - xs[0]), Math.abs(ys[1] - ys[0]))
      })
    })
    this.explored.forEach(c => this._drawTerrain(c, at, s))
    const isInExplored = p => {
      const i = Math.round(-p.x / tileSize)
      const j = Math.round(p.z / tileSize)
      return [...this.explored].some(c => c.i === i && c.j === j)
    }
    const known = Object.fromEntries(Object.entries(dots).map(([k, list]) => [k, list.filter(isInExplored)]))
    this._drawDots(known, at, 1)
    ctx.strokeStyle = this.wallColor
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1)
    this._drawPlayer(W / 2, H / 2, player.yaw)
  }

  /** 整張地圖（除錯）：每個圖塊一個房間、有開口的邊畫出通道；標上圖塊編號；全部的點 */
  _drawFull(player, current, dots) {
    const { ctx, canvas, layout, padding } = this
    const { size, tileSize } = layout
    const cell = (canvas.width - padding * 2) / size
    // 格子 (i, j) 的左上角：i 往東 = 往右、j 往北 = 往上
    const origin = (i, j) => [padding + i * cell, padding + (size - 1 - j) * cell]
    layout.cells.forEach(c => {
      if (c.isVoid) return // 空地
      const [x, y] = origin(c.i, c.j)
      const inset = cell * 0.14
      const lane = cell * 0.08
      const most = cell / 2 - inset - lane // 通道最多偏到房間的邊
      ctx.fillStyle = c.isExit ? this.exitColor : c === current ? this.currentColor : this.roomColor
      ctx.fillRect(x + inset, y + inset, cell - inset * 2, cell - inset * 2)
      // 通道：北 = 上、東 = 右、南 = 下、西 = 左
      DIRS.forEach(d => {
        if (!(c.mask & d.bit)) return
        // 洞口沿著牆偏多少：畫面的右 = 東 = -x、下 = 南 = -z
        const { door, extra, isGone } = c.openings[d.key]
        const u = (door / tileSize) * cell
        const wide = isGone ? cell / 2 - inset : lane * (extra ? 2 : 1) // 中央大廳的門兩倍寬；沒有牆的門整面
        const mid = cell / 2 - wide + Math.max(-most, Math.min(most, d.x ? d.x * u : -d.z * u))
        if (d.key === 'N') ctx.fillRect(x + mid, y, wide * 2, inset)
        if (d.key === 'S') ctx.fillRect(x + mid, y + cell - inset, wide * 2, inset)
        if (d.key === 'E') ctx.fillRect(x + cell - inset, y + mid, inset, wide * 2)
        if (d.key === 'W') ctx.fillRect(x, y + mid, inset, wide * 2)
      })
      ctx.fillStyle = 'rgba(233, 226, 214, .45)'
      ctx.font = '9px sans-serif'
      ctx.fillText(String(c.n), x + 2, y + 9)
    })
    ctx.strokeStyle = this.wallColor
    ctx.strokeRect(padding - 0.5, padding - 0.5, cell * size + 1, cell * size + 1)
    // 世界座標 → 畫面（東 = -x）
    const at = (wx, wz) => [padding + (-wx / tileSize + 0.5) * cell, padding + (size - 1 - wz / tileSize + 0.5) * cell]
    this._drawDots(dots, at, 0.7)
    this._drawPlayer(...at(player.x, player.z), player.yaw)
  }

  /** 圖塊裡的地形：土、雕像、落石堆、大樹（圖塊座標 → 世界座標：x + c.x、z + c.z） */
  _drawTerrain(c, at, s) {
    const tile = this.tiles?.[c.n - 1]
    if (!tile) return
    const { ctx } = this
    ctx.fillStyle = this.soilColor
    tile.soil?.forEach(([x0, x1, z0, z1]) => {
      const [ax, ay] = at(c.x + x1, c.z + z1)
      ctx.fillRect(ax, ay, (x1 - x0) * s + 0.5, (z1 - z0) * s + 0.5)
    })
    tile.map?.forEach(m => {
      const [x, y] = at(c.x + m.x, c.z + m.z)
      const r = m.shape === 'square' ? Math.max(3, m.r * s) : m.r * s // 雕像至少 6 像素寬，看得清楚
      if (m.shape === 'chest') {
        // 寶箱：照實際大小、方向的小長方形（木頭色）
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(m.yaw)
        ctx.fillStyle = this.chestColor
        ctx.fillRect((-m.w / 2) * s, (-m.d / 2) * s, Math.max(5, m.w * s), Math.max(3, m.d * s))
        ctx.restore()
        return
      }
      if (m.shape === 'square') {
        ctx.fillStyle = this.statueColor
        ctx.fillRect(x - r, y - r, r * 2, r * 2)
        return
      }
      ctx.fillStyle = m.shape === 'half' ? this.rubbleColor : this.treeColor
      ctx.beginPath()
      if (m.shape === 'half') ctx.arc(x, y, r, Math.PI, Math.PI * 2) // 起點的南牆：北在上，半圓往上（房間裡）凸
      else ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    })
  }

  _drawDots({ potions = [], quests = [], items = [], marks = [], slimes = [] }, at, scale) {
    const { ctx } = this
    const dot = (p, color, r) => {
      const [x, y] = at(p.x, p.z)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x, y, r * scale, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.lineWidth = 1.5
    quests.forEach(p => {
      const [x, y] = at(p.x, p.z)
      ctx.strokeStyle = 'rgba(255, 255, 255, .9)'
      ctx.beginPath()
      ctx.arc(x, y, 5 * scale, 0, Math.PI * 2)
      ctx.stroke()
    })
    marks.forEach(p => {
      const [x, y] = at(p.x, p.z)
      const r = 3.5 * scale
      ctx.strokeStyle = 'rgba(240, 236, 226, .95)'
      ctx.beginPath()
      ctx.moveTo(x - r, y - r)
      ctx.lineTo(x + r, y + r)
      ctx.moveTo(x + r, y - r)
      ctx.lineTo(x - r, y + r)
      ctx.stroke()
    })
    potions.forEach(p => dot(p, '#e0403a', 3))
    items.forEach(p => dot(p, '#ffd84a', 3))
    slimes.forEach(p => dot(p, '#5fe36e', 4)) // 史萊姆（測試用，設定面板可以關）
    ctx.lineWidth = 1
  }

  /** 玩家：指向面向的三角形。面向：世界前方 (-sin yaw, -cos yaw) → 畫面（右 = 東 = -x、下 = 南 = -z） */
  _drawPlayer(px, py, yaw) {
    const { ctx } = this
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(Math.atan2(Math.cos(yaw), Math.sin(yaw)))
    ctx.fillStyle = this.playerColor
    ctx.beginPath()
    ctx.moveTo(7, 0)
    ctx.lineTo(-5, 5)
    ctx.lineTo(-5, -5)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
}
