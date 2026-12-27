import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { chestSize, chestLid } from '../dungeon/chest.js'
import { openBook } from '../dungeon/shrines.js'

/**
 * 對準、可以互動時的外框（跟火把、瓶子的一樣）：給體積大、合併在圖塊裡的東西用（篝火、寶箱、柵欄、水池、墓土、書、史萊姆）；物品自己的外框在 itemTypes.js
 * 畫兩次：先把形狀本身標記在 stencil（看不見），再畫往外推一點的形狀、跳過標記過的地方 → 只剩最外面那一圈
 * 兩次都往鏡頭拉近一點（NEARER）：貼著的地板、牆不會蓋住外框，但前面的手、柱子還是會擋住
 */

const WIDTH = 0.0042 // 外框多粗（乘上離鏡頭的距離：遠近看起來一樣粗）
const NEARER = 0.3 // 往鏡頭拉近幾公尺（只影響前後遮擋，位置、大小不變）

const createMaterial = (width, options) => {
  const material = new THREE.MeshBasicMaterial({ color: 0xffc46b, side: THREE.DoubleSide, transparent: true, depthWrite: false, stencilWrite: true, stencilRef: 1, ...options })
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 push;')
      .replace('#include <begin_vertex>', `vec3 transformed = position + push * ${width.toFixed(5)} * -(modelViewMatrix * vec4(position, 1.0)).z;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 nearer = projectionMatrix * (mvPosition + vec4(0.0, 0.0, min(${NEARER.toFixed(2)}, -mvPosition.z * 0.3), 0.0));
        gl_Position.z = nearer.z / nearer.w * gl_Position.w;`)
  }
  material.customProgramCacheKey = () => `outline_${width}`
  return material
}
const maskMaterial = createMaterial(0, { colorWrite: false, stencilZPass: THREE.ReplaceStencilOp })
const edgeMaterial = createMaterial(WIDTH, { stencilFunc: THREE.NotEqualStencilFunc })

const cache = new Map() // 種類、或幾何的陣列 → 外框的幾何（做一次就好）

/** 外框的模型；key = 快取用；make() → 幾何的陣列 */
function shell(key, make, matrix) {
  if (!cache.has(key)) cache.set(key, shellGeometry(make()))
  const group = new THREE.Group()
  ;[maskMaterial, edgeMaterial].forEach((material, k) => {
    const mesh = new THREE.Mesh(cache.get(key), material)
    mesh.frustumCulled = false
    mesh.renderOrder = 10 + k // 場景都畫完之後，先標記再畫外框
    group.add(mesh)
  })
  if (matrix) {
    group.matrixAutoUpdate = false
    group.matrix.copy(matrix)
  }
  return group
}

/** 篝火、火盆：shape = { geometries（propPool 樣板的 [材質, 幾何][]）, flame（火焰在樣板裡的位置）, yaw }；position = 火焰在世界的位置 */
export const fireOutline = ({ shape: { geometries, flame, yaw }, position }) => {
  const matrix = new THREE.Matrix4().makeRotationY(yaw).setPosition(position).multiply(new THREE.Matrix4().makeTranslation(-flame.x, -flame.y, -flame.z))
  return shell(geometries, () => geometries.map(([, g]) => g), matrix)
}

/** 寶箱（關著的）：箱身 + 拱形的蓋子 */
export const chestOutline = (kind, matrix) => shell(`chest_${kind}`, () => {
  const { w, h, d } = chestSize(kind)
  const more = 0.02 // 包住外面的鋼條、鉚釘
  const lid = new THREE.CylinderGeometry(d / 2 + more, d / 2 + more, w + more * 2, 18, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, 0.62, 1).translate(0, 0.02, d / 2).applyMatrix4(chestLid(kind))
  return [new THREE.BoxGeometry(w + more * 2, h, d + more * 2).translate(0, h / 2, 0), lid]
}, matrix)

/** 祈禱雕像前面的水池（跟 shrines.js 的 poolParts 同一個輪廓） */
export const poolOutline = matrix => shell('pool', () => {
  const profile = [[0, 0], [0.52, 0], [0.52, 0.05], [0.46, 0.1], [0.42, 0.2], [0.5, 0.36], [0.58, 0.42], [0.6, 0.5], [0.57, 0.54], [0, 0.54]].map(p => new THREE.Vector2(...p))
  return [new THREE.LatheGeometry(profile, 8).rotateY(Math.PI / 8)]
}, matrix)

/** 有生命氣息的土：地上一圈（沒有自己的形狀） */
export const soilOutline = position => shell('soil', () => [new THREE.CylinderGeometry(0.42, 0.42, 0.004, 48)], new THREE.Matrix4().setPosition(position))

/** 書台桌上的書（跟 shrines.js 的 lecternParts 同一個位置）；bookPose = 書在書台桌上的位置 */
export const bookOutline = (matrix, bookPose) => shell('book', () => openBook(0.46, 0.31).map(g => g.applyMatrix4(bookPose)), matrix)

/** 史萊姆：掛在身體上，跟著縮放、移動 */
export const slimeOutline = body => shell('slime', () => [body.geometry])

/** 任何現成的模型（柵欄）：跟著它的位置 */
export const meshOutline = mesh => {
  mesh.updateMatrixWorld()
  return shell(mesh.geometry, () => [mesh.geometry], mesh.matrixWorld)
}

/** 載入時先編譯 shader 用 */
export const outlineSample = () => shell('sample', () => [new THREE.BoxGeometry(0.1, 0.1, 0.1)])

/** 合併成一個，每個頂點加上「往外推的方向」：同一個位置的面的法線平均，尖角才不會裂開 */
function shellGeometry(list) {
  const plain = list.map(g => {
    const own = (g.index ? g.toNonIndexed() : g.clone())
    Object.keys(own.attributes).forEach(name => name !== 'position' && own.deleteAttribute(name))
    return own
  })
  const geometry = mergeGeometries(plain)
  plain.forEach(g => g.dispose())
  const { array, count } = geometry.attributes.position
  const sums = new Map()
  const keys = []
  const [a, b, c, normal] = Array.from({ length: 4 }, () => new THREE.Vector3())
  for (let i = 0; i < count; i += 3) {
    a.fromArray(array, i * 3)
    b.fromArray(array, i * 3 + 3).sub(a)
    c.fromArray(array, i * 3 + 6).sub(a)
    normal.crossVectors(b, c).normalize()
    for (let k = i; k < i + 3; k++) {
      const key = [0, 1, 2].map(n => Math.round(array[k * 3 + n] * 2000)).join()
      keys.push(key)
      if (!sums.has(key)) sums.set(key, new THREE.Vector3())
      sums.get(key).add(normal)
    }
  }
  sums.forEach(v => v.normalize())
  geometry.setAttribute('push', new THREE.Float32BufferAttribute(keys.flatMap(key => sums.get(key).toArray()), 3))
  return geometry
}
