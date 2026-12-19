import * as THREE from 'three'

/**
 * 彈指的動畫：左手從畫面左下抬起來、中指擦過拇指往下拍（啪）、指尖冒一點火星，再放下去
 * 時間（秒）：rise 抬起來、snap 彈下去的那一刻（onSnap：點亮火把、聲音）、hold 停一下、away 放下去
 */
const TIME = { rise: 0.2, snap: 0.32, hold: 0.62, away: 0.9 }
const AT = new THREE.Vector3(-0.2, -0.17, -0.42) // 手在鏡頭座標的位置（左下前方）
const DOWN = 0.26 // 抬起來之前在下面多少
const TURN = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.25, 0.55, 0.15)) // 手掌稍微朝右、朝鏡頭

export class SnapHand {
  constructor(options) {
    const def = {
      scene: null,
      camera: null,
      applyLight: null, // (materials) → 接上火把的燈光
      onSnap: null, // () → 彈下去的那一刻
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup
    this.materials = { skin: new THREE.MeshStandardMaterial({ color: 0xa8714f, roughness: 0.62 }) }
    this.applyLight?.(this.materials)
    this.hand = createHand(this.materials.skin)
    this.hand.group.visible = false
    this.scene.add(this.hand.group)
    this.spark = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTexture(), color: 0xffb35a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
    this.spark.visible = false
    this.scene.add(this.spark)

    // 4. setup runtime state
    this.time = -1 // < 0 = 沒有在彈
  }

  // public

  /** 正在彈指（還沒放下去） */
  get isPlaying() {
    return this.time >= 0
  }

  /** 彈一下（正在彈就不理）；回傳有沒有開始 */
  play() {
    if (this.isPlaying) return false
    this.time = 0
    this.isSnapped = false
    this.hand.group.visible = true
    return true
  }

  /** 每個畫面：跟著鏡頭 */
  update(delta) {
    if (!this.isPlaying) return
    this.time += delta
    const t = this.time
    if (t >= TIME.away) {
      this.time = -1
      this.hand.group.visible = false
      this.spark.visible = false
      return
    }
    const ease = x => THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(x, 0, 1), 0, 1)
    const lift = t < TIME.rise ? ease(t / TIME.rise) : 1 - ease((t - TIME.hold) / (TIME.away - TIME.hold))
    // 手指：彈之前中指壓著拇指（越壓越緊），彈下去 = 中指一下子拍到掌心、拇指往外滑
    const press = t < TIME.snap ? ease((t - TIME.rise * 0.5) / (TIME.snap - TIME.rise * 0.5)) : 0
    const snap = t < TIME.snap ? 0 : ease((t - TIME.snap) / 0.05)
    const { fingers, thumb, group } = this.hand
    fingers.index.rotation.x = 0.35 + snap * 0.25
    fingers.middle.rotation.x = 0.75 + press * 0.12 + snap * 0.95
    fingers.ring.rotation.x = 1.45
    fingers.pinky.rotation.x = 1.55
    thumb.rotation.set(0.5 - snap * 0.25, 0, -0.75 + press * 0.1 - snap * 0.55)
    // 跟著鏡頭
    const { camera } = this
    camera.updateMatrixWorld()
    group.position.set(AT.x, AT.y - (1 - lift) * DOWN, AT.z).applyMatrix4(camera.matrixWorld)
    group.quaternion.copy(camera.quaternion).multiply(TURN)
    if (!this.isSnapped && t >= TIME.snap) {
      this.isSnapped = true
      this.onSnap?.()
    }
    // 火星：中指尖彈下去的地方亮一下
    const flash = t >= TIME.snap ? Math.max(0, 1 - (t - TIME.snap) / 0.28) : 0
    this.spark.visible = flash > 0
    if (flash > 0) {
      group.updateMatrixWorld()
      this.hand.tip.getWorldPosition(this.spark.position)
      this.spark.scale.setScalar(0.03 + (1 - flash) * 0.07)
      this.spark.material.opacity = flash
    }
  }
}

/** 左手：手掌（手指朝上）+ 四根手指（指根可以彎）+ 拇指；手指彎 = 繞 x 轉，指尖往鏡頭那邊（掌心）彎 */
function createHand(skin) {
  const group = new THREE.Group()
  group.name = 'snapHand'
  const add = (parent, geometry, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, skin)
    mesh.position.set(x, y, z)
    parent.add(mesh)
    return mesh
  }
  add(group, new THREE.BoxGeometry(0.074, 0.08, 0.024, 2, 2, 1), 0, 0, 0) // 手掌
  const finger = (x, length) => {
    const knuckle = new THREE.Group()
    knuckle.position.set(x, 0.04, 0)
    add(knuckle, new THREE.CapsuleGeometry(0.0085, length, 4, 8), 0, length / 2 + 0.006, 0)
    group.add(knuckle)
    return knuckle
  }
  const fingers = { index: finger(0.026, 0.048), middle: finger(0.008, 0.054), ring: finger(-0.01, 0.05), pinky: finger(-0.027, 0.04) } // 左手掌心朝鏡頭：拇指在右邊
  const thumb = new THREE.Group()
  thumb.position.set(0.034, -0.018, 0.006)
  const bone = add(thumb, new THREE.CapsuleGeometry(0.0095, 0.042, 4, 8), 0, 0.027, 0)
  const tip = new THREE.Object3D() // 拇指尖：火星從這裡冒出來
  tip.position.set(0, 0.026, 0.008)
  bone.add(tip)
  group.add(thumb)
  group.traverse(obj => {
    obj.renderOrder = 10
    obj.frustumCulled = false
  })
  return { group, fingers, thumb, tip }
}

/** 火星：中間亮、往外淡掉的圓 */
function sparkTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const g = canvas.getContext('2d')
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grad.addColorStop(0, 'rgba(255,255,230,1)')
  grad.addColorStop(0.3, 'rgba(255,190,90,.8)')
  grad.addColorStop(1, 'rgba(255,120,30,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
