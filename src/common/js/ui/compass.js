const SIDES = ['北', '東', '南', '西']
const R = 21 // 字離中心多遠（像素）

/** Compass：畫面最上方的羅盤：畫面的上 = 現在面向的方向，紅色指針一直指著北邊（跟地圖一樣，地圖的上面 = 北） */
export class Compass {
  constructor(el = '.js-compass') {
    this.el = document.querySelector(el)
    this.needleEl = this.el.querySelector('.js-compass-needle')
    this.sideEls = SIDES.map(text => this.el.appendChild(Object.assign(document.createElement('b'), { textContent: text })))
  }

  // public

  /** 每個畫面：yaw = 玩家面向（世界的前方 = (-sin yaw, -cos yaw)，北 = +z、東 = -x） */
  update(yaw) {
    if (yaw === this.yaw) return
    this.yaw = yaw
    const north = -Math.atan2(Math.sin(yaw), -Math.cos(yaw)) // 北邊在畫面上往右轉多少
    this.needleEl.style.transform = `rotate(${north}rad)`
    this.sideEls.forEach((el, k) => {
      const angle = north + (k * Math.PI) / 2
      el.style.transform = `translate(${(Math.sin(angle) * R).toFixed(1)}px, ${(-Math.cos(angle) * R).toFixed(1)}px)`
    })
  }
}
