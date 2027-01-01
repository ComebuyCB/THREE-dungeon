import * as THREE from 'three'

const SIZE = 0.62 // 叉叉多大（公尺）
const FAR = 8 // 跟隨時透視的那一份：比這個遠（公尺）就跟著放大，遠遠的也看得清楚
export const BEAM = { height: 1.9, top: 0.02, bottom: 0.07 } // 往上的那一道光：多高、上下多粗（半徑，公尺）
const AIM = { reach: 8, r: 0.35, under: 0.7 } // 對準標記：多遠以內、準心離光束多近；站在標記上（水平距離 under 以內）也算
const MAX = 30
const BLINK = 1.1 // 幾秒閃一次

/**
 * Marks：玩家放在地上的標記（按 T：放在自己腳下；對著標記再按一次 = 拿掉）：一直閃爍的叉叉，往上發出一道光，不用火光也看得到
 * 多人時大家共用（multiplayer.js 傳送），顏色 = 放的人的顏色，誰都可以拿掉；最多 MAX 個；換地圖就清掉
 * 跟隨（大地圖上按 E）：隔著牆也看得到，畫面上有箭頭指著它（ui/markPointer.js）
 */
export class Marks {
  constructor({ scene }) {
    this.group = new THREE.Group()
    this.group.name = 'marks'
    scene.add(this.group)
    this.list = [] // { id, position, color, object, ghost }
    this.followed = null
    this.time = 0
    this.materials = new Map() // 顏色 → { cross, beam, ghostCross, ghostBeam }
    const bar = new THREE.PlaneGeometry(SIZE, SIZE * 0.17).rotateX(-Math.PI / 2)
    this.bars = [Math.PI / 4, -Math.PI / 4].map(angle => bar.clone().rotateY(angle))
    this.beam = new THREE.CylinderGeometry(BEAM.top, BEAM.bottom, BEAM.height, 12, 1, true).translate(0, BEAM.height / 2, 0)
    this.fade = drawFade()
  }

  // public

  /** 放一個；超過 MAX 就回傳最舊的那一個（要拿掉的） */
  add({ id, x, y, z, color }) {
    if (this.find(id)) return null
    const { cross, beam, ghostCross, ghostBeam } = this._materialsOf(color)
    const object = this._build(cross, beam)
    const ghost = this._build(ghostCross, ghostBeam) // 跟隨時隔著牆也看得到的那一份
    ghost.visible = false
    ghost.children.forEach(mesh => (mesh.renderOrder = 50))
    object.position.set(x, y + 0.02, z)
    object.add(ghost)
    this.group.add(object)
    this.list.push({ id, color, object, ghost, position: object.position })
    return this.list.length > MAX ? this.list[0] : null
  }

  find(id) {
    return this.list.find(mark => mark.id === id) ?? null
  }

  remove(mark) {
    if (!mark) return
    if (this.followed === mark) this.follow(null)
    this.group.remove(mark.object)
    this.list = this.list.filter(other => other !== mark)
  }

  /** 換地圖：全部清掉 */
  clear() {
    ;[...this.list].forEach(mark => this.remove(mark))
  }

  /** 跟隨這一個（null = 不跟了） */
  follow(mark) {
    if (this.followed) this.followed.ghost.visible = false
    this.followed = mark
    if (mark) mark.ghost.visible = true
  }

  /** 準心對著哪一個標記（或正站在上面）；canSee(from, to) = 中間沒有牆；沒有 = null */
  aimed(camera, feet, canSee) {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
    const ray = new THREE.Ray(camera.position, forward)
    const near = this.list.map(mark => {
      const { position } = mark
      const under = Math.hypot(position.x - feet.x, position.z - feet.z)
      if (under < AIM.under && Math.abs(position.y - feet.y) < 1) return { mark, distance: under }
      const at = new THREE.Vector3()
      const off = Math.sqrt(Math.max(0, ray.distanceSqToSegment(position, position.clone().setY(position.y + BEAM.height * 0.7), at))) // 剛好對準時會算出一點點負的
      const distance = at.distanceTo(camera.position)
      return off < AIM.r && distance < AIM.reach && canSee(camera.position, position) ? { mark, distance } : null
    }).filter(Boolean)
    return near.sort((a, b) => a.distance - b.distance)[0]?.mark ?? null
  }

  /** 每個畫面：閃爍；eye = 眼睛的位置 */
  update(delta, eye) {
    if (!this.list.length) return
    this.followed?.ghost.scale.setScalar(Math.max(1, this.followed.position.distanceTo(eye) / FAR))
    this.time += delta
    const light = 0.5 + 0.5 * Math.cos((this.time / BLINK) * Math.PI * 2)
    this.materials.forEach(({ cross, beam, ghostCross, ghostBeam }) => {
      cross.opacity = 0.2 + light * 0.8
      beam.opacity = 0.12 + light * 0.3
      ghostCross.opacity = 0.25 + light * 0.6
      ghostBeam.opacity = 0.25 + light * 0.45
    })
  }

  /** 載入時先編譯材質用的 */
  createSamples() {
    const { cross, beam, ghostCross, ghostBeam } = this._materialsOf('#ffffff')
    return [this._build(cross, beam), this._build(ghostCross, ghostBeam)]
  }

  // internal

  _build(cross, beam) {
    const group = new THREE.Group()
    group.add(...this.bars.map(bar => new THREE.Mesh(bar, cross)), new THREE.Mesh(this.beam, beam))
    return group
  }

  _materialsOf(color) {
    if (!this.materials.has(color)) {
      const bright = { color, toneMapped: false } // 不受亮度曲線影響，顏色才不會變白
      const cross = new THREE.MeshBasicMaterial({ ...bright, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 })
      const beam = new THREE.MeshBasicMaterial({ ...bright, map: this.fade, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })
      const seeThrough = { depthTest: false, fog: false }
      this.materials.set(color, { cross, beam, ghostCross: Object.assign(cross.clone(), seeThrough), ghostBeam: Object.assign(beam.clone(), seeThrough) })
    }
    return this.materials.get(color)
  }
}

/** 光束：下面亮，往上慢慢消失 */
function drawFade() {
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  const fade = ctx.createLinearGradient(0, 64, 0, 0)
  fade.addColorStop(0, 'rgba(255, 255, 255, 1)')
  fade.addColorStop(0.5, 'rgba(255, 255, 255, .45)')
  fade.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, 4, 64)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
