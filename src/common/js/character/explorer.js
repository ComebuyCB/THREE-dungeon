import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

/**
 * 主角：戴兜帽的探險修士（跟雕像的修士同一種感覺：兜帽、長袍、腰繩；再加上肩上的披肩、斜背包、皮靴、短鬍子）
 * 外形、蒙皮權重：Blender 做的（src/models/explorer.glb，由 tools/blender/explorer.py 產生；頭、手是 CC0 的人體底模）
 * 骨架：這裡的一層層關節（Object3D），動作由 avatar.js 用程式轉關節，網格（SkinnedMesh）跟著關節彎
 * 原點在腳底、面向 +z（左手在 +x）；身高約 1.75 m
 * 材質：程式畫的粗布、皮革、皮膚貼圖（顏色 + 法線），再乘上模型的頂點顏色（皺褶、衣服底下的陰影，臉的紅潤、指甲）
 *
 * 關節（joints）：hips、spine、chest、neck、head
 *   leftArm / rightArm（肩）→ leftFore / rightFore（手肘）→ leftHand / rightHand（手腕）→ leftFingers / leftThumb …（手掌寬 x、掌心 -z，見下面「手」）
 *   leftLeg / rightLeg（髖）→ leftShin / rightShin（膝）→ leftFoot / rightFoot（腳踝）
 *   leftSleeve / rightSleeve（前臂的袖子，可以單獨縮放）
 *   robeFront / robeBack（長袍下襬的前後，跟著腿擺）
 * 手腳都往 -y 長；關節轉 +x：手腳往後擺、脊椎往前彎
 * 手指：avatar.js 只轉 xFingers（指根）與 xThumb；每根手指的第二、三節自己跟著彎（見 follow）
 * 關節的位置跟 tools/blender/explorer.py 的 JOINTS 要一樣：改了要重新產生模型
 */
export const BODY = {
  hips: 0.95, // 髖關節離地多高
  thigh: 0.44,
  shin: 0.42,
  upperArm: 0.28,
  forearm: 0.25,
}

const MODEL = new URL('../../../models/explorer.glb', import.meta.url).href
const SKIN_GAIN = 1.35 // 皮膚的頂點顏色存的時候除以多少（explorer.py）
const SPLAY = 0.3 // 手指張開多少：模型本來的幾倍（握東西時才併得起來）

const COLORS = {
  robe: 0x4a3828, // 長袍：褪色的深褐（火把很近，顏色要暗一點才不會一片橘）
  cloak: 0x302720, // 兜帽、披肩：更深的褐灰
  trim: 0x302720, // 帽緣、披肩下緣的布邊：平常跟披肩同色；多人時跟腰繩一起換成每個玩家的顏色（avatar.js 的 setSeat）
  inner: 0x14110e, // 兜帽、袖子裡面
  rope: 0x7a6646,
  leather: 0x4a3322,
  strap: 0x3a281a,
  sole: 0x1a130e,
  trousers: 0x2f2a24,
  boots: 0x2a1e15,
  skin: 0x9a6c52, // 比第一人稱的手暗一點（第三人稱離火把很近）
  beard: 0x3a2a1e,
  eye: 0x1a120c,
  eyeWhite: 0x8c7c6c,
  metal: 0x8a7a5a,
}

let model = null // { parts: [{ key, geometry, bones（關節的名字） }], inverses, hands }
const waiting = [] // 模型還沒載入就建立的人物：載入後再掛上網格

/** 模型載入好了（main.js 準備 shader 之前要等；失敗只在主控台說，人物看不見但遊戲照常） */
export const explorerReady = new GLTFLoader().loadAsync(MODEL).then(
  ({ scene }) => {
    let info = null
    const parts = []
    scene.traverse(object => {
      if (object.userData.explorer) info = JSON.parse(object.userData.explorer)
      if (object.isSkinnedMesh) parts.push({ key: object.material.name, geometry: object.geometry, bones: object.skeleton.bones.map(bone => bone.name) })
    })
    const inverses = Object.fromEntries(Object.entries(info.bind).map(([name, m]) => [name, new THREE.Matrix4().fromArray(m).invert()]))
    model = { parts, inverses, hands: info.hands }
    waiting.splice(0).forEach(attach => attach())
  },
  error => console.error('人物模型載入失敗', error),
)

export function createExplorer() {
  const tex = textures()
  Object.values(tex.cloth).forEach(map => map.repeat.set(1.6, 1.6)) // 布紋細一點（模型的貼圖座標：一張約 0.3 m）
  const materials = Object.fromEntries(Object.entries(COLORS).map(([key, color]) => [key, new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, vertexColors: true })]))
  const cloth = (material, maps, normal = 1) => Object.assign(material, { map: maps.map, normalMap: maps.normal }).normalScale.setScalar(normal)
  cloth(materials.robe, tex.cloth)
  cloth(materials.cloak, tex.cloth)
  cloth(materials.trim, tex.cloth, 0.6)
  cloth(materials.trousers, tex.cloth, 0.7)
  cloth(materials.leather, tex.leather)
  cloth(materials.strap, tex.leather)
  cloth(materials.boots, tex.leather, 1.2)
  cloth(materials.rope, tex.rope, 0.8)
  cloth(materials.skin, tex.skin, 0.25)
  cloth(materials.beard, tex.hair, 1.5)
  materials.skin.color.multiplyScalar(SKIN_GAIN)
  Object.assign(materials.skin, { roughness: 0.72 })
  Object.assign(materials.leather, { roughness: 0.7 })
  Object.assign(materials.boots, { roughness: 0.65 })
  Object.assign(materials.eye, { roughness: 0.35 })
  Object.assign(materials.eyeWhite, { roughness: 0.35 })
  Object.assign(materials.metal, { roughness: 0.45, metalness: 0.6 })
  ;['inner', 'cloak', 'robe', 'trousers', 'leather'].forEach(key => (materials[key].side = THREE.DoubleSide))

  const joints = {}
  const joint = (name, parent, x, y, z) => {
    const j = new THREE.Group()
    j.name = name
    j.position.set(x, y, z)
    parent.add(j)
    joints[name] = j
    return j
  }

  const root = new THREE.Group()
  const hips = joint('hips', root, 0, BODY.hips, 0)
  const spine = joint('spine', hips, 0, 0.08, 0)
  const chest = joint('chest', spine, 0, 0.24, 0)
  const neck = joint('neck', chest, 0, 0.21, 0)
  joint('head', neck, 0, 0.07, 0)
  joint('robeFront', hips, 0, -0.04, 0.12) // 轉軸在布的表面：腿抬起來時，腰繩不會被下襬蓋住
  joint('robeBack', hips, 0, -0.04, -0.1)
  const bones = { ...joints } // 網格跟著哪些關節（手指的每一節另外加）
  ;[['left', 1], ['right', -1]].forEach(([side, s]) => {
    const arm = joint(`${side}Arm`, chest, s * 0.2, 0.15, -0.01)
    const fore = joint(`${side}Fore`, arm, 0, -BODY.upperArm, 0)
    joint(`${side}Sleeve`, fore, 0, 0, 0) // 前臂的袖子（第一人稱收窄、捲短一點，見 avatar.js）
    buildHand(joint, bones, side, fore)
    const leg = joint(`${side}Leg`, hips, s * 0.1, -0.04, 0)
    const shin = joint(`${side}Shin`, leg, 0, -BODY.thigh, 0)
    joint(`${side}Foot`, shin, 0, -BODY.shin, 0)
  })
  Object.assign(bones, joints)

  const attach = () => {
    ;[['left', 1], ['right', -1]].forEach(([side, s]) => fitHand(joints, side, s, model.hands))
    const names = model.parts[0].bones
    const skeleton = new THREE.Skeleton(names.map(name => bones[name]), names.map(name => model.inverses[name]))
    model.parts.forEach(({ key, geometry }) => {
      const mesh = new THREE.SkinnedMesh(geometry, materials[key])
      mesh.name = key
      mesh.frustumCulled = false
      root.add(mesh)
      mesh.bind(skeleton, new THREE.Matrix4())
    })
  }
  if (model) attach()
  else waiting.push(attach)
  return { root, joints, materials }
}

/**
 * 手（關節在手腕）：手掌寬 x、往 -y 長、掌心朝 -z；四指並排在 x 上，彎 = 繞 x 轉（指尖往掌心）；拇指在食指那一側（-s × x）
 * avatar.js 轉 xFingers.rotation.x（四指的指根一起彎），第二節跟著彎一樣多、第三節 0.7 倍；無名指、小指多彎一點
 * xThumb 的 rotation.x：拇指往掌心收，第二節跟著
 * hand.userData.digits：握東西時 avatar.js 直接指定每一節的角度（grip），貼著東西的表面繞；bends = 每節的關節，沿著手指；位置、長度、粗細由 fitHand 照模型填
 */
function buildHand(joint, bones, side, fore) {
  const hand = joint(`${side}Hand`, fore, 0, -BODY.forearm, 0)
  const fingers = joint(`${side}Fingers`, hand, 0, -0.09, 0)
  const digits = (hand.userData.digits = { fingers: [], thumb: null })
  for (let k = 0; k < 4; k++) {
    const extra = [0, 0, 0.08, 0.16][k]
    const bends = [0, 1, 2].map(n => (bones[`${side}Finger${k}${n}`] = new THREE.Group()))
    fingers.add(bends[0])
    bends[0].add(bends[1])
    bends[1].add(bends[2])
    follow(bends[0], () => fingers.rotation.x * extra)
    ;[1, 0.7].forEach((ratio, n) => follow(bends[n + 1], () => Math.max(0, fingers.rotation.x) * ratio * (1 + extra) + 0.05))
    digits.fingers.push({ at: new THREE.Vector3(), lengths: [0.05, 0.03, 0.02], radius: 0.009, bends })
  }
  const thumb = joint(`${side}Thumb`, hand, 0, -0.024, -0.008)
  const tip = (bones[`${side}ThumbTip`] = new THREE.Group())
  thumb.add(tip)
  follow(tip, () => 0.15 + Math.max(0, thumb.rotation.x) * 0.6)
  digits.thumb = { at: new THREE.Vector3(), lengths: [0.05, 0.03], radius: 0.0115, tip }
}

/** 手指的關節照模型的位置、長度放（hands = 左手的，右手左右相反） */
function fitHand(joints, side, s, hands) {
  const { fingers, thumb } = joints[`${side}Hand`].userData.digits
  const root = joints[`${side}Fingers`]
  hands.fingers.forEach(({ at, splay, lengths, radius }, k) => {
    const { bends } = Object.assign(fingers[k], { lengths, radius })
    fingers[k].at.set(at[0] * s, at[1], at[2])
    bends[0].position.copy(fingers[k].at).sub(root.position)
    bends[0].rotation.z = splay * SPLAY * s
    bends.slice(1).forEach((bend, n) => (bend.position.y = -lengths[n]))
  })
  Object.assign(thumb, { lengths: hands.thumb.lengths, radius: hands.thumb.radius })
  thumb.at.set(hands.thumb.at[0] * s, hands.thumb.at[1], hands.thumb.at[2])
  joints[`${side}Thumb`].position.copy(thumb.at)
  thumb.tip.position.y = -thumb.lengths[0]
}

/** 關節自己跟著別的關節彎：每次算位置（updateMatrix）之前先設好 rotation.x；握著東西時（gripWeight > 0）改用 grip 的角度 */
function follow(object, angle) {
  object.grip = 0
  object.gripWeight = 0
  object.updateMatrix = function () {
    this.rotation.x = THREE.MathUtils.lerp(angle(), this.grip, this.gripWeight)
    THREE.Object3D.prototype.updateMatrix.call(this)
  }
}

let cache = null
/** 程式畫的貼圖（256 × 256，左右上下無接縫）：粗布、皮革、繩子、皮膚、鬍子；每張是顏色 + 由高度算出的法線 */
function textures() {
  if (cache) return cache
  const SIZE = 256
  const noise = valueNoise(SIZE)
  const make = (height, color) => {
    const colorData = new Uint8ClampedArray(SIZE * SIZE * 4)
    const normalData = new Uint8ClampedArray(SIZE * SIZE * 4)
    const h = new Float32Array(SIZE * SIZE)
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) h[y * SIZE + x] = height(x, y)
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const k = y * SIZE + x
        const at = (dx, dy) => h[((y + dy + SIZE) % SIZE) * SIZE + ((x + dx + SIZE) % SIZE)]
        const nx = (at(-1, 0) - at(1, 0)) * 2
        const ny = (at(0, 1) - at(0, -1)) * 2
        const len = Math.hypot(nx, ny, 1)
        normalData.set([(nx / len) * 127 + 128, (ny / len) * 127 + 128, (1 / len) * 127 + 128, 255], k * 4)
        const c = color(x, y, h[k])
        colorData.set([c, c, c, 255], k * 4)
      }
    }
    const toTexture = (data, srgb) => {
      const texture = new THREE.DataTexture(data, SIZE, SIZE)
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.magFilter = THREE.LinearFilter
      texture.minFilter = THREE.LinearMipmapLinearFilter
      texture.generateMipmaps = true
      if (srgb) texture.colorSpace = THREE.SRGBColorSpace
      texture.needsUpdate = true
      return texture
    }
    return { map: toTexture(colorData, true), normal: toTexture(normalData, false) }
  }
  // 粗布：經緯線交錯（8 px 一格）+ 線的粗細不均 + 大片的髒污
  const weave = (x, y) => {
    const warp = Math.sin((x / 4) * Math.PI) ** 2 * (Math.floor(y / 4) % 2 ? 1 : 0.4)
    const weft = Math.sin((y / 4) * Math.PI) ** 2 * (Math.floor(x / 4) % 2 ? 0.4 : 1)
    return Math.max(warp, weft) * 0.8 + noise(x, y, 64, 8) * 0.25
  }
  cache = {
    cloth: make(weave, (x, y, h) => 175 + h * 45 + (noise(x, y, 4) - 0.5) * 70 + (noise(x, y, 24) - 0.5) * 20),
    // 皮革：細碎的皺紋 + 深淺
    leather: make((x, y) => noise(x, y, 48) * 0.35 + Math.abs(noise(x, y, 12) - 0.5) * 0.9, (x, y, h) => 165 + (noise(x, y, 6) - 0.5) * 80 + h * 40),
    // 繩子：斜的一股一股
    rope: make((x, y) => Math.sin(((x + y * 2) / SIZE) * Math.PI * 2 * 24) ** 2 * 0.8 + noise(x, y, 64) * 0.2, (x, y, h) => 150 + h * 90),
    skin: make((x, y) => noise(x, y, 96) * 0.25 + noise(x, y, 24) * 0.2, (x, y) => 225 + (noise(x, y, 8) - 0.5) * 40),
    // 鬍子：直的毛
    hair: make((x, y) => noise(x, y, 128, 8) * 0.9, (x, y, h) => 120 + h * 130),
  }
  return cache
}

/** 平滑的雜訊（0 ~ 1）：noise(x, y, fx, fy)，x、y 是像素，fx、fy 是整張貼圖橫、直各幾格（整數 → 左右上下接得起來） */
function valueNoise(size) {
  let seed = 12345
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const GRID = 256
  const values = Array.from({ length: GRID * GRID }, random)
  const smooth = t => t * t * (3 - 2 * t)
  return (x, y, fx, fy = fx) => {
    const at = (i, j) => values[(((j % fy) + fy) % fy) * GRID + (((i % fx) + fx) % fx)]
    const gx = (x / size) * fx
    const gy = (y / size) * fy
    const ix = Math.floor(gx)
    const iy = Math.floor(gy)
    const tx = smooth(gx - ix)
    const ty = smooth(gy - iy)
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx
    const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx
    return a + (b - a) * ty
  }
}
