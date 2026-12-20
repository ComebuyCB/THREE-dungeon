import * as THREE from 'three'
import { solid } from './parts.js'

/**
 * 寶箱：箱子外面包著金屬條、鉚釘，正面有鎖板；蓋子是半圓拱形，可以打開（蓋子由 quests/questManager.js 做成會動的）
 * 三種（CHEST_KINDS）：iron = 一般的鐵箱；ornate = 華麗的寶箱（深紅漆木箱身、金色包邊與包角、獅爪腳、鎖板上一顆紅寶石、蓋子上的金色紋章）；
 *   big = 大寶箱（華麗的樣子，比一般的長 1.6 倍、高與深 1.15 倍；只放在寶藏房那面牆的正中間；頂面約 0.8 m，跳得上去，裡面的東西撿得到）
 * 原點在箱子底部中央，+z = 正面（鎖的那面）；寬沿著 x
 * 回傳 { parts: 箱身（合併進圖塊，地板、四面牆有碰撞）, lid: 蓋子的 parts（原點 = 後面上緣的轉軸）, size }
 */
export const CHEST = { w: 0.9, d: 0.56, h: 0.46, wall: 0.05 } // 做的時候的大小（放大之前）
export const CHEST_SCALE = 1.5 // 整個寶箱放大幾倍（做好再放大，貼圖照放大後的大小投影）
export const CHEST_SIZE = { w: CHEST.w * CHEST_SCALE, d: CHEST.d * CHEST_SCALE, h: CHEST.h * CHEST_SCALE } // 放大後的大小（一般的、華麗的）
/** 每一種寶箱：stretch = 再放大多少（寬、高、深），isOrnate = 華麗的樣子 */
export const CHEST_KINDS = {
  iron: { stretch: [1, 1, 1], isOrnate: false },
  ornate: { stretch: [1, 1, 1], isOrnate: true },
  big: { stretch: [1.6, 1.15, 1.15], isOrnate: true },
}
/** 這一種寶箱的大小（放大後） */
export function chestSize(kind = 'iron') {
  const [a, b, c] = CHEST_KINDS[kind].stretch
  return { w: CHEST_SIZE.w * a, h: CHEST_SIZE.h * b, d: CHEST_SIZE.d * c }
}

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z)

export function chestParts(rng, kind = 'iron') {
  const { w, d, h, wall } = CHEST
  const { stretch, isOrnate } = CHEST_KINDS[kind]
  const parts = []
  const tone = () => rng.range(0.85, 1.1)
  const [SX, SY, SZ] = stretch.map(k => k * CHEST_SCALE)
  const LACQUER = new THREE.Color(0.55, 0.2, 0.16) // 華麗的箱身：深紅漆的木頭
  const big = g => g.scale(SX, SY, SZ)
  const iron = (g, isSolid = false) => parts.push(isOrnate ? ['timber', solid(big(g), { tone: tone() * 0.9, color: LACQUER }), isSolid] : ['iron', solid(big(g), { tone: tone() * 0.85 }), isSolid])
  const steel = g => parts.push([isOrnate ? 'gold' : 'steel', solid(big(g), { tone: tone() })])
  const dark = g => parts.push(['iron', solid(big(g), { tone: 0.15 })]) // 鑰匙孔：很暗的鐵

  // 箱身：底板、四面鐵板（各自是凸包，打開後東西放得進去）
  iron(new THREE.BoxGeometry(w, wall, d).translate(0, wall / 2 + 0.05, 0), true)
  ;[-1, 1].forEach(s => {
    iron(new THREE.BoxGeometry(w, h - 0.05, wall).translate(0, 0.05 + (h - 0.05) / 2, s * (d / 2 - wall / 2)), true)
    iron(new THREE.BoxGeometry(wall, h - 0.05, d - wall * 2).translate(s * (w / 2 - wall / 2), 0.05 + (h - 0.05) / 2, 0), true)
  })
  // 四隻腳（華麗的：金色的獅爪 = 一顆球 + 三根爪）
  ;[-1, 1].forEach(sx => [-1, 1].forEach(sz => {
    const [x, z] = [sx * (w / 2 - 0.05), sz * (d / 2 - 0.05)]
    if (!isOrnate) return steel(new THREE.BoxGeometry(0.1, 0.06, 0.1).translate(x, 0.03, z))
    steel(new THREE.SphereGeometry(0.04, 10, 8).scale(1, 0.8, 1).translate(x, 0.035, z))
    ;[-0.6, 0, 0.6].forEach(a => steel(new THREE.CapsuleGeometry(0.012, 0.03, 3, 6).rotateX(Math.PI / 2).rotateY(a + (sz > 0 ? 0 : Math.PI)).translate(x + Math.sin(a + (sz > 0 ? 0 : Math.PI)) * 0.035, 0.012, z + Math.cos(a + (sz > 0 ? 0 : Math.PI)) * 0.035)))
  }))
  // 鋼條：直的兩條（正面、背面、底下包過去）、橫的一圈在下緣；四個角包角
  const band = 0.06
  ;[-0.27, 0.27].forEach(x => {
    ;[-1, 1].forEach(s => steel(new THREE.BoxGeometry(band, h - 0.04, 0.014).translate(x, 0.05 + (h - 0.04) / 2, s * (d / 2 + 0.007))))
    ;[-1, 1].forEach(s => steel(new THREE.BoxGeometry(0.014, h - 0.04, band).translate(s * (w / 2 + 0.007), 0.05 + (h - 0.04) / 2, x * (d / w))))
  })
  ;[-1, 1].forEach(s => {
    steel(new THREE.BoxGeometry(w + 0.03, 0.05, 0.014).translate(0, 0.1, s * (d / 2 + 0.008)))
    steel(new THREE.BoxGeometry(0.014, 0.05, d + 0.03).translate(s * (w / 2 + 0.008), 0.1, 0))
  })
  ;[-1, 1].forEach(sx => [-1, 1].forEach(sz => {
    const corner = new THREE.BoxGeometry(0.07, h - 0.02, 0.07).translate(sx * (w / 2 - 0.025), 0.05 + (h - 0.02) / 2 - 0.01, sz * (d / 2 - 0.025))
    steel(corner)
  }))
  // 鉚釘：沿著直的鋼條
  ;[-0.27, 0.27].forEach(x => [0.16, 0.3, 0.42].forEach(y => steel(new THREE.SphereGeometry(0.011, 8, 6).translate(x, y, d / 2 + 0.016))))
  // 正面的鎖板 + 鑰匙孔
  steel(new THREE.BoxGeometry(0.15, 0.15, 0.02).translate(0, h - 0.1, d / 2 + 0.012))
  dark(new THREE.CylinderGeometry(0.012, 0.012, 0.01, 10).rotateX(Math.PI / 2).translate(0, h - 0.09, d / 2 + 0.024))
  dark(new THREE.BoxGeometry(0.01, 0.03, 0.01).translate(0, h - 0.115, d / 2 + 0.024))
  if (isOrnate) {
    // 鎖板下面一顆紅寶石、鎖板外圍一圈金邊；正面左右兩片捲草紋的金飾
    parts.push(['gold', solid(big(new THREE.OctahedronGeometry(0.022, 0).scale(1, 1.3, 0.6).translate(0, h - 0.17, d / 2 + 0.02)), { color: new THREE.Color(0.9, 0.12, 0.1), tone: 1 })])
    steel(new THREE.TorusGeometry(0.095, 0.008, 6, 20).translate(0, h - 0.11, d / 2 + 0.014))
    ;[-1, 1].forEach(s => {
      const curl = new THREE.CatmullRomCurve3([V(s * 0.09, 0.14, 0), V(s * 0.16, 0.2, 0), V(s * 0.2, 0.15, 0), V(s * 0.17, 0.11, 0), V(s * 0.14, 0.14, 0)])
      steel(new THREE.TubeGeometry(curl, 16, 0.007, 5).translate(0, 0, d / 2 + 0.016))
    })
  }
  // 兩側的提環
  ;[-1, 1].forEach(s => steel(new THREE.TorusGeometry(0.06, 0.01, 6, 14, Math.PI).rotateZ(Math.PI).rotateY(Math.PI / 2).translate(s * (w / 2 + 0.03), h - 0.12, 0)))

  // 蓋子：半圓拱（壓扁一點），原點在後面上緣（轉軸）
  const lid = []
  const R = d / 2
  const flat = 0.62
  const lidIron = g => lid.push(isOrnate ? ['timber', solid(big(g), { tone: tone() * 0.9, color: LACQUER })] : ['iron', solid(big(g), { tone: tone() * 0.85 })])
  const lidSteel = g => lid.push([isOrnate ? 'gold' : 'steel', solid(big(g), { tone: tone() })])
  const arch = new THREE.CylinderGeometry(R, R, w, 18, 1, false, 0, Math.PI).rotateZ(Math.PI / 2) // 軸沿著 x、拱往上
  lidIron(arch.scale(1, flat, 1).translate(0, 0.012, R))
  lidIron(new THREE.BoxGeometry(w, 0.024, d).translate(0, 0.012, R)) // 蓋子的底板（打開時看得到裡面）
  ;[-0.27, 0.27, -w / 2 + 0.02, w / 2 - 0.02].forEach(x => lidSteel(new THREE.TorusGeometry(R + 0.006, 0.011, 6, 18, Math.PI).rotateY(Math.PI / 2).scale(1, flat, 1).translate(x, 0.012, R)))
  // 前面垂下來的扣片（蓋住鎖板的上半）
  lidSteel(new THREE.BoxGeometry(0.08, 0.12, 0.016).translate(0, -0.03, d + 0.02))
  lidSteel(new THREE.SphereGeometry(0.012, 8, 6).translate(0, 0.0, d + 0.03))
  if (isOrnate) {
    // 蓋子前面斜面上的金色紋章：一面小盾牌 + 一顆紅寶石（貼著拱面，朝前上方）
    const t = 0.95 // 拱上的角度（0 = 前緣、π/2 = 頂）
    const [cy, cz] = [R * flat * Math.sin(t) + 0.016, R + R * Math.cos(t)]
    const tilt = new THREE.Matrix4().makeRotationX(-(Math.PI / 2 - Math.atan2(flat * Math.cos(t), Math.sin(t)))).setPosition(0, cy, cz)
    lidSteel(new THREE.CylinderGeometry(0.05, 0.04, 0.012, 6).rotateX(Math.PI / 2).scale(1, 1.25, 1).applyMatrix4(tilt))
    lid.push(['gold', solid(big(new THREE.OctahedronGeometry(0.016, 0).scale(1, 1, 0.6).translate(0, 0, 0.012).applyMatrix4(tilt)), { color: new THREE.Color(0.9, 0.12, 0.1), tone: 1 })])
    ;[0.018, d - 0.018].forEach(z => lidSteel(new THREE.BoxGeometry(w + 0.01, 0.03, 0.012).translate(0, 0.02, z)))
  }
  return { parts, lid, size: chestSize(kind) }
}

/** 寶箱裡面放東西的地方（箱子的座標） */
export function chestInside(kind = 'iron') {
  return V(0, (0.1 + 0.005) * CHEST_SCALE * CHEST_KINDS[kind].stretch[1], 0)
}
/** 蓋子轉軸的位置 */
export function chestLid(kind = 'iron') {
  const { h, d } = chestSize(kind)
  return at(0, h, -d / 2)
}
