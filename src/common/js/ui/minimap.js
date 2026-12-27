import { DIRS, roomOf, THEME_NAMES } from '../dungeon/layout.js'

/**
 * Minimap：左上角的小地圖（北在上、東在右）
 * - 平常（local）：以玩家為中心，只畫進去過的圖塊（走進一個圖塊就整塊點亮，一直留著）；
 *   跟它們相通、還沒進去過的圖塊畫成深色（可以去、還沒去過），其他的一律不畫
 *   房間整間畫成一塊深色的地板，有牆的邊畫一條亮線（洞口留空），所在的那一間亮一點
 *   地形：褐色 = 土（墓碑房、大樹下面）、白灰色方塊 = 雕像、橘褐色小長方形 = 寶箱、灰色半圓 = 起點堵住門的落石堆、綠色圓 = 中央的大樹、橘點 / 灰圈 = 燒著 / 熄滅的火堆
 *   紅點 = 地上的紅藥水、白圈 = 任務的地點、黃點 = 任務的道具（鐵劍、空瓶、聖水瓶、土壤瓶）、白色叉叉 = 玩家自己刻的記號
 * - 除錯（full，按 O 切換）：整張地圖、圖塊編號、全部的點；特殊房的正中間寫房名的第一個字（石、雕、圖、墓、木、寶）
 */
export class Minimap {
  constructor(options) {
    const def = {
      canvas: null, // <canvas>
      padding: 6,
      roomColor: 'rgba(214, 176, 120, .28)', // 整張地圖（除錯）的房間
      floorColor: 'rgba(74, 64, 52, .92)', // 進去過的房間的地板：深色的石頭
      currentColor: 'rgba(104, 88, 66, .95)', // 所在的那一間：亮一點
      unknownColor: 'rgba(52, 44, 36, .6)', // 相通、還沒進去過的圖塊
      wallLineColor: 'rgba(236, 200, 140, .95)', // 牆的線
      exitColor: 'rgba(150, 200, 255, .6)', // 出口（進去過）：淡藍色
      exitUnknownColor: 'rgba(150, 200, 255, .25)', // 出口（相通、還沒進去過）：半透明的淡藍色
      soilColor: 'rgba(138, 94, 52, .95)', // 土（墓碑房、大樹下面）：比地板亮的褐色
      statueColor: 'rgba(205, 202, 194, .85)', // 雕像：白灰色的方塊
      rubbleColor: 'rgba(150, 146, 138, .9)', // 起點的落石堆：灰色的半圓
      treeColor: 'rgba(96, 140, 72, .95)', // 中央的大樹：綠色
      chestColor: 'rgba(196, 140, 60, .95)', // 寶箱：木頭的橘褐色
      wallColor: 'rgba(232, 184, 112, .65)',
      playerColor: '#ffd59a',
      view: 10, // 平常的小地圖看得到幾個圖塊寬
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
    if (current) roomOf(current).forEach(c => this.explored.add(c)) // 走進房間 = 整間都看過了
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
    const view = this.view // 看得到幾個圖塊寬
    const s = W / (tileSize * view) // 每公尺幾像素
    const at = (x, z) => [W / 2 - (x - player.x) * s, H / 2 - (z - player.z) * s]
    const half = tileSize / 2
    const inner = half - this.wall
    const reach = tileSize * (view / 2 + 1)
    const { size } = layout
    const next = new Set() // 跟進去過的圖塊相通、還沒進去過的
    this.explored.forEach(c => DIRS.forEach(d => {
      const other = c.mask & d.bit ? layout.cells[(c.j + d.dj) * size + c.i + d.di] : null
      if (other && !this.explored.has(other)) next.add(other)
    }))
    const shown = layout.cells.filter(c => !c.isVoid && (this.explored.has(c) || next.has(c)) && Math.abs(c.x - player.x) <= reach && Math.abs(c.z - player.z) <= reach)
    const room = current ? roomOf(current) : []
    // 同一間房間：沒有牆的那幾邊一直畫到圖塊的邊，接成一整間
    const reachOf = (c, key) => (c.gone?.has(key) ? half : inner)
    const point = (c, d, dist, u) => at(c.x + d.x * dist + d.z * u, c.z + d.z * dist - d.x * u)
    // 1. 地板：整間一塊（進去過的 = 石頭色、所在的房間亮一點；相通還沒去過的 = 暗）；洞口的通道畫到圖塊的邊（鄰居畫另一半）
    shown.forEach(c => {
      const isKnown = this.explored.has(c)
      const isExit = c.isExit || c.isStairsPart
      ctx.fillStyle = isExit ? (isKnown ? this.exitColor : this.exitUnknownColor) : !isKnown ? this.unknownColor : room.includes(c) ? this.currentColor : this.floorColor
      const [x0, y0] = at(c.x + reachOf(c, 'W'), c.z + reachOf(c, 'N'))
      const [x1, y1] = at(c.x - reachOf(c, 'E'), c.z - reachOf(c, 'S'))
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0))
      DIRS.forEach(d => {
        if (!(c.mask & d.bit) || c.gone?.has(d.key)) return
        const { door, extra } = c.openings[d.key]
        const w = this.holeHalf + extra
        const [a, b] = [point(c, d, inner - 0.05, door - w), point(c, d, half + 0.05, door + w)]
        ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))
      })
    })
    // 2. 牆：進去過的房間，有牆的那幾邊畫一條亮線（洞口留空）；整面打通的那一邊不畫
    ctx.strokeStyle = this.wallLineColor
    ctx.lineWidth = 2
    ctx.lineCap = 'square'
    ctx.beginPath()
    shown.filter(c => this.explored.has(c)).forEach(c => DIRS.forEach(d => {
      if (c.gone?.has(d.key)) return
      const plus = DIRS.find(o => o.x === d.z && o.z === -d.x) // 沿著牆 u 變大的方向
      const minus = DIRS.find(o => o.x === -d.z && o.z === d.x)
      const [u0, u1] = [-reachOf(c, minus.key), reachOf(c, plus.key)]
      const opening = c.mask & d.bit ? c.openings[d.key] : null
      const w = opening ? this.holeHalf + opening.extra : 0
      const parts = opening ? [[u0, opening.door - w], [opening.door + w, u1]] : [[u0, u1]]
      parts.filter(([a, b]) => b - a > 0.05).forEach(([a, b]) => {
        ctx.moveTo(...point(c, d, inner, a))
        ctx.lineTo(...point(c, d, inner, b))
      })
    }))
    ctx.stroke()
    ctx.lineWidth = 1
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
      ctx.fillStyle = c.isExit || c.isStairsPart ? this.exitColor : current && roomOf(current).includes(c) ? this.currentColor : this.roomColor // 整間房間一起亮
      const edge = key => (c.gone?.has(key) ? 0 : inset) // 同一間房間：沒有牆的那幾邊畫到格子的邊，接成一整間
      ctx.fillRect(x + edge('W'), y + edge('N'), cell - edge('W') - edge('E'), cell - edge('N') - edge('S'))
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
    // 特殊房：整間的正中間寫房名的第一個字
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `bold ${Math.round(cell * 0.9)}px serif`
    ctx.fillStyle = 'rgba(255, 236, 200, .85)'
    layout.rooms.filter(room => room.theme && THEME_NAMES[room.theme]).forEach(room => {
      const [i, j] = [room.cells.reduce((t, c) => t + c.i, 0) / room.cells.length, room.cells.reduce((t, c) => t + c.j, 0) / room.cells.length]
      const [x, y] = origin(i, j)
      ctx.fillText(THEME_NAMES[room.theme][0], x + cell / 2, y + cell / 2)
    })
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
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

  _drawDots({ potions = [], quests = [], items = [], marks = [], slimes = [], fires = [] }, at, scale) {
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
    // 篝火、火盆、燈座：燒著的 = 橘色、熄滅的 = 灰色的圈
    fires.forEach(p => {
      if (p.isLit) return dot(p, '#ff9a3a', 3.5)
      const [x, y] = at(p.x, p.z)
      ctx.strokeStyle = 'rgba(170, 160, 150, .9)'
      ctx.beginPath()
      ctx.arc(x, y, 3 * scale, 0, Math.PI * 2)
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
