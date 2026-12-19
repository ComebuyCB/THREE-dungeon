import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { makeMatrix, finalize } from './geometry.js'
import { solid, surface } from './parts.js'
import { stone } from './rocks.js'

/**
 * 中央大廳（layout.js 的 center）：房間 1.5 倍高，正中央一個大水池（池底發光，照亮石柱），池中間一根石柱
 * 石柱上半段碎裂、斷掉，正上方的天花板破了幾塊大石頭（掉下來砸斷了石柱，躺在池子裡），從破洞看得到外面的夜空（nightSky.js）
 * 每個函式回傳 parts：[材質名稱, 幾何（圖塊座標，已經有貼圖座標與顏色）, 遊戲物件會不會碰到][]，原點 = 圖塊中央的地板
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const SIDES = 16 // 水池幾邊形
export const POOL = { rim: 0.6, water: 0.42, thick: 0.44 } // 池邊多高、水面多高、池壁多厚（公尺）
export const PLINTH = { half: 1.15, height: 0.9 } // 石柱的台座：半寬、高
const DRUM = 0.6 // 柱身半徑

/** 水池的大小：依圖塊大小（inner = 牆面離中心多遠） */
export function poolRadius(inner) {
  return THREE.MathUtils.clamp(inner * 0.38, 2.4, 4.6)
}

/**
 * 大水池：十六邊形的池壁與壓頂石，水面微微發亮（中間月光照到的地方亮一點）
 * @returns {{ parts, circles: { x, z, r, top }[] }} circles = 池邊一圈的碰撞（跳得上去；跳進池子裡可以涉水）
 */
export function poolParts(rng, R) {
  const parts = []
  const add = (key, g, isSolid = false) => parts.push([key, g, isSolid])
  const apothem = R * Math.cos(Math.PI / SIDES)
  const side = 2 * R * Math.sin(Math.PI / SIDES)
  for (let k = 0; k < SIDES; k++) {
    const a = ((k + 0.5) / SIDES) * Math.PI * 2
    const at = (d, y) => makeMatrix(V(Math.sin(a) * d, y, Math.cos(a) * d), { y: a })
    const tone = rng.range(0.78, 1)
    // 池壁（外側稍微往外斜一點的石塊）、壓頂石（比池壁寬，接縫錯開）
    add('tomb', solid(new RoundedBoxGeometry(side + 0.06, POOL.rim - 0.1, POOL.thick, 2, 0.04), { matrix: at(apothem - POOL.thick / 2, (POOL.rim - 0.1) / 2 - 0.02), tone }), true)
    const cap = new RoundedBoxGeometry(side + 0.1, 0.13, POOL.thick + 0.16, 2, 0.045)
    add('tomb', solid(cap, { matrix: at(apothem - POOL.thick / 2 + 0.02, POOL.rim - 0.065).multiply(new THREE.Matrix4().makeRotationZ(rng.range(-0.012, 0.012))), tone: tone * 1.08 }), true)
  }
  // 水面：中間（石柱周圍）亮一點
  const inner = (apothem - POOL.thick + 0.02) / Math.cos(Math.PI / SIDES)
  const water = new THREE.RingGeometry(0.001, inner, SIDES, 8).rotateX(-Math.PI / 2).rotateY(Math.PI / SIDES).translate(0, POOL.water, 0)
  // 池底發光（不受光的藍綠色，從水面透出來；石柱的材質 pillar 也會被照亮）
  const glow = new THREE.RingGeometry(0.001, inner, SIDES, 8).rotateX(-Math.PI / 2).rotateY(Math.PI / SIDES).translate(0, 0.04, 0)
  add('ember', solid(glow, { color: new THREE.Color(0.06, 0.3, 0.38), shade: (x, y, z) => 0.55 + 0.6 * Math.max(0, 1 - Math.hypot(x, z) / R) }))
  add('water', solid(water, { shade: (x, y, z) => 0.8 + 0.35 * Math.max(0, 1 - Math.hypot(x, z) / (R * 0.75)) }))
  // 碰撞：沿著池邊一圈小圓
  const circles = []
  const count = Math.ceil((SIDES * side) / 0.55)
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2
    const d = apothem - POOL.thick / 2
    circles.push({ x: Math.sin(a) * d, z: Math.cos(a) * d, r: 0.3, top: POOL.rim })
  }
  return { parts, circles }
}

/** 一段柱身：有凹槽的圓柱（槽裡比較暗）；y0 ~ y1，chip = 邊緣崩掉多少 */
function drum(y0, y1, rng, { chip = 0 } = {}) {
  const flutes = 14
  const dents = Array.from({ length: chip ? rng.int(2, 4) : 0 }, () => ({ a: rng.range(0, Math.PI * 2), v: rng.chance(0.5) ? 1 : 0, depth: rng.range(0.6, 1) * chip }))
  const g = surface(56, 6, (u, v, p) => {
    const a = u * Math.PI * 2
    const groove = Math.max(0, Math.cos(a * flutes)) ** 3
    let r = DRUM - groove * 0.035
    dents.forEach(d => (r -= d.depth * Math.max(0, 1 - Math.abs(THREE.MathUtils.euclideanModulo(a - d.a + Math.PI, Math.PI * 2) - Math.PI) / 0.5) * Math.max(0, 1 - Math.abs(v - d.v) * 2.5)))
    p.set(Math.sin(a) * r, THREE.MathUtils.lerp(y0, y1, v), Math.cos(a) * r)
    return 1 - groove * 0.35
  })
  const caps = [y0, y1].map((y, k) => new THREE.CircleGeometry(DRUM - 0.02, 28).rotateX(k ? -Math.PI / 2 : Math.PI / 2).translate(0, y, 0))
  return [g, ...caps]
}

/**
 * 石柱：方形台座、柱礎，柱身一段段疊上去；越往上裂得越厲害（每段歪斜、錯開、崩角），頂端斷掉成參差的碎塊
 * height = 算高度用的房間高（斷口在 0.58 ~ 0.64 倍）；回傳 parts、top（斷口多高）、radius（碰撞半徑）
 */
export function pillarParts(rng, height) {
  const parts = []
  const add = (key, g, isSolid = true) => parts.push([key, g, isSolid])
  const statue = (g, options = {}) => add('pillar', solid(g, { isSmooth: true, tone: rng.range(0.85, 1), ...options }))
  // 台座：兩層
  statue(new RoundedBoxGeometry(PLINTH.half * 2, 0.5, PLINTH.half * 2, 2, 0.05).translate(0, 0.25, 0), { isSmooth: false })
  statue(new RoundedBoxGeometry(PLINTH.half * 1.65, 0.4, PLINTH.half * 1.65, 2, 0.05).translate(0, 0.7, 0), { isSmooth: false })
  statue(new THREE.TorusGeometry(DRUM + 0.06, 0.09, 10, 40).rotateX(Math.PI / 2).translate(0, PLINTH.height + 0.08, 0))
  statue(new THREE.CylinderGeometry(DRUM + 0.12, DRUM + 0.16, 0.08, 40).translate(0, PLINTH.height + 0.02, 0))

  // 柱身：下面完整，上面的幾段開始裂開、錯位
  const intact = height * 0.42
  const top = height * rng.range(0.58, 0.64)
  let y = PLINTH.height + 0.15
  const pose = { x: 0, z: 0, tiltX: 0, tiltZ: 0 }
  while (y < top - 0.5) {
    const h = rng.range(0.85, 1.1)
    const crack = THREE.MathUtils.clamp((y - intact) / (top - intact), 0, 1) // 0 = 完整、1 = 斷口
    if (crack > 0) {
      pose.x += rng.range(-1, 1) * 0.05 * crack
      pose.z += rng.range(-1, 1) * 0.05 * crack
      pose.tiltX = rng.range(-1, 1) * 0.06 * crack
      pose.tiltZ = rng.range(-1, 1) * 0.06 * crack
    }
    const gap = crack ? rng.range(0.015, 0.05) * crack : 0.008
    const matrix = makeMatrix(V(pose.x, y, pose.z), { y: rng.range(0, Math.PI * 2), x: pose.tiltX, z: pose.tiltZ })
    drum(0, h - gap, rng, { chip: crack * 0.12 }).forEach(g => statue(g.applyMatrix4(matrix), { tone: rng.range(0.82, 0.98) * (1 - crack * 0.15) }))
    // 裂縫：從斷口往下延伸的深色細條
    if (crack > 0.1) {
      for (let k = rng.int(1, 3); k > 0; k--) {
        const a = rng.range(0, Math.PI * 2)
        const strip = new THREE.BoxGeometry(0.035, h * rng.range(0.5, 1), 0.03).rotateZ(rng.range(-0.3, 0.3)).translate(0, h / 2, DRUM - 0.008).rotateY(a)
        add('joint', finalize(strip.applyMatrix4(matrix)), false)
      }
    }
    y += h
  }
  // 斷口：幾塊參差不齊的碎石，疊在最上面
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + rng.range(-0.4, 0.4)
    const d = rng.range(0.15, 0.32)
    const size = [rng.range(0.3, 0.42), rng.range(0.25, 0.55), rng.range(0.28, 0.4)]
    const at = V(pose.x + Math.sin(a) * d, y + size[1] * 0.6, pose.z + Math.cos(a) * d)
    add('pillar', stone(rng, { size, cuts: 11, sharp: 30, rough: 0.04, uvScale: 0.3, matrix: makeMatrix(at, { y: a, x: rng.range(-0.25, 0.25), z: rng.range(-0.25, 0.25) }) }))
  }
  return { parts, top: y, radius: DRUM + 0.12 }
}

/**
 * 池子裡的碎塊：掉下來的天花板大石塊（斜躺在池子裡，最多 3 塊）、柱子崩下來的幾塊
 * slabs = 天花板少掉的石塊 [x0, x1, z0, z1][]；R = 水池半徑；circles = 大石塊的碰撞（走得上去的斜坡石頭）
 */
export function fallenParts(rng, slabs, R) {
  const parts = []
  const circles = []
  const add = g => parts.push(['rock', g, true])
  const start = rng.range(0, Math.PI * 2)
  slabs.slice(0, 3).forEach((slab, k) => {
    const [w, d] = [Math.min(2.2, slab[1] - slab[0]), Math.min(2.2, slab[3] - slab[2])]
    const a = start + (k / 3) * Math.PI * 2 + rng.range(-0.4, 0.4)
    const dist = Math.max(PLINTH.half + 0.5, Math.min(PLINTH.half + Math.max(w, d) * 0.3 + 0.2, R - POOL.thick - Math.max(w, d) * 0.4))
    const [x, z] = [Math.sin(a) * dist, Math.cos(a) * dist]
    add(stone(rng, { size: [w * 0.42, 0.3, d * 0.42], cuts: 9, isBlock: true, sharp: 34, rough: 0.025, uvScale: 0.3, matrix: makeMatrix(V(x, 0.32, z), { y: rng.range(0, Math.PI), x: rng.range(0.15, 0.3), z: rng.range(-0.15, 0.15) }) }))
    const r = Math.min(w, d) * 0.4
    circles.push({ type: 'circle', x, z, r, dome: { r: r * 1.15, y: 0, h: 0.75 } })
  })
  for (let k = rng.int(5, 8); k > 0; k--) {
    const b = rng.range(0, Math.PI * 2)
    const r = rng.range(0.15, 0.38)
    const e = rng.range(PLINTH.half + 0.4, R - POOL.thick - 0.3)
    add(stone(rng, { size: [r, r * 0.75, r * 0.85], cuts: 9, sharp: 30, rough: 0.03, uvScale: 0.3, matrix: makeMatrix(V(Math.sin(b) * e, r * 0.4, Math.cos(b) * e), { y: rng.range(0, 6), x: rng.range(-0.4, 0.4) }) }))
  }
  return { parts, circles }
}
