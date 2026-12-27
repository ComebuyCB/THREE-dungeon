import * as THREE from 'three'

/**
 * 施法（X 點亮）的時間軸：右手舉高、念咒語，舉滿 cast 秒的那一刻生效（onCast），再放下來
 * 手上有東西 = 連東西一起舉起來（itemManager.js 的 castLift），空手 = 人物的右手舉起來（avatar.js）；這裡只畫手上越來越亮的光
 */
const TIME = { rise: 0.3, cast: 1, away: 1.4 } // 秒：舉到最高、生效、放下
const FLASH = 0.35 // 生效的那一刻閃一下幾秒
export const CAST_AT = new THREE.Vector3(0.2, 0.02, -0.5) // 第一人稱空手時，手掌舉到鏡頭座標的哪裡

export class CastHand {
  constructor(options) {
    const def = {
      scene: null,
      camera: null,
      itemManager: null, // 手上的物件（held）
      onCast: null, // () → 舉滿了：點亮火把
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffb35a, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }))
    this.glow.visible = false
    this.scene.add(this.glow)

    // 4. setup runtime state
    this.time = -1 // < 0 = 沒有在施法
  }

  // public

  get isPlaying() {
    return this.time >= 0
  }

  /** 手舉多高：0 ~ 1 */
  get lift() {
    const { time: t } = this
    if (t < 0) return 0
    const { smoothstep } = THREE.MathUtils
    return smoothstep(t, 0, TIME.rise) * (1 - smoothstep(t, TIME.cast + 0.05, TIME.away))
  }

  /** 開始（正在施法就不理）；回傳有沒有開始 */
  play() {
    if (this.isPlaying) return false
    this.time = 0
    this.isCast = false
    return true
  }

  /** 中斷（換一座地下城） */
  stop() {
    this.time = -1
    this.glow.visible = false
  }

  update(delta) {
    if (!this.isPlaying) return
    this.time += delta
    const t = this.time
    if (!this.isCast && t >= TIME.cast) {
      this.isCast = true
      this.onCast?.()
    }
    if (t >= TIME.away) {
      this.stop()
      return
    }
    // 光：念咒時越來越亮，生效時往外散開
    const { glow, camera } = this
    const charge = Math.min(1, t / TIME.cast)
    const flash = t < TIME.cast ? 0 : Math.min(1, (t - TIME.cast) / FLASH)
    glow.visible = flash < 1
    glow.material.opacity = charge ** 1.5 * 0.75 * (1 - flash)
    glow.scale.setScalar(0.1 + charge * 0.22 + flash * 0.5)
    const { held } = this.itemManager
    if (held) glow.position.copy(held.object.position)
    else glow.position.copy(CAST_AT).applyQuaternion(camera.quaternion).add(camera.position) // 第三人稱：avatar.js 移到手掌上
  }
}

/** 中間亮、往外淡掉的圓 */
function glowTexture() {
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
