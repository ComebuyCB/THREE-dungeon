import { DIRS } from '../dungeon/layout.js'

/**
 * Minimap：左上角的小地圖（北在上、東在右）
 * 每個圖塊畫成一個房間、有開口的邊畫出通道（位置跟洞口一樣）；標上圖塊編號；玩家是一個指向面向的三角形
 */
export class Minimap {
  constructor(options) {
    const def = {
      canvas: null, // <canvas>
      padding: 6,
      roomColor: 'rgba(214, 176, 120, .28)',
      currentColor: 'rgba(232, 184, 112, .55)',
      wallColor: 'rgba(232, 184, 112, .65)',
      playerColor: '#ffd59a',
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
  }

  // public

  setLayout(layout) {
    this.layout = layout
  }

  /** 重畫：player = { x, z, yaw }（世界座標）；current = 玩家所在的圖塊 */
  draw(player, current) {
    const { ctx, canvas, layout, padding } = this
    if (!layout) return
    const { size, tileSize } = layout
    const cell = (canvas.width - padding * 2) / size
    // 格子 (i, j) 的左上角：i 往東 = 往右、j 往北 = 往上
    const origin = (i, j) => [padding + i * cell, padding + (size - 1 - j) * cell]
    ctx.clearRect(0, 0, canvas.width, canvas.height)

    layout.cells.forEach(c => {
      const [x, y] = origin(c.i, c.j)
      const inset = cell * 0.14
      const lane = cell * 0.08
      const most = cell / 2 - inset - lane // 通道最多偏到房間的邊
      ctx.fillStyle = c === current ? this.currentColor : this.roomColor
      ctx.fillRect(x + inset, y + inset, cell - inset * 2, cell - inset * 2)
      // 通道：北 = 上、東 = 右、南 = 下、西 = 左
      DIRS.forEach(d => {
        if (!(c.mask & d.bit)) return
        // 洞口沿著牆偏多少：畫面的右 = 東 = -x、下 = 南 = -z
        const u = (c.openings[d.key].door / tileSize) * cell
        const wide = lane * (c.openings[d.key].extra ? 2 : 1) // 出口的門兩倍寬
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

    // 外框
    ctx.strokeStyle = this.wallColor
    ctx.strokeRect(padding - 0.5, padding - 0.5, cell * size + 1, cell * size + 1)

    // 玩家：世界座標 → 格子座標（東 = -x）
    const gi = -player.x / tileSize
    const gj = player.z / tileSize
    const px = padding + (gi + 0.5) * cell
    const py = padding + (size - 1 - gj + 0.5) * cell
    // 面向：世界前方 (-sin yaw, -cos yaw) → 畫面（右 = 東 = -x、下 = 南 = -z）：往右 sin yaw、往下 cos yaw
    const angle = Math.atan2(Math.cos(player.yaw), Math.sin(player.yaw))
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(angle)
    ctx.fillStyle = this.playerColor
    ctx.beginPath()
    ctx.moveTo(6, 0)
    ctx.lineTo(-4, 4)
    ctx.lineTo(-4, -4)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
}
