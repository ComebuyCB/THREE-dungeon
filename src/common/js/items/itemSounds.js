import * as THREE from 'three'

/** ItemSounds：遊戲物件的聲音，用 Web Audio 即時合成（目前只有喝藥水：拔軟木塞、一口一口吞） */
export class ItemSounds {
  constructor() {
    this.ctx = THREE.AudioContext.getContext() // 跟腳步聲、火聲共用
    this.master = this.ctx.createGain()
    this.master.connect(this.ctx.destination)
  }

  // public

  setVolume(volume) {
    this.master.gain.value = volume
  }

  /** 拔開軟木塞：「啵」 */
  pop() {
    this._tone({ from: 260, to: 720, length: 0.07, gain: 0.3 })
  }

  /** 吞一口：「咕嚕」 */
  gulp() {
    const tone = 0.9 + Math.random() * 0.2
    this._tone({ from: 210 * tone, to: 95 * tone, length: 0.11, gain: 0.4 })
    this._tone({ from: 130 * tone, to: 250 * tone, length: 0.09, gain: 0.22, delay: 0.1 })
  }

  // internal

  _tone({ from, to, length, gain, delay = 0 }) {
    if (this.ctx.state !== 'running') return
    const t = this.ctx.currentTime + 0.005 + delay
    const osc = this.ctx.createOscillator()
    const env = this.ctx.createGain()
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + length)
    env.gain.setValueAtTime(0.0001, t)
    env.gain.exponentialRampToValueAtTime(gain, t + length * 0.25)
    env.gain.exponentialRampToValueAtTime(0.0001, t + length * 1.4)
    osc.connect(env).connect(this.master)
    osc.start(t)
    osc.stop(t + length * 1.5)
  }
}
