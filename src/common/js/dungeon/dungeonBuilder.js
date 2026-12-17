import * as THREE from 'three'
import { createRandom, mixSeed } from './random.js'
import { TileBuilder } from './tileBuilder.js'

/**
 * DungeonBuilder：依 layout（layout.js）把每個圖塊產生出來、放到世界座標
 * - 每個圖塊的擺設用「地下城種子 + 圖塊編號」的亂數（同一個種子 = 同一個地下城）
 * - 碰撞依圖塊分開存，查詢時只看所在圖塊與周圍 8 塊
 */
export class DungeonBuilder {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      materials: null, // createDungeonMaterials()
      tile: {}, // TileBuilder 的選項
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (def[k]?.constructor === Object) {
        Object.assign(def[k], options?.[k])
      } else if (options?.[k] !== undefined) {
        def[k] = options[k]
      }
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.tileBuilder = new TileBuilder({ ...this.tile, materials: this.materials })
    this.root = new THREE.Group()
    this.root.name = 'dungeon'
    this.layout = null
    this.tiles = [] // 依圖塊編號：{ cell, group, colliders }
    this.torches = [] // 全部火把（世界座標）：{ position, normal, cell }
    this._near = []

    // 5. init
    this.init()
  }

  init() {
    this.scene.add(this.root)
  }

  // public

  /** 產生整個地下城（會先清掉舊的） */
  build(layout) {
    this.clear()
    this.layout = layout
    this.tileBuilder.half = layout.tileSize / 2
    layout.cells.forEach(cell => {
      const rng = createRandom(mixSeed(layout.seed, cell.n))
      const { group, colliders, torches } = this.tileBuilder.build(cell, rng)
      group.position.set(cell.x, 0, cell.z)
      group.name = `tile_${cell.n}`
      this.root.add(group)
      const world = colliders.map(c => (c.type === 'box' ? { ...c, minX: c.minX + cell.x, maxX: c.maxX + cell.x, minZ: c.minZ + cell.z, maxZ: c.maxZ + cell.z } : { ...c, x: c.x + cell.x, z: c.z + cell.z }))
      this.tiles.push({ cell, group, colliders: world })
      torches.forEach(t => this.torches.push({ ...t, position: t.position.add(group.position), cell }))
    })
  }

  /** 世界座標 (x, z) 在哪個圖塊；在地下城外 = null */
  getCell(x, z) {
    const { size, tileSize } = this.layout
    const i = Math.round(-x / tileSize)
    const j = Math.round(z / tileSize)
    if (i < 0 || j < 0 || i >= size || j >= size) return null
    return this.layout.cells[j * size + i]
  }

  /** (x, z) 附近（所在圖塊與周圍 8 塊）的碰撞 */
  getColliders(x, z) {
    const { size, tileSize } = this.layout
    const ci = Math.round(-x / tileSize)
    const cj = Math.round(z / tileSize)
    this._near.length = 0
    for (let j = cj - 1; j <= cj + 1; j++) {
      for (let i = ci - 1; i <= ci + 1; i++) {
        if (i < 0 || j < 0 || i >= size || j >= size) continue
        this._near.push(...this.tiles[j * size + i].colliders)
      }
    }
    return this._near
  }

  /** 清掉目前的地下城（材質共用，不清） */
  clear() {
    this.tiles.forEach(({ group }) => {
      group.traverse(obj => obj.geometry?.dispose())
      this.root.remove(group)
    })
    this.tiles = []
    this.torches = []
    this.layout = null
  }
}
