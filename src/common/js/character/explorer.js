import * as THREE from 'three'

/**
 * 主角：戴兜帽的探險修士（跟雕像的修士同一種感覺：兜帽、長袍、腰繩；再加上肩上的披肩、斜背包、皮靴、短鬍子；沒有披風）
 * 全部用程式做，不用模型檔；骨架是一層層的關節（Object3D），每個部位黏在關節上，動作由 avatar.js 轉關節
 * 原點在腳底、面向 +z（左手在 +x）；身高約 1.75 m
 *
 * 關節（joints）：hips、spine、chest、neck、head
 *   leftArm / rightArm（肩）→ leftFore / rightFore（手肘）→ leftHand / rightHand（手腕）→ leftFingers / leftThumb …
 *   leftLeg / rightLeg（髖）→ leftShin / rightShin（膝）→ leftFoot / rightFoot（腳踝）
 *   robe（長袍下襬，跟著腿擺）
 * 手腳都往 -y 長；關節轉 +x：手腳往後擺、脊椎往前彎
 */
export const BODY = {
  hips: 0.95, // 髖關節離地多高
  thigh: 0.44,
  shin: 0.42,
  upperArm: 0.28,
  forearm: 0.25,
}

const COLORS = {
  robe: 0x3e2f22, // 長袍：褪色的深褐（火把很近，顏色要暗一點才不會一片橘）
  cloak: 0x2a221d, // 兜帽、披肩：更深的褐灰
  inner: 0x1d1814, // 兜帽裡面
  rope: 0x6e5c40,
  leather: 0x3a2819,
  trousers: 0x2b251f,
  boots: 0x1f1812,
  skin: 0x8f5f43, // 比第一人稱的手暗一點（第三人稱離火把很近）
  beard: 0x3a2a1e,
  metal: 0x8a7a5a,
}

export function createExplorer() {
  const materials = Object.fromEntries(Object.entries(COLORS).map(([key, color]) => [key, new THREE.MeshStandardMaterial({ color, roughness: key === 'metal' ? 0.45 : 0.9, metalness: key === 'metal' ? 0.6 : 0 })]))
  materials.inner.side = THREE.DoubleSide
  materials.cloak.side = THREE.DoubleSide
  materials.robe.side = THREE.DoubleSide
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
  /** 往下長的一節（關節在頂端）：上下兩個半徑 */
  const limb = (parent, length, r0, r1, material) => mesh(parent, new THREE.CylinderGeometry(r0, r1, length, 12).translate(0, -length / 2, 0), material)
  const ball = (parent, r, material, x = 0, y = 0, z = 0) => mesh(parent, new THREE.SphereGeometry(r, 14, 10).translate(x, y, z), material)
  const lathe = (points, segments = 20) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments)

  const root = new THREE.Group()
  const hips = joint('hips', root, 0, BODY.hips, 0)
  const spine = joint('spine', hips, 0, 0.08, 0)
  const chest = joint('chest', spine, 0, 0.24, 0)
  const neck = joint('neck', chest, 0, 0.21, 0)
  const head = joint('head', neck, 0, 0.07, 0)

  // 身體：長袍的上半身（胸 → 腰，前後扁一點）、腰繩、斜背帶
  mesh(spine, lathe([[0.0, -0.12], [0.17, -0.12], [0.185, 0.02], [0.2, 0.2], [0.205, 0.32], [0.17, 0.42], [0.08, 0.46], [0, 0.47]]).scale(1, 1, 0.72), 'robe')
  mesh(hips, lathe([[0, -0.08], [0.18, -0.08], [0.19, 0.06], [0.0, 0.06]]).scale(1, 1, 0.74), 'robe')
  mesh(hips, new THREE.TorusGeometry(0.192, 0.014, 6, 28).rotateX(Math.PI / 2).scale(1, 1, 0.76).translate(0, 0.03, 0), 'rope')
  ;[0.03, 0.06].forEach((x, k) => mesh(hips, new THREE.CylinderGeometry(0.01, 0.012, 0.32 - k * 0.06, 6).translate(x - 0.02, -0.13 + k * 0.03, 0.15), 'rope')) // 腰繩垂下來的兩條
  mesh(chest, new THREE.TorusGeometry(0.2, 0.016, 5, 30).rotateX(Math.PI / 2).scale(1, 1, 0.66).rotateZ(-0.62).translate(0.02, 0.0, 0), 'leather') // 斜背帶：右肩 → 左腰
  const bag = new THREE.Group()
  bag.position.set(0.21, -0.1, 0.02)
  bag.rotation.set(0, 0.25, 0.08)
  hips.add(bag)
  mesh(bag, new THREE.BoxGeometry(0.08, 0.2, 0.24).translate(0, -0.06, 0), 'leather') // 包包
  mesh(bag, new THREE.BoxGeometry(0.085, 0.08, 0.245).translate(0.003, 0.005, 0), 'leather').rotation.z = -0.05 // 蓋子
  mesh(bag, new THREE.BoxGeometry(0.01, 0.025, 0.03).translate(0.045, -0.03, 0), 'metal') // 扣環

  // 長袍下襬：腰 → 小腿，前後兩片分開（跨步時前片跟著前腳、後片跟著後腳）
  const robe = joint('robe', hips, 0, -0.04, 0)
  ;[1, -1].forEach(side => {
    const panel = joint(side > 0 ? 'robeFront' : 'robeBack', robe, 0, 0, 0)
    mesh(panel, new THREE.CylinderGeometry(0.195, 0.3, 0.58, 16, 4, true, side > 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI).scale(1, 1, 0.82).translate(0, -0.29, 0), 'robe')
  })

  mesh(chest, lathe([[0.1, 0.28], [0.2, 0.2], [0.25, 0.1], [0.245, 0.06], [0.12, 0.18], [0.09, 0.27]], 18).scale(1, 1, 0.8), 'cloak') // 肩上的披肩

  // 頭：臉、鼻子、眼睛、短鬍子；兜帽（前面開口，裡面很暗）
  mesh(head, new THREE.SphereGeometry(0.1, 18, 14).scale(0.88, 1.08, 0.95).translate(0, 0.1, 0.01), 'skin')
  mesh(head, new THREE.ConeGeometry(0.018, 0.045, 6).rotateX(Math.PI / 2 + 0.3).translate(0, 0.095, 0.105), 'skin')
  ;[-1, 1].forEach(s => ball(head, 0.011, 'inner', s * 0.035, 0.125, 0.085))
  mesh(head, new THREE.SphereGeometry(0.085, 14, 10, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45).scale(0.95, 1.1, 0.9).translate(0, 0.085, 0.03), 'beard') // 鬍子：下巴、臉頰
  // 兜帽：開口在前面（phi = π/2 是 +z），留 0.7π 寬給臉
  const hood = new THREE.SphereGeometry(0.145, 20, 14, Math.PI * 0.85, Math.PI * 1.3, 0, Math.PI * 0.72).scale(1, 1.12, 1.05)
  mesh(head, hood.translate(0, 0.11, -0.01), 'cloak')
  mesh(head, new THREE.SphereGeometry(0.137, 20, 14, Math.PI * 0.85, Math.PI * 1.3, 0, Math.PI * 0.72).scale(1, 1.12, 1.05).translate(0, 0.11, -0.01), 'inner') // 兜帽內襯（暗）
  mesh(head, new THREE.TorusGeometry(0.118, 0.02, 6, 20, Math.PI * 1.15).rotateZ(-Math.PI * 0.075).scale(1, 1.3, 1).translate(0, 0.09, 0.075), 'cloak') // 兜帽的帽緣
  mesh(neck, new THREE.CylinderGeometry(0.05, 0.055, 0.1, 10).translate(0, 0.03, 0), 'skin')

  // 手：寬袖子、手、手指（四指一起彎）、拇指
  ;[['left', 1], ['right', -1]].forEach(([side, s]) => {
    const arm = joint(`${side}Arm`, chest, s * 0.2, 0.15, -0.01)
    ball(arm, 0.065, 'robe')
    limb(arm, BODY.upperArm, 0.058, 0.055, 'robe')
    const fore = joint(`${side}Fore`, arm, 0, -BODY.upperArm, 0)
    ball(fore, 0.052, 'robe')
    limb(fore, BODY.forearm - 0.02, 0.052, 0.072, 'robe') // 袖口變寬
    mesh(fore, new THREE.CylinderGeometry(0.068, 0.068, 0.02, 12, 1, true).translate(0, -BODY.forearm + 0.02, 0), 'inner')
    const hand = joint(`${side}Hand`, fore, 0, -BODY.forearm, 0)
    mesh(hand, new THREE.BoxGeometry(0.03, 0.085, 0.075).translate(0, -0.04, 0), 'skin')
    const fingers = joint(`${side}Fingers`, hand, 0, -0.08, 0)
    for (let k = 0; k < 4; k++) mesh(fingers, new THREE.CapsuleGeometry(0.009, 0.05, 2, 6).translate(0, -0.032, -0.028 + k * 0.019), 'skin')
    const thumb = joint(`${side}Thumb`, hand, s * 0.012, -0.025, 0.035)
    mesh(thumb, new THREE.CapsuleGeometry(0.01, 0.04, 2, 6).translate(0, -0.028, 0), 'skin')
    thumb.rotation.x = -0.5
  })

  // 腳：褲子、皮靴（靴子上緣反折一圈）
  ;[['left', 1], ['right', -1]].forEach(([side, s]) => {
    const leg = joint(`${side}Leg`, hips, s * 0.1, -0.04, 0)
    limb(leg, BODY.thigh, 0.075, 0.058, 'trousers')
    const shin = joint(`${side}Shin`, leg, 0, -BODY.thigh, 0)
    ball(shin, 0.058, 'trousers')
    limb(shin, BODY.shin * 0.45, 0.055, 0.05, 'trousers')
    mesh(shin, new THREE.CylinderGeometry(0.058, 0.05, BODY.shin * 0.58, 12).translate(0, -BODY.shin * 0.71, 0), 'boots')
    mesh(shin, new THREE.TorusGeometry(0.058, 0.012, 6, 14).rotateX(Math.PI / 2).translate(0, -BODY.shin * 0.43, 0), 'leather')
    const foot = joint(`${side}Foot`, shin, 0, -BODY.shin, 0)
    mesh(foot, new THREE.BoxGeometry(0.095, 0.075, 0.23).translate(0, -0.0125, 0.05), 'boots')
    mesh(foot, new THREE.SphereGeometry(0.048, 10, 8).scale(1, 0.8, 1).translate(0, -0.012, 0.15), 'boots')
  })

  root.traverse(obj => {
    if (obj.isMesh) obj.frustumCulled = false
  })
  return { root, joints, materials }
}
