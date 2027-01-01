import * as THREE from 'three'
import { makeMatrix } from './geometry.js'
import { hullPoints, plank, solid } from './parts.js'
import { openBook } from './shrines.js'

/**
 * 圖書館的擺設：書架、破碎的書堆、書斜桌（格式同 furniture.js：parts、circles、spots，原點在地板上、+z = 正面）
 * 書都是舊的：灰黑、土色、褪色的深紅深綠，一點都不鮮豔
 * 書都有物理碰撞：書架上相鄰的幾本合成一塊（一本一個太多了），其他的一本一個
 * spots：'shelf' = 書架上空出來的地方、'desk' = 書斜桌後面的平台（紅藥水、華麗書本放這裡）、'bookPile' = 書堆最上面
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const spot = (kind, x, y, z, yaw) => ({ kind, position: V(x, y, z), yaw }) // yaw = 放在這裡的東西要轉到哪個方向（不填 = 隨便）
const SPINE_OUT = Math.PI / 2 // 華麗書本橫著放：書背朝外，不會凸出層板、插進旁邊的書

/** 舊書封面的顏色（材質 dirt 本身是土色，這裡再乘上去） */
const COVERS = [
  [0.42, 0.4, 0.38], // 灰黑
  [0.3, 0.29, 0.28], // 更黑
  [0.85, 0.72, 0.55], // 土黃
  [0.7, 0.55, 0.42], // 土色
  [0.62, 0.4, 0.34], // 褪色的深紅
  [0.45, 0.5, 0.4], // 褪色的深綠
  [0.55, 0.5, 0.46], // 灰褐
]
const coverColor = rng => new THREE.Color(...rng.pick(COVERS)).multiplyScalar(rng.range(0.75, 1.05))

/** 圖書館的東西整組放大（跟雕像比才不會顯得太小）：書架 3.2 m 高、比雕像還高一點 */
export const LIBRARY_SCALE = { shelf: 1.35, desk: 1.25, pile: 1.25 }
function grow(result, k) {
  result.parts.forEach(([, g, hull]) => {
    g.scale(k, k, k)
    if (hull instanceof Float32Array) hull.forEach((v, i) => (hull[i] = v * k))
  })
  result.circles = result.circles.map(c => ({ ...c, x: c.x * k, z: c.z * k, r: c.r * k, top: c.top === undefined ? undefined : c.top * k, dome: c.dome && { r: c.dome.r * k, y: c.dome.y * k, h: c.dome.h * k } }))
  result.rects = result.rects?.map(c => ({ ...c, x: c.x * k, z: c.z * k, hw: c.hw * k, hd: c.hd * k, top: c.top === undefined ? undefined : c.top * k }))
  result.spots = (result.spots ?? []).map(s => ({ ...s, position: s.position.clone().multiplyScalar(k) }))
  return result
}

/** 一本闔起來的書：寬 w（書背的厚度，x）、高 h（y）、深 d（z），原點在底部中間；封面（dirt）+ 一點點露出來的書頁（bone）；isSolid = 自己一個碰撞；回傳封面那一筆零件 */
function book(parts, rng, w, h, d, matrix, isSolid = true) {
  const color = coverColor(rng)
  const cover = ['dirt', solid(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), { matrix, color }), isSolid, 'timber']
  parts.push(cover)
  parts.push(['bone', solid(new THREE.BoxGeometry(w * 0.8, h * 0.94, 0.01).translate(0, h / 2, d / 2 - 0.003), { matrix, tone: rng.range(0.55, 0.75) }), false]) // 書口：舊舊的紙
  return cover
}

/** 方盒的碰撞（w × h × d，中心在 x、y、z）：木板微微彎曲，直接拿來當碰撞的話，平放的書會穿過去（Rapier 的凸包太薄、面幾乎共平面時接觸算錯） */
const boxHull = (w, h, d, x, y, z) => new Float32Array([-0.5, 0.5].flatMap(i => [-0.5, 0.5].flatMap(j => [-0.5, 0.5].flatMap(k => [x + i * w, y + j * h, z + k * d]))))

/** 一頁撕下來的紙（平平地躺在地上，微微翹起） */
function page(parts, rng, matrix) {
  parts.push(['bone', solid(new THREE.BoxGeometry(rng.range(0.12, 0.2), 0.003, rng.range(0.16, 0.24)).translate(0, 0.004, 0), { matrix, tone: rng.range(0.5, 0.72) }), false])
}

/**
 * 書架：高約 2.4 m（跟雕像差不多）、寬 1.5 m、深 0.42 m，背靠著牆
 * 5 層，塞滿舊書：有的歪倒、有的平躺疊著、有的層缺了一塊；中間幾層留一個空位（spots 'shelf'）
 */
export function bookshelfParts(rng) {
  const parts = []
  const wood = (g, isSolid = true) => parts.push(['timber', g, isSolid])
  const [W, H, D] = [1.5, 2.4, 0.42]
  const t = 0.05
  // 兩側、頂、底、背板
  ;[-1, 1].forEach(s => wood(plank(H, t, D, rng).applyMatrix4(makeMatrix(V(s * (W / 2 - t / 2), H / 2, 0), { z: Math.PI / 2 }))))
  wood(plank(W + 0.06, 0.06, D + 0.04, rng).translate(0, H - 0.03, 0))
  wood(plank(W, 0.1, D, rng).translate(0, 0.05, 0))
  const levels = [0.1, 0.56, 1.02, 1.48, 1.94]
  const spots = []
  const inside = W - t * 2
  levels.forEach((y, n) => {
    if (n > 0) {
      const breakB = rng.chance(0.15) ? 0.3 : 0
      wood(plank(inside, 0.03, D - 0.04, rng, { breakB }).translate(0, y - 0.015, 0.01), boxHull(inside - breakB / 2, 0.03, D - 0.04, -breakB / 4, y - 0.015, 0.01))
    }
    const room = levels[n + 1] ? levels[n + 1] - y - 0.05 : H - 0.06 - y - 0.04
    // 空位：中間三層，大約一半的層留一個（放紅藥水、華麗書本）
    const gap = n >= 1 && n <= 3 && rng.chance(0.6) ? rng.range(-inside / 2 + 0.2, inside / 2 - 0.2) : null
    if (gap !== null) spots.push(spot('shelf', gap, y + 0.002, 0.03, SPINE_OUT))
    const isEmpty = rng.chance(0.12) // 整層差不多空了，只剩幾本
    // 相鄰直立的書：每 4 本合成一塊碰撞（凸包），中間有空隙就分開
    let run = []
    const endRun = () => {
      if (run.length) run[0][2] = new Float32Array(run.flatMap(([, g]) => [...hullPoints(g)]))
      run = []
    }
    for (let x = -inside / 2 + 0.01; x < inside / 2 - 0.03; ) {
      if (gap !== null && x > gap - 0.16 && x < gap + 0.16) {
        x = gap + 0.17 // 跳過空位（多一點點：浮點誤差不會卡在原地）
        endRun()
        continue
      }
      const end = gap !== null && x < gap ? gap - 0.155 : inside / 2 // 書最多擺到哪裡：不會伸進空位、穿出側板
      if (isEmpty ? rng.chance(0.75) : rng.chance(0.08)) {
        endRun()
        x += rng.range(0.05, 0.2) // 空出一小段
        continue
      }
      const h = Math.min(room, rng.range(0.2, 0.34))
      const d = rng.range(0.17, 0.27)
      const w = rng.range(0.03, 0.075)
      if (rng.chance(0.1) && x + h < end) {
        endRun()
        // 平躺疊著的一疊
        let top = y
        for (let k = rng.int(2, 4); k > 0; k--) {
          const thick = rng.range(0.03, 0.06)
          book(parts, rng, thick, h * 0.9, d, makeMatrix(V(x + h / 2, top + thick / 2, 0.02), { z: Math.PI / 2, y: rng.range(-0.15, 0.15) }).multiply(new THREE.Matrix4().makeTranslation(0, -h * 0.45, 0)))
          top += thick
        }
        x += h + 0.02
        continue
      }
      const tilt = rng.chance(0.12) ? rng.range(0.2, 0.45) : rng.range(-0.03, 0.03) // 偶爾歪倒靠著旁邊那本
      const lean = x + w + Math.sin(tilt) * h < end ? tilt : 0 // 旁邊沒有位置：直立
      if (x + w > end) {
        x = end + 0.001
        continue
      }
      run.push(book(parts, rng, w, h, d, makeMatrix(V(x + w / 2, y + Math.abs(Math.sin(lean)) * w * 0.5, -D / 2 + 0.03 + d / 2 + rng.range(0, 0.04)), { z: -lean }), false))
      if (run.length === 4) endRun()
      x += w + (lean > 0.1 ? Math.sin(lean) * h : 0.004)
    }
    endRun()
  })
  // 掉在書架前面地上的一兩本
  for (let k = rng.int(0, 2); k > 0; k--) book(parts, rng, rng.range(0.03, 0.06), rng.range(0.2, 0.3), rng.range(0.17, 0.24), makeMatrix(V(rng.range(-0.6, 0.6), 0.02, D / 2 + rng.range(0.1, 0.35)), { z: Math.PI / 2, y: rng.range(0, 3) }))
  const circles = [-0.5, 0, 0.5].map(x => ({ x, z: 0, r: 0.3, isTall: true, isClear: true }))
  return grow({ parts, circles, rects: [{ x: 0, z: 0, hw: W / 2 + 0.03, hd: D / 2 + 0.02 }], spots }, LIBRARY_SCALE.shelf)
}

/** 破碎的書堆：倒在地上的一堆舊書，有的攤開、有的撕成兩半，旁邊散著撕下來的書頁 */
export function bookPileParts(rng) {
  const parts = []
  let top = 0
  let peak = null // 最上面那一本的中心
  // 中間疊起來的一堆（越上面越歪）
  for (let k = rng.int(3, 7); k > 0; k--) {
    const thick = rng.range(0.035, 0.07)
    const [h, d] = [rng.range(0.2, 0.32), rng.range(0.15, 0.24)]
    peak = V(rng.range(-0.06, 0.06) * (1 + top * 6), top + thick / 2, rng.range(-0.06, 0.06))
    book(parts, rng, thick, h, d, makeMatrix(peak, { z: Math.PI / 2, y: rng.range(0, 6.3), x: rng.range(-0.08, 0.08) }).multiply(new THREE.Matrix4().makeTranslation(0, -h / 2, 0)))
    top += thick
  }
  // 散在旁邊：平躺的、攤開的、撕成一半的
  for (let k = rng.int(4, 8); k > 0; k--) {
    const a = rng.range(0, Math.PI * 2)
    const r = rng.range(0.25, 0.6)
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r]
    const kind = rng.next()
    if (kind < 0.3) {
      const pose = makeMatrix(V(x, 0.006, z), { y: rng.range(0, 6.3), x: rng.range(-0.05, 0.05) })
      const [cover, ...pages] = openBook(rng.range(0.28, 0.4), rng.range(0.2, 0.28))
      parts.push(['dirt', solid(cover, { matrix: pose, color: coverColor(rng) }), false])
      pages.forEach(g => parts.push(['bone', solid(g, { matrix: pose, tone: rng.range(0.5, 0.7) }), true]))
    } else {
      const torn = kind > 0.75 ? rng.range(0.45, 0.7) : 1 // 撕掉一半
      book(parts, rng, rng.range(0.03, 0.06), rng.range(0.2, 0.3) * torn, rng.range(0.15, 0.23), makeMatrix(V(x, 0.03, z), { z: Math.PI / 2, y: rng.range(0, 6.3) }).multiply(new THREE.Matrix4().makeTranslation(0, -0.12, 0)))
    }
  }
  for (let k = rng.int(5, 10); k > 0; k--) {
    const a = rng.range(0, Math.PI * 2)
    const r = rng.range(0.2, 0.85)
    page(parts, rng, makeMatrix(V(Math.cos(a) * r, 0, Math.sin(a) * r), { y: rng.range(0, 6.3), x: rng.range(-0.08, 0.08), z: rng.range(-0.08, 0.08) }))
  }
  return grow({ parts, circles: [{ x: 0, z: 0, r: 0.4, dome: { r: 0.5, y: 0, h: top + 0.03 } }], spots: [spot('bookPile', peak.x, top + 0.02, peak.z)] }, LIBRARY_SCALE.pile) // 圓頂：直接走得上去
}

/**
 * 書斜桌：寫字用的斜面桌（前低後高），後面一條平平的台子（spots 'desk'）；斜面上偶爾攤著一本書、幾張紙
 * 寬 1.15 m、深 0.65 m，斜面前緣 0.78 m、後緣 0.98 m
 */
export function readingDeskParts(rng) {
  const parts = []
  const wood = (g, isSolid = true) => parts.push(['timber', g, isSolid])
  const [W, D] = [1.15, 0.65]
  const [front, back] = [0.78, 0.98]
  const slope = Math.atan2(back - front, D - 0.18)
  const deskDepth = (D - 0.18) / Math.cos(slope)
  // 斜面：3 條木板
  for (let k = 0; k < 3; k++) {
    const pose = makeMatrix(V(0, (front + back) / 2, 0.09), { x: slope }).multiply(new THREE.Matrix4().makeTranslation(0, 0, ((k + 0.5) / 3 - 0.5) * deskDepth))
    wood(plank(W, 0.035, deskDepth / 3 - 0.006, rng).applyMatrix4(pose))
  }
  // 前緣擋條（紙不會滑下去）、後面的平台
  wood(plank(W, 0.05, 0.025, rng).translate(0, front + 0.02, D / 2 - 0.01))
  wood(plank(W, 0.035, 0.18, rng).translate(0, back, -D / 2 + 0.09))
  // 四隻腳、橫桿
  ;[[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([sx, sz]) => {
    const h = sz < 0 ? back : front - 0.02
    wood(plank(h, 0.06, 0.06, rng).applyMatrix4(makeMatrix(V(sx * (W / 2 - 0.06), h / 2, sz * (D / 2 - 0.08)), { z: Math.PI / 2 })))
  })
  ;[-1, 1].forEach(sx => wood(plank(D - 0.16, 0.05, 0.05, rng).applyMatrix4(makeMatrix(V(sx * (W / 2 - 0.06), 0.25, 0), { y: Math.PI / 2 }))))
  wood(plank(W - 0.12, 0.05, 0.05, rng).translate(0, 0.25, -D / 2 + 0.08))
  // 斜面上：攤開的書、幾張紙
  const onDesk = (x, z) => makeMatrix(V(x, (front + back) / 2 + 0.02 - z * Math.tan(slope), z + 0.09), { x: slope, y: rng.range(-0.15, 0.15) })
  if (rng.chance(0.55)) {
    const pose = onDesk(rng.range(-0.2, 0.2), rng.range(-0.05, 0.05))
    const [cover, ...pages] = openBook(rng.range(0.32, 0.4), rng.range(0.22, 0.27))
    parts.push(['dirt', solid(cover, { matrix: pose, color: coverColor(rng) }), false])
    pages.forEach(g => parts.push(['bone', solid(g, { matrix: pose, tone: rng.range(0.55, 0.72) }), true]))
  }
  for (let k = rng.int(0, 3); k > 0; k--) page(parts, rng, onDesk(rng.range(-0.4, 0.4), rng.range(-0.12, 0.12)))
  return grow({
    parts,
    circles: [-0.32, 0.32].map(x => ({ x, z: 0, r: 0.36, top: back, isClear: true })),
    rects: [{ x: 0, z: 0, hw: W / 2, hd: D / 2, top: back }],
    spots: [spot('desk', rng.range(-0.3, 0.3), back + 0.018, -D / 2 + 0.09, SPINE_OUT)],
  }, LIBRARY_SCALE.desk)
}
