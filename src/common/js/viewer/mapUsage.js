import * as THREE from 'three'
import { DungeonBuilder } from '../dungeon/dungeonBuilder.js'
import { generateLayout } from '../dungeon/layout.js'
import { QUALITY } from '../quality.js'

export const USAGE_SEED = 777

/**
 * 物件檢視：真的產生一張地圖（不畫出來），數每種擺設放了幾次、每種材質幾面
 * @returns {Promise<{ props: Map<string, number[]>, materials: Record<string, number>, total: number }>} props：種類 → 每一款放了幾次
 */
export async function countMap(quality, materials, onProgress) {
  const { tile } = QUALITY[quality]
  const dungeon = new DungeonBuilder({ scene: new THREE.Scene(), materials })
  Object.assign(dungeon.tileBuilder, tile)
  const pool = dungeon.tileBuilder.props
  pool.isSimple = tile.isSimple
  // 放一次擺設 = 複製一次樣板的每個幾何（tileBuilder.js 的 copyProp）：在第一個幾何的 clone 上數
  const props = new Map()
  const get = pool.get
  pool.get = function (name, variant) {
    const prop = get.call(this, name, variant)
    const [, first] = prop.geometries[0]
    if (!Object.hasOwn(first, 'clone')) {
      if (!props.has(name)) props.set(name, [])
      const counts = props.get(name)
      first.clone = function () {
        counts[variant] = (counts[variant] ?? 0) + 1
        return THREE.BufferGeometry.prototype.clone.call(this)
      }
    }
    return prop
  }
  await dungeon.build(generateLayout({ size: 12, tileSize: 10, entry: 'gate', seed: USAGE_SEED }), onProgress)
  const faces = {}
  let total = 0
  dungeon.root.traverse(({ isMesh, name, geometry }) => {
    if (!isMesh) return
    const count = (geometry.index ?? geometry.getAttribute('position')).count / 3
    faces[name] = (faces[name] ?? 0) + count
    total += count
    geometry.dispose()
  })
  return { props, materials: faces, total }
}
