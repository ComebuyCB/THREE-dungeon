import * as THREE from 'three'
import { TEXTURE_METERS } from './textures.js'

/**
 * 地下城用的幾何工具：擺放、貼圖座標、粗糙的石塊、石頭（雕像、墓碑見 monuments.js，火把、營火見 fires.js）
 * 產生的幾何先擺到圖塊座標（applyMatrix4），再 finalize：轉成不共用頂點（平面著色，像鑿出來的石頭）、
 * 依面的方向投影出貼圖座標（box projection，用圖塊座標算，相鄰圖塊的貼圖接得上）
 */

const UV_SCALE = 1 / TEXTURE_METERS

/** 擺放矩陣：位置、轉向（弧度；y 先轉，再 x、z 傾斜）、縮放 */
export function makeMatrix(position, { y = 0, x = 0, z = 0 } = {}, scale = 1) {
  const s = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : scale
  return new THREE.Matrix4().compose(position, new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ')), s)
}

/**
 * 轉成不共用頂點、算法線、投影貼圖座標（geometry 已擺到圖塊座標）
 * isSmooth：平滑法線（共用頂點的面一起平均，例如大石頭、雕像的斗篷）；否則每個面平面著色（鑿出來的石塊）
 */
export function finalize(geometry, isSmooth = false) {
  ;['normal', 'uv', 'uv1', 'uv2'].forEach(name => geometry.hasAttribute(name) && geometry.deleteAttribute(name))
  let source = geometry
  if (isSmooth) {
    source = mergePoints(geometry) // 接縫兩邊的頂點也合併，法線才連續
    geometry.dispose()
    source.computeVertexNormals()
  }
  const g = source.index ? source.toNonIndexed() : source
  if (g !== source) source.dispose()
  if (!isSmooth) g.computeVertexNormals()
  boxUV(g)
  return g
}

/** 每個三角形依法線最接近的軸，用另外兩軸的座標當貼圖座標；scale = 每公尺重複幾次 */
export function boxUV(g, scale = UV_SCALE) {
  const pos = g.getAttribute('position')
  const uv = new Float32Array(pos.count * 2)
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const n = new THREE.Vector3()
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i)
    b.fromBufferAttribute(pos, i + 1)
    c.fromBufferAttribute(pos, i + 2)
    n.subVectors(c, b).cross(a.clone().sub(b))
    const ax = Math.abs(n.x)
    const ay = Math.abs(n.y)
    const az = Math.abs(n.z)
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c
      let u
      let v
      if (ay >= ax && ay >= az) [u, v] = [p.x, p.z]
      else if (ax >= az) [u, v] = [p.z, p.y]
      else [u, v] = [p.x, p.y]
      uv[(i + k) * 2] = u * scale
      uv[(i + k) * 2 + 1] = v * scale
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}

/** 合併位置相同（0.25 mm 內）的頂點，只留位置與明暗（shade）；比 three.js 的 mergeVertices 快很多 */
function mergePoints(geometry) {
  const pos = geometry.getAttribute('position')
  const shade = geometry.getAttribute('shade')
  const { index } = geometry
  const ids = new Map()
  const remap = new Uint32Array(pos.count)
  const positions = []
  const shades = []
  const cell = v => Math.round(v * 4000) + 65536 // 每個軸 17 位元：-16 ~ 16 公尺
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)]
    const key = (cell(x) * 131072 + cell(y)) * 131072 + cell(z)
    let id = ids.get(key)
    if (id === undefined) {
      id = ids.size
      ids.set(key, id)
      positions.push(x, y, z)
      if (shade) shades.push(shade.getX(i))
    }
    remap[i] = id
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  if (shade) g.setAttribute('shade', new THREE.Float32BufferAttribute(shades, 1))
  g.setIndex(Array.from({ length: index ? index.count : pos.count }, (_, k) => remap[index ? index.getX(k) : k]))
  return g
}

/** 只留位置、合併共用頂點（之後才能移動頂點而不裂開） */
function weld(geometry) {
  const g = mergePoints(geometry)
  geometry.dispose()
  return g
}

const ICOSAHEDRONS = [] // 細分程度 → 二十面體（石頭很多，不用每次重做）

/**
 * 不規則的石頭：二十面體，每個頂點往外或往內推（低頻起伏 + 一點隨機），上下壓扁 flat
 * radius = 大約半徑；detail = 細分（0 = 碎石、1 ~ 2 = 大石頭）
 */
export function rockGeometry(radius, rng, { detail = 1, flat = 0.7, roughness = 0.22 } = {}) {
  ICOSAHEDRONS[detail] ??= weld(new THREE.IcosahedronGeometry(1, detail))
  const g = ICOSAHEDRONS[detail].clone()
  const pos = g.getAttribute('position')
  const waves = Array.from({ length: 3 }, () => ({ dir: new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize(),phase: rng.range(0, 6), freq: rng.range(1.5, 3) }))
  const p = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).normalize()
    let r = 1
    waves.forEach(w => (r += Math.sin(p.dot(w.dir) * w.freq + w.phase) * roughness * 0.5))
    r += rng.range(-roughness, roughness) * 0.4
    p.multiplyScalar(radius * r)
    pos.setXYZ(i, p.x, p.y * flat, p.z)
  }
  return g
}
