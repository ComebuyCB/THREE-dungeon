import * as THREE from 'three'
import { solid } from './parts.js'

/**
 * 寶箱：鐵製的箱子，外面包著鋼條、鉚釘，正面有鎖板；蓋子是半圓拱形，可以打開（蓋子由 quests/questManager.js 做成會動的）
 * 原點在箱子底部中央，+z = 正面（鎖的那面）；寬沿著 x
 * 回傳 { parts: 箱身（合併進圖塊，地板、四面牆有碰撞）, lid: 蓋子的 parts（原點 = 後面上緣的轉軸）, size }
 */
export const CHEST = { w: 0.9, d: 0.56, h: 0.46, wall: 0.05 } // 做的時候的大小（放大之前）
export const CHEST_SCALE = 1.5 // 整個寶箱放大幾倍（做好再放大，貼圖照放大後的大小投影）
export const CHEST_SIZE = { w: CHEST.w * CHEST_SCALE, d: CHEST.d * CHEST_SCALE, h: CHEST.h * CHEST_SCALE } // 放大後的大小

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z)

export function chestParts(rng) {
  const { w, d, h, wall } = CHEST
  const parts = []
  const tone = () => rng.range(0.85, 1.1)
  const S = CHEST_SCALE
  const iron = (g, isSolid = false) => parts.push(['iron', solid(g.scale(S, S, S), { tone: tone() * 0.85 }), isSolid])
  const steel = g => parts.push(['steel', solid(g.scale(S, S, S), { tone: tone() })])
  const dark = g => parts.push(['iron', solid(g.scale(S, S, S), { tone: 0.15 })]) // 鑰匙孔：很暗的鐵

  // 箱身：底板、四面鐵板（各自是凸包，打開後東西放得進去）
  iron(new THREE.BoxGeometry(w, wall, d).translate(0, wall / 2 + 0.05, 0), true)
  ;[-1, 1].forEach(s => {
    iron(new THREE.BoxGeometry(w, h - 0.05, wall).translate(0, 0.05 + (h - 0.05) / 2, s * (d / 2 - wall / 2)), true)
    iron(new THREE.BoxGeometry(wall, h - 0.05, d - wall * 2).translate(s * (w / 2 - wall / 2), 0.05 + (h - 0.05) / 2, 0), true)
  })
  // 四隻腳
  ;[-1, 1].forEach(sx => [-1, 1].forEach(sz => steel(new THREE.BoxGeometry(0.1, 0.06, 0.1).translate(sx * (w / 2 - 0.05), 0.03, sz * (d / 2 - 0.05)))))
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
  // 兩側的提環
  ;[-1, 1].forEach(s => steel(new THREE.TorusGeometry(0.06, 0.01, 6, 14, Math.PI).rotateZ(Math.PI).rotateY(Math.PI / 2).translate(s * (w / 2 + 0.03), h - 0.12, 0)))

  // 蓋子：半圓拱（壓扁一點），原點在後面上緣（轉軸）
  const lid = []
  const R = d / 2
  const flat = 0.62
  const lidIron = g => lid.push(['iron', solid(g.scale(S, S, S), { tone: tone() * 0.85 })])
  const lidSteel = g => lid.push(['steel', solid(g.scale(S, S, S), { tone: tone() })])
  const arch = new THREE.CylinderGeometry(R, R, w, 18, 1, false, 0, Math.PI).rotateZ(Math.PI / 2) // 軸沿著 x、拱往上
  lidIron(arch.scale(1, flat, 1).translate(0, 0.012, R))
  lidIron(new THREE.BoxGeometry(w, 0.024, d).translate(0, 0.012, R)) // 蓋子的底板（打開時看得到裡面）
  ;[-0.27, 0.27, -w / 2 + 0.02, w / 2 - 0.02].forEach(x => lidSteel(new THREE.TorusGeometry(R + 0.006, 0.011, 6, 18, Math.PI).rotateY(Math.PI / 2).scale(1, flat, 1).translate(x, 0.012, R)))
  // 前面垂下來的扣片（蓋住鎖板的上半）
  lidSteel(new THREE.BoxGeometry(0.08, 0.12, 0.016).translate(0, -0.03, d + 0.02))
  lidSteel(new THREE.SphereGeometry(0.012, 8, 6).translate(0, 0.0, d + 0.03))
  return { parts, lid, size: { ...CHEST_SIZE } }
}

/** 寶箱裡面放東西的地方（箱子的座標） */
export const CHEST_INSIDE = V(0, (0.1 + 0.005) * CHEST_SCALE, 0)
export const CHEST_LID = at(0, CHEST_SIZE.h, -CHEST_SIZE.d / 2) // 蓋子轉軸的位置
