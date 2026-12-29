import * as THREE from 'three'

const SMALL = 90 // 這麼少面的零件不用再簡化
const CELL = 0.045 // 大約每幾公尺合併成一點
const KEEP = 0.88 // 簡化後表面積至少要剩幾成：太少 = 細的東西塌掉了，換細一點的格子重做

/**
 * 低畫質用的減面：把零件的範圍切成格子，同一格的頂點合併成一點，縮成線或點的三角形丟掉
 * 格子依零件自己的大小切（每個方向至少 5 格），所以細的骨頭、鐵條不會消失；貼圖座標、顏色沿用原本的
 * 法線：同一點上方向差不多的平均（圓的表面才平滑），差很多的（稜角兩邊）保留原本的
 * @param {THREE.BufferGeometry} geometry 一個零件（不會改到原本的）
 * @param {number} limit 每個方向最多幾格
 * @returns {THREE.BufferGeometry} 不共用頂點的幾何
 */
export function simplify(geometry, limit = 28) {
  const source = geometry.index ? geometry.toNonIndexed() : geometry
  const pos = source.getAttribute('position').array
  if (pos.length / 9 <= SMALL) return source === geometry ? geometry.clone() : source
  const area = areaOf(pos)
  const box = new THREE.Box3().setFromBufferAttribute(source.getAttribute('position'))
  const size = box.getSize(new THREE.Vector3()).toArray()
  for (const fine of [1, 1.6, 2.5]) {
    const steps = size.map(length => Math.round(THREE.MathUtils.clamp(length / CELL, 5, limit) * fine))
    const { positions, corners, ids } = cluster(pos, box.min.toArray(), size, steps)
    if (corners.length * 3 > pos.length * 0.8) break // 省不了多少
    if (areaOf(positions) < area * KEEP) continue
    const g = new THREE.BufferGeometry()
    Object.entries(source.attributes).forEach(([name, { array, itemSize, normalized }]) => {
      if (name === 'position') return g.setAttribute(name, new THREE.BufferAttribute(positions, 3))
      const values = new array.constructor(corners.length * itemSize)
      corners.forEach((from, k) => {
        for (let n = 0; n < itemSize; n++) values[k * itemSize + n] = array[from * itemSize + n]
      })
      if (name === 'normal') smoothNormals(values, array, corners, ids)
      g.setAttribute(name, new THREE.BufferAttribute(values, itemSize, normalized))
    })
    if (source !== geometry) source.dispose()
    return g
  }
  return source === geometry ? geometry.clone() : source
}

/** 頂點依格子合併（位置 = 同一格的平均）；corners = 留下來的三角形的頂點是原本的第幾個 */
function cluster(pos, min, size, steps) {
  const count = pos.length / 3
  const ids = new Uint32Array(count)
  const cells = new Map()
  const sums = [] // x, y, z, 幾個
  for (let i = 0; i < count; i++) {
    let key = 0
    for (let a = 0; a < 3; a++) key = key * 128 + (size[a] > 1e-5 ? Math.round(((pos[i * 3 + a] - min[a]) / size[a]) * steps[a]) : 0)
    let id = cells.get(key)
    if (id === undefined) {
      id = cells.size
      cells.set(key, id)
      sums.push(0, 0, 0, 0)
    }
    ids[i] = id
    for (let a = 0; a < 3; a++) sums[id * 4 + a] += pos[i * 3 + a]
    sums[id * 4 + 3]++
  }
  const corners = []
  for (let i = 0; i < count; i += 3) {
    if (ids[i] !== ids[i + 1] && ids[i + 1] !== ids[i + 2] && ids[i] !== ids[i + 2]) corners.push(i, i + 1, i + 2)
  }
  const positions = new Float32Array(corners.length * 3)
  corners.forEach((from, k) => {
    const s = ids[from] * 4
    for (let a = 0; a < 3; a++) positions[k * 3 + a] = sums[s + a] / sums[s + 3]
  })
  return { positions, corners, ids }
}

function smoothNormals(values, source, corners, ids) {
  const sums = new Map()
  for (let i = 0; i < ids.length; i++) {
    if (!sums.has(ids[i])) sums.set(ids[i], new THREE.Vector3())
    const sum = sums.get(ids[i])
    sum.set(sum.x + source[i * 3], sum.y + source[i * 3 + 1], sum.z + source[i * 3 + 2])
  }
  sums.forEach(sum => sum.normalize())
  corners.forEach((from, k) => {
    const n = sums.get(ids[from])
    if (n.x * values[k * 3] + n.y * values[k * 3 + 1] + n.z * values[k * 3 + 2] > 0.88) n.toArray(values, k * 3)
  })
}

function areaOf(pos) {
  let sum = 0
  for (let i = 0; i < pos.length; i += 9) {
    const [ax, ay, az] = [pos[i + 3] - pos[i], pos[i + 4] - pos[i + 1], pos[i + 5] - pos[i + 2]]
    const [bx, by, bz] = [pos[i + 6] - pos[i], pos[i + 7] - pos[i + 1], pos[i + 8] - pos[i + 2]]
    sum += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2
  }
  return sum
}
