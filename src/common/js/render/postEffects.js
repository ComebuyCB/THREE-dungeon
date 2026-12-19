import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

/**
 * PostEffects：環境遮蔽（GTAO）—— 角落、牆腳、東西貼地的地方自然變暗
 * 開著時：畫面先畫到貼圖 → 算遮蔽 → 最後一道套用色調、轉成螢幕顏色（OutputPass）
 * 關著時（amount = 0）：直接 renderer.render，跟原本一樣
 * userData.noAO 的物件（天空、火焰）不參與遮蔽的計算
 */
export class PostEffects {
  constructor(options) {
    const def = {
      renderer: null,
      scene: null,
      camera: null,
      amount: 1, // 遮蔽強度（0 = 關掉）
      radius: 0.6, // 遮蔽範圍（公尺）
      samples: 4, // 有反鋸齒時的多重取樣（0 = 沒有）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. internal state
    this.composer = null
  }

  // public

  configure({ amount = this.amount, radius = this.radius } = {}) {
    Object.assign(this, { amount, radius })
    if (!this.amount) return
    this._ensure()
    this.gtao.blendIntensity = Math.min(1, this.amount)
    this.gtao.updateGtaoMaterial({ radius: this.radius, distanceExponent: 1, thickness: 1, scale: Math.max(1, this.amount), samples: 16, distanceFallOff: 1 })
  }

  /** 視窗大小、解析度改變時 */
  setSize(width, height) {
    if (!this.composer) return
    this.composer.setPixelRatio(this.renderer.getPixelRatio())
    this.composer.setSize(width, height)
  }

  render() {
    if (!this.amount) return this.renderer.render(this.scene, this.camera)
    this.composer.render()
  }

  // internal

  _ensure() {
    if (this.composer) return
    const { renderer, scene, camera } = this
    const size = renderer.getDrawingBufferSize(new THREE.Vector2())
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: renderer.getContext().getContextAttributes().antialias ? this.samples : 0 })
    this.composer = new EffectComposer(renderer, target)
    this.composer.addPass(new RenderPass(scene, camera))
    this.gtao = new GTAOPass(scene, camera, size.x, size.y)
    const hide = this.gtao.overrideVisibility.bind(this.gtao)
    this.gtao.overrideVisibility = () => {
      hide()
      scene.traverse(obj => obj.userData.noAO && (obj.visible = false))
    }
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 })
    this.composer.addPass(this.gtao)
    this.composer.addPass(new OutputPass())
    this.setSize(window.innerWidth, window.innerHeight)
  }
}
