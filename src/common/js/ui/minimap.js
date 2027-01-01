import { DIRS, roomOf, roomTitle, THEME_NAMES } from '../dungeon/layout.js'
import { drawMapIcon } from './mapIcons.js'

const LEGEND_WIDTH = 168 // 大地圖左邊的圖例多寬（CSS 像素）
const TERRAIN_ICONS = { square: 'statue', chest: 'chest', tree: 'tree' } // 地形（tileBuilder 的 map）→ 圖示；落石堆照實際大小畫，沒有圖示
const FRAMES = { chest: 'square', statue: 'none', tree: 'none' } // 外框：可以互動但搬不動的 = 方形、不能互動的 = 沒有；物品 = 圓形
const FAN = { player: { angle: 90, range: 6 }, slime: { angle: 60, range: 6 } } // 大地圖上人物、史萊姆面向哪裡的扇形：幾度、多遠（公尺）
const HOVER = 16 // 大地圖：滑鼠離標記多近算指著它（CSS 像素）
const LEGEND = [
  { icon: 'player', name: '你的位置' },
  { icon: 'mark', name: '標記' },
  { icon: 'ironSword', name: '物品（圓框）' },
  { icon: 'redPotion', name: '紅色藥水' },
  { icon: 'gate', color: '#fff', frame: 'square', name: '重要的地方（方框）' },
  { icon: 'chest', frame: 'square', name: '寶箱' },
  { icon: 'fire', frame: 'square', name: '火堆' },
  { icon: 'deadFire', frame: 'square', name: '熄滅的火堆' },
  { icon: 'statue', frame: 'none', name: '雕像（無外框）' },
  { icon: 'unknown', name: '尚未探索', needsSense: true },
]

/**
 * Minimap：右上角的小地圖（北在上、東在右）
 * - 一開始：只畫人物四周的圓形裡看過的地方（牆後面看不到），物品要面向它、看到過才會出現（mapSight.js）；玩家身上有一片淡淡的扇形 = 現在看的方向
 * - 學會「感知」（isSensing）之後：
 *   以玩家為中心，只畫進去過的圖塊（走進一個圖塊就整塊點亮，一直留著）；
 *   走進出口前面的房間：出口的樓梯也一起點亮
 *   跟它們相通、還沒進去過的圖塊畫成深色（可以去、尚未探索），其他的一律不畫
 *   房間整間畫成一塊深色的地板，有牆的邊畫一條亮線（洞口留空），所在的那一間亮一點
 *   地形：褐色 = 土（墓碑房、大樹下面）、白灰色方塊 = 雕像、橘褐色小長方形 = 寶箱、灰色半圓 = 起點堵住門的落石堆、綠色圓 = 中央的大樹、橘點 / 灰圈 = 燒著 / 熄滅的火堆
 *   紅點 = 地上的紅藥水、白圈 = 任務的地點、黃點 = 任務的道具（鐵劍、空瓶、聖水瓶、土壤瓶）、叉叉 = 放的標記（顏色 = 誰放的）
 * - 除錯（full，按 O 切換）：整張地圖、圖塊編號、全部的點；特殊房的正中間寫房名的第一個字（石、雕、圖、墓、木、寶）
 * - 大地圖（isWhole，按 Tab）：範圍是整座地下城，畫法跟平常的小地圖一樣（只畫走過的），點換成看得懂的圖示，左邊有圖例，正下方寫現在在哪裡；人物、史萊姆前面有一片扇形 = 面向；滑鼠指著標記（markAt）可以跟隨、刪除（main.js）
 */
export class Minimap {
  constructor(options) {
    const def = {
      canvas: null, // <canvas>
      isWhole: false, // 大地圖：放得下整座地下城，跟著畫面大小
      explored: null, // 進去過的圖塊（Set）：大地圖跟小地圖共用
      sight: null, // MapSight：看過的地方、物品（兩張地圖共用）
      images: {}, // 大地圖的物件圖示：{ 種類: Image }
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
    this.isSensing = false // 學會「感知」：走進房間就看到整間
    this.explored ??= new Set()
    this.unit = 1 // 一個 CSS 像素是畫布的幾像素（大地圖依螢幕的倍率畫，才不會糊）
  }

  // public

  /** tiles = DungeonBuilder.tiles（每個圖塊的 soil、map：小地圖上的地形） */
  setLayout(layout, tiles = []) {
    this.layout = layout
    this.tiles = tiles
    this.explored.clear()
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
    if (current) this.explore(current)
    if (this.isWhole) this._fitCanvas()
    if (!this.canvas.width || !this.canvas.height) return // 大地圖藏起來（正在看見聞）
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    if (this.isFull) this._drawFull(player, current, dots)
    else this._drawLocal(player, current, dots)
  }

  /** 大地圖：畫面上這一點（CSS 像素，從畫布左上角算）指著哪一個標記（marks 的 ref）；沒有 = null */
  markAt(x, y) {
    const near = (this.markSpots ?? []).map(({ ref, at }) => ({ ref, off: Math.hypot(at[0] / this.unit - x, at[1] / this.unit - y) })).filter(({ off }) => off < HOVER)
    return near.sort((a, b) => a.off - b.off)[0]?.ref ?? null
  }

  /** 走進房間 = 整間都看過了；隔壁就是出口的樓梯 = 樓梯也一起（多人：別人走進去的也算，main.js） */
  explore(current) {
    const { cells, size } = this.layout
    const room = roomOf(current)
    const exits = room.flatMap(c => DIRS.filter(d => c.mask & d.bit).map(d => cells[(c.j + d.dj) * size + c.i + d.di])).filter(isWayOut)
    ;[...room, ...exits.flatMap(roomOf)].forEach(c => this.explored.add(c))
  }

  // internal

  /** 畫布的像素數跟著畫面大小 */
  _fitCanvas() {
    const { canvas } = this
    this.unit = window.devicePixelRatio || 1
    const [w, h] = [canvas.clientWidth, canvas.clientHeight].map(v => Math.round(v * this.unit))
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
  }

  /** 畫面的中心與比例：小地圖以玩家為中心；大地圖 = 整座地下城放在圖例右邊的空間正中間 */
  _frame(player) {
    const { canvas, unit, view, layout: { size, tileSize } } = this
    const [W, H] = [canvas.width, canvas.height]
    if (!this.isWhole) return { s: W / (tileSize * view), cx: W / 2, cy: H / 2, x: player.x, z: player.z }
    const [left, gap, bottom] = [LEGEND_WIDTH * unit, 24 * unit, 56 * unit] // bottom：地圖下面留給地名
    const mid = ((size - 1) / 2) * tileSize
    return { s: Math.min(W - left - gap, H - gap - bottom) / (size * tileSize), cx: left + (W - left - gap) / 2, cy: (H + gap - bottom) / 2, x: -mid, z: mid }
  }

  /** 以玩家為中心（大地圖 = 整座地下城）：進去過的圖塊照實際大小畫（牆的厚度留空，洞口打開）；點只畫在進去過的圖塊裡 */
  _drawLocal(player, current, dots) {
    const { canvas, layout } = this
    const { tileSize } = layout
    const W = canvas.width
    const H = canvas.height
    const { s, cx, cy, ...center } = this._frame(player) // s = 每公尺幾像素
    const at = (x, z) => [cx - (x - center.x) * s, cy - (z - center.z) * s]
    const half = tileSize / 2
    const inner = half - this.wall
    const reach = this.isWhole ? Infinity : tileSize * (this.view / 2 + 1)
    const { size } = layout
    const isFog = !this.isSensing && !!this.sight
    const open = isFog ? this.sight.cells : this.explored // 畫得出來的圖塊（沒有感知 = 看過一部分的，最後再切掉沒看過的地方）
    const next = new Set() // 跟進去過的圖塊相通、還沒進去過的
    if (!isFog) open.forEach(c => DIRS.forEach(d => {
      const other = c.mask & d.bit ? layout.cells[(c.j + d.dj) * size + c.i + d.di] : null
      if (other && !open.has(other)) next.add(other)
    }))
    const shown = layout.cells.filter(c => !c.isVoid && (open.has(c) || next.has(c)) && Math.abs(c.x - player.x) <= reach && Math.abs(c.z - player.z) <= reach)
    const room = current ? roomOf(current) : []
    // 同一間房間：沒有牆的那幾邊一直畫到圖塊的邊，接成一整間
    const reachOf = (c, key) => (c.gone?.has(key) ? half : inner)
    const point = (c, d, dist, u) => at(c.x + d.x * dist + d.z * u, c.z + d.z * dist - d.x * u)
    const main = this.ctx
    const ctx = isFog ? (this.ctx = this._layer()) : main // 沒有感知：地形先畫在另一張
    // 1. 地板：整間一塊（進去過的 = 石頭色、所在的房間亮一點；相通尚未探索的 = 暗）；洞口的通道畫到圖塊的邊（鄰居畫另一半）
    shown.forEach(c => {
      const isKnown = open.has(c)
      const isExit = isWayOut(c)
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
    ctx.lineWidth = 2 * this.unit
    ctx.lineCap = 'square'
    ctx.beginPath()
    shown.filter(c => open.has(c)).forEach(c => DIRS.forEach(d => {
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
    open.forEach(c => this._drawTerrain(c, at, s, isFog))
    if (isFog) {
      this.ctx = main
      this._cut(ctx, at, s, player)
      main.drawImage(ctx.canvas, 0, 0)
    }
    const isInExplored = p => {
      const i = Math.round(-p.x / tileSize)
      const j = Math.round(p.z / tileSize)
      return [...open].some(c => c.i === i && c.j === j)
    }
    const isKnown = (p, k) => p.isAlways || k === 'marks' || k === 'players' || (isFog ? (k === 'slimes' ? this.sight.canSee(player, p) : this.sight.hasSeen(p)) : isInExplored(p)) // isAlways：還沒走到也標出來（圖書館的線索）；會跑的史萊姆只畫現在看得到的
    const known = Object.fromEntries(Object.entries(dots).map(([k, list]) => [k, list.filter(p => isKnown(p, k))]))
    if (this.isWhole) {
      this._drawFan(at(player.x, player.z), player.yaw, FAN.player, this.playerColor, s)
      this._drawIcons(known, at, open, isFog, s)
      this._drawNames(shown, current, at)
      this._drawLegend()
      this._drawPlayer(...at(player.x, player.z), player.yaw, 1.7 * this.unit)
      return
    }
    this._drawDots(known, at, 1)
    main.strokeStyle = this.wallColor
    main.strokeRect(0.5, 0.5, W - 1, H - 1)
    this._drawPlayer(W / 2, H / 2, player.yaw)
  }

  /** 沒有感知時畫地形的那一張（跟畫布一樣大、清空的） */
  _layer() {
    const { width, height } = this.canvas
    this.layer ??= document.createElement('canvas').getContext('2d')
    Object.assign(this.layer.canvas, { width, height })
    return this.layer
  }

  /** 大地圖：人物、史萊姆前面的扇形（面向哪裡） */
  _drawFan([x, y], yaw, { angle, range }, color, s) {
    const { ctx } = this
    const r = Math.max(range * s, 26 * this.unit)
    const facing = facingOf(yaw)
    const half = (angle / 360) * Math.PI
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r)
    glow.addColorStop(0, `${color}b0`)
    glow.addColorStop(1, `${color}28`)
    ctx.fillStyle = glow
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.arc(x, y, r, facing - half, facing + half)
    ctx.fill()
  }

  /** 畫上現在看的方向（扇形；大地圖改用 _drawFan），再切掉沒看過的地方 */
  _cut(ctx, at, s, player) {
    const { sight } = this
    if (!this.isWhole) {
      const [x, y] = at(player.x, player.z)
      const r = sight.radius * s
      const facing = facingOf(player.yaw)
      const glow = ctx.createRadialGradient(x, y, 0, x, y, r)
      glow.addColorStop(0, 'rgba(255, 226, 170, .3)')
      glow.addColorStop(1, 'rgba(255, 226, 170, .06)')
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(x, y, r, facing - Math.PI / 2, facing + Math.PI / 2)
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'destination-in'
    ctx.drawImage(sight.canvas, ...at(sight.edge.x, sight.edge.z), sight.length * s, sight.length * s)
    ctx.globalCompositeOperation = 'source-over'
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
      ctx.fillStyle = isWayOut(c) ? this.exitColor : current && roomOf(current).includes(c) ? this.currentColor : this.roomColor // 整間房間一起亮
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

  /** 大地圖的圖示：地形的在下面，任務的在最上面；有 label 的（線索說的圖書館）寫上名稱 */
  _drawIcons({ potions = [], quests = [], items = [], marks = [], slimes = [], fires = [], players = [] }, at, open, isFog, s) {
    const { ctx, unit, images } = this
    const icon = (name, p, r, style) => {
      const [x, y] = at(p.x, p.z)
      drawMapIcon(ctx, name, x, y, r * unit, images, { frame: FRAMES[name], ...style })
    }
    open.forEach(c => this.tiles?.[c.n - 1]?.map?.forEach(m => {
      const p = { x: c.x + m.x, z: c.z + m.z }
      if (TERRAIN_ICONS[m.shape] && (!isFog || this.sight.hasSeen(p))) icon(TERRAIN_ICONS[m.shape], p, m.shape === 'tree' ? 14 : 10)
    }))
    fires.forEach(p => icon(p.isLit ? 'fire' : 'deadFire', p, 10, { frame: 'square' }))
    potions.forEach(p => icon('redPotion', p, 11))
    items.forEach(p => icon(p.type, p, 13))
    const spots = quests.filter((p, k) => quests.findIndex(q => q.icon === p.icon && Math.hypot(q.x - p.x, q.z - p.z) < 2) === k) // 書台桌左右兩個位置算一個
    spots.forEach(p => icon(p.icon, p, 14, { color: '#fff', frame: 'square' }))
    slimes.forEach(p => this._drawFan(at(p.x, p.z), p.yaw, FAN.slime, '#5fe36e', s))
    players.forEach(p => this._drawFan(at(p.x, p.z), p.yaw, FAN.player, p.color, s))
    slimes.forEach(p => icon('slime', p, 11))
    players.forEach(p => {
      const [x, y] = at(p.x, p.z)
      ctx.beginPath()
      ctx.arc(x, y, 8 * unit, 0, Math.PI * 2)
      ctx.fillStyle = p.color
      ctx.fill()
    })
    this.markSpots = marks.map(p => ({ ref: p.ref, at: at(p.x, p.z) }))
    marks.forEach(p => {
      const [x, y] = at(p.x, p.z)
      if (p.isFollowed) {
        ctx.beginPath()
        ctx.arc(x, y, 13 * unit, 0, Math.PI * 2)
        ctx.lineWidth = 2 * unit
        ctx.strokeStyle = p.color
        ctx.stroke()
      }
      this._drawCross(x, y, 7 * unit, 3 * unit, p.color)
    })
    spots.forEach(p => {
      const [x, y] = at(p.x, p.z)
      if (p.label) this._write(p.label, x, y + 25 * unit, 13, '#fff')
    })
  }

  /** 大地圖的地名：出口寫在樓梯上；其他的只寫玩家現在在哪裡，在地圖正下方 */
  _drawNames(shown, current, at) {
    const { layout: { size, tileSize }, unit } = this
    const stairs = shown.filter(isWayOut) // 看得到的樓梯正中間，讓開鐵柵欄的名稱
    const middle = axis => stairs.reduce((sum, c) => sum + c[axis], 0) / stairs.length
    if (stairs.length) this._write(stairs[0].isCamp ? '安全房' : '出口', ...at(middle('x'), middle('z')), 15, '#cfe4ff')
    const [x, y] = at(-((size - 1) / 2) * tileSize, -tileSize / 2)
    if (current?.room) this._write(roomTitle(current), x, y + 24 * unit, 18, '#ffe2ae')
  }

  /** 大地圖左邊的圖例 */
  _drawLegend() {
    const { ctx, unit, images } = this
    const x = 36 * unit
    LEGEND.filter(({ needsSense }) => this.isSensing || !needsSense).forEach(({ icon, color, frame, name }, k) => {
      const y = (88 + k * 34) * unit
      if (icon === 'player') this._drawPlayer(x, y, Math.PI, 1.7 * unit)
      else if (icon === 'mark') this._drawCross(x, y, 7 * unit, 3 * unit, '#7fe9ff')
      else if (icon === 'unknown') {
        ctx.fillStyle = this.unknownColor
        ctx.fillRect(x - 11 * unit, y - 9 * unit, 22 * unit, 18 * unit)
      } else drawMapIcon(ctx, icon, x, y, 12 * unit, images, { color, frame })
      this._write(name, x + 22 * unit, y, 14, '#e9e2d6', 'left')
    })
  }

  _drawCross(x, y, r, width, color) {
    const { ctx } = this
    ctx.beginPath()
    ctx.moveTo(x - r, y - r)
    ctx.lineTo(x + r, y + r)
    ctx.moveTo(x + r, y - r)
    ctx.lineTo(x - r, y + r)
    ;[['rgba(0, 0, 0, .8)', 2], [color, 1]].forEach(([tone, wide]) => {
      ctx.strokeStyle = tone
      ctx.lineWidth = width * wide
      ctx.stroke()
    })
  }

  /** 有黑邊的字，疊在圖示、牆上也看得清楚 */
  _write(text, x, y, size, color, align = 'center') {
    const { ctx, unit } = this
    ctx.font = `600 ${size * unit}px "Noto Serif TC", serif`
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 4 * unit
    ctx.strokeStyle = 'rgba(0, 0, 0, .85)'
    ctx.strokeText(text, x, y)
    ctx.fillStyle = color
    ctx.fillText(text, x, y)
  }

  /** 圖塊裡的地形：土、雕像、落石堆、大樹（圖塊座標 → 世界座標：x + c.x、z + c.z） */
  _drawTerrain(c, at, s, isFog) {
    const tile = this.tiles?.[c.n - 1]
    if (!tile) return
    const { ctx } = this
    ctx.fillStyle = this.soilColor
    tile.soil?.forEach(([x0, x1, z0, z1]) => {
      const [ax, ay] = at(c.x + x1, c.z + z1)
      ctx.fillRect(ax, ay, (x1 - x0) * s + 0.5, (z1 - z0) * s + 0.5)
    })
    tile.map?.forEach(m => {
      if (this.isWhole && TERRAIN_ICONS[m.shape]) return // 大地圖畫成圖示（_drawIcons）
      if (isFog && ['square', 'chest'].includes(m.shape) && !this.sight.hasSeen({ x: c.x + m.x, z: c.z + m.z })) return // 雕像、寶箱：看到過才畫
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

  _drawDots({ potions = [], quests = [], items = [], marks = [], slimes = [], fires = [], players = [] }, at, scale) {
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
      ctx.strokeStyle = p.color
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x - r, y - r)
      ctx.lineTo(x + r, y + r)
      ctx.moveTo(x + r, y - r)
      ctx.lineTo(x - r, y + r)
      ctx.stroke()
      ctx.lineWidth = 1.5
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
    players.forEach(p => dot(p, p.color, 5)) // 一起玩的人
    ctx.lineWidth = 1
  }

  /** 玩家：指向面向的三角形。面向：世界前方 (-sin yaw, -cos yaw) → 畫面（右 = 東 = -x、下 = 南 = -z） */
  _drawPlayer(px, py, yaw, scale = 1) {
    const { ctx } = this
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(facingOf(yaw))
    ctx.scale(scale, scale)
    ctx.fillStyle = this.playerColor
    ctx.beginPath()
    ctx.moveTo(7, 0)
    ctx.lineTo(-5, 5)
    ctx.lineTo(-5, -5)
    ctx.closePath()
    if (this.isWhole) {
      ctx.strokeStyle = '#000'
      ctx.lineWidth = 3
      ctx.stroke()
    }
    ctx.fill()
    ctx.restore()
  }
}

/** 出口的樓梯、安全房 */
const isWayOut = cell => !!(cell?.isExit || cell?.isStairsPart || cell?.isCamp)

/** 面向（世界的前方 = (-sin yaw, -cos yaw)）→ 畫布上的角度（右 = 東 = -x、下 = 南 = -z） */
function facingOf(yaw) {
  return Math.atan2(Math.cos(yaw), Math.sin(yaw))
}
