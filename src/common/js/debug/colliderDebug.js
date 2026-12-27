import * as THREE from 'three'
import { onRect } from '../player/firstPersonController.js'

/**
 * 除錯：把碰撞框畫出來（線框，不受光、不被霧蓋住、穿透牆也看得到）
 * - 玩家（綠色）：半徑 radius 的圓柱，高 = 眼睛高度
 * - 地下城的碰撞（玩家、史萊姆用的）：方框（紅，牆、門口）、轉了角度的方框（黃，木箱、桌子、書架…，畫到 top 高）、圓（黃；有 top 的畫到 top 高，沒有的畫到 2.5 m；dome = 土丘，橘色半球）、斜坡（青）
 * - 史萊姆（紫）：碰撞半徑的圓
 * - 物理世界（藍，Rapier 的 debugRender）：地上的物件、桌面、牆等固定的形狀
 * 只畫玩家 range 公尺內的；每 0.25 秒重畫一次（門打開、物件移動都跟得上）
 */
const COLORS = { player: 0x4dff6a, box: 0xff4d4d, circle: 0xffd84d, dome: 0xff9a3d, slope: 0x4de6ff, slime: 0xd36bff }
const TALL = 2.5 // 沒有 top 的圓（擋住、不能站上去）畫多高
const SEGMENTS = 20

/** 碰撞形狀離 (x, z) 最近多遠 */
function distanceTo(c, x, z) {
  if (c.type === 'box') return Math.hypot(x - THREE.MathUtils.clamp(x, c.minX, c.maxX), z - THREE.MathUtils.clamp(z, c.minZ, c.maxZ))
  if (c.type === 'slope') return Math.max(0, Math.hypot(x - c.x, z - c.z) - Math.hypot(c.half, c.side))
  if (c.type === 'rect') return onRect(c, x, z).distance
  return Math.max(0, Math.hypot(x - c.x, z - c.z) - Math.max(c.r, c.dome?.r ?? 0))
}

export class ColliderDebug {
  constructor(options) {
    const def = {
      scene: null,
      dungeon: null, // DungeonBuilder：getColliders
      player: null, // FirstPersonController：position、radius、eye
      slimes: null, // Slimes：list
      physics: null, // () => Physics（物件的物理世界；換地下城會換掉，所以用函式拿）
    }
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })
    Object.assign(this, def)

    this.isShown = false // 地下城的碰撞 + 玩家 + 史萊姆
    this.isPhysicsShown = false // 物理世界（物件）
    this.range = 12 // 只畫玩家幾公尺內的（穿牆也看得到，太遠的會很亂）
    this.time = 0
    const material = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.9, fog: false })
    this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), material)
    this.lines.renderOrder = 999
    this.lines.frustumCulled = false
    this.physicsLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.55, fog: false }))
    this.physicsLines.renderOrder = 998
    this.physicsLines.frustumCulled = false
    this.scene.add(this.lines, this.physicsLines)
    this.lines.visible = this.physicsLines.visible = false
  }

  update(delta) {
    this.lines.visible = this.isShown
    this.physicsLines.visible = this.isPhysicsShown
    if (!this.isShown && !this.isPhysicsShown) return
    // 玩家每一幀都要跟著動；其他的 0.25 秒重畫一次就好
    this.time -= delta
    if (this.time > 0 && !this.isShown) return
    const isFull = this.time <= 0
    if (isFull) this.time = 0.25
    if (this.isShown) this._draw(isFull)
    if (this.isPhysicsShown && isFull) this._drawPhysics()
  }

  // internal

  _draw(isFull) {
    if (isFull || !this.cache) {
      const out = { points: [], colors: [] }
      const { position } = this.player
      this.dungeon.getColliders(position.x, position.z).filter(c => distanceTo(c, position.x, position.z) < this.range).forEach(c => this._collider(out, c))
      this.slimes?.list.forEach(s => s.state === 'live' && this._cylinder(out, s.x, s.z, 0.48 * s.size, s.mesh.position.y, s.mesh.position.y + 0.62 * s.size, COLORS.slime))
      this.cache = out
    }
    const out = { points: [...this.cache.points], colors: [...this.cache.colors] }
    const { position, radius, eye } = this.player
    this._cylinder(out, position.x, position.z, radius, position.y, position.y + eye + 0.1, COLORS.player)
    this._set(this.lines, out.points, out.colors)
  }

  _collider(out, c) {
    if (c.type === 'box') {
      const top = c.top ?? 3
      const [x0, x1, z0, z1] = [c.minX, c.maxX, c.minZ, c.maxZ]
      const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
      corners.forEach(([x, z], k) => {
        const [nx, nz] = corners[(k + 1) % 4]
        this._line(out, [x, 0.02, z], [nx, 0.02, nz], COLORS.box)
        this._line(out, [x, top, z], [nx, top, nz], COLORS.box)
        this._line(out, [x, 0.02, z], [x, top, z], COLORS.box)
      })
      return
    }
    if (c.type === 'rect') {
      const { x, z, hw, hd, ax, az } = c
      const top = c.top || TALL
      const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [x + ax * u - az * v, z + az * u + ax * v])
      corners.forEach(([px, pz], k) => {
        const [nx, nz] = corners[(k + 1) % 4]
        this._line(out, [px, 0.02, pz], [nx, 0.02, nz], COLORS.circle)
        this._line(out, [px, top, pz], [nx, top, nz], COLORS.circle)
        this._line(out, [px, 0.02, pz], [px, top, pz], COLORS.circle)
      })
      return
    }
    if (c.type === 'slope') {
      const { x, z, dx, dz, half, side, y0, y1 } = c
      const at = (u, v) => [x + dx * u - dz * v, z + dz * u + dx * v]
      const corners = [[-half, -side, y0], [half, -side, y1], [half, side, y1], [-half, side, y0]].map(([u, v, y]) => [...at(u, v), y])
      corners.forEach(([px, pz, y], k) => {
        const [nx, nz, ny] = corners[(k + 1) % 4]
        this._line(out, [px, y + 0.02, pz], [nx, ny + 0.02, nz], COLORS.slope)
        this._line(out, [px, 0.02, pz], [nx, 0.02, nz], COLORS.slope)
        this._line(out, [px, 0.02, pz], [px, y + 0.02, pz], COLORS.slope)
      })
      return
    }
    // 圓
    if (c.dome) {
      const { r, y, h } = c.dome
      for (let k = 0; k <= 3; k++) {
        const t = k / 4
        this._ring(out, c.x, c.z, r * Math.sqrt(1 - t * t), y + h * t + 0.02, COLORS.dome)
      }
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2
        for (let j = 0; j < 6; j++) {
          const [t0, t1] = [j / 6, (j + 1) / 6]
          const p = t => [c.x + Math.sin(a) * r * Math.sqrt(1 - t * t), y + h * t + 0.02, c.z + Math.cos(a) * r * Math.sqrt(1 - t * t)]
          this._line(out, p(t0), p(t1), COLORS.dome)
        }
      }
      if (c.r !== r) this._ring(out, c.x, c.z, c.r, 0.03, COLORS.circle)
      return
    }
    this._cylinder(out, c.x, c.z, c.r, 0, c.top || TALL, COLORS.circle)
  }

  _cylinder(out, x, z, r, y0, y1, color) {
    this._ring(out, x, z, r, y0 + 0.02, color)
    this._ring(out, x, z, r, y1, color)
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2
      this._line(out, [x + Math.sin(a) * r, y0 + 0.02, z + Math.cos(a) * r], [x + Math.sin(a) * r, y1, z + Math.cos(a) * r], color)
    }
  }

  _ring(out, x, z, r, y, color) {
    for (let k = 0; k < SEGMENTS; k++) {
      const [a, b] = [(k / SEGMENTS) * Math.PI * 2, ((k + 1) / SEGMENTS) * Math.PI * 2]
      this._line(out, [x + Math.sin(a) * r, y, z + Math.cos(a) * r], [x + Math.sin(b) * r, y, z + Math.cos(b) * r], color)
    }
  }

  _line(out, a, b, color) {
    const c = new THREE.Color(color)
    out.points.push(...a, ...b)
    out.colors.push(c.r, c.g, c.b, c.r, c.g, c.b)
  }

  /** 物理世界：Rapier 自己的 debugRender（只留玩家 30 m 內的線，不然整張地圖太多） */
  _drawPhysics() {
    const world = this.physics?.()?.world
    if (!world) return
    const { vertices } = world.debugRender()
    const { x, z } = this.player.position
    const points = []
    const colors = []
    for (let i = 0; i < vertices.length; i += 6) {
      if (Math.hypot(vertices[i] - x, vertices[i + 2] - z) > this.range) continue
      points.push(vertices[i], vertices[i + 1], vertices[i + 2], vertices[i + 3], vertices[i + 4], vertices[i + 5])
      colors.push(0.35, 0.6, 1, 0.35, 0.6, 1)
    }
    this._set(this.physicsLines, points, colors)
  }

  _set(lines, points, colors) {
    const g = lines.geometry
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    g.computeBoundingSphere()
  }
}
