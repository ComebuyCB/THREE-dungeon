import * as THREE from 'three'
import { createRandom } from './random.js'
import { ROOM_HEIGHT } from './layout.js'
import { COLOR_RANGE } from './stoneBlocks.js'
import { nextFrame } from '../ui/loadingScreen.js'

/**
 * 程式畫的貼圖（canvas）：顏色貼圖 + 由高度算出的法線貼圖 + 青苔分布，左右上下無接縫（可以重複鋪）
 * 每張貼圖代表 TEXTURE_METERS 公尺見方；圖塊大小（16 ~ 32 m）都是它的倍數，圖塊之間也接得上
 *
 * 青苔（addMoss）：材質的 shader 依青苔分布貼圖（r = 凹處 / 灰縫、g = 斑塊、b = 細紋）把顏色混成青苔色
 * 長在哪裡由每種材質的權重決定：base（到處）、low（越靠近地板越多）、up（朝上的面，例如石頭頂端）
 * 另外用世界座標取一次大範圍的分布：有的地方很多、有的地方幾乎沒有，每個圖塊看起來不一樣
 *
 * 髒污（同一段 shader）：大範圍的深色斑塊、牆面往下拉長的水痕、牆腳與天花板邊的積塵（grimeAmount 調整）
 * 污漬、煙燻、額外的青苔寫在石塊的頂點屬性（stoneBlocks.js 的 tint、moss）
 *
 * 裂痕（fracture）：像岩石裂開的折線，刻進高度（法線貼圖有凹陷感）與顏色，每種石頭的貼圖都有
 */
export const TEXTURE_METERS = 4
const SIZE = 1024 // 貼圖邊長（像素）

/**
 * 地下城共用的材質：牆、地板、天花板的石塊（共用一張貼圖），石縫 mortar（牆）與 joint（地板、天花板）、石頭、墓碑、雕像、土、鐵、炭火、木頭、骨頭、藤蔓
 * 畫貼圖要好幾秒，每畫完一張讓瀏覽器更新畫面一次（載入進度條）
 * @param {(ratio: number) => void} onProgress 0 ~ 1
 * @returns {Promise<Record<string, THREE.Material>>}
 */
export async function createDungeonMaterials(renderer, onProgress = () => {}) {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const step = async (ratio, draw) => {
    const maps = draw()
    const textures = { map: toTexture(maps.color, true, anisotropy), normalMap: toTexture(maps.normal, false, anisotropy), mossMap: toTexture(maps.moss, false, anisotropy) }
    onProgress(ratio)
    await nextFrame()
    return textures
  }
  const block = await step(0.3, () => drawBlockSurface(createRandom(11)))
  const trap = await step(0.5, () => drawBlockSurface(createRandom(11), true))
  const rock = await step(0.7, () => drawRock(createRandom(37)))
  const timber = await step(0.85, () => drawTimber(createRandom(41)))
  const soil = await step(0.92, () => drawSoil(createRandom(53)))
  const bone = await step(1, () => drawBone(createRandom(59)))
  /** 同一組貼圖重複 n 倍（細的東西紋路要小一點；共用同一份圖，不多佔顯示卡記憶體） */
  const finer = (maps, n) => Object.fromEntries(Object.entries(maps).map(([k, map]) => {
    const copy = map.clone()
    copy.repeat.set(n, n)
    copy.needsUpdate = true
    return [k, copy]
  }))
  const make = ({ map, normalMap, mossMap }, options, moss) => {
    const material = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.93, metalness: 0, ...options })
    addMoss(material, mossMap, moss)
    return material
  }
  const materials = {
    // 石塊有頂點顏色（每塊深淺不同、石縫深處與煙燻變暗，見 stoneBlocks.js）
    wall: make(block, { color: 0xcac4bb, normalScale: new THREE.Vector2(1.2, 1.2), vertexColors: true }, { base: 0.12, low: 0.75, up: 0.5 }),
    mortar: make(rock, { color: 0x3a352f }, { base: 0.5, low: 0.9, up: 0.6 }),
    floor: make(block, { color: 0xb0a89e, normalScale: new THREE.Vector2(0.9, 0.9), vertexColors: true }, { base: 0.25, low: 0, up: 0 }),
    trap: make(trap, { color: 0xb0a89e, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.55, vertexColors: true }, { base: 0.1, low: 0, up: 0 }), // 陷阱石塊：沒有裂痕、水漬比較多、有點濕亮
    ceiling: make(block, { color: 0xa0968a, normalScale: new THREE.Vector2(1.2, 1.2), vertexColors: true }, { base: 0.15, low: 0, up: 0 }),
    joint: new THREE.MeshStandardMaterial({ color: 0x050403, roughness: 1 }), // 地板、天花板的石縫：幾乎全黑
    rock: make(finer(rock, 2), { color: 0xa39b90, normalScale: new THREE.Vector2(1.1, 1.1), vertexColors: true }, { base: 0.08, low: 0.22, up: 0.3 }),
    tomb: make(finer(rock, 2), { color: 0xa8a294, normalScale: new THREE.Vector2(0.9, 0.9), vertexColors: true }, { base: 0.1, low: 0.45, up: 0.7 }),
    statue: make(finer(rock, 2), { color: 0xb2ab9e, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.85, vertexColors: true }, { base: 0.06, low: 0.3, up: 0.6 }),
    pillar: addPoolGlow(make(finer(rock, 2), { color: 0xb2ab9e, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.85, vertexColors: true }, { base: 0.06, low: 0.3, up: 0.6 })), // 中央大廳的石柱：被池底的光從下往上照亮
    dirt: make(finer(soil, 4), { color: 0x7d6650, roughness: 1, vertexColors: true }, { base: 0.05, low: 0, up: 0.06 }),
    iron: make(finer(rock, 6), { color: 0x6b5f55, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.6, metalness: 0.45, vertexColors: true }, { base: 0, low: 0, up: 0 }), // 有點生鏽的鐵
    steel: make(finer(rock, 6), { color: 0x66788c, emissive: 0x05080c, normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.27, metalness: 0.5, vertexColors: true }, { base: 0, low: 0, up: 0 }), // 打磨過的鐵甲：跟石像、生鏽的鐵明顯不同
    gold: make(finer(rock, 6), { color: 0xc89a48, emissive: 0x1a1004, normalScale: new THREE.Vector2(0.25, 0.25), roughness: 0.32, metalness: 0.85, vertexColors: true }, { base: 0, low: 0, up: 0 }), // 黃銅、鍍金（華麗的寶箱）
    water: new THREE.MeshStandardMaterial({ color: 0x1b4a5c, emissive: 0x04202c, normalMap: rock.normalMap, normalScale: new THREE.Vector2(0.25, 0.25), roughness: 0.06, transparent: true, opacity: 0.88, vertexColors: true }),
    ember: new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }), // 炭火：不受光，頂點顏色就是亮度
    timber: make(timber, { color: 0x83776a, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.9, vertexColors: true, side: THREE.DoubleSide }, { base: 0.03, low: 0.15, up: 0.06 }),
    bone: make(bone, { normalScale: new THREE.Vector2(1.1, 1.1), roughness: 0.92, vertexColors: true }, { base: 0.04, low: 0.1, up: 0.1 }),
    vine: new THREE.MeshStandardMaterial({ roughness: 0.75, vertexColors: true, side: THREE.DoubleSide }),
  }
  // 中央大廳的大樹在天花板上面的部分（樹枝、樹冠）：火把照不到，月光的明暗直接畫在頂點顏色上（tree.js），襯著夜空才看得出輪廓
  materials.canopy = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })
  materials.canopyWood = new THREE.MeshBasicMaterial({ map: materials.timber.map, vertexColors: true })
  ;[materials.wall, materials.floor, materials.trap, materials.ceiling].forEach(useFaceNormal)
  ;[materials.wall, materials.floor, materials.trap, materials.ceiling, materials.vine].forEach(material => material.color.multiplyScalar(COLOR_RANGE))
  return materials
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

/** 被中央大廳池底的光照亮（hall.js）：越低越亮，藍綠色；接在青苔的 shader 後面 */
function addPoolGlow(material) {
  const before = material.onBeforeCompile
  material.customProgramCacheKey = () => 'moss-glow'
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGlowY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlowY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlowY;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3( 0.16, 0.5, 0.62 ) * diffuseColor.rgb * exp( -max( vGlowY - 0.45, 0.0 ) / 2.6 );')
  }
  return material
}

/** 材質加上青苔（改 shader）：weights = { base, low, up }，見檔案開頭的說明 */
function addMoss(material, mossMap, { base, low, up }) {
  const uniforms = {
    mossMap: { value: mossMap },
    mossAmount: { value: 0.6 },
    mossColor: { value: new THREE.Color(0x4f5f2c) },
    mossWeights: { value: new THREE.Vector3(base, low, up) },
    grimeAmount: { value: 1 },
    grimeTop: { value: ROOM_HEIGHT }, // 天花板高度（天花板邊的積塵）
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
  #ifdef USE_FACE_NORMAL
  m += vColor.a * smoothstep(0.3, 0.75, mm.g * 0.45 + mm.b * 0.6 + mm.r * 0.4) * min(mossAmount, 1.5); // 一叢叢的厚青苔
  #endif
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
  float along = abs(wn.x) > abs(wn.z) ? vMossWorld.z : vMossWorld.x; // 只取主要的軸，歪斜的石面水痕才不會扭曲
  float streak = texture2D(mossMap, vec2(along * 0.12, vMossWorld.y * 0.012 + 0.5)).b;
  grime += vert * smoothstep(0.52, 0.7, streak) * 0.5 * smoothstep(0.3, 3.5, vMossWorld.y);
  // 牆腳、天花板邊的積塵與陰影
  grime += vert * (smoothstep(0.9, 0.0, vMossWorld.y) * 0.3 + smoothstep(grimeTop - 0.8, grimeTop, vMossWorld.y) * 0.3);
  diffuseColor.rgb *= 1.0 - clamp(grime * grimeAmount, 0.0, 0.85);
}`)
  }
}

/**
 * 牆、地板、天花板的石塊：把石面原本的朝向（faceNormal 屬性，stoneBlocks.js）交給火把燈光（torchLighting.js）
 * 用來擋掉從石面背後來的光（沒有影子，不擋的話倒角與裂痕會被照亮，暗牆上出現一條條亮線）
 */
function useFaceNormal(material) {
  const before = material.onBeforeCompile
  material.defines.USE_FACE_NORMAL = ''
  material.customProgramCacheKey = () => 'moss-wall'
  material.onBeforeCompile = shader => {
    before(shader)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 faceNormal;
varying vec3 vFaceNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vFaceNormal = normalMatrix * faceNormal;`)
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vFaceNormal;`)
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
