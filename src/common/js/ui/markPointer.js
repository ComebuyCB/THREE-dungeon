import * as THREE from 'three'
import { BEAM } from '../dungeon/marks.js'

const EDGE = { x: 0.36, y: 0.33 } // 不在畫面裡時，箭頭在畫面中心往外多遠的橢圓上（畫面寬、高的幾倍）

/** MarkPointer：正在跟隨的標記在哪裡：看得到的方向 = 箭頭在它上面往下指，在畫面外 = 箭頭在畫面邊緣指著那一邊；旁邊寫幾公尺 */
export class MarkPointer {
  constructor(el = '.js-mark-pointer') {
    this.el = document.querySelector(el)
    this.arrowEl = this.el.querySelector('svg')
    this.textEl = this.el.querySelector('span')
  }

  // public

  /** 每個畫面：camera = 現在算圖的鏡頭；feet = 玩家的位置；mark = 沒有在跟隨就是 null */
  update(mark, camera, feet) {
    if (this.el.hidden !== !mark) this.el.hidden = !mark
    if (!mark) return
    const at = mark.position.clone()
    at.y += BEAM.height * mark.ghost.scale.y // 光束的最上面
    at.applyMatrix4(camera.matrixWorldInverse)
    const isFront = at.z < -0.1
    const angle = Math.atan2(at.y, at.x)
    const screen = isFront ? at.clone().applyMatrix4(camera.projectionMatrix) : null
    const isSeen = screen && Math.abs(screen.x) < 0.9 && Math.abs(screen.y) < 0.8
    const [x, y] = isSeen ? [screen.x / 2, -screen.y / 2] : [Math.cos(angle) * EDGE.x, -Math.sin(angle) * EDGE.y]
    this.el.classList.toggle('is_seen', !!isSeen)
    this.el.style.left = `${(x + 0.5) * 100}%`
    this.el.style.top = `${(y + 0.5) * 100}%`
    this.el.style.color = mark.color
    this.arrowEl.style.transform = `rotate(${isSeen ? 180 : 90 - THREE.MathUtils.radToDeg(angle)}deg)` // 圖案朝上
    const text = `${Math.round(Math.hypot(mark.position.x - feet.x, mark.position.z - feet.z))} m`
    if (this.textEl.textContent !== text) this.textEl.textContent = text
  }
}
