const STEP = 0.5 // 記錄看過的地方：一格幾公尺
const MOVE = 0.25 // 走多遠才重新看一次地形（公尺）

/**
 * MapSight：地圖記得的東西（還沒學會「感知」時；小地圖、大地圖共用）
 * - 地形：以玩家為中心、radius 公尺的圓形裡，沒有被牆擋住的地方；看過就一直留著
 * - 多人：大家看過的都算（look 的 id = 誰看的；別人的也由每一台自己算）
 * - 物品：要在圓形裡、玩家面向的那一邊 180 度（扇形）、沒有被牆擋住，看到過才會畫；看過就記得
 */
export class MapSight {
  constructor({ radius = 10 } = {}) {
    this.radius = radius
    this.canvas = document.createElement('canvas') // 一個像素 = STEP 公尺，看過的 = 不透明；右上角 = 世界座標最小的角落（跟地圖一樣，北在上、東在右）
    this.ctx = this.canvas.getContext('2d')
    this.cells = new Set() // 看過一部分的圖塊
    this.seen = new Set() // 看過的物品（keyOf）
    this.shown = null // 每一格看過了沒
    this.at = new Map() // 誰 → 上次看地形的位置
  }

  /** 新的地下城：忘掉；dungeon：getCell、isLineOpen */
  reset(dungeon) {
    const { size, tileSize } = dungeon.layout
    this.dungeon = dungeon
    this.length = size * tileSize // 地圖一邊幾公尺
    this.edge = { x: tileSize / 2, z: this.length - tileSize / 2 } // 畫布左上角的世界座標（x 往左變大、z 往上變大）
    const side = Math.round(this.length / STEP)
    Object.assign(this.canvas, { width: side, height: side }) // 順便清空
    this.ctx.fillStyle = '#fff'
    this.shown = new Uint8Array(side * side)
    this.cells.clear()
    this.seen.clear()
    this.at.clear()
  }

  /** 每個畫面：player = { x, z, yaw }；things = 附近可能看得到的物品 [{ x, z, ref }]；id = 誰（不填 = 自己） */
  update(player, things, id = 'me') {
    const at = this.at.get(id)
    if (!at || Math.hypot(player.x - at.x, player.z - at.z) > MOVE) {
      this.at.set(id, { x: player.x, z: player.z })
      this._look(player)
    }
    things.forEach(thing => {
      const key = keyOf(thing)
      if (!this.seen.has(key) && this.canSee(player, thing)) this.seen.add(key)
    })
  }

  /** 現在看得到：在圓形裡、玩家面向的那一邊 180 度、沒有被牆擋住 */
  canSee(player, { x, z }) {
    const [dx, dz] = [x - player.x, z - player.z]
    return dx * dx + dz * dz < this.radius ** 2 && -dx * Math.sin(player.yaw) - dz * Math.cos(player.yaw) >= 0 && this.dungeon.isLineOpen(player, { x, z })
  }

  hasSeen(thing) {
    return this.seen.has(keyOf(thing))
  }

  /** 看過的地方、物品，傳給晚一點進來的人：{ shown: 一格一個位元（base64）, seen: [編號] } */
  pack() {
    const bytes = new Uint8Array(Math.ceil(this.shown.length / 8))
    this.shown.forEach((isShown, k) => isShown && (bytes[k >> 3] |= 1 << (k & 7)))
    return { shown: btoa(bytes.reduce((text, byte) => text + String.fromCharCode(byte), '')), seen: [...this.seen].map(key => (typeof key === 'string' ? key : key.id && `#${key.id}`)).filter(Boolean) }
  }

  /** 加上別人看過的；findItem(id) = 物品的編號 → 物件 */
  unpack({ shown, seen }, findItem) {
    const bytes = atob(shown)
    const { width } = this.canvas
    for (let k = 0; k < this.shown.length; k++) if (bytes.charCodeAt(k >> 3) & (1 << (k & 7))) this._show(k % width, Math.floor(k / width))
    seen.map(key => (key[0] === '#' ? findItem(key.slice(1)) : key)).forEach(key => key && this.seen.add(key))
  }

  // internal

  /** 這一格看過了（已經看過、沒有地板的不理） */
  _show(u, v, canSee = null) {
    const { canvas: { width }, edge, shown } = this
    const k = v * width + u
    if (shown[k]) return
    const point = { x: edge.x - (u + 0.5) * STEP, z: edge.z - (v + 0.5) * STEP }
    const cell = this.dungeon.getCell(point.x, point.z)
    if (!cell || cell.isVoid || (canSee && !canSee(point))) return
    shown[k] = 1
    this.ctx.fillRect(u, v, 1, 1)
    this.cells.add(cell)
  }

  _look({ x, z }) {
    const at = { x, z }
    const { canvas: { width }, edge, radius, dungeon } = this
    const [u0, v0] = [(edge.x - x) / STEP, (edge.z - z) / STEP]
    const r = radius / STEP
    for (let v = Math.max(0, Math.floor(v0 - r)); v < Math.min(width, v0 + r); v++) {
      for (let u = Math.max(0, Math.floor(u0 - r)); u < Math.min(width, u0 + r); u++) {
        if (Math.hypot(u + 0.5 - u0, v + 0.5 - v0) <= r) this._show(u, v, point => dungeon.isLineOpen(at, point))
      }
    }
  }
}

/** 會動的東西 = 物件本身（ref）；不會動的 = 位置 */
function keyOf({ ref, x, z }) {
  return ref ?? `${Math.round(x * 10)}_${Math.round(z * 10)}`
}
