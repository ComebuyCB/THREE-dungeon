import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

/**
 * 主角：戴兜帽的探險修士（跟雕像的修士同一種感覺：兜帽、長袍、腰繩；再加上肩上的披肩、斜背包、皮靴、短鬍子；沒有披風）
 * 全部用程式做，不用模型檔；骨架是一層層的關節（Object3D），每個部位黏在關節上，動作由 avatar.js 轉關節
 * 原點在腳底、面向 +z（左手在 +x）；身高約 1.75 m
 *
 * 形狀：大多是「一圈一圈接起來」的管子（loft：每圈各自的寬、厚、前後位置），布料加上皺褶、下襬不齊
 * 材質：程式畫的粗布、皮革、皮膚貼圖（顏色 + 法線），火把照起來才有布紋
 *
 * 關節（joints）：hips、spine、chest、neck、head
 *   leftArm / rightArm（肩）→ leftFore / rightFore（手肘）→ leftHand / rightHand（手腕）→ leftFingers / leftThumb …（手掌寬 x、掌心 -z，見下面「手」）
 *   leftLeg / rightLeg（髖）→ leftShin / rightShin（膝）→ leftFoot / rightFoot（腳踝）
 *   leftSleeve / rightSleeve（前臂的袖子，可以單獨縮放）
 *   robe（長袍下襬，跟著腿擺）
 * 手腳都往 -y 長；關節轉 +x：手腳往後擺、脊椎往前彎
 * 手指：avatar.js 只轉 xFingers（指根）與 xThumb；每根手指的第二、三節自己跟著彎（見 follow）
 */
export const BODY = {
  hips: 0.95, // 髖關節離地多高
  thigh: 0.44,
  shin: 0.42,
  upperArm: 0.28,
  forearm: 0.25,
}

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
  skin: 0x9a6648, // 比第一人稱的手暗一點（第三人稱離火把很近）
  lip: 0x7a4535,
  nail: 0xb58a72,
  beard: 0x3a2a1e,
  eye: 0x1a120c,
  eyeWhite: 0x8c7c6c,
  metal: 0x8a7a5a,
}

export function createExplorer() {
  const tex = textures()
  const materials = Object.fromEntries(Object.entries(COLORS).map(([key, color]) => [key, new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 })]))
  const cloth = (material, maps, repeat, normal = 1) => {
    material.map = repeated(maps.map, repeat)
    material.normalMap = repeated(maps.normal, repeat)
    material.normalScale.setScalar(normal)
  }
  cloth(materials.robe, tex.cloth, 3)
  cloth(materials.cloak, tex.cloth, 3.5)
  cloth(materials.trim, tex.cloth, 2, 0.6)
  cloth(materials.trousers, tex.cloth, 2.5, 0.7)
  cloth(materials.leather, tex.leather, 1.5)
  cloth(materials.strap, tex.leather, 2)
  cloth(materials.boots, tex.leather, 1, 1.2)
  cloth(materials.rope, tex.rope, 1, 1.5)
  cloth(materials.skin, tex.skin, 2, 0.25)
  cloth(materials.beard, tex.hair, 2, 1.5)
  Object.assign(materials.skin, { roughness: 0.6 })
  Object.assign(materials.lip, { roughness: 0.5 })
  Object.assign(materials.nail, { roughness: 0.4 })
  Object.assign(materials.leather, { roughness: 0.7 })
  Object.assign(materials.boots, { roughness: 0.65 })
  Object.assign(materials.eye, { roughness: 0.35 })
  Object.assign(materials.eyeWhite, { roughness: 0.35 })
  Object.assign(materials.metal, { roughness: 0.45, metalness: 0.6 })
  ;['inner', 'cloak', 'robe'].forEach(key => (materials[key].side = THREE.DoubleSide))

  const joints = {}
  const joint = (name, parent, x, y, z) => {
    const j = new THREE.Group()
    j.name = name
    j.position.set(x, y, z)
    parent.add(j)
    joints[name] = j
    return j
  }
  const mesh = (parent, geometry, material) => {
    const m = new THREE.Mesh(geometry, materials[material])
    parent.add(m)
    return m
  }
  const ball = (parent, r, material, x = 0, y = 0, z = 0) => mesh(parent, new THREE.SphereGeometry(r, 16, 12).translate(x, y, z), material)

  const root = new THREE.Group()
  const hips = joint('hips', root, 0, BODY.hips, 0)
  const spine = joint('spine', hips, 0, 0.08, 0)
  const chest = joint('chest', spine, 0, 0.24, 0)
  const neck = joint('neck', chest, 0, 0.21, 0)
  const head = joint('head', neck, 0, 0.07, 0)

  // ── 身體：長袍的上半身（腰 → 肩），腰帶下面的布收成皺褶
  mesh(spine, loft([
    { y: -0.13, rx: 0.172, rz: 0.13 },
    { y: -0.04, rx: 0.162, rz: 0.122 },
    { y: 0.06, rx: 0.168, rz: 0.126 },
    { y: 0.16, rx: 0.182, rz: 0.136, z: 0.006 },
    { y: 0.26, rx: 0.195, rz: 0.142, z: 0.01 },
    { y: 0.34, rx: 0.2, rz: 0.138, z: 0.006 },
    { y: 0.4, rx: 0.19, rz: 0.12 },
    { y: 0.445, rx: 0.14, rz: 0.095 },
    { y: 0.47, rx: 0.07, rz: 0.06 },
    { y: 0.475, rx: 0, rz: 0 },
  ], { segments: 32, warp: folds(0.008, 9, 1, t => (1 - t) ** 2) }), 'robe')
  // 前襟：長袍左右交疊的那一道（從右肩斜到左腰）
  mesh(spine, tube([[-0.07, 0.43, 0.095], [-0.02, 0.33, 0.145], [0.04, 0.2, 0.14], [0.07, 0.06, 0.128], [0.08, -0.05, 0.125]], 0.007, 'flat'), 'cloak')
  mesh(hips, loft([
    { y: -0.1, rx: 0.188, rz: 0.142 },
    { y: 0.07, rx: 0.176, rz: 0.134 },
  ], { segments: 32 }), 'robe')

  // 腰繩：兩股絞在一起，左前方打結，垂下兩條繩尾（末端打個小結）
  const belt = new THREE.Group()
  belt.position.y = 0.03
  hips.add(belt)
  for (let strand = 0; strand < 2; strand++) {
    const points = []
    for (let k = 0; k <= 160; k++) {
      const a = (k / 160) * Math.PI * 2
      const twist = a * 18 + strand * Math.PI
      const r = 0.008
      points.push(new THREE.Vector3(Math.sin(a) * (0.192 + Math.cos(twist) * r), Math.sin(twist) * r, Math.cos(a) * (0.146 + Math.cos(twist) * r)))
    }
    mesh(belt, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 320, 0.0075, 6, true), 'rope')
  }
  const knotAt = new THREE.Vector3(Math.sin(0.45) * 0.198, 0, Math.cos(0.45) * 0.152)
  mesh(belt, new THREE.IcosahedronGeometry(0.022, 1).scale(1.2, 0.9, 0.8).translate(knotAt.x, knotAt.y, knotAt.z + 0.004), 'rope')
  ;[[0.012, 0.3, 0.02], [-0.014, 0.24, -0.015]].forEach(([dx, length, sway]) => {
    const start = knotAt.clone().add(new THREE.Vector3(dx, -0.01, 0.006))
    const points = [start, start.clone().add(new THREE.Vector3(sway * 0.3, -length * 0.35, 0.02)), start.clone().add(new THREE.Vector3(sway, -length * 0.7, 0.03)), start.clone().add(new THREE.Vector3(sway * 1.2, -length, 0.028))]
    mesh(belt, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 16, 0.008, 6), 'rope')
    const end = points[3]
    mesh(belt, new THREE.IcosahedronGeometry(0.013, 1).scale(1, 1.3, 1).translate(end.x, end.y, end.z), 'rope')
  })

  // 斜背帶：右肩 → 左腰的扁皮帶，背包掛在左腰
  const strap = []
  for (let k = 0; k <= 40; k++) {
    const a = (k / 40) * Math.PI * 2
    strap.push(new THREE.Vector3(Math.sin(a) * 0.215, Math.cos(a) * 0.0, Math.cos(a) * 0.15).applyAxisAngle(new THREE.Vector3(0, 0, 1), -0.62).add(new THREE.Vector3(0.02, 0, 0)))
  }
  mesh(chest, tube(strap, 0.02, 'band', true), 'strap')
  const bag = new THREE.Group()
  bag.position.set(0.215, -0.11, 0.02)
  bag.rotation.set(0, 0.25, 0.08)
  hips.add(bag)
  mesh(bag, new RoundedBoxGeometry(0.075, 0.19, 0.23, 3, 0.025).translate(0, -0.06, 0), 'leather') // 包包
  mesh(bag, new RoundedBoxGeometry(0.08, 0.1, 0.235, 3, 0.012).translate(0.004, 0.0, 0), 'leather').rotation.z = -0.04 // 蓋子
  mesh(bag, new THREE.BoxGeometry(0.008, 0.03, 0.035).translate(0.046, -0.045, 0), 'metal') // 扣環
  mesh(bag, new THREE.BoxGeometry(0.004, 0.06, 0.014).translate(0.044, -0.02, 0), 'strap')

  // ── 長袍下襬：腰 → 小腿，前後兩片（跨步時前片跟著前腳、後片跟著後腳）；越往下皺褶越深，下襬不齊、前面短一點（走路看得到鞋尖）
  const robe = joint('robe', hips, 0, -0.04, 0)
  ;[1, -1].forEach(side => {
    const panel = joint(side > 0 ? 'robeFront' : 'robeBack', robe, 0, 0, 0)
    const hem = side > 0 ? 0.04 : 0
    mesh(panel, loft([
      { y: -0.57, rx: 0.285, rz: 0.215, dy: th => hem * Math.max(0, Math.cos(th)) ** 2 + 0.012 * Math.sin(th * 5 + 1) + 0.006 * Math.sin(th * 13) },
      { y: -0.45, rx: 0.268, rz: 0.2 },
      { y: -0.3, rx: 0.24, rz: 0.18 },
      { y: -0.15, rx: 0.212, rz: 0.16 },
      { y: 0, rx: 0.19, rz: 0.144 },
    ], { segments: 30, arc: side > 0 ? [-Math.PI / 2 - 0.1, Math.PI / 2 + 0.1] : [Math.PI / 2 - 0.1, Math.PI * 1.5 + 0.1], warp: folds(0.022, 7, side > 0 ? 0 : 2, t => (1 - t) ** 1.3) }), 'robe')
  })

  // ── 披肩：蓋住肩膀，前面垂成尖角；領口圍著脖子
  const cape = [
    { y: -0.03, rx: 0.3, rz: 0.2, dy: th => -0.09 * Math.max(0, Math.cos(th)) ** 6 - 0.04 * Math.max(0, -Math.cos(th)) ** 4 + 0.008 * Math.sin(th * 7) },
    { y: 0.04, rx: 0.292, rz: 0.192 },
    { y: 0.12, rx: 0.272, rz: 0.18 },
    { y: 0.19, rx: 0.262, rz: 0.165 },
    { y: 0.235, rx: 0.205, rz: 0.135, z: 0.004 },
    { y: 0.27, rx: 0.135, rz: 0.11, z: 0.006 },
    { y: 0.29, rx: 0.105, rz: 0.098, z: 0.008, dy: th => -0.03 * Math.max(0, Math.cos(th)) ** 2 },
    { y: 0.315, rx: 0.1, rz: 0.092, z: 0.006, dy: th => -0.03 * Math.max(0, Math.cos(th)) ** 2 },
  ]
  const capeWarp = folds(0.012, 8, 0.5, t => (1 - t) ** 1.5)
  mesh(chest, loft(cape, { segments: 36, warp: capeWarp }), 'cloak')
  // 披肩下緣的布邊：沿著最下面那一圈
  const hem = Array.from({ length: 48 }, (_, k) => {
    const th = (k / 48) * Math.PI * 2
    const p = hoodPoint(cape[0], th, 0, capeWarp)
    p.y += cape[0].dy(th)
    return p
  })
  mesh(chest, tube(hem, 0.012, 'round', true), 'trim')

  // ── 頭：頭形、下巴、眉骨、鼻子、眼睛、嘴、鬍子（頭頂到 1.75 m）；兜帽（前面開口，裡面很暗）
  mesh(neck, loft([
    { y: -0.04, rx: 0.052, rz: 0.055 },
    { y: 0.08, rx: 0.048, rz: 0.05, z: 0.01 },
  ], { segments: 14 }), 'skin')
  // 頭形：眉骨往前、眼窩往內、顴骨（warp 在臉上推）
  const bump = (th, y, th0, y0, wth, wy) => Math.exp(-(((th - th0) / wth) ** 2) - ((y - y0) / wy) ** 2)
  mesh(head, loft([
    { y: 0.0, rx: 0, rz: 0, z: 0.045 },
    { y: 0.008, rx: 0.028, rz: 0.028, z: 0.05 }, // 下巴
    { y: 0.035, rx: 0.058, rz: 0.06, z: 0.03 },
    { y: 0.07, rx: 0.074, rz: 0.085, z: 0.012 }, // 顎
    { y: 0.105, rx: 0.082, rz: 0.096, z: 0.006 }, // 顴骨
    { y: 0.13, rx: 0.084, rz: 0.097, z: 0.002 },
    { y: 0.15, rx: 0.086, rz: 0.1 },
    { y: 0.19, rx: 0.08, rz: 0.094, z: -0.006 },
    { y: 0.22, rx: 0.06, rz: 0.072, z: -0.01 },
    { y: 0.238, rx: 0.03, rz: 0.035, z: -0.012 },
    { y: 0.243, rx: 0, rz: 0, z: -0.012 },
  ], { segments: 32, warp: (v, angle) => {
    const th = angle > Math.PI ? angle - Math.PI * 2 : angle // -π ~ π：左右兩邊才會一樣，正面的接縫也才接得起來
    const y = v.y
    const push = 0.008 * (bump(th, y, 0, 0.148, 0.5, 0.01)) - 0.01 * (bump(th, y, 0.36, 0.128, 0.16, 0.012) + bump(th, y, -0.36, 0.128, 0.16, 0.012)) + 0.005 * (bump(th, y, 0.75, 0.105, 0.25, 0.015) + bump(th, y, -0.75, 0.105, 0.25, 0.015))
    v.x += Math.sin(th) * push
    v.z += Math.cos(th) * push
  } }), 'skin')
  mesh(head, loft([ // 鼻子：鼻樑 → 鼻頭 → 鼻翼（往 +z 凸）
    { y: 0.083, rx: 0.0, rz: 0.0, z: 0.1 },
    { y: 0.088, rx: 0.019, rz: 0.012, z: 0.1 },
    { y: 0.1, rx: 0.015, rz: 0.015, z: 0.104 },
    { y: 0.118, rx: 0.009, rz: 0.01, z: 0.1 },
    { y: 0.14, rx: 0.007, rz: 0.006, z: 0.096 },
  ], { segments: 12 }), 'skin')
  ;[-1, 1].forEach(s => {
    ball(head, 0.0115, 'eyeWhite', s * 0.034, 0.128, 0.078) // 眼睛
    ball(head, 0.0058, 'eye', s * 0.034, 0.128, 0.086)
    mesh(head, new THREE.SphereGeometry(0.0135, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(1.05, 0.5, 0.75).rotateX(-0.3).translate(s * 0.034, 0.132, 0.081), 'skin') // 上眼皮
  })
  mesh(head, new THREE.CapsuleGeometry(0.005, 0.022, 2, 6).rotateZ(Math.PI / 2).translate(0, 0.06, 0.094), 'lip')
  // 鬍子：下巴、兩頰到鬢角一圈（嘴巴上面低、兩側高），表面毛毛的；八字鬍
  mesh(head, loft([
    { y: -0.016, rx: 0, rz: 0, z: 0.058 },
    { y: -0.01, rx: 0.026, rz: 0.026, z: 0.058 },
    { y: 0.018, rx: 0.06, rz: 0.064, z: 0.036 },
    { y: 0.05, rx: 0.074, rz: 0.084, z: 0.016 },
    { y: 0.07, rx: 0.075, rz: 0.086, z: 0.012, dy: th => 0.045 * Math.min(1, Math.abs(th) / 1.3) ** 1.5 },
  ], { segments: 28, arc: [-Math.PI * 0.68, Math.PI * 0.68], warp: (v, th, t) => {
    const fuzz = (0.0025 * Math.sin(th * 23 + t * 9) + 0.002 * Math.sin(th * 41 - t * 17) + 0.004) * Math.min(1, (1 - t) * 3)
    v.x += Math.sin(th) * fuzz
    v.z += Math.cos(th) * fuzz
  } }), 'beard')
  ;[-1, 1].forEach(s => mesh(head, new THREE.CapsuleGeometry(0.007, 0.03, 2, 6).scale(1, 1, 0.6).rotateZ(Math.PI / 2 + s * 0.6).translate(s * 0.019, 0.068, 0.096), 'beard'))

  // 眉毛：貼著眉骨、微微拱起，兩端收圓
  const taper = t => Math.max(0, Math.min(1, t * 8, (1 - t) * 3)) ** 0.5
  ;[-1, 1].forEach(s => mesh(head, tube([[s * 0.0155, 0.1445, 0.102], [s * 0.026, 0.1475, 0.0985], [s * 0.038, 0.149, 0.0925], [s * 0.051, 0.1455, 0.0815]], 0.0045, 'round', false, taper), 'beard'))

  // 兜帽：開口在前面（θ = 0 是 +z），下面寬、往上收成拱形；帽尖稍微往後；開口附近往前拉，臉陷在帽子裡
  const gap = half => [half, Math.PI * 2 - half]
  const hoodRings = [
    { y: -0.17, rx: 0.205, rz: 0.19, z: -0.055, arc: gap(Math.PI * 0.42), dy: th => -0.09 * Math.max(0, -Math.cos(th)) ** 3 }, // 攤在肩上，背後垂成尖角
    { y: -0.09, rx: 0.16, rz: 0.158, z: -0.035, arc: gap(Math.PI * 0.38) },
    { y: 0.0, rx: 0.134, rz: 0.14, z: -0.02, arc: gap(Math.PI * 0.35) },
    { y: 0.08, rx: 0.122, rz: 0.134, z: -0.016, arc: gap(Math.PI * 0.33) },
    { y: 0.15, rx: 0.118, rz: 0.13, z: -0.018, arc: gap(Math.PI * 0.22) },
    { y: 0.21, rx: 0.108, rz: 0.12, z: -0.028, arc: gap(Math.PI * 0.07) },
    { y: 0.248, rx: 0.08, rz: 0.094, z: -0.042, arc: gap(0.03) },
    { y: 0.27, rx: 0.042, rz: 0.056, z: -0.064, arc: gap(0.02) },
    { y: 0.276, rx: 0, rz: 0, z: -0.095 },
  ]
  const hoodWarp = (v, th, t) => {
    const front = THREE.MathUtils.smoothstep(Math.cos(th), -0.2, 0.5) // 越靠近開口越往前
    v.z += front * 0.022 * (1 - t * 0.4)
    v.y -= Math.max(0, -Math.cos(th)) * (1 - t) ** 3 * 0.03 // 後面垂下來
  }
  const hoodArc = [0, Math.PI * 2]
  mesh(head, loft(hoodRings, { segments: 36, arc: hoodArc, warp: hoodWarp }), 'cloak')
  mesh(head, loft(hoodRings.map(r => ({ ...r, rx: r.rx * 0.94, rz: r.rz * 0.94, y: r.y * 0.97 })), { segments: 36, arc: hoodArc, warp: hoodWarp }), 'inner') // 兜帽內襯（暗）
  const rim = []
  const last = hoodRings.length - 2 // 帽尖那一圈不算
  for (let i = 0; i <= last; i++) rim.push(hoodPoint(hoodRings[i], hoodRings[i].arc[0], i / (hoodRings.length - 1), hoodWarp))
  for (let i = last; i >= 0; i--) rim.push(hoodPoint(hoodRings[i], hoodRings[i].arc[1], i / (hoodRings.length - 1), hoodWarp))
  mesh(head, tube(rim.map(p => [p.x, p.y, p.z]), 0.011), 'trim') // 帽緣（布反折的厚度）

  // ── 手臂：袖子（上臂合身、前臂越往袖口越寬）、手腕、手
  ;[['left', 1], ['right', -1]].forEach(([side, s]) => {
    const arm = joint(`${side}Arm`, chest, s * 0.2, 0.15, -0.01)
    ball(arm, 0.068, 'robe')
    mesh(arm, loft([
      { y: -BODY.upperArm - 0.01, rx: 0.056, rz: 0.058 },
      { y: -0.14, rx: 0.06, rz: 0.062 },
      { y: 0, rx: 0.066, rz: 0.066 },
    ], { segments: 16, warp: folds(0.004, 5, s) }), 'robe')
    const fore = joint(`${side}Fore`, arm, 0, -BODY.upperArm, 0)
    ball(fore, 0.056, 'robe')
    // 袖口停在手腕上面一點、不要太寬：第一人稱是沿著手臂往前看，袖口太寬太長會把手整個擋住
    const sleeve = [
      { y: -BODY.forearm + 0.04, rx: 0.066, rz: 0.07, dy: th => 0.007 * Math.sin(th * 3 + s) + 0.004 * Math.sin(th * 7) },
      { y: -0.17, rx: 0.062, rz: 0.066 },
      { y: -0.09, rx: 0.058, rz: 0.06 },
      { y: 0.02, rx: 0.055, rz: 0.057 },
    ]
    const cuff = joint(`${side}Sleeve`, fore, 0, 0, 0) // 前臂的袖子（第一人稱收窄、捲短一點，見 avatar.js）
    mesh(cuff, loft(sleeve, { segments: 18, warp: folds(0.007, 5, s * 2, t => 1 - t) }), 'robe')
    mesh(cuff, loft(sleeve.slice(0, 3).map(r => ({ ...r, rx: r.rx - 0.004, rz: r.rz - 0.004 })), { segments: 18, warp: folds(0.007, 5, s * 2, t => 1 - t * 0.5) }), 'inner')
    mesh(fore, loft([
      { y: -BODY.forearm - 0.004, rx: 0.026, rz: 0.0135 },
      { y: -BODY.forearm + 0.03, rx: 0.028, rz: 0.019 },
      { y: -BODY.forearm + 0.09, rx: 0.032, rz: 0.026 },
      { y: -BODY.forearm + 0.13, rx: 0.036, rz: 0.03 },
    ], { segments: 12 }), 'skin') // 手腕（袖口裡面）
    buildHand(joint, mesh, joints, side, s, fore)
  })

  // ── 腳：褲子、皮靴（靴筒上緣反折一圈、靴底）
  ;[['left', 1], ['right', -1]].forEach(([side, s]) => {
    const leg = joint(`${side}Leg`, hips, s * 0.1, -0.04, 0)
    mesh(leg, loft([
      { y: -BODY.thigh - 0.01, rx: 0.056, rz: 0.058 },
      { y: -0.3, rx: 0.064, rz: 0.066, z: 0.004 },
      { y: -0.12, rx: 0.074, rz: 0.08, z: 0.006 },
      { y: 0.02, rx: 0.082, rz: 0.086 },
    ], { segments: 16, warp: folds(0.003, 4, s) }), 'trousers')
    const shin = joint(`${side}Shin`, leg, 0, -BODY.thigh, 0)
    ball(shin, 0.058, 'trousers', 0, 0, 0.004)
    mesh(shin, loft([
      { y: -0.2, rx: 0.048, rz: 0.05 },
      { y: -0.06, rx: 0.054, rz: 0.058, z: 0.004 },
      { y: 0.0, rx: 0.056, rz: 0.06 },
    ], { segments: 14 }), 'trousers')
    mesh(shin, loft([
      { y: -BODY.shin - 0.004, rx: 0.046, rz: 0.05 },
      { y: -0.36, rx: 0.047, rz: 0.052 },
      { y: -0.28, rx: 0.052, rz: 0.058, z: -0.004 },
      { y: -0.2, rx: 0.058, rz: 0.062, z: -0.002 },
      { y: -0.17, rx: 0.06, rz: 0.064 },
    ], { segments: 16, warp: folds(0.0025, 3, s) }), 'boots')
    mesh(shin, loft([
      { y: -0.2, rx: 0.064, rz: 0.068 },
      { y: -0.15, rx: 0.068, rz: 0.072, dy: th => 0.008 * Math.sin(th * 2 + s) },
    ], { segments: 16 }), 'leather') // 反折的靴口
    const foot = joint(`${side}Foot`, shin, 0, -BODY.shin, 0)
    // 鞋身：沿 z（腳跟 → 腳尖）一圈一圈，底部壓平
    const SOLE = -0.05
    const shoe = loft([
      { y: -0.075, rx: 0.0, rz: 0.0, z: 0.0 },
      { y: -0.07, rx: 0.03, rz: 0.035, z: 0.01 },
      { y: -0.05, rx: 0.042, rz: 0.05, z: 0.0 },
      { y: 0.0, rx: 0.046, rz: 0.055, z: -0.005 },
      { y: 0.06, rx: 0.05, rz: 0.042, z: 0.008 },
      { y: 0.12, rx: 0.052, rz: 0.033, z: 0.017 },
      { y: 0.17, rx: 0.047, rz: 0.03, z: 0.022 },
      { y: 0.205, rx: 0.034, rz: 0.026, z: 0.026 },
      { y: 0.222, rx: 0.016, rz: 0.018, z: 0.03 },
      { y: 0.226, rx: 0, rz: 0, z: 0.031 },
    ], { segments: 20 }).rotateX(Math.PI / 2)
    const p = shoe.attributes.position
    for (let k = 0; k < p.count; k++) p.setY(k, Math.max(SOLE + 0.008, p.getY(k)))
    shoe.computeVertexNormals()
    mesh(foot, shoe, 'boots')
    const outline = new THREE.Shape()
    const half = [[-0.072, 0.0], [-0.065, 0.034], [-0.03, 0.044], [0.04, 0.05], [0.12, 0.053], [0.18, 0.045], [0.215, 0.025], [0.23, 0]]
    half.forEach(([z, x], k) => (k ? outline.lineTo(x * s, z) : outline.moveTo(0, z)))
    half.slice().reverse().forEach(([z, x]) => outline.lineTo(-x * s, z))
    mesh(foot, new THREE.ExtrudeGeometry(outline, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1, curveSegments: 4 }).rotateX(Math.PI / 2).translate(0, SOLE + 0.012, 0), 'sole')
  })

  root.traverse(obj => {
    if (obj.isMesh) obj.frustumCulled = false
  })
  return { root, joints, materials }
}

/**
 * 手（關節在手腕）：手掌寬 x、往 -y 長、掌心朝 -z；四指並排在 x 上，彎 = 繞 x 轉（指尖往掌心）；拇指在食指那一側（-s × x）
 * avatar.js 轉 xFingers.rotation.x（四指的指根一起彎），第二節跟著彎一樣多、第三節 0.7 倍；無名指、小指多彎一點
 * xThumb 的 rotation.x：拇指往掌心收，第二節跟著
 * hand.userData.digits：握東西時 avatar.js 直接指定每一節的角度（grip），貼著東西的表面繞；bends = 每節的關節，沿著手指
 */
function buildHand(joint, mesh, joints, side, s, fore) {
  const hand = joint(`${side}Hand`, fore, 0, -BODY.forearm, 0)
  // 手掌：扁的橢圓斷面（手腕窄、指根寬），手背在 +z 微拱、指根那一排指節稍微凸起
  mesh(hand, loft([
    { y: -0.099, rx: 0, rz: 0, z: 0.001 },
    { y: -0.096, rx: 0.026, rz: 0.008, z: 0.001 },
    { y: -0.09, rx: 0.038, rz: 0.0125, z: 0.001 },
    { y: -0.078, rx: 0.0405, rz: 0.0145 },
    { y: -0.05, rx: 0.04, rz: 0.0155 },
    { y: -0.02, rx: 0.036, rz: 0.0155 },
    { y: 0.0, rx: 0.029, rz: 0.0135 },
    { y: 0.012, rx: 0.026, rz: 0.012 },
  ], { segments: 28, warp: (v, th) => {
    const square = 1 + 0.18 * Math.cos(th * 2) ** 2 // 斷面方一點（不是正橢圓）
    v.x *= square
    if (Math.cos(th) > 0 && v.y < -0.08 && v.y > -0.094) v.z += 0.003 * Math.cos(v.x * 160) ** 2 * Math.cos(th) // 指節
  } }).translate(s * 0.001, 0, 0), 'skin')
  mesh(hand, new THREE.SphereGeometry(0.02, 12, 8).scale(0.9, 1.4, 0.6).translate(-s * 0.02, -0.04, -0.011), 'skin') // 拇指根部的肉（掌心那面）
  const fingers = joint(`${side}Fingers`, hand, 0, -0.09, 0)
  const digits = (hand.userData.digits = { fingers: [], thumb: null })
  const LENGTHS = [[0.042, 0.026, 0.02], [0.046, 0.029, 0.022], [0.043, 0.027, 0.021], [0.034, 0.021, 0.018]]
  const RADII = [0.0094, 0.0097, 0.0091, 0.0081]
  const DROP = [0.002, -0.004, 0, 0.008] // 中指最長、小指最短
  for (let k = 0; k < 4; k++) {
    const base = new THREE.Group()
    base.position.set((k - 1.5) * 0.0195 * s, DROP[k], 0)
    base.rotation.z = (k - 1.5) * 0.035 * s // 手指稍微張開
    fingers.add(base)
    const extra = [0, 0, 0.08, 0.16][k]
    follow(base, () => fingers.rotation.x * extra)
    let parent = base
    const bends = [base]
    LENGTHS[k].forEach((length, n) => {
      const r = RADII[k] * [1, 0.93, 0.85][n]
      if (n > 0) {
        const bend = new THREE.Group()
        bend.position.y = -LENGTHS[k][n - 1]
        parent.add(bend)
        const ratio = [0, 1, 0.7][n]
        follow(bend, () => Math.max(0, fingers.rotation.x) * ratio * (1 + extra) + 0.05)
        bends.push(bend)
        parent = bend
      }
      mesh(parent, new THREE.CapsuleGeometry(r, length, 4, 12).translate(0, -length / 2, 0), 'skin')
      if (n === 2) mesh(parent, new THREE.SphereGeometry(r * 0.75, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1.4, 0.4).translate(0, -length * 0.62, r * 0.82), 'nail')
    })
    digits.fingers.push({ at: new THREE.Vector3(base.position.x, -0.09 + DROP[k], 0), lengths: LENGTHS[k], radius: RADII[k], bends })
  }
  const thumb = joint(`${side}Thumb`, hand, -s * 0.03, -0.024, -0.008)
  mesh(thumb, new THREE.CapsuleGeometry(0.0125, 0.034, 3, 8).translate(0, -0.017, 0), 'skin')
  const tip = new THREE.Group()
  tip.position.y = -0.036
  thumb.add(tip)
  follow(tip, () => 0.15 + Math.max(0, thumb.rotation.x) * 0.6)
  digits.thumb = { at: thumb.position.clone(), lengths: [0.036, 0.025], radius: 0.0125, tip }
  mesh(tip, new THREE.CapsuleGeometry(0.0108, 0.025, 3, 8).translate(0, -0.0125, 0), 'skin')
  mesh(tip, new THREE.SphereGeometry(0.008, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1.4, 0.4).translate(0, -0.018, 0.0092), 'nail')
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

/**
 * 一圈一圈接起來的管子（沿 y）：rings 每圈 { y, rx, rz, x?, z?, dy?(θ) }；θ = 0 在 +z（前面）、往 +x 轉
 * arc：只做一段角度（開口；每圈也可以有自己的 arc，開口上窄下寬）；warp(v, θ, t)：最後再推一下每個點（皺褶、毛邊），t = 0 是第一圈、1 是最後一圈
 * 半徑 0 的一圈是尖端（法線朝上或朝下）
 */
function loft(rings, { segments = 24, arc = [0, Math.PI * 2], warp = null } = {}) {
  const [a0, a1] = arc
  const isClosed = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6
  const cols = segments + 1
  const positions = []
  const uvs = []
  const lengths = [0]
  for (let i = 1; i < rings.length; i++) lengths.push(lengths[i - 1] + Math.hypot(rings[i].y - rings[i - 1].y, (rings[i].rx + rings[i].rz - rings[i - 1].rx - rings[i - 1].rz) / 2))
  const total = lengths[lengths.length - 1] || 1
  const v = new THREE.Vector3()
  rings.forEach((ring, i) => {
    const t = i / (rings.length - 1)
    for (let j = 0; j < cols; j++) {
      const u = j / segments
      const [b0, b1] = ring.arc ?? arc
      const th = b0 + (b1 - b0) * u
      v.set((ring.x ?? 0) + ring.rx * Math.sin(th), ring.y + (ring.dy ? ring.dy(th) : 0), (ring.z ?? 0) + ring.rz * Math.cos(th))
      if (warp && (ring.rx > 0 || ring.rz > 0)) warp(v, th, t)
      positions.push(v.x, v.y, v.z)
      uvs.push(u, lengths[i] / total)
    }
  })
  const up = rings[rings.length - 1].y > rings[0].y
  const index = []
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * cols + j
      const b = a + cols
      if (up) index.push(a, a + 1, b, a + 1, b + 1, b)
      else index.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  const n = geometry.attributes.normal
  rings.forEach((ring, i) => {
    if (ring.rx === 0 && ring.rz === 0) {
      const sign = (i === 0) === up ? -1 : 1 // 第一圈在下面 → 朝下
      for (let j = 0; j < cols; j++) n.setXYZ(i * cols + j, 0, sign, 0)
    } else if (isClosed) {
      const a = i * cols
      const b = a + segments
      v.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize()
      n.setXYZ(a, v.x, v.y, v.z)
      n.setXYZ(b, v.x, v.y, v.z)
    }
  })
  return geometry
}

/** 布料的直向皺褶：amp 多深、count 一圈幾道、phase 錯開；depth(t) 每一圈的深淺 */
function folds(amp, count, phase = 0, depth = () => 1) {
  return (v, th, t) => {
    const d = amp * depth(t) * (Math.sin(th * count + phase) * 0.65 + Math.sin(th * (count * 2 + 1) + phase * 1.7) * 0.35)
    v.x += Math.sin(th) * d
    v.z += Math.cos(th) * d
  }
}

function hoodPoint(ring, th, t, warp) {
  const v = new THREE.Vector3((ring.x ?? 0) + ring.rx * Math.sin(th), ring.y, (ring.z ?? 0) + ring.rz * Math.cos(th))
  if (ring.rx > 0 || ring.rz > 0) warp(v, th, t)
  return v
}

/**
 * 沿一串點的圓管；shape 'flat' = 扁一點的布邊、'band' = 扁皮帶（寬 r × 2、厚 r × 0.3）；taper(t)：沿路半徑幾倍（t = 0 ~ 1）
 */
function tube(points, r, shape = 'round', closed = false, taper = null) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => (p.isVector3 ? p : new THREE.Vector3(...p))), closed)
  const geometry = new THREE.TubeGeometry(curve, Math.max(16, points.length * 6), r, shape === 'round' ? 8 : 6, closed)
  if (taper) {
    const { tubularSegments: rings, radialSegments: sides } = geometry.parameters
    const at = geometry.attributes.position
    const center = new THREE.Vector3()
    const v = new THREE.Vector3()
    for (let i = 0; i <= rings; i++) {
      curve.getPointAt(i / rings, center)
      for (let k = i * (sides + 1); k < (i + 1) * (sides + 1); k++) {
        v.fromBufferAttribute(at, k).sub(center).multiplyScalar(taper(i / rings)).add(center)
        at.setXYZ(k, v.x, v.y, v.z)
      }
    }
  }
  if (shape === 'round') return geometry
  // 往曲線的法線方向壓扁：每個截面的點往中心線拉
  const flat = shape === 'band' ? 0.25 : 0.5
  const p = geometry.attributes.position
  const tubular = geometry.parameters.tubularSegments
  const radial = geometry.parameters.radialSegments
  const frames = curve.computeFrenetFrames(tubular, closed)
  const center = new THREE.Vector3()
  const v = new THREE.Vector3()
  for (let i = 0; i <= tubular; i++) {
    curve.getPointAt(i / tubular, center)
    const binormal = frames.binormals[i % frames.binormals.length]
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j
      v.fromBufferAttribute(p, k).sub(center)
      const along = v.dot(binormal)
      v.addScaledVector(binormal, along * (flat - 1))
      p.setXYZ(k, center.x + v.x, center.y + v.y, center.z + v.z)
    }
  }
  geometry.computeVertexNormals()
  return geometry
}

/** 同一張貼圖重複 n 倍（共用同一份圖） */
function repeated(texture, n) {
  const copy = texture.clone()
  copy.wrapS = copy.wrapT = THREE.RepeatWrapping
  copy.repeat.set(n, n)
  copy.needsUpdate = true
  return copy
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
