import * as THREE from 'three'

/**
 * WallMarks：玩家自己在牆上、地上刻的記號（按 F：對準前面 3 m 內的牆或地板，刻一個白色的叉叉）
 * 迷路的時候自己留記號；小地圖上也看得到（白色叉叉）。最多 MAX 個，超過就把最舊的拿掉；換地圖就清掉
 * 材質接火把光（main.js 用 torchLights.applyTo），暗的地方看不清楚，要靠火光
 */
const MAX = 30
const SIZE = 0.42 // 記號多大（公尺）
const REACH = 3 // 多遠以內刻得到

export class WallMarks {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      dungeon: null, // DungeonBuilder
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.group = new THREE.Group()
    this.group.name = 'wallMarks'
    this.scene.add(this.group)
    this.geometry = new THREE.PlaneGeometry(SIZE, SIZE)
    this.material = new THREE.MeshStandardMaterial({ map: drawMark(), color: 0xe6e0d2, roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 })
    this.marks = [] // { mesh, position }
    this.raycaster = new THREE.Raycaster()
    this.raycaster.far = REACH
  }

  // public

  /** 刻一個記號：camera 對準的牆或地板；回傳有沒有刻上去 */
  carve(camera) {
    const near = this.dungeon.layout.tileSize / 2 + REACH // 只找玩家旁邊的圖塊（合併的網格很大，全部找會卡）
    const { x, z } = camera.position
    const meshes = this.dungeon.tiles.filter(t => Math.max(Math.abs(t.cell.x - x), Math.abs(t.cell.z - z)) < near).flatMap(t => t.group.children.filter(m => m.isMesh && ['wall', 'floor', 'mortar', 'dirt'].includes(m.name)))
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), camera)
    const hit = this.raycaster.intersectObjects(meshes, false)[0]
    if (!hit?.face) return false
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
    const mesh = new THREE.Mesh(this.geometry, this.material)
    mesh.position.copy(hit.point).addScaledVector(normal, 0.015)
    mesh.lookAt(hit.point.clone().add(normal))
    mesh.rotateZ(Math.random() * 0.6 - 0.3)
    this.group.add(mesh)
    this.marks.push({ mesh, position: mesh.position })
    if (this.marks.length > MAX) this.group.remove(this.marks.shift().mesh)
    return true
  }

  /** 換地圖：全部清掉 */
  clear() {
    this.marks.forEach(m => this.group.remove(m.mesh))
    this.marks = []
  }
}

/** 粉筆刻的叉叉：幾條歪歪的白線，有點斷斷續續 */
function drawMark() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.lineCap = 'round'
  const stroke = (x0, y0, x1, y1) => {
    for (let k = 0; k < 3; k++) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.45 + Math.random() * 0.4})`
      ctx.lineWidth = 4 + Math.random() * 5
      ctx.beginPath()
      const j = () => Math.random() * 6 - 3
      ctx.moveTo(x0 + j(), y0 + j())
      ctx.lineTo((x0 + x1) / 2 + j(), (y0 + y1) / 2 + j())
      ctx.lineTo(x1 + j(), y1 + j())
      ctx.stroke()
    }
  }
  stroke(22, 20, 106, 108)
  stroke(104, 18, 24, 110)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
