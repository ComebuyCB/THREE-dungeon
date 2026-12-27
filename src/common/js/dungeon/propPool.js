import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { createRandom } from './random.js'
import { hullPoints } from './parts.js'
import { PROP_KINDS } from './propKinds.js'

/**
 * PropPool：擺設的樣板。雕像、墓碑、火把這些零件很多，每次重做太慢，
 * 所以每種只做固定幾款（propKinds.js；款式跟地下城的種子無關），放的時候複製一份；重新生成地下城、切換畫質都沿用
 */
export class PropPool {
  constructor() {
    this.templates = new Map() // '名稱_款式' → 樣板
  }

  /**
   * 隨機挑一款
   * @param {string} name 種類
   * @param {ReturnType<typeof createRandom>} rng 挑款式用的亂數
   * PROP_KINDS 的 make 回傳 { parts: [材質名稱, 幾何, 物理形狀][] }：第三個值 true = 用幾何的凸包，或直接給凸包的點
   * @returns {object} make 回傳的其他欄位，加上 geometries（材質名稱 → 幾何）、hulls（物理用的凸包點）與 peak（最高點的高度）
   */
  pick(name, rng) {
    return this.get(name, rng.int(0, PROP_KINDS[name].count - 1))
  }

  /** 先把每種的每一款都做好（選單時在背景做）；每做一款停一下（yield 做了多少，0 ~ 1） */
  *steps() {
    const list = Object.entries(PROP_KINDS).flatMap(([name, { count }]) => Array.from({ length: count }, (_, k) => [name, k]))
    for (let n = 0; n < list.length; n++) {
      this.get(...list[n])
      yield (n + 1) / list.length
    }
  }

  /** 指定第 variant 款 */
  get(name, variant) {
    const key = `${name}_${variant}`
    if (!this.templates.has(key)) this.templates.set(key, this._create(PROP_KINDS[name].make(createRandom(hash(key)), variant)))
    return this.templates.get(key)
  }

  _create({ parts, ...rest }) {
    const groups = {}
    const hulls = []
    parts.forEach(([key, geometry, isSolid]) => {
      ;(groups[key] ??= []).push(geometry)
      if (isSolid) hulls.push(Object.assign(isSolid === true ? hullPoints(geometry) : isSolid, { material: key }))
    })
    const geometries = Object.entries(groups).map(([key, list]) => {
      const merged = mergeGeometries(list)
      list.forEach(g => g.dispose())
      return [key, merged]
    })
    const peak = Math.max(0, ...geometries.map(([, g]) => {
      g.computeBoundingBox()
      return g.boundingBox.max.y
    }))
    return { ...rest, geometries, hulls, peak }
  }
}

/** 凸包的點換到新的位置 */
export function moveHull(points, matrix) {
  const moved = new Float32Array(points.length)
  const p = new THREE.Vector3()
  for (let i = 0; i < points.length; i += 3) p.fromArray(points, i).applyMatrix4(matrix).toArray(moved, i)
  return Object.assign(moved, { material: points.material })
}

function hash(text) {
  let h = 2166136261
  for (let k = 0; k < text.length; k++) h = Math.imul(h ^ text.charCodeAt(k), 16777619)
  return h >>> 0
}
