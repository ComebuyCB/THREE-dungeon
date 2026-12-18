import * as THREE from 'three'

/** ItemSounds：遊戲物件的聲音，用 Web Audio 即時合成：喝藥水、裝瓶、點火、揮劍、鐵柵欄、完成任務 */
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

  /** 點著火：「呼」的一聲燒起來，接著劈啪幾下 */
  ignite() {
    this._noise({ type: 'bandpass', from: 300, to: 1500, q: 0.7, length: 0.55, gain: 0.75, attack: 0.3 })
    this._noise({ type: 'lowpass', from: 420, to: 130, q: 0.5, length: 0.9, gain: 0.8, attack: 0.12, delay: 0.12 })
    for (let k = 0; k < 7; k++) this.crackle(0.25 + Math.random() * 0.9)
  }

  /** 火星劈啪一下（正在點火） */
  crackle(delay = 0) {
    this._noise({ type: 'highpass', from: 1800 + Math.random() * 2600, q: 2, length: 0.02 + Math.random() * 0.025, gain: 0.15 + Math.random() * 0.2, delay })
  }

  /** 裝進瓶子裡：水聲、挖土聲（每次一小聲） */
  scoop(isWater) {
    if (isWater) {
      const tone = 0.8 + Math.random() * 0.7
      this._tone({ from: 380 * tone, to: 760 * tone, length: 0.07, gain: 0.12 })
      this._noise({ type: 'bandpass', from: 1100, to: 700, q: 1.5, length: 0.16, gain: 0.12 })
    } else this._noise({ type: 'bandpass', from: 900, to: 380, q: 0.8, length: 0.16, gain: 0.45 })
  }

  /** 揮劍劃過空氣；power 0 ~ 1 = 蓄力多少 */
  swing(power) {
    this._noise({ type: 'bandpass', from: 500, to: 1900 - power * 500, q: 1.6, length: 0.2 + power * 0.08, gain: 0.4 + power * 0.5, attack: 0.45 })
  }

  /** 劍敲到石頭 */
  clang(power) {
    ;[1, 2.76, 4.1, 5.4].forEach((k, n) => this._tone({ from: 620 * k, to: 612 * k, length: 0.4 / (n + 1) + 0.1, gain: (0.13 + power * 0.12) / (n + 1), attack: 0.004 }))
    this._noise({ type: 'highpass', from: 2500, q: 0.7, length: 0.06, gain: 0.3 })
  }

  /** 劍、瓶子放上去：「喀」 */
  put() {
    this._tone({ from: 900, to: 480, length: 0.05, gain: 0.2, attack: 0.005 })
    this._noise({ type: 'lowpass', from: 900, to: 300, q: 0.7, length: 0.1, gain: 0.35 })
  }

  /** 鐵柵欄往上拉 length 秒：低沉的摩擦、鐵鍊一格一格，最後卡住 */
  gate(length) {
    this._noise({ type: 'lowpass', from: 170, to: 240, q: 1.2, length, gain: 0.9, attack: 0.06 })
    this._noise({ type: 'bandpass', from: 520, to: 680, q: 5, length, gain: 0.35, attack: 0.1 })
    for (let t = 0.05; t < length - 0.1; t += 0.13 + Math.random() * 0.04) {
      const tone = 0.9 + Math.random() * 0.25
      this._tone({ from: 1250 * tone, to: 1050 * tone, length: 0.05, gain: 0.09, delay: t, attack: 0.003 })
      this._tone({ from: 310 * tone, to: 200 * tone, length: 0.06, gain: 0.16, delay: t, attack: 0.003 })
    }
    ;[190, 431, 713, 1180].forEach((hz, n) => this._tone({ from: hz, to: hz * 0.97, length: 0.7 / (n + 1), gain: 0.3 / (n + 1), delay: length, attack: 0.004 }))
    this._noise({ type: 'lowpass', from: 500, to: 90, q: 0.6, length: 0.35, gain: 1, delay: length })
  }

  /** 完成一項任務：兩個上升的鐘聲 */
  chime() {
    ;[523, 784].forEach((hz, n) => [1, 2, 3.01].forEach((k, m) => this._tone({ from: hz * k, to: hz * k, length: 0.9 / (m + 1), gain: 0.13 / (m + 1), delay: n * 0.16, attack: 0.01 })))
  }

  /** 逃生成功 */
  escape() {
    ;[392, 494, 587, 784].forEach((hz, n) => [1, 2].forEach((k, m) => this._tone({ from: hz * k, to: hz * k, length: 1.8, gain: 0.13 / (m * 2 + 1), delay: n * 0.2, attack: 0.04 })))
  }

  // internal

  /** 一段雜訊（風聲、火、摩擦）：經過濾波器，頻率從 from 滑到 to；attack = 前面多少比例是漸強 */
  _noise({ type, from, to = from, q = 1, length, gain, delay = 0, attack = 0.05 }) {
    if (this.ctx.state !== 'running') return
    this.noise ??= makeNoise(this.ctx)
    const t = this.ctx.currentTime + 0.005 + delay
    const source = this.ctx.createBufferSource()
    const filter = this.ctx.createBiquadFilter()
    const env = this.ctx.createGain()
    source.buffer = this.noise
    source.loop = true
    filter.type = type
    filter.Q.value = q
    filter.frequency.setValueAtTime(from, t)
    filter.frequency.exponentialRampToValueAtTime(to, t + length)
    env.gain.setValueAtTime(0.0001, t)
    env.gain.exponentialRampToValueAtTime(gain, t + Math.max(0.003, length * attack))
    env.gain.exponentialRampToValueAtTime(0.0001, t + length)
    source.connect(filter).connect(env).connect(this.master)
    source.start(t, Math.random() * 1.5)
    source.stop(t + length + 0.02)
  }

  _tone({ from, to, length, gain, delay = 0, attack = 0.25 }) {
    if (this.ctx.state !== 'running') return
    const t = this.ctx.currentTime + 0.005 + delay
    const osc = this.ctx.createOscillator()
    const env = this.ctx.createGain()
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + length)
    env.gain.setValueAtTime(0.0001, t)
    env.gain.exponentialRampToValueAtTime(gain, t + Math.max(0.003, length * attack))
    env.gain.exponentialRampToValueAtTime(0.0001, t + length * 1.4)
    osc.connect(env).connect(this.master)
    osc.start(t)
    osc.stop(t + length * 1.5)
  }
}

/** 兩秒的白雜訊 */
function makeNoise(ctx) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let k = 0; k < data.length; k++) data[k] = Math.random() * 2 - 1
  return buffer
}
