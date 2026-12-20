import * as THREE from 'three'
import { boxUV } from './geometry.js'
import { paint, bone, boneGrime } from './parts.js'

/**
 * 人形骷髏：背靠著牆坐在地上，有幾種姿勢（POSES）：癱坐、抱膝低頭、雙腿伸直仰頭、往一邊倒
 * 原點在地板上、背靠的位置，+z = 面向的方向；站起來約 2.1 m
 * 放了很久：灰灰舊舊、到處是裂痕（材質 bone 的貼圖），有些骨頭斷成兩截、頭骨破一個洞，地上有碎片
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const ONE = V(1, 1, 1)
const BONE = new THREE.Color(0x807b72)
const SCALE = 1.22 // 整副放大多少（下面的數字是 1.75 m 高的骨架）
const CRACK_REPEAT = 3.2 // 裂痕貼圖每公尺重複幾次

/**
 * 姿勢（m = +1 的樣子，x 會左右鏡射）：spine = 脊椎（骨盆 → 脖子）；arms = [垂下那一側, 另一側] 的手肘、手腕（x / z 相對肩膀、y 是離地高度）與手掌方向；
 * legs = [右, 左] 的膝蓋、腳踝、腳尖方向；head = 頭的轉向（x 低頭、y 轉頭、z 歪頭）與離脖子多遠
 */
const POSES = {
  // 癱坐：一隻腳彎起來、一隻伸直，一隻手攤在地上、一隻搭在肚子前面，頭垂向一邊
  slump: {
    spine: [[0, 0.13, 0.24], [0, 0.28, 0.16], [0.01, 0.45, 0.12], [0.03, 0.6, 0.15], [0.05, 0.69, 0.21]],
    arms: [[[0.07, 0.36, -0.06], [0.13, 0.035, 0.14], [0.35, 0, 1]], [[-0.06, 0.38, 0.04], [0.04, 0.17, 0.26], [0.3, -0.2, 0.8]]],
    legs: [[[0.24, 0.4, 0.55], [0.2, 0.06, 0.77], [0.25, -0.3, 0.9]], [[-0.17, 0.085, 0.69], [-0.23, 0.045, 1.07], [-0.45, 0.8, 0.35]]],
    head: [[0.22, 0.3, -0.35], [0.04, 0.145, 0.085]],
  },
  // 抱膝：兩腳縮起來，手臂環住小腿，頭靠在膝蓋上
  hug: {
    spine: [[0, 0.13, 0.22], [0, 0.28, 0.16], [0, 0.44, 0.19], [0.01, 0.56, 0.26], [0.02, 0.63, 0.34]],
    arms: [[[0.05, 0.4, 0.15], [-0.15, 0.3, 0.32], [-1, -0.3, 0.25]], [[-0.04, 0.42, 0.14], [0.14, 0.34, 0.31], [1, -0.4, 0.2]]],
    legs: [[[0.13, 0.5, 0.5], [0.11, 0.06, 0.66], [0.1, -0.3, 0.95]], [[-0.12, 0.47, 0.53], [-0.13, 0.06, 0.69], [-0.15, -0.3, 0.94]]],
    head: [[0.85, 0.15, -0.2], [0.01, 0.11, 0.11]],
  },
  // 雙腿伸直、兩手攤在身體兩旁的地上，頭往後仰靠著牆
  sprawl: {
    spine: [[0, 0.13, 0.26], [0, 0.28, 0.17], [0, 0.45, 0.11], [0.01, 0.6, 0.09], [0.02, 0.7, 0.1]],
    arms: [[[0.1, 0.3, 0.02], [0.2, 0.035, 0.14], [0.6, 0, 0.8]], [[-0.1, 0.31, 0.03], [-0.21, 0.035, 0.16], [-0.55, 0, 0.85]]],
    legs: [[[0.19, 0.09, 0.66], [0.29, 0.05, 1.06], [0.5, 0.8, 0.3]], [[-0.17, 0.1, 0.66], [-0.27, 0.05, 1.05], [-0.4, 0.8, 0.35]]],
    head: [[-0.4, 0.25, -0.2], [0.02, 0.15, 0.03]],
  },
  // 往一邊倒：上半身斜靠向一側，那一側的手撐在地上，頭也歪到那一邊；一隻腳盤著、一隻彎起來
  lean: {
    spine: [[0, 0.13, 0.24], [0.03, 0.27, 0.18], [0.09, 0.41, 0.16], [0.18, 0.52, 0.19], [0.26, 0.59, 0.24]],
    arms: [[[0.1, 0.16, 0.06], [0.2, 0.035, 0.26], [0.4, 0, 1]], [[0.06, 0.3, 0.13], [0.23, 0.13, 0.28], [0.5, -0.3, 0.8]]],
    legs: [[[0.3, 0.1, 0.5], [-0.03, 0.05, 0.72], [-0.8, 0.3, 0.45]], [[-0.21, 0.27, 0.6], [-0.25, 0.06, 0.9], [-0.3, -0.2, 0.95]]],
    head: [[0.3, 0.45, -0.85], [0.09, 0.12, 0.07]],
  },
}

/** @returns {{ parts: THREE.BufferGeometry[], radius: number, center: number }} parts = 幾何（材質 bone）；radius = 碰撞半徑；center = 碰撞圓心在原點前面多遠 */
export function skeletonParts(rng, poseName = null) {
  const parts = []
  const m = rng.sign() // 左右鏡射：頭往哪邊倒、哪隻腳彎起來
  const pose = POSES[poseName ?? rng.pick(Object.keys(POSES))]
  const P = ([x, y, z]) => V(x * m, y, z) // 姿勢的座標（鏡射）
  const tone = () => BONE.clone().multiplyScalar(rng.range(0.7, 1.08))
  const limb = (a, b, r, options) => parts.push(bone(a, b, r, tone(), options))
  /** 有機會斷成兩截的長骨：中間缺一小段，斷口參差不齊、稍微錯開 */
  const longBone = (a, b, r, chance = 0.35) => {
    if (!rng.chance(chance)) return limb(a, b, r)
    const t = rng.range(0.38, 0.62)
    const shift = () => V(rng.range(-0.008, 0.008), rng.range(-0.006, 0.002), rng.range(-0.008, 0.008))
    limb(a, a.clone().lerp(b, t - 0.035).add(shift()), r, { jag: rng })
    limb(b, a.clone().lerp(b, t + 0.035).add(shift()), r, { jag: rng })
  }

  // 脊椎：骨盆 → 往後靠 → 上背往前垮
  const spine = new THREE.CatmullRomCurve3(pose.spine.map(P))
  /** 一段脊椎的左右方向（往一邊倒的時候跟著斜） */
  const acrossAt = t => {
    const up = spine.getTangent(t)
    return new THREE.Vector3().crossVectors(V(up.x, up.y, 0).normalize(), V(0, 0, 1)).normalize()
  }
  for (let k = 0; k <= 16; k++) {
    const matrix = new THREE.Matrix4().compose(spine.getPoint(k / 16), new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), spine.getTangent(k / 16)), ONE)
    const size = 0.026 - k * 0.0006
    parts.push(paint(new THREE.CylinderGeometry(size, size * 1.1, 0.026, 8), tone(), { matrix }))
    parts.push(paint(new THREE.BoxGeometry(0.07, 0.012, 0.014).translate(0, 0, -0.016), tone(), { matrix })) // 橫突
    parts.push(paint(new THREE.BoxGeometry(0.01, 0.014, 0.045).translate(0, -0.004, -0.035), tone(), { matrix })) // 棘突
  }

  // 肋骨：9 對，從脊椎繞過側面到前面，接到胸骨（最下面 2 對是浮肋）
  const sternum = []
  for (let k = 0; k < 9; k++) {
    const at = 0.45 + k * 0.055
    const p = spine.getPoint(at)
    const up = spine.getTangent(at)
    const front = V(0, 0, 1).addScaledVector(up, -up.z).normalize()
    const across = acrossAt(at)
    const width = 0.085 + 0.055 * Math.sin(((9 - k) / 9) * Math.PI * 0.72)
    const depth = 0.085 + 0.02 * Math.sin((k / 8) * Math.PI)
    const reach = k < 2 ? 0.62 + k * 0.1 : 0.93
    ;[-1, 1].forEach(side => {
      if (rng.chance(0.13)) return // 少一根
      const end = rng.chance(0.25) ? reach * rng.range(0.4, 0.7) : reach // 斷掉一半
      const points = Array.from({ length: 10 }, (_, n) => {
        const a = (n / 9) * Math.PI * end
        return p.clone().addScaledVector(across, side * width * Math.sin(a)).addScaledVector(front, depth * (1 - Math.cos(a)) - 0.015).addScaledVector(up, -0.05 * Math.sin(a * 0.5) + (n > 7 ? 0.012 : 0))
      })
      parts.push(paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 14, 0.0075, 6), tone(), { isSmooth: true }))
    })
    if (k >= 2) sternum.push(p.clone().addScaledVector(front, depth * 1.98 - 0.012).addScaledVector(up, -0.045))
  }
  for (let k = 0; k < sternum.length - 1; k++) limb(sternum[k], sternum[k + 1], 0.012, { knob: 1.15, segments: 6 })

  // 肩膀：鎖骨、肩胛骨
  const neck = spine.getPoint(0.93)
  const across = acrossAt(0.93)
  const upward = new THREE.Vector3().crossVectors(V(0, 0, 1), across) // 上背的上方
  const F = (a, b, c) => neck.clone().addScaledVector(across, a).addScaledVector(upward, b).add(V(0, 0, c)) // 脖子的座標框
  const shoulders = [-1, 1].map(side => F(side * 0.18, -0.06 - (side === m ? 0.02 : 0), -0.015))
  shoulders.forEach((s, k) => {
    const side = k ? 1 : -1
    limb(sternum.at(-1).clone().addScaledVector(across, side * 0.015).addScaledVector(upward, 0.02), s, 0.007, { segments: 6 })
    const [a, b, c] = [s.clone().addScaledVector(upward, 0.01).add(V(0, 0, -0.02)), F(side * 0.065, -0.05, -0.08), F(side * 0.085, -0.21, -0.1)]
    const d = a.clone().add(b).add(c).divideScalar(3).add(V(0, 0, -0.018))
    const triangles = side > 0 ? [a, d, b, b, d, c, c, d, a, a, b, c] : [a, b, d, b, c, d, c, a, d, a, c, b]
    const blade = new THREE.BufferGeometry()
    blade.setAttribute('position', new THREE.Float32BufferAttribute(triangles.flatMap(p => p.toArray()), 3))
    blade.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(24).fill(0), 2))
    parts.push(paint(blade, tone()))
  })

  // 手掌：5 根手指攤開，碰到地板就貼著
  const hand = (wrist, out) => {
    const across = V(out.z, 0, -out.x).normalize()
    for (let f = -2; f <= 2; f++) {
      const spread = out.clone().addScaledVector(across, f * 0.16).normalize()
      let p = wrist.clone().addScaledVector(across, f * 0.011)
      ;(f === 2 ? [0.04, 0.03] : [0.065, 0.038, 0.026]).forEach((len, n) => {
        const next = p.clone().addScaledVector(spread, len)
        next.y = Math.max(0.018, next.y - 0.004 - n * 0.008)
        limb(p, next, 0.0048 - n * 0.0006, { knob: 1.45, segments: 5 })
        p = next
      })
    }
  }
  const arm = (shoulder, elbow, wrist, out) => {
    longBone(shoulder, elbow, 0.0125)
    const gap = V(out.z, 0, -out.x).multiplyScalar(0.013) // 前臂兩根骨頭
    longBone(elbow.clone().add(gap), wrist.clone().add(gap), 0.0075)
    longBone(elbow.clone().sub(gap), wrist.clone().sub(gap), 0.0065)
    hand(wrist, out)
  }
  // 手臂：照姿勢（x / z 相對肩膀）
  const [low, high] = m > 0 ? [shoulders[1], shoulders[0]] : [shoulders[0], shoulders[1]]
  ;[low, high].forEach((s, k) => {
    const [elbow, wrist, out] = pose.arms[k]
    const at = ([x, y, z]) => V(s.x + x * m, y, s.z + z)
    arm(s, at(elbow), at(wrist), P(out).normalize())
  })

  // 骨盆：兩片髂骨、下面的坐骨、中間的薦骨
  ;[-1, 1].forEach(side => {
    const wing = new THREE.SphereGeometry(0.085, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(0.85, 1, 0.28)
    parts.push(paint(wing, tone(), { isSmooth: true, matrix: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.35, side * 0.65, side * -0.45)).setPosition(side * 0.07, 0.11, 0.22) }))
    parts.push(paint(new THREE.TorusGeometry(0.038, 0.013, 6, 12), tone(), { isSmooth: true, matrix: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.9, side * 0.4, 0)).setPosition(side * 0.05, 0.065, 0.29) }))
  })
  parts.push(paint(new THREE.BoxGeometry(0.08, 0.1, 0.03), tone(), { matrix: new THREE.Matrix4().makeRotationX(-0.4).setPosition(0, 0.12, 0.2) }))

  // 腿：照姿勢
  const leg = (hip, knee, ankle, toe) => {
    longBone(hip, knee, 0.0165, 0.2)
    parts.push(paint(new THREE.SphereGeometry(0.024, 8, 6), tone(), { isSmooth: true, matrix: new THREE.Matrix4().makeTranslation(knee.x, knee.y + 0.022, knee.z + 0.018) }))
    longBone(knee, ankle, 0.0135, 0.3)
    limb(knee.clone().add(V(0.022, -0.01, 0)), ankle.clone().add(V(0.018, 0, 0)), 0.006)
    const heel = ankle.clone().addScaledVector(toe, -0.045)
    heel.y = Math.max(0.022, ankle.y - 0.05)
    limb(heel, ankle, 0.014, { knob: 1.3 })
    const across = new THREE.Vector3().crossVectors(toe, V(0, 1, 0)).normalize()
    for (let f = -2; f <= 2; f++) {
      const a = ankle.clone().addScaledVector(across, f * 0.009)
      const b = a.clone().addScaledVector(toe, 0.11 - Math.abs(f) * 0.006).addScaledVector(across, f * 0.007)
      b.y = Math.max(0.014, b.y)
      const c = b.clone().addScaledVector(toe, 0.042)
      c.y = Math.max(0.012, c.y - 0.006)
      limb(a, b, 0.0058, { knob: 1.4, segments: 5 })
      limb(b, c, 0.005, { knob: 1.35, segments: 5 })
    }
  }
  pose.legs.forEach(([knee, ankle, toe], k) => leg(V((k ? -0.085 : 0.085) * m, 0.1, 0.27), P(knee), P(ankle), P(toe).normalize()))

  // 頭：照姿勢低頭、轉頭、歪頭
  const [[rx, ry, rz], offset] = pose.head
  const headAt = neck.clone().add(P(offset))
  const head = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, m * ry, m * rz, 'YXZ')).setPosition(headAt)
  skullParts(rng, tone()).forEach(g => parts.push(g.applyMatrix4(head)))
  limb(spine.getPoint(1), neck.clone().lerp(headAt, 0.68), 0.016, { knob: 1.2 })

  // 地上的碎骨：短截的斷骨、小碎片
  for (let k = rng.int(7, 11); k > 0; k--) {
    const a = V(rng.range(-0.42, 0.42), 0.012, rng.range(0.35, 0.95))
    const heading = rng.range(0, Math.PI * 2)
    const length = rng.chance(0.35) ? rng.range(0.07, 0.14) : rng.range(0.015, 0.035)
    limb(a, a.clone().add(V(Math.cos(heading) * length, 0, Math.sin(heading) * length)), length > 0.05 ? 0.0075 : rng.range(0.004, 0.008), { jag: rng, knob: 1.25, segments: 6 })
  }

  parts.forEach(g => {
    boxUV(g, CRACK_REPEAT)
    g.scale(SCALE, SCALE, SCALE)
  })
  return { parts, radius: 0.42 * SCALE, center: 0.42 * SCALE }
}

/** 頭骨：原點在頭中間，臉朝 +z，高約 0.2 m */
function skullParts(rng, color) {
  const list = []
  const add = (geometry, { p = [0, 0, 0], r = [0, 0, 0], c = color, isSmooth = false } = {}) => {
    const matrix = new THREE.Matrix4().compose(V(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), ONE)
    list.push(paint(geometry, c, { matrix, isSmooth, shade: boneGrime }))
  }

  // 頭頂旁邊的破洞：邊緣是鋸齒
  const hit = V(rng.sign() * rng.range(0.45, 0.7), rng.range(0.55, 0.75), rng.range(0.1, 0.45)).normalize()
  const size = rng.chance(0.75) ? rng.range(0.3, 0.42) : 0
  const teeth1 = rng.range(0, 6)
  const broken = (x, y, z) => {
    if (!size) return 0
    const d = V(x / 0.07, y / 0.1, z / 0.09).normalize()
    const angle = Math.atan2(d.y - hit.y, d.z - hit.z)
    const edge = size * (1 + 0.22 * Math.sin(angle * 5 + teeth1) + 0.16 * Math.sin(angle * 9 + teeth1 * 2))
    return 1 - THREE.MathUtils.smoothstep(d.angleTo(hit), edge * 0.86, edge)
  }

  // 腦殼 + 臉：一顆球捏出來，眼窩、鼻孔往內凹並變黑
  const hollow = (x, y, z) => {
    if (z < 0.005) return 0
    const eye = Math.hypot((Math.abs(x) - 0.0275 - y * 0.12) / 0.0205, (y + 0.002 + (Math.abs(x) - 0.0275) * 0.25) / 0.0175)
    const nose = Math.max(Math.abs(x) / (0.003 + Math.max(0, -0.016 - y) * 0.48), Math.abs(y + 0.03) / 0.0145)
    return Math.max(1 - THREE.MathUtils.smoothstep(eye, 0.72, 1.08), (1 - THREE.MathUtils.smoothstep(nose, 0.6, 1.15)) * 0.8)
  }
  const head = new THREE.SphereGeometry(1, 72, 52).rotateY(-Math.PI / 2) // 接縫轉到後腦
  const pos = head.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const uy = pos.getY(i)
    const ring = Math.hypot(pos.getX(i), pos.getZ(i))
    let a = Math.atan2(pos.getX(i), pos.getZ(i))
    a -= 0.5 * Math.sin(a) // 格點集中到臉的那一側
    const front = Math.max(0, Math.cos(a)) * ring
    const low = Math.max(0, -uy)
    let x = Math.sin(a) * ring * (0.07 - 0.026 * low ** 0.8 * front)
    const y = uy > 0 ? uy * 0.1 : uy * (0.045 + 0.03 * front)
    let z = Math.cos(a) * ring * (Math.cos(a) > 0 ? 0.084 : 0.1)
    if (z > 0.05) z = 0.05 + (z - 0.05) * 0.55 // 臉是平的
    if (y < -0.03 && front > 0.3) z += 0.008 * Math.min(1, (-0.03 - y) / 0.02) // 上顎往前
    x *= 1 - 0.1 * Math.exp(-(((y - 0.012) / 0.03) ** 2) - ((z - 0.03) / 0.018) ** 2) // 太陽穴
    z += 0.005 * Math.exp(-(((y - 0.02) / 0.008) ** 2)) * front // 眉骨
    z -= hollow(x, y, z) * 0.03
    const inward = 1 - broken(x, y, z) * 0.22
    pos.setXYZ(i, x * inward, y * inward, z * inward)
  }
  head.computeVertexNormals()
  list.push(paint(head, color, { isSmooth: true, shade: (x, y, z) => boneGrime(x, y, z) * (1 - 0.95 * hollow(x, y, z + 0.03)) * (1 - 0.93 * broken(x, y, z)) }))

  // 顴骨
  ;[-1, 1].forEach(s => {
    const arch = new THREE.CatmullRomCurve3([V(s * 0.04, -0.023, 0.052), V(s * 0.061, -0.022, 0.036), V(s * 0.064, -0.014, 0)])
    add(new THREE.TubeGeometry(arch, 8, 0.0055, 6), { isSmooth: true })
  })

  // 牙齒（少幾顆）
  const teeth = new THREE.Color(0x8a8270)
  ;[[-0.078, 0.027, 0.012], [-0.091, 0.0255, 0.011]].forEach(([y, radius, height]) => {
    for (let k = 0; k < 10; k++) {
      if (rng.chance(0.12)) continue
      const a = ((k + 0.5) / 10 - 0.5) * 2.2
      add(new THREE.BoxGeometry(0.0058, height, 0.006), { p: [Math.sin(a) * radius, y, 0.033 + Math.cos(a) * radius * 0.95], r: [0, a, 0], c: teeth.clone().multiplyScalar(rng.range(0.65, 1)) })
    }
  })

  // 下顎（嘴巴微微張開）：U 形的骨板，兩側往上接到耳朵前面
  const curve = new THREE.CatmullRomCurve3([[-0.046, -0.086, -0.004], [-0.036, -0.098, 0.032], [-0.017, -0.104, 0.057], [0, -0.105, 0.062], [0.017, -0.104, 0.057], [0.036, -0.098, 0.032], [0.046, -0.086, -0.004]].map(p => V(...p)))
  const jaw = new THREE.TubeGeometry(curve, 28, 1, 8)
  const jawPos = jaw.getAttribute('position')
  for (let i = 0; i < jawPos.count; i++) {
    const c = curve.getPointAt(Math.min(1, Math.floor(i / 9) / 28))
    // 切面壓成直立的橢圓：高 22 mm、厚 10 mm
    jawPos.setXYZ(i, c.x + (jawPos.getX(i) - c.x) * 0.005, c.y + (jawPos.getY(i) - c.y) * 0.011, c.z + (jawPos.getZ(i) - c.z) * 0.005)
  }
  jaw.computeVertexNormals()
  add(jaw, { isSmooth: true })
  ;[-1, 1].forEach(s => add(new THREE.BoxGeometry(0.007, 0.084, 0.024, 1, 3, 1), { p: [s * 0.05, -0.06, -0.006], r: [-0.12, 0, s * -0.1] }))
  return list
}
