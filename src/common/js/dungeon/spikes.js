import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { solid, hullPoints } from './parts.js'
import { moveHull } from './propPool.js'
import { StoneBatch } from './stoneBlocks.js'
import { createRandom, mixSeed } from './random.js'

/**
 * 地刺：會造成傷害的地形。照種子放（每一台都一樣），在房間、走廊中間的空地，旁邊一定走得過去；跳得過去；史萊姆不怕
 * 一定是正方形：跟滅火陷阱一樣的石板，上面插滿鐵刺
 * size = 一片多寬（公尺）、rows = 一排幾根、height = 刺多高、rise = 石板比地板凸出多少；room = 離牆、擺設、機關至少多遠；each = 平均幾塊圖塊一片、most = 最多幾片
 * attack = 攻擊力（傷害照 player/vitals.js 算）、step = 在上面再走幾公尺才會再受傷一次（站著不動不會）
 */
export const SPIKES = { size: 2.4, rows: 9, height: 0.3, rise: 0.06, room: 1.1, each: 9, most: 8, attack: 90, step: 0.6 }

export class Spikes {
  /** materials：trap = 底下的石板、iron = 刺 */
  constructor({ scene, dungeon, materials }) {
    Object.assign(this, { dungeon, materials })
    this.group = new THREE.Group()
    this.group.name = 'spikes'
    scene.add(this.group)
    this.list = [] // { x, z, cell, object（石板 + 刺）, solids（那個圖塊的物理形狀）, hulls, box }
    this.hurtAt = null // 上一次在哪裡受傷 { x, z }；null = 沒有站在上面
  }

  clear() {
    this.list.forEach(({ object, solids, hulls, box }) => {
      object.children.forEach(({ geometry }) => geometry.dispose())
      solids.hulls = solids.hulls.filter(points => !hulls.includes(points))
      solids.boxes = solids.boxes.filter(other => other !== box)
    })
    this.group.clear()
    this.list = []
    this.hurtAt = null
  }

  /** 新的地下城（房間都產生好了）：挑地方放 */
  setup(seed) {
    this.clear()
    const rng = createRandom(mixSeed(seed, 9100))
    const { cells, tileSize } = this.dungeon.layout
    const open = rng.shuffle(cells.filter(({ isVoid, isLibrary, hasTrap, room }) => !isVoid && !isLibrary && !hasTrap && (room?.kind === 'room' || room?.kind === 'corridor')))
    const far = tileSize / 2 - 2.6 // 不要放在門口、兩塊的交界
    for (const cell of open) {
      if (this.list.length >= Math.min(SPIKES.most, Math.round(open.length / SPIKES.each))) return
      const spots = Array.from({ length: 12 }, () => ({ x: cell.x + rng.range(-far, far), z: cell.z + rng.range(-far, far) }))
      const spot = spots.find(({ x, z }) => this._isFree(x, z))
      if (!spot) continue
      const object = new THREE.Group()
      const slab = slabParts(rng)
      const spikes = spikeParts(rng)
      object.add(new THREE.Mesh(slab.geometry, this.materials.trap), new THREE.Mesh(spikes.geometry, this.materials.iron))
      object.position.set(spot.x, 0, spot.z)
      this.group.add(object)
      // 遊戲物件的物理形狀（圖塊座標）：石板、每一根刺
      const { solids } = this.dungeon.tiles[cell.n - 1]
      const move = new THREE.Matrix4().makeTranslation(spot.x - cell.x, 0, spot.z - cell.z)
      const hulls = spikes.hulls.map(points => Object.assign(moveHull(points, move), { isThin: true }))
      const box = { ...slab.box, matrix: slab.box.matrix.premultiply(move) }
      solids.hulls.push(...hulls)
      solids.boxes.push(box)
      this.list.push({ ...spot, cell, object, solids, hulls, box })
    }
  }

  update(isVisible) {
    this.list.forEach(({ cell, object }) => (object.visible = isVisible(cell)))
  }

  /** 腳踩在（爬在）上面，而且該受傷了：剛踩上去、或離上一次受傷的地方走了 SPIKES.step 公尺；真的受傷了要呼叫 hurt */
  isHurting(position, radius) {
    if (!this._isOn(position, radius)) {
      this.hurtAt = null
      return false
    }
    return !this.hurtAt || Math.hypot(position.x - this.hurtAt.x, position.z - this.hurtAt.z) >= SPIKES.step
  }

  hurt({ x, z }) {
    this.hurtAt = { x, z }
  }

  // internal

  _isOn({ x, y, z }, radius) {
    const half = SPIKES.size / 2 + radius * 0.4
    return y <= SPIKES.height && this.list.some(spike => Math.abs(x - spike.x) < half && Math.abs(z - spike.z) < half)
  }

  /** 這裡放得下，四周也留得出路 */
  _isFree(x, z) {
    const half = SPIKES.size / 2 + SPIKES.room
    const { features, torches } = this.dungeon
    const isNear = (p, far) => Math.hypot(p.x - x, p.z - z) < far
    if (features.some(f => f.position && isNear(f.position, half + 1.2)) || torches.some(t => !t.prop && isNear(t.position, half + 1.6))) return false
    return this.dungeon.getColliders(x, z).every(c => {
      const clamp = THREE.MathUtils.clamp
      if (c.type === 'box') return c.maxX < x - half || c.minX > x + half || c.maxZ < z - half || c.minZ > z + half
      if (c.type === 'circle') return Math.hypot(c.x - clamp(c.x, x - half, x + half), c.z - clamp(c.z, z - half, z + half)) > Math.max(c.r, c.dome?.r ?? 0)
      const r = c.type === 'rect' ? Math.hypot(c.hw, c.hd) : Math.max(c.y0, c.y1) < 0.3 ? 0 : Math.hypot(c.half, c.side) // 斜坡：地板微微傾斜的石板不算
      return !r || Math.hypot(c.x - x, c.z - z) > half + r
    })
  }
}

/** 底下的石板：跟滅火陷阱的石塊一樣（tileBuilder.js 的 _buildTrap），幾塊水漬；回傳 { geometry, box（物理形狀） } */
function slabParts(rng) {
  const { size, rise } = SPIKES
  const h = 0.16
  const up = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)) // 石塊的 +z = 上
  const stains = Array.from({ length: rng.int(4, 6) }, () => ({ x: rng.range(-0.5, 0.5) * size, z: rng.range(-0.5, 0.5) * size, r: rng.range(0.3, 0.7) }))
  const tint = p => stains.reduce((shade, s) => shade * (1 - 0.35 * Math.max(0, 1 - ((p.x - s.x) ** 2 + (p.z - s.z) ** 2) / s.r ** 2)), 0.92)
  const batch = new StoneBatch()
  const matrix = new THREE.Matrix4().makeTranslation(0, rise - h / 2, 0).multiply(up)
  batch.block(matrix, size, size, h, rng, { tint, relief: 0.12, grid: 0.6, jointDark: 0.045, wear: 0 })
  return { geometry: batch.toGeometry(), box: { matrix: matrix.clone(), w: size, h: size, d: h, material: 'iron' } }
}

/** 一根根歪歪的尖刺，從石板上的洞（一圈黑邊）伸出來；回傳 { geometry, hulls（每根刺的物理形狀） } */
function spikeParts(rng) {
  const { size, rows, height, rise } = SPIKES
  const list = []
  const hulls = []
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < rows; j++) {
      const h = height * rng.range(0.75, 1.15)
      const at = k => ((k + 0.5) / rows - 0.5) * (size - 0.12)
      const [x, z] = [at(i) + rng.range(-0.02, 0.02), at(j) + rng.range(-0.02, 0.02)]
      list.push(solid(new THREE.CylinderGeometry(0.062, 0.066, 0.02, 8).translate(x, rise + 0.002, z), { tone: 0.12 }))
      const g = new THREE.ConeGeometry(0.042, h, 5).translate(0, h / 2, 0)
      g.rotateY(rng.range(0, 6)).rotateX(rng.range(-0.14, 0.14)).rotateZ(rng.range(-0.14, 0.14)).translate(x, rise - 0.01, z)
      hulls.push(hullPoints(g, 'iron'))
      list.push(solid(g, { tone: rng.range(1.1, 1.7) }))
    }
  }
  const geometry = mergeGeometries(list)
  list.forEach(g => g.dispose())
  return { geometry, hulls }
}
