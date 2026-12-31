import * as THREE from 'three'

/**
 * 倒出去的土：一粒一粒不規則的小土粒（大多很細，夾幾塊大一點的土塊），邊飛邊翻滾，碰到牆彈開、落地跳一兩下才停，
 * 過一下（約 1 秒）就縮小不見；照得到火光（InstancedMesh + 一般材質）
 */

const GRAVITY = 9.8
const STAY = [0.5, 1.1] // 落地後留幾秒
const SHRINK = 0.5 // 縮小到不見要幾秒
const CLOD = 0.03 // 土塊佔幾成
const EACH = 16 // 每一條拋物線（drops）幾粒：附近的土粒共用找牆、找地面的結果，倒出去那一刻才不會卡
const DARK = new THREE.Color(0x17110c)
const LIGHT = new THREE.Color(0x3b2a1e)

const range = (a, b) => a + Math.random() * (b - a)

/** 不規則的小石塊形狀（半徑約 1） */
function grainGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 1)
  const pos = g.getAttribute('position')
  const p = new THREE.Vector3()
  for (let k = 0; k < pos.count; k++) {
    p.fromBufferAttribute(pos, k)
    p.multiplyScalar(1 + 0.2 * Math.sin(p.x * 3.1 + 1) + 0.16 * Math.sin(p.y * 4.3 + p.z * 2.7)) // 只看位置：同一個角的頂點移到同一處，不會裂開
    pos.setXYZ(k, p.x, p.y, p.z)
  }
  return g
}

export class SoilSpill {
  static geometry = null
  static createMaterial = () => new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true })

  /**
   * @param {THREE.Material} material 共用的材質（已經接上火把的燈光）
   * @param {{ at: THREE.Vector3, vel: THREE.Vector3, time: number, start: THREE.Vector3, wall: number }[]} drops time = 倒幾秒；wall = 往前多遠會碰到牆
   * @param {(from, direction, max) => number} rayDistance 找落點下面的地面（土丘、桌面、樓梯）
   */
  constructor(material, drops, rayDistance) {
    SoilSpill.geometry ??= grainGeometry()
    this.time = 0
    this.points = new THREE.InstancedMesh(SoilSpill.geometry, material, drops.length * EACH)
    this.points.frustumCulled = false
    const down = new THREE.Vector3(0, -1, 0)
    const color = new THREE.Color()
    this.grains = drops.flatMap((d, n) => {
      // 大概會落在哪裡 → 那裡的地面多高
      const { vel, at } = d
      const time = (vel.y + Math.sqrt(vel.y ** 2 + 2 * GRAVITY * Math.max(0, at.y))) / GRAVITY
      const flat = Math.hypot(vel.x, vel.z)
      const far = Math.min(flat * time, d.wall) / flat
      const above = new THREE.Vector3(at.x + vel.x * far, at.y, at.z + vel.z * far)
      const floor = rayDistance ? Math.max(0, at.y - rayDistance(above, down, at.y)) : 0
      return Array.from({ length: EACH }, (_, k) => {
        const size = Math.random() < CLOD ? range(0.009, 0.014) : 0.0035 + 0.005 * Math.random() ** 2
        this.points.setColorAt(n * EACH + k, color.lerpColors(DARK, LIGHT, Math.random()))
        const loose = () => flat * range(-0.07, 0.07)
        return {
          ...d, at: at.clone(), vel: new THREE.Vector3(vel.x + loose(), vel.y + loose(), vel.z + loose()), delay: range(0, d.time),
          size, floor: floor + size * 0.5, isResting: false, end: Infinity,
          scale: new THREE.Vector3(range(0.7, 1.3), range(0.6, 1), range(0.7, 1.3)).multiplyScalar(size),
          axis: new THREE.Vector3().randomDirection(),
          angle: range(0, 6.28),
          spin: range(6, 22),
        }
      })
    })
    this._write()
  }

  /** @returns {boolean} false = 全部不見了 */
  update(delta) {
    this.time += delta
    let isLeft = false
    this.grains.forEach(g => {
      if (this.time < g.end + SHRINK) isLeft = true
      if (this.time < g.delay || g.isResting) return
      g.vel.y -= GRAVITY * delta
      g.at.addScaledVector(g.vel, delta)
      g.angle += g.spin * delta
      if (Math.hypot(g.at.x - g.start.x, g.at.z - g.start.z) > g.wall) {
        // 碰到牆：稍微彈回來，散開往下掉
        g.at.x -= g.vel.x * delta
        g.at.z -= g.vel.z * delta
        const speed = Math.hypot(g.vel.x, g.vel.z)
        g.vel.set(-g.vel.x * range(0.05, 0.2) + range(-0.06, 0.06) * speed, g.vel.y * 0.4, -g.vel.z * range(0.05, 0.2) + range(-0.06, 0.06) * speed)
        g.wall = Infinity
      }
      if (g.at.y > g.floor) return
      g.at.y = g.floor
      if (g.vel.y < -0.7) {
        // 落地：跳一小下，往旁邊散
        const speed = Math.hypot(g.vel.x, g.vel.z)
        g.vel.set(g.vel.x * range(0.15, 0.4) + range(-0.1, 0.1) * speed, -g.vel.y * range(0.1, 0.3), g.vel.z * range(0.15, 0.4) + range(-0.1, 0.1) * speed)
        g.spin *= 0.6
        return
      }
      g.isResting = true
      g.end = this.time + range(...STAY)
    })
    this._write()
    return isLeft
  }

  /** 還在飛的土（每一條拋物線取一粒）的位置：碰到史萊姆用 */
  get flying() {
    return this.grains.filter((g, k) => k % EACH === 0 && this.time >= g.delay && !g.isResting).map(g => g.at)
  }

  dispose() {
    this.points.dispose() // 形狀、材質是共用的
  }

  // internal

  _write() {
    const [matrix, turn, scale] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3()]
    this.grains.forEach((g, k) => {
      const left = this.time < g.delay ? 0 : THREE.MathUtils.clamp((g.end + SHRINK - this.time) / SHRINK, 0, 1) // 還沒倒出來的不畫
      this.points.setMatrixAt(k, matrix.compose(g.at, turn.setFromAxisAngle(g.axis, g.angle), scale.copy(g.scale).multiplyScalar(left)))
    })
    this.points.instanceMatrix.needsUpdate = true
  }
}
