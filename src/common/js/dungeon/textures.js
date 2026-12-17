import * as THREE from 'three'
import { createDecalMaterials } from './decals.js'
import { createRandom } from './random.js'

/**
 * 程式畫的貼圖（canvas）：顏色貼圖 + 由高度算出的法線貼圖 + 青苔分布，左右上下無接縫（可以重複鋪）
 * 每張貼圖代表 TEXTURE_METERS 公尺見方；圖塊大小（16 ~ 32 m）都是它的倍數，圖塊之間也接得上
 *
 * 青苔（addMoss）：材質的 shader 依青苔分布貼圖（r = 凹處 / 灰縫、g = 斑塊、b = 細紋）把顏色混成青苔色
 * 長在哪裡由每種材質的權重決定：base（到處）、low（越靠近地板越多）、up（朝上的面，例如石頭頂端）
 * 另外用世界座標取一次大範圍的分布：有的地方很多、有的地方幾乎沒有，每個圖塊看起來不一樣
 *
 * 髒污（同一段 shader）：大範圍的深色斑塊、牆面往下拉長的水痕、牆腳與天花板邊的積塵（grimeAmount 調整）
 * 另外還有貼花（decals.js）：裂痕、污漬、抹痕、碎石、蜘蛛網，由 TileBuilder 隨機貼上
 */
export const TEXTURE_METERS = 4
const SIZE = 1024 // 貼圖邊長（像素）
const PX = SIZE / TEXTURE_METERS // 每公尺幾像素

/**
 * 地下城共用的材質：牆、地板、天花板、石頭、墓碑、雕像、鐵、木頭
 * @returns {Record<string, THREE.Material>}
 */
export function createDungeonMaterials(renderer) {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const wall = drawMasonry(createRandom(11), { crack: 0.14, broken: 0.06, dirt: 0.3 })
  const ceiling = drawMasonry(createRandom(19), { crack: 0.5, broken: 0.14, dirt: 0.7 })
  const floor = drawFlagstones(createRandom(23))
  const rock = drawRock(createRandom(37))
  ;[wall, ceiling, floor, rock].forEach(maps => (maps.mossMap = toTexture(maps.moss, false, anisotropy)))
  const make = (maps, options, moss) => {
    const map = toTexture(maps.color, true, anisotropy)
    const normalMap = toTexture(maps.normal, false, anisotropy)
    const material = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.93, metalness: 0, ...options })
    addMoss(material, maps.mossMap, moss)
    return material
  }
  return {
    wall: make(wall, { color: 0xb4aea6, normalScale: new THREE.Vector2(1.3, 1.3) }, { base: 0.15, low: 0.95, up: 0 }),
    floor: make(floor, { color: 0xa8a198, normalScale: new THREE.Vector2(1.1, 1.1) }, { base: 0.3, low: 0, up: 0 }),
    ceiling: make(ceiling, { color: 0x6c625a, normalScale: new THREE.Vector2(1, 1) }, { base: 0.1, low: 0, up: 0 }),
    rock: make(rock, { color: 0x968e84, normalScale: new THREE.Vector2(1.2, 1.2) }, { base: 0.12, low: 0.5, up: 0.9 }),
    tomb: make(rock, { color: 0xa8a294, normalScale: new THREE.Vector2(0.8, 0.8) }, { base: 0.1, low: 0.45, up: 0.7 }),
    statue: make(rock, { color: 0xb2ab9e, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.85 }, { base: 0.06, low: 0.3, up: 0.6 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x2b2724, roughness: 0.55, metalness: 0.7 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x4a3220, roughness: 0.9 }),
    ...createDecalMaterials(createRandom(53)),
  }
}

/**
 * 青苔的多寡、顏色（設定面板用；套用到有青苔的材質）
 * @param {Record<string, THREE.Material>} materials
 * @param {{ amount: number, color: THREE.ColorRepresentation, brightness?: number, grime?: number }} options amount 0 = 沒有青苔；grime 0 = 沒有髒污
 */
export function setMoss(materials, { amount, color, brightness = 1, grime = 1 }) {
  Object.values(materials).forEach(material => {
    const u = material.userData.moss
    if (!u) return
    u.mossAmount.value = amount
    u.grimeAmount.value = grime
    u.mossColor.value.set(color).multiplyScalar(brightness)
  })
}

/** 材質加上青苔（改 shader）：weights = { base, low, up }，見檔案開頭的說明 */
function addMoss(material, mossMap, { base, low, up }) {
  const uniforms = {
    mossMap: { value: mossMap },
    mossAmount: { value: 0.6 },
    mossColor: { value: new THREE.Color(0x4f5f2c) },
    mossWeights: { value: new THREE.Vector3(base, low, up) },
    grimeAmount: { value: 1 },
    grimeTop: { value: 4.5 }, // 天花板高度（天花板邊的積塵）
  }
  material.userData.moss = uniforms
  material.customProgramCacheKey = () => 'moss'
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vMossWorld;
varying vec3 vMossNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vMossWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vMossNormal = normalize(mat3(modelMatrix) * objectNormal);`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D mossMap;
uniform float mossAmount;
uniform vec3 mossColor;
uniform vec3 mossWeights;
uniform float grimeAmount;
uniform float grimeTop;
varying vec3 vMossWorld;
varying vec3 vMossNormal;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{
  vec3 mm = texture2D(mossMap, vMapUv).rgb; // r = 凹處、g = 斑塊、b = 細紋
  float region = texture2D(mossMap, vMossWorld.xz * 0.045 + vMossWorld.y * 0.02).g; // 大範圍分布（世界座標）
  float place = mossWeights.x + mossWeights.y * smoothstep(2.4, 0.0, vMossWorld.y) + mossWeights.z * smoothstep(0.35, 0.9, normalize(vMossNormal).y);
  float m = (mm.r * 0.9 + mm.g * 0.55) * place * (0.25 + 1.5 * smoothstep(0.3, 0.7, region)) * mossAmount;
  m = clamp(m * 1.4, 0.0, 1.0) * (0.7 + 0.6 * mm.b);
  diffuseColor.rgb = mix(diffuseColor.rgb, mossColor * (0.55 + 0.9 * mm.b), clamp(m, 0.0, 1.0));
}
{
  vec3 wn = normalize(vMossNormal);
  float vert = 1.0 - abs(wn.y); // 1 = 垂直面（牆）
  // 大範圍的深色斑塊（世界座標，跟貼圖的重複無關）
  float big = texture2D(mossMap, vMossWorld.xz * 0.07 + vec2(vMossWorld.y * 0.05, 0.37)).g;
  float grime = smoothstep(0.2, 0.9, big) * 0.35;
  // 水痕：垂直面上沿著牆取樣、往下拉長；越高越明顯（從天花板滲下來）
  float along = dot(vMossWorld.xz, vec2(abs(wn.z), abs(wn.x)));
  float streak = texture2D(mossMap, vec2(along * 0.12, vMossWorld.y * 0.012 + 0.5)).b;
  grime += vert * smoothstep(0.52, 0.7, streak) * 0.5 * smoothstep(0.3, 3.5, vMossWorld.y);
  // 牆腳、天花板邊的積塵與陰影
  grime += vert * (smoothstep(0.9, 0.0, vMossWorld.y) * 0.3 + smoothstep(grimeTop - 0.8, grimeTop, vMossWorld.y) * 0.3);
  diffuseColor.rgb *= 1.0 - clamp(grime * grimeAmount, 0.0, 0.85);
}`)
  }
}

function toTexture(canvas, isColor, anisotropy) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace
  texture.anisotropy = anisotropy
  return texture
}

// ================= 繪製 =================

/**
 * 石塊砌牆：一排排高低不同的大石塊（有些拆成上下兩塊），深色灰縫
 * crack = 石塊裂開的機率、broken = 石塊缺一塊（凹陷）的機率、dirt = 髒污程度（天花板用比較髒的設定）
 */
function drawMasonry(rng, { crack = 0.14, broken = 0.06, dirt = 0.3 } = {}) {
  const noise = createNoise(rng)
  const { height, color } = createBuffers()
  fillMortar(height, color, noise, [34, 32, 30])
  let y = 0
  while (y < SIZE) {
    let h = Math.round(rng.range(0.55, 1.0) * PX)
    if (SIZE - (y + h) < 0.45 * PX) h = SIZE - y // 最後一排補滿（上下接得上）
    let x = Math.round(rng.range(0, SIZE)) // 每排起點錯開，左右用環繞接上
    const end = x + SIZE
    while (x < end) {
      let w = Math.round(rng.range(0.8, 2.1) * PX)
      if (end - (x + w) < 0.6 * PX) w = end - x
      // 有些位置是上下兩塊小石頭
      const pieces = rng.chance(0.22) && h > 0.7 * PX ? [[y, Math.round(h * rng.range(0.4, 0.6))]] : [[y, h]]
      if (pieces[0][1] !== h) pieces.push([y + pieces[0][1], h - pieces[0][1]])
      pieces.forEach(([top, ph]) => {
        const tone = rng.range(0.7, 1.15)
        const warm = rng.range(0.96, 1.06)
        const base = [98 * tone * warm, 96 * tone, 92 * tone / warm]
        drawStone(height, color, noise, x, top, w, ph, { base, gap: 5, bevel: 20, bump: 0.3, corner: 22, dirt })
        damage(height, color, noise, rng, x, top, w, ph, { crack, broken })
      })
      x += w
    }
    y += h
  }
  return finish(height, color, 3.4, noise)
}

/** 地板石板：大小不一的石板、縫裡是泥土、有些裂開 */
function drawFlagstones(rng) {
  const noise = createNoise(rng)
  const { height, color } = createBuffers()
  fillMortar(height, color, noise, [38, 32, 26])
  let y = 0
  while (y < SIZE) {
    let h = Math.round(rng.range(0.6, 1.25) * PX)
    if (SIZE - (y + h) < 0.5 * PX) h = SIZE - y
    let x = Math.round(rng.range(0, SIZE))
    const end = x + SIZE
    while (x < end) {
      let w = Math.round(rng.range(0.6, 1.4) * PX)
      if (end - (x + w) < 0.5 * PX) w = end - x
      const tone = rng.range(0.72, 1.08)
      const base = [92 * tone, 88 * tone, 82 * tone]
      drawStone(height, color, noise, x, y, w, h, { base, gap: 5, bevel: 16, bump: 0.12, dirt: 0.5, corner: 18 })
      damage(height, color, noise, rng, x, y, w, h, { crack: 0.5, broken: 0.12 })
      x += w
    }
    y += h
  }
  return finish(height, color, 2.4, noise)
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
  return finish(height, color, 2.8, noise)
}

// ================= 工具 =================

function createBuffers() {
  return { height: new Float32Array(SIZE * SIZE), color: new Float32Array(SIZE * SIZE * 3) }
}

/** 底色（石頭之間的灰縫 / 泥土） */
function fillMortar(height, color, noise, rgb) {
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const k = py * SIZE + px
      const n = noise.fbm(px / SIZE, py / SIZE, 3, 32)
      height[k] = 0.05 + n * 0.1
      color[k * 3] = rgb[0] * (0.8 + n * 0.4)
      color[k * 3 + 1] = rgb[1] * (0.8 + n * 0.4)
      color[k * 3 + 2] = rgb[2] * (0.8 + n * 0.4)
    }
  }
}

/**
 * 一塊石頭（矩形，邊緣倒角、表面起伏與色斑）；超出貼圖的部分環繞到另一邊
 * bevel = 倒角寬（像素）；bump = 表面起伏；dirt = 髒污程度；corner = 圓角半徑（像素，角落缺一塊）
 */
function drawStone(height, color, noise, x0, y0, w, h, { base, gap, bevel, bump, dirt = 0.2, corner = 0 }) {
  for (let y = gap; y < h - gap; y++) {
    for (let x = gap; x < w - gap; x++) {
      const px = (x0 + x) % SIZE
      const py = (y0 + y) % SIZE
      const k = py * SIZE + px
      // 邊緣：離最近的邊多遠，加一點雜訊讓邊緣不那麼直
      const wobble = noise.fbm(px / SIZE, py / SIZE, 2, 48) * 9
      // 圓角矩形的距離：離邊多遠（角落用圓弧，角落看起來被磨掉）
      const ex = Math.min(x - gap, w - gap - 1 - x)
      const ey = Math.min(y - gap, h - gap - 1 - y)
      const cx = Math.max(0, corner - ex)
      const cy = Math.max(0, corner - ey)
      const edge = (cx > 0 && cy > 0 ? corner - Math.hypot(cx, cy) : Math.min(ex, ey)) - wobble
      if (edge < 0) continue
      const t = Math.min(1, edge / bevel)
      const round = Math.sin((t * Math.PI) / 2)
      const n = noise.fbm(px / SIZE, py / SIZE, 4, 16)
      const fine = noise.fbm(px / SIZE, py / SIZE, 2, 96)
      height[k] = 0.35 + round * 0.55 + (n - 0.5) * bump + (fine - 0.5) * 0.06
      const stain = 1 - Math.max(0, noise.fbm(px / SIZE + 0.5, py / SIZE + 0.5, 3, 6) - 0.45) * dirt * 2.5
      const shade = (0.72 + round * 0.28) * (0.85 + n * 0.3) * stain * (0.94 + fine * 0.12)
      color[k * 3] = base[0] * shade
      color[k * 3 + 1] = base[1] * shade
      color[k * 3 + 2] = base[2] * shade
    }
  }
}

/** 石塊的損傷：可能裂開、可能缺一塊（中間凹陷或角落崩掉） */
function damage(height, color, noise, rng, x, y, w, h, { crack, broken }) {
  if (rng.chance(crack)) drawCrack(height, color, rng, x, y, w, h)
  if (rng.chance(crack * 0.4)) drawCrack(height, color, rng, x, y, w, h)
  if (rng.chance(broken)) {
    const r = Math.min(w, h) * rng.range(0.25, 0.45)
    drawChip(height, color, noise, x + rng.range(0.3, 0.7) * w, y + rng.range(0.3, 0.7) * h, r)
  }
  if (rng.chance(broken * 3)) {
    const r = Math.min(w, h) * rng.range(0.15, 0.3)
    drawChip(height, color, noise, x + (rng.chance(0.5) ? 0 : w), y + (rng.chance(0.5) ? 0 : h), r)
  }
}

/** 缺口：不規則的圓形範圍往下凹、表面粗糙、顏色變深（被敲掉的地方） */
function drawChip(height, color, noise, cx, cy, r) {
  const R = Math.ceil(r * 1.4)
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const px = ((Math.round(cx + dx) % SIZE) + SIZE) % SIZE
      const py = ((Math.round(cy + dy) % SIZE) + SIZE) % SIZE
      const wobble = noise.fbm(px / SIZE + 0.21, py / SIZE + 0.43, 3, 24) * 0.7
      const d = Math.hypot(dx, dy) / r - wobble + 0.35
      if (d >= 1) continue
      const k = py * SIZE + px
      const fine = noise.fbm(px / SIZE, py / SIZE, 3, 128)
      const rim = Math.min(1, (1 - d) * 4) // 邊緣是斜坡
      height[k] = Math.min(height[k], height[k] * (1 - rim) + (0.12 + fine * 0.25) * rim)
      const shade = 1 - rim * (0.4 - fine * 0.2)
      color[k * 3] *= shade
      color[k * 3 + 1] *= shade
      color[k * 3 + 2] *= shade
    }
  }
}

/** 石板上的裂痕：一條隨機折線，壓低高度、顏色變深 */
function drawCrack(height, color, rng, x0, y0, w, h) {
  let x = x0 + rng.range(0.2, 0.8) * w
  let y = y0 + rng.range(0.2, 0.8) * h
  let angle = rng.range(0, Math.PI * 2)
  const steps = rng.int(30, 70)
  for (let s = 0; s < steps; s++) {
    angle += rng.range(-0.5, 0.5)
    x += Math.cos(angle) * 3
    y += Math.sin(angle) * 3
    if (x < x0 + 6 || x > x0 + w - 6 || y < y0 + 6 || y > y0 + h - 6) break
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const px = ((Math.round(x) + dx) % SIZE + SIZE) % SIZE
        const py = ((Math.round(y) + dy) % SIZE + SIZE) % SIZE
        const k = py * SIZE + px
        height[k] -= 0.25
        color[k * 3] *= 0.55
        color[k * 3 + 1] *= 0.55
        color[k * 3 + 2] *= 0.55
      }
    }
  }
}

/**
 * 高度 + 顏色 → 顏色 canvas、法線 canvas（strength = 凹凸強度）、青苔分布 canvas
 * 青苔分布：r = 凹處（高度低的灰縫、裂縫、凹痕）、g = 斑塊（低頻雜訊）、b = 細紋（高頻雜訊）
 */
function finish(height, color, strength, noise) {
  const colorCanvas = createCanvas()
  const normalCanvas = createCanvas()
  const mossCanvas = createCanvas()
  const colorData = colorCanvas.ctx.createImageData(SIZE, SIZE)
  const normalData = normalCanvas.ctx.createImageData(SIZE, SIZE)
  const mossData = mossCanvas.ctx.createImageData(SIZE, SIZE)
  const at = (x, y) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const k = y * SIZE + x
      const o = k * 4
      colorData.data[o] = clamp255(color[k * 3])
      colorData.data[o + 1] = clamp255(color[k * 3 + 1])
      colorData.data[o + 2] = clamp255(color[k * 3 + 2])
      colorData.data[o + 3] = 255
      // 法線：canvas 的 y 往下、貼圖的 v 往上，所以 y 分量不加負號
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      normalData.data[o] = ((-dx / len) * 0.5 + 0.5) * 255
      normalData.data[o + 1] = ((dy / len) * 0.5 + 0.5) * 255
      normalData.data[o + 2] = ((1 / len) * 0.5 + 0.5) * 255
      normalData.data[o + 3] = 255
      const u = x / SIZE
      const v = y / SIZE
      const cavity = Math.min(1, Math.max(0, (0.55 - height[k]) / 0.4))
      const patch = noise.fbm(u + 0.31, v + 0.17, 4, 4)
      mossData.data[o] = cavity * 255
      mossData.data[o + 1] = Math.min(1, Math.max(0, (patch - 0.42) / 0.3)) * 255
      mossData.data[o + 2] = noise.fbm(u + 0.63, v + 0.29, 3, 64) * 255
      mossData.data[o + 3] = 255
    }
  }
  colorCanvas.ctx.putImageData(colorData, 0, 0)
  normalCanvas.ctx.putImageData(normalData, 0, 0)
  mossCanvas.ctx.putImageData(mossData, 0, 0)
  return { color: colorCanvas.canvas, normal: normalCanvas.canvas, moss: mossCanvas.canvas }
}

function createCanvas() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  return { canvas, ctx: canvas.getContext('2d') }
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
