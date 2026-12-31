import * as THREE from 'three'
import { SIZE } from './surfaces.js'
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
const WORKERS = 2 // 同時幾個執行緒畫貼圖（編譯 shader 也要用，不要全部佔滿）

/**
 * 地下城共用的材質：牆、地板、天花板的石塊（共用一張貼圖），石縫 mortar（牆）與 joint（地板、天花板）、石頭、墓碑、雕像、土、鐵、炭火、木頭、骨頭、藤蔓
 * 材質馬上就好（可以先編譯 shader），貼圖是空的，要好幾秒的部分在 draw：在別的執行緒畫（surfaceWorker.js），畫好再填進來
 * @returns {{ materials: Record<string, THREE.Material>, draw: (onProgress: (ratio: number) => void, used?: THREE.Material[]) => Promise<void> }}
 */
export function createDungeonMaterials(renderer) {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  const jobs = [] // 還沒畫的貼圖：{ name（surfaces.js 的 SURFACES）, textures: { map, normalMap, mossMap }（每種可能有好幾份，重複的次數不同）}
  const blank = name => {
    const empty = () => Object.assign(document.createElement('canvas'), { width: 1, height: 1 })
    const maps = { map: toTexture(empty(), true, anisotropy), normalMap: toTexture(empty(), false, anisotropy), mossMap: toTexture(empty(), false, anisotropy) }
    jobs.push({ name, textures: Object.fromEntries(Object.entries(maps).map(([k, map]) => [k, [map]])) })
    return maps
  }
  const block = blank('block')
  const trap = blank('trap')
  const rock = blank('rock')
  const timber = blank('timber')
  const soil = blank('soil')
  const bone = blank('bone')
  /** 同一組貼圖重複 n 倍（細的東西紋路要小一點；共用同一份圖，不多佔顯示卡記憶體） */
  const finer = (maps, n) => Object.fromEntries(Object.entries(maps).map(([k, map]) => {
    const copy = map.clone()
    copy.repeat.set(n, n)
    jobs.find(job => job.textures[k].includes(map)).textures[k].push(copy)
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
  const waitingFor = used => jobs.filter(job => !job.isDrawn && (!used || used.some(({ map, normalMap }) => job.textures.map.includes(map) || job.textures.normalMap.includes(normalMap))))
  let last = Promise.resolve()
  /** 畫貼圖、傳到顯示卡：材質第一次出現在畫面之前要先畫好；used = 只畫這些材質用到的（不給 = 全部），畫過的跳過；onProgress(0 ~ 1)；一次只跑一批（後來的等前面的畫完，才不會同一張畫兩次） */
  const draw = (onProgress = () => {}, used = null) => {
    if (!waitingFor(used).length) return Promise.resolve(onProgress(1))
    return (last = last.catch(() => {}).then(() => drawAll(onProgress, used)))
  }
  const drawAll = async (onProgress, used) => {
    const waiting = waitingFor(used)
    if (!waiting.length) return onProgress(1)
    const total = waiting.length
    let done = 0
    const run = async () => {
      const worker = new Worker(new URL('./surfaceWorker.js', import.meta.url), { type: 'module' })
      try {
        while (waiting.length) {
          const job = waiting.shift()
          const { name, textures } = job
          const maps = await new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => resolve(data.maps)
            worker.onerror = () => reject(new Error(`貼圖 ${name} 畫不出來`))
            worker.postMessage(name)
          })
          for (const [list, pixels] of [[textures.map, maps.color], [textures.normalMap, maps.normal], [textures.mossMap, maps.moss]]) {
            const canvas = toCanvas(pixels)
            for (const texture of list) {
              texture.image = canvas
              texture.needsUpdate = true
              renderer.initTexture(texture)
              await nextFrame() // 一個畫面傳一張
            }
          }
          job.isDrawn = true
          onProgress(++done / total)
        }
      } finally {
        worker.terminate()
      }
    }
    await Promise.all(Array.from({ length: Math.min(WORKERS, total) }, run))
  }
  return { materials, draw }
}

/**
 * 青苔的多寡、顏色（設定面板用；套用到有青苔的材質）
 * @param {Record<string, THREE.Material>} materials
 * @param {{ amount: number, color: THREE.ColorRepresentation, brightness?: number, grime?: number, streak?: number }} options amount 0 = 沒有青苔；grime 0 = 沒有髒污；streak = 水痕是平常的幾倍深
 */
export function setMoss(materials, { amount, color, brightness = 1, grime = 1, streak = 1 }) {
  Object.values(materials).forEach(material => {
    const u = material.userData.moss
    if (!u) return
    u.mossAmount.value = amount
    u.grimeAmount.value = grime
    u.streakAmount.value = streak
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
    streakAmount: { value: 1 },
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
uniform float streakAmount;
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
  grime += vert * smoothstep(0.52, 0.7, streak) * 0.5 * streakAmount * smoothstep(0.3, 3.5, vMossWorld.y);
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

function toCanvas(pixels) {
  const canvas = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE })
  canvas.getContext('2d').putImageData(new ImageData(pixels, SIZE, SIZE), 0, 0)
  return canvas
}

function toTexture(canvas, isColor, anisotropy) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace
  texture.anisotropy = anisotropy
  return texture
}
