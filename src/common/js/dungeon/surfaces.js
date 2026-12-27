import { createRandom } from './random.js'

/**
 * 石頭、木頭、土、骨頭的表面：一點一點算出顏色、法線、髒污（青苔長在哪裡）三張圖，畫好的樣子固定
 * 一張要 0.5 ~ 2 秒，在 surfaceWorker.js 裡算（這裡不能用 three.js、document）；材質在 textures.js
 */
export const SIZE = 1024 // 貼圖邊長（像素）

/** 每一種表面怎麼畫 → { color, normal, moss }：SIZE × SIZE 的 RGBA */
export const SURFACES = {
  block: () => drawBlockSurface(createRandom(11)),
  trap: () => drawBlockSurface(createRandom(11), true),
  rock: () => drawRock(createRandom(37)),
  timber: () => drawTimber(createRandom(41)),
  soil: () => drawSoil(createRandom(53)),
  bone: () => drawBone(createRandom(59)),
}

/**
 * 牆、地板、天花板的石塊表面（沒有灰縫，石塊的形狀由 stoneBlocks.js 的幾何做）：斑駁、鑿痕、很多裂痕
 * 高度大多在 0.6 以上，只有裂痕與凹洞算「凹處」（青苔會長在裡面）
 * isTrap = 陷阱石塊：沒有裂痕，深色的水漬比較多
 */
function drawBlockSurface(rng, isTrap = false) {
  const noise = createNoise(rng)
  const { height, color } = createBuffers()
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const k = py * SIZE + px
      const u = px / SIZE
      const v = py / SIZE
      const n = noise.fbm(u, v, 4, 8)
      const fine = noise.fbm(u, v, 3, 80)
      const pit = Math.max(0, noise.fbm(u + 0.37, v + 0.71, 3, 28) - 0.62) * 2.5
      height[k] = 0.62 + n * 0.5 + (fine - 0.5) * 0.22 - pit
      const stain = 1 - Math.max(0, noise.fbm(u + 0.5, v + 0.5, 3, 5) - 0.48) * 1.1
      const wet = isTrap ? 1 - Math.min(0.5, Math.max(0, noise.fbm(u + 0.21, v + 0.83, 3, 6) - 0.44) * 2.2) : 1
      const shade = (0.72 + n * 0.42 + (fine - 0.5) * 0.3 - pit * 0.5) * stain * wet
      color[k * 3] = 100 * shade
      color[k * 3 + 1] = 97 * shade
      color[k * 3 + 2] = 92 * shade
    }
  }
  if (!isTrap) {
    const cracks = createCracks()
    scatterCracks(cracks, rng, { large: 17, small: 34 })
    applyCracks(height, color, cracks)
  }
  return finish(height, color, 3, noise)
}

/** 石頭（大石頭、墓碑、雕像）：不規則的斑駁與凹痕 */
function drawRock(rng) {
  const noise = createNoise(rng)
  const { height, color } = createBuffers()
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const k = py * SIZE + px
      const n = noise.fbm(px / SIZE, py / SIZE, 4, 8)
      const fine = noise.fbm(px / SIZE, py / SIZE, 3, 64)
      const pit = Math.max(0, noise.fbm(px / SIZE + 0.37, py / SIZE + 0.71, 2, 24) - 0.62) * 3
      height[k] = n * 0.6 + fine * 0.4 - pit
      const v = 70 + n * 60 + fine * 25 - pit * 40
      color[k * 3] = v * 1.04
      color[k * 3 + 1] = v
      color[k * 3 + 2] = v * 0.92
    }
  }
  const cracks = createCracks()
  scatterCracks(cracks, rng, { large: 12, small: 30 })
  applyCracks(height, color, cracks)
  return finish(height, color, 2.8, noise)
}

/** 舊木頭：木紋沿著 u 方向，灰褐色、有順著木紋的裂縫 */
function drawTimber(rng) {
  const noise = createNoise(rng)
  const { height, color } = createBuffers()
  for (let py = 0; py < SIZE; py++) {
    const v = py / SIZE
    const row = (py >> 1) * 0.618 // 細紋：每一條橫列各自的雜訊，沿著 u 慢慢變化
    const rowV = (row * 7.3) % 1
    for (let px = 0; px < SIZE; px++) {
      const k = py * SIZE + px
      const u = px / SIZE
      const ring = 0.5 + 0.5 * Math.sin((v * 34 + noise.fbm(u, v, 3, 3) * 9) * Math.PI * 2)
      const fiber = noise.fbm(u + row, rowV, 3, 10)
      const patch = noise.fbm(u + 0.4, v + 0.2, 3, 5)
      height[k] = 0.6 + ring * 0.12 + (fiber - 0.5) * 0.5
      const shade = (0.62 + ring * 0.2 + (fiber - 0.5) * 0.75) * (0.7 + patch * 0.6)
      color[k * 3] = 150 * shade
      color[k * 3 + 1] = 140 * shade
      color[k * 3 + 2] = 128 * shade
    }
  }
  const cracks = createCracks()
  for (let k = 0; k < 46; k++) {
    let x = rng.range(0, SIZE)
    let y = rng.range(0, SIZE)
    const width = rng.range(0.9, 2.6)
    const steps = rng.int(4, 14)
    const at = s => width * Math.sin((s / steps) * Math.PI) + 0.4 // 中間寬、兩端尖
    for (let s = 0; s < steps; s++) {
      const nx = x + rng.range(14, 30)
      const ny = y + rng.range(-1.6, 1.6)
      stampCrack(cracks, x, y, nx, ny, at(s), at(s + 1))
      x = nx
      y = ny
    }
  }
  applyCracks(height, color, cracks)
  return finish(height, color, 2.2, noise)
}

/** 鬆軟的泥土：大小不一的土粒，沒有裂痕 */
function drawSoil(rng) {
  const noise = createNoise(rng)
  const { height, color } = createBuffers()
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const k = py * SIZE + px
      const n = noise.fbm(px / SIZE, py / SIZE, 3, 10)
      const grain = noise.fbm(px / SIZE + 0.3, py / SIZE, 2, 70)
      const clod = Math.max(0, noise.fbm(px / SIZE, py / SIZE + 0.6, 2, 30) - 0.5) * 2.4 // 凸起的土塊
      height[k] = 0.6 + (n - 0.5) * 0.4 + (grain - 0.5) * 0.7 + clod * 0.6
      const shade = 0.5 + n * 0.4 + (grain - 0.5) * 0.7 + clod * 0.25
      color[k * 3] = 150 * shade
      color[k * 3 + 1] = 138 * shade
      color[k * 3 + 2] = 124 * shade
    }
  }
  return finish(height, color, 3.4, noise)
}

/** 放了很久的骨頭：灰白、一塊塊髒污與小孔，佈滿裂痕（一張約 0.3 m 見方，裂痕寬 1 ~ 3 mm） */
function drawBone(rng) {
  const noise = createNoise(rng)
  const { height, color } = createBuffers()
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const k = py * SIZE + px
      const n = noise.fbm(px / SIZE, py / SIZE, 4, 5)
      const pore = Math.max(0, noise.fbm(px / SIZE + 0.4, py / SIZE, 2, 60) - 0.66) * 3
      height[k] = 0.7 + (n - 0.5) * 0.3 - pore * 0.5
      const shade = 0.52 + n * 0.75 - pore * 0.5
      color[k * 3] = 178 * shade
      color[k * 3 + 1] = 174 * shade
      color[k * 3 + 2] = 164 * shade
    }
  }
  const cracks = createCracks()
  for (let k = 0; k < 9; k++) fracture(cracks, rng, rng.range(0, SIZE), rng.range(0, SIZE), rng.range(0, Math.PI * 2), rng.range(180, 420), rng.range(3, 6))
  scatterCracks(cracks, rng, { large: 5, small: 24 })
  applyCracks(height, color, cracks)
  return finish(height, color, 2.6, noise)
}

// ================= 工具 =================

function createBuffers() {
  return { height: new Float32Array(SIZE * SIZE), color: new Float32Array(SIZE * SIZE * 3) }
}

// ----- 裂痕 -----

/** 裂痕的圖層：core = 裂縫本身、spall = 裂縫兩旁剝落的淺凹（0 ~ 1），畫完再用 applyCracks 刻進貼圖 */
function createCracks() {
  return { core: new Float32Array(SIZE * SIZE), spall: new Float32Array(SIZE * SIZE) }
}

/**
 * 一條岩石裂痕：一小段一小段的直線，轉折銳利，但整體沿著同一個方向（不會繞圈），越來越細，偶爾分岔
 * @param {number} length 長度（像素）
 * @param {number} width 起點的寬度（像素）
 */
function fracture(cracks, rng, x, y, heading, length, width, level = 0) {
  let left = length
  while (left > 0) {
    const step = rng.range(6, 26)
    const angle = heading + rng.range(-0.75, 0.75)
    heading += rng.range(-0.1, 0.1)
    const nx = x + Math.cos(angle) * step
    const ny = y + Math.sin(angle) * step
    const taper = l => width * Math.pow(Math.max(0, l) / length, 0.6)
    stampCrack(cracks, x, y, nx, ny, taper(left), taper(left - step))
    x = nx
    y = ny
    left -= step
    if (level < 2 && left > 30 && rng.chance(0.14)) {
      fracture(cracks, rng, x, y, heading + rng.sign() * rng.range(0.45, 1.1), left * rng.range(0.3, 0.65), taper(left) * 0.65, level + 1)
    }
  }
}

/** 裂痕的一小段：依離線段的距離寫進圖層（寬度 w0 → w1） */
function stampCrack({ core, spall }, x0, y0, x1, y1, w0, w1) {
  const reach = Math.max(w0, w1) * 2.5 + 3
  const dx = x1 - x0
  const dy = y1 - y0
  const len2 = dx * dx + dy * dy || 1
  for (let y = Math.floor(Math.min(y0, y1) - reach); y <= Math.max(y0, y1) + reach; y++) {
    for (let x = Math.floor(Math.min(x0, x1) - reach); x <= Math.max(x0, x1) + reach; x++) {
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2))
      const dist = Math.hypot(x - x0 - dx * t, y - y0 - dy * t)
      if (dist > reach) continue
      const w = w0 + (w1 - w0) * t
      const k = (((y % SIZE) + SIZE) % SIZE) * SIZE + (((x % SIZE) + SIZE) % SIZE)
      const strength = Math.min(1, w) // 比 1 像素細的部分變淡
      core[k] = Math.max(core[k], Math.max(0, Math.min(1, w / 2 + 0.8 - dist)) * strength)
      spall[k] = Math.max(spall[k], (1 - dist / reach) * strength)
    }
  }
}

/** 整張貼圖隨機分布的裂痕：large 條大裂縫、small 條細小的裂紋 */
function scatterCracks(cracks, rng, { large, small }) {
  const put = (length, width) => fracture(cracks, rng, rng.range(0, SIZE), rng.range(0, SIZE), rng.range(0, Math.PI * 2), length, width)
  for (let k = 0; k < large; k++) put(rng.range(180, 480), rng.range(2, 4.5))
  for (let k = 0; k < small; k++) put(rng.range(40, 150), rng.range(0.8, 1.8))
}

/** 把裂痕刻進高度與顏色 */
function applyCracks(height, color, { core, spall }) {
  for (let k = 0; k < SIZE * SIZE; k++) {
    if (spall[k] === 0) continue
    height[k] -= core[k] * 0.5 + spall[k] * 0.15
    const shade = (1 - core[k] * 0.78) * (1 - spall[k] * 0.22)
    color[k * 3] *= shade
    color[k * 3 + 1] *= shade
    color[k * 3 + 2] *= shade
  }
}

/**
 * 高度 + 顏色 → 顏色 canvas、法線 canvas（strength = 凹凸強度）、青苔分布 canvas
 * 青苔分布：r = 凹處（高度低的灰縫、裂縫、凹痕）、g = 斑塊（低頻雜訊）、b = 細紋（高頻雜訊）
 */
function finish(height, color, strength, noise) {
  const [colorData, normalData, mossData] = [0, 1, 2].map(() => new Uint8ClampedArray(SIZE * SIZE * 4))
  const at = (x, y) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const k = y * SIZE + x
      const o = k * 4
      colorData[o] = clamp255(color[k * 3])
      colorData[o + 1] = clamp255(color[k * 3 + 1])
      colorData[o + 2] = clamp255(color[k * 3 + 2])
      colorData[o + 3] = 255
      // 法線：canvas 的 y 往下、貼圖的 v 往上，所以 y 分量不加負號
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      normalData[o] = ((-dx / len) * 0.5 + 0.5) * 255
      normalData[o + 1] = ((dy / len) * 0.5 + 0.5) * 255
      normalData[o + 2] = ((1 / len) * 0.5 + 0.5) * 255
      normalData[o + 3] = 255
      const u = x / SIZE
      const v = y / SIZE
      const cavity = Math.min(1, Math.max(0, (0.55 - height[k]) / 0.4))
      const patch = noise.fbm(u + 0.31, v + 0.17, 4, 4)
      mossData[o] = cavity * 255
      mossData[o + 1] = Math.min(1, Math.max(0, (patch - 0.42) / 0.3)) * 255
      mossData[o + 2] = noise.fbm(u + 0.63, v + 0.29, 3, 64) * 255
      mossData[o + 3] = 255
    }
  }
  return { color: colorData, normal: normalData, moss: mossData }
}

function clamp255(v) {
  return Math.max(0, Math.min(255, v))
}

/**
 * 可環繞的值雜訊（左右上下接得上）：fbm(u, v, octaves, cells) → 0 ~ 1
 * u / v = 0 ~ 1；cells = 最粗一層的格子數（每層加倍）
 */
function createNoise(rng) {
  const N = 256
  const table = Float32Array.from({ length: N * N }, () => rng.next())
  const value = (u, v, cells) => {
    const x = u * cells
    const y = v * cells
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const fx = x - x0
    const fy = y - y0
    const sx = fx * fx * (3 - 2 * fx)
    const sy = fy * fy * (3 - 2 * fy)
    const wrap = n => ((n % cells) + cells) % cells
    const get = (cx, cy) => table[(wrap(cy) % N) * N + (wrap(cx) % N)]
    const a = get(x0, y0)
    const b = get(x0 + 1, y0)
    const c = get(x0, y0 + 1)
    const d = get(x0 + 1, y0 + 1)
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
  }
  return {
    fbm(u, v, octaves, cells) {
      let sum = 0
      let amp = 0.5
      let total = 0
      for (let o = 0; o < octaves; o++) {
        sum += value(u, v, cells << o) * amp
        total += amp
        amp *= 0.5
      }
      return sum / total
    },
  }
}
