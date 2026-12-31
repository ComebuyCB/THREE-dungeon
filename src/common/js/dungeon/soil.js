import * as THREE from 'three'
import { makeMatrix, rockGeometry } from './geometry.js'
import { solid, hullPoints } from './parts.js'

/**
 * 墓地的土：這一區的地板不鋪石板，整片是微微隆起的泥土，墓碑插在土裡
 * 範圍 = 拿掉的石板的聯集，所以土的邊緣剛好沿著旁邊石板的邊，再撒一些土塊到石板上
 */

const { smoothstep, lerp } = THREE.MathUtils
const STEP = 0.085 // 土面格子大小（公尺）
const STEP_SIMPLE = 0.13 // 減面時（isSimple）
const SPREAD = 0.06 // 往旁邊的石板底下多鋪一點，不會有縫
export const SOIL_HEIGHT = 0.07 // 整片高出石板多少
const MOUND = 0.13 // 每座墳再隆起多少

/**
 * @param {number[][]} slabs 拿掉的石板 [x0, x1, z0, z1][]
 * @param {{ x: number, z: number, yaw: number }[]} graves 墓碑的位置與朝向（墳在碑的前面）
 * @param {((x: number, z: number) => number) | null} hill 再往上堆多高（中央大廳的大樹：越靠樹越高）
 * @param {boolean} isSimple 減面：格子大一點、土塊少一點（範圍、物理形狀一樣）
 * @returns {{ geometries: THREE.BufferGeometry[], hulls: Float32Array[] }} 幾何（材質 dirt）與物理形狀；整塊都是土的約 100 ms，中間停好幾下（yield），可以分好幾個畫面做
 */
export function* soilSteps(slabs, graves, rng, hill = null, isSimple = false) {
  const step = isSimple ? STEP_SIMPLE : STEP
  const x0 = Math.min(...slabs.map(s => s[0])) - SPREAD
  const x1 = Math.max(...slabs.map(s => s[1])) + SPREAD
  const z0 = Math.min(...slabs.map(s => s[2])) - SPREAD
  const z1 = Math.max(...slabs.map(s => s[3])) + SPREAD
  const nx = Math.ceil((x1 - x0) / step)
  const nz = Math.ceil((z1 - z0) / step)
  const xAt = i => lerp(x0, x1, i / nx)
  const zAt = j => lerp(z0, z1, j / nz)
  const isInside = (x, z) => slabs.some(s => x >= s[0] - SPREAD - 1e-6 && x <= s[1] + SPREAD + 1e-6 && z >= s[2] - SPREAD - 1e-6 && z <= s[3] + SPREAD + 1e-6)

  // 1. 每個格點離邊緣多遠（先往右下、再往左上各掃一次）
  const row = nx + 1
  const far = new Float32Array(row * (nz + 1))
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) far[j * row + i] = isInside(xAt(i), zAt(j)) ? 9 : -1
    if (j % 32 === 31) yield
  }
  const spread = (i, j, steps) => {
    const k = j * row + i
    if (far[k] < 0) return
    steps.forEach(([di, dj, d]) => {
      const isOut = i + di < 0 || i + di > nx || j + dj < 0 || j + dj > nz
      const near = isOut ? -1 : far[k + dj * row + di]
      far[k] = Math.min(far[k], near < 0 ? 0 : near + d * step)
    })
  }
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) spread(i, j, [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.41], [1, -1, 1.41]])
  yield
  for (let j = nz; j >= 0; j--) for (let i = nx; i >= 0; i--) spread(i, j, [[1, 0, 1], [0, 1, 1], [1, 1, 1.41], [-1, 1, 1.41]])
  yield

  // 2. 高度：邊緣比石板低一點，往內隆起；每座墳一個長條的小丘，碑腳也堆著土
  const waves = Array.from({ length: 6 }, () => [rng.range(-9, 9), rng.range(-9, 9), rng.range(0, 6)])
  const bump = (x, z) => waves.reduce((sum, [fx, fz, p]) => sum + Math.sin(x * fx + z * fz + p), 0) / 6
  const moundAt = (x, z) => graves.reduce((top, g) => {
    const [dx, dz] = [x - g.x, z - g.z]
    const side = dx * Math.cos(g.yaw) - dz * Math.sin(g.yaw)
    const front = dx * Math.sin(g.yaw) + dz * Math.cos(g.yaw)
    const mound = MOUND * (1 - smoothstep(Math.hypot(side / 0.5, (front - 0.95) / 0.88), 0.15, 1.05))
    const foot = 0.05 * (1 - smoothstep(Math.hypot(side / 0.55, front / 0.34), 0.5, 1.1))
    return Math.max(top, mound, foot)
  }, 0)
  const heightAt = (x, z, d) => {
    const inner = smoothstep(d + bump(x * 0.6, z * 0.6) * 0.05, 0, 0.34)
    return lerp(-0.05, SOIL_HEIGHT, inner) + inner * ((hill ? hill(x, z) : 0) + moundAt(x, z) * (1 + bump(x, z) * 0.3) + bump(x, z) * 0.02 + bump(x * 2.7, z * 2.7) * 0.012)
  }

  // 3. 網格（範圍外的格子不放）
  const ids = new Int32Array(far.length).fill(-1)
  const positions = []
  const shades = []
  const indices = []
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const k = j * row + i
      if (far[k] < 0) continue
      const [x, z] = [xAt(i), zAt(j)]
      ids[k] = positions.length / 3
      positions.push(x, heightAt(x, z, far[k]) + (far[k] > 0 ? rng.range(-0.006, 0.006) : 0), z)
      shades.push((0.55 + 0.35 * smoothstep(far[k], 0, 0.3)) * (0.95 + bump(x * 1.7, z * 1.7) * 0.4))
    }
    if (j % 12 === 11) yield
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const [a, b, c, d] = [ids[j * row + i], ids[j * row + i + 1], ids[(j + 1) * row + i + 1], ids[(j + 1) * row + i]]
      if (a >= 0 && b >= 0 && c >= 0 && d >= 0) indices.push(a, c, b, a, d, c)
    }
  }
  const ground = new THREE.BufferGeometry()
  ground.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  ground.setAttribute('shade', new THREE.Float32BufferAttribute(shades, 1))
  ground.setIndex(indices)
  yield
  const geometries = [solid(ground, { isSmooth: true })]

  // 4. 土塊：土面上、墳上，也散到旁邊的石板上（越遠越少、越小）
  const area = slabs.reduce((sum, s) => sum + (s[1] - s[0]) * (s[3] - s[2]), 0)
  for (let k = Math.round(area * (isSimple ? 14 : 26)); k > 0; k--) {
    if (k % 50 === 0) yield
    const x = rng.range(x0 - 0.4, x1 + 0.4)
    const z = rng.range(z0 - 0.4, z1 + 0.4)
    const isOn = isInside(x, z)
    const gap = isOn ? 0 : Math.min(...slabs.map(s => Math.hypot(Math.max(s[0] - x, 0, x - s[1]), Math.max(s[2] - z, 0, z - s[3]))))
    if (gap > 0.4 || rng.next() < gap / 0.4) continue
    const r = rng.range(0.01, 0.04) * (1 - gap * 1.4)
    const i = THREE.MathUtils.clamp(Math.round(((x - x0) / (x1 - x0)) * nx), 0, nx)
    const j = THREE.MathUtils.clamp(Math.round(((z - z0) / (z1 - z0)) * nz), 0, nz)
    const y = isOn ? heightAt(x, z, Math.max(0, far[j * row + i])) : 0.005
    geometries.push(solid(rockGeometry(r, rng, { detail: 0, roughness: 0.4 }), { matrix: makeMatrix(new THREE.Vector3(x, y + r * 0.25, z), { y: rng.range(0, 6) }), tone: rng.range(0.55, 1.05) }))
  }

  // 5. 物理：每塊拿掉的石板換成一塊平的，加上每座墳的小丘
  const hulls = slabs.map(([a, b, c, d]) => hullPoints(new THREE.BoxGeometry(b - a, 0.3, d - c).translate((a + b) / 2, SOIL_HEIGHT - 0.16, (c + d) / 2), 'dirt'))
  graves.forEach(g => {
    const mound = new THREE.SphereGeometry(1, 12, 6).scale(0.45, MOUND + 0.02, 0.8).applyMatrix4(makeMatrix(new THREE.Vector3(g.x + Math.sin(g.yaw) * 0.95, SOIL_HEIGHT - 0.01, g.z + Math.cos(g.yaw) * 0.95), { y: g.yaw }))
    hulls.push(hullPoints(mound, 'dirt'))
  })
  // 中央大廳樹下的土堆（hill 是凸的圓頂）：取樣土面的高度做一個凸包，丟下去的物件會停在土面上，不會掉進土裡被蓋住
  if (hill) {
    const points = []
    for (let x = x0; x <= x1; x += 0.3) {
      for (let z = z0; z <= z1; z += 0.3) {
        const h = hill(x, z)
        if (h <= 0.002 || !isInside(x, z)) continue
        points.push(x, SOIL_HEIGHT + h, z, x, SOIL_HEIGHT - 0.3, z)
      }
    }
    if (points.length >= 12) hulls.push(Object.assign(new Float32Array(points), { material: 'dirt' }))
  }
  return { geometries, hulls }
}
