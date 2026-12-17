import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { TEXTURE_METERS } from './textures.js'

/**
 * 地下城用的幾何工具：粗糙的石塊、石頭、墓碑、雕像、火把支架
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
    source = geometry.index ? geometry : mergeVertices(geometry)
    if (source !== geometry) geometry.dispose()
    source.computeVertexNormals()
  }
  const g = source.index ? source.toNonIndexed() : source
  if (g !== source) source.dispose()
  if (!isSmooth) g.computeVertexNormals()
  boxUV(g)
  return g
}

/** 每個三角形依法線最接近的軸，用另外兩軸的座標當貼圖座標 */
function boxUV(g) {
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
      uv[(i + k) * 2] = u * UV_SCALE
      uv[(i + k) * 2 + 1] = v * UV_SCALE
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}

/** 只留位置、合併共用頂點（之後才能移動頂點而不裂開） */
function weld(geometry) {
  ;['normal', 'uv'].forEach(name => geometry.deleteAttribute(name))
  const g = mergeVertices(geometry)
  geometry.dispose()
  return g
}

/** 粗糙的石塊：方塊的 8 個角各自隨機偏移 jitter 公尺 */
export function roughBox(w, h, d, rng, jitter = 0.04) {
  const g = weld(new THREE.BoxGeometry(w, h, d))
  const pos = g.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, pos.getX(i) + rng.range(-jitter, jitter), pos.getY(i) + rng.range(-jitter, jitter), pos.getZ(i) + rng.range(-jitter, jitter))
  }
  return g
}

/**
 * 不規則的石頭：二十面體，每個頂點往外或往內推（低頻起伏 + 一點隨機），上下壓扁 flat
 * radius = 大約半徑；detail = 細分（0 = 碎石、1 ~ 2 = 大石頭）
 */
export function rockGeometry(radius, rng, { detail = 1, flat = 0.7, roughness = 0.22 } = {}) {
  const g = weld(new THREE.IcosahedronGeometry(1, detail))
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

/**
 * 墓碑：kind = 'round'（圓頂）、'cross'（十字）、'broken'（斷掉的圓頂，上緣不平）
 * 原點在底部中央，正面朝 +z
 */
export function tombstoneGeometry(kind, rng) {
  if (kind === 'cross') {
    const post = new THREE.BoxGeometry(0.16, 1.15, 0.14).translate(0, 0.575, 0)
    const arm = new THREE.BoxGeometry(0.6, 0.15, 0.14).translate(0, 0.82, 0)
    return mergeParts([post, arm])
  }
  const w = rng.range(0.5, 0.7)
  const h = rng.range(0.75, 1.05)
  const shape = new THREE.Shape()
  shape.moveTo(-w / 2, 0)
  if (kind === 'broken') {
    // 斷掉：上緣是一條鋸齒線
    const top = h * rng.range(0.45, 0.7)
    shape.lineTo(-w / 2, top + rng.range(-0.08, 0.08))
    for (let k = 1; k < 5; k++) shape.lineTo(-w / 2 + (w * k) / 5, top + rng.range(-0.12, 0.1))
    shape.lineTo(w / 2, top + rng.range(-0.08, 0.08))
  } else {
    shape.lineTo(-w / 2, h - w / 2)
    shape.absarc(0, h - w / 2, w / 2, Math.PI, 0, true)
  }
  shape.lineTo(w / 2, 0)
  shape.lineTo(-w / 2, 0)
  const depth = rng.range(0.12, 0.18)
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 1, curveSegments: 10 })
  return g.translate(0, 0, -depth / 2)
}

/**
 * 雕像：台座 + 披斗篷、雙手拄著劍的石像（高約 2.5 m）；原點在底部中央，正面朝 +z
 * 回傳 { geometry（台座、手、劍）, body（斗篷，平滑著色）, radius（碰撞半徑） }
 */
export function statueGeometry(rng) {
  const parts = []
  // 台座：兩層
  parts.push(roughBox(1.15, 0.25, 1.15, rng, 0.02).translate(0, 0.125, 0))
  parts.push(roughBox(0.95, 0.4, 0.95, rng, 0.02).translate(0, 0.45, 0))
  const top = 0.65
  // 身體：斗篷的輪廓（下襬寬、肩膀、兜帽）繞一圈
  const profile = [
    [0, 0], [0.42, 0], [0.4, 0.12], [0.34, 0.6], [0.3, 1.05], [0.33, 1.25], [0.3, 1.38],
    [0.17, 1.45], [0.15, 1.5], [0.17, 1.6], [0.16, 1.72], [0.1, 1.8], [0, 1.83],
  ].map(([x, y]) => new THREE.Vector2(x, y))
  const body = new THREE.LatheGeometry(profile, 20).translate(0, top, 0)
  // 雙手在胸前（拄著劍柄）
  parts.push(roughBox(0.5, 0.16, 0.2, rng, 0.015).translate(0, top + 1.0, 0.24))
  parts.push(roughBox(0.13, 0.13, 0.13, rng, 0.01).translate(0, top + 1.0, 0.36))
  // 劍：劍身往下插在台座上、護手、劍柄
  parts.push(new THREE.BoxGeometry(0.07, 0.92, 0.025).translate(0, top + 0.46, 0.38))
  parts.push(new THREE.BoxGeometry(0.34, 0.05, 0.06).translate(0, top + 0.93, 0.38))
  parts.push(new THREE.BoxGeometry(0.045, 0.2, 0.045).translate(0, top + 1.12, 0.38))
  return { geometry: mergeParts(parts), body, radius: 0.7 }
}

/**
 * 火把（牆上）：鐵片、斜伸出去的鐵架、木柄；原點在牆面上，+z = 往室內
 * 回傳 { iron, wood, flame（火焰底部的位置，原點座標） }
 */
export function torchGeometry(rng) {
  const tilt = 0.35 // 木柄往外傾斜（弧度）
  const plate = roughBox(0.16, 0.34, 0.04, rng, 0.008).translate(0, 0, 0.02)
  const arm = new THREE.CylinderGeometry(0.018, 0.018, 0.3, 6).rotateX(Math.PI / 2 - 0.5).translate(0, 0.04, 0.13)
  const ring = new THREE.TorusGeometry(0.06, 0.014, 5, 10).rotateX(Math.PI / 2).translate(0, 0.12, 0.25)
  const handle = new THREE.CylinderGeometry(0.035, 0.028, 0.5, 7).rotateX(tilt).translate(0, 0.17, 0.27)
  const head = new THREE.CylinderGeometry(0.055, 0.04, 0.12, 7).rotateX(tilt).translate(0, 0.41, 0.36)
  const flame = new THREE.Vector3(0, 0.48, 0.39)
  return { iron: mergeParts([plate, arm, ring]), wood: mergeParts([handle, head]), flame }
}

/**
 * 火盆（大圖塊的房間中間用）：三腳鐵架 + 鐵盆，高約 1.1 m；原點在底部中央
 * 回傳 { iron, flame（火焰底部的位置）, radius（碰撞半徑） }
 */
export function brazierGeometry(rng) {
  const parts = []
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + rng.range(-0.1, 0.1)
    const leg = new THREE.CylinderGeometry(0.025, 0.03, 0.95, 6).rotateZ(0.28).rotateY(a).translate(Math.cos(a) * 0.17, 0.46, -Math.sin(a) * 0.17)
    parts.push(leg)
  }
  parts.push(new THREE.TorusGeometry(0.2, 0.018, 5, 14).rotateX(Math.PI / 2).translate(0, 0.35, 0)) // 腳之間的環
  const bowl = [
    [0.05, 0], [0.2, 0.02], [0.33, 0.1], [0.4, 0.22], [0.42, 0.26], [0.38, 0.26], [0.3, 0.14], [0, 0.1],
  ].map(([x, y]) => new THREE.Vector2(x, y))
  parts.push(new THREE.LatheGeometry(bowl, 14).translate(0, 0.86, 0))
  return { iron: mergeParts(parts), flame: new THREE.Vector3(0, 1.0, 0), radius: 0.5 }
}

/** 幾個零件合成一個幾何（全部轉成不共用頂點、只留位置） */
export function mergeParts(parts) {
  const positions = []
  parts.forEach(part => {
    const g = part.index ? part.toNonIndexed() : part
    positions.push(g.getAttribute('position').array)
    if (g !== part) g.dispose()
    part.dispose()
  })
  const total = positions.reduce((sum, a) => sum + a.length, 0)
  const merged = new Float32Array(total)
  let offset = 0
  positions.forEach(a => {
    merged.set(a, offset)
    offset += a.length
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(merged, 3))
  return g
}
