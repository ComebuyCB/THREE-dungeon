import * as THREE from 'three'
import { getCaveReverb } from '../audio/caveReverb.js'

/**
 * 合成腳步聲的微調（設定面板「玩家 → 腳步聲微調」，main.js 的 step* 設定）
 * - 石板：thump = 悶響（低通雜訊）音量、body = 低頻「咚」音量、pitch = 「咚」的起始音高（Hz，往下掉到一半左右）、tail = 尾音拉長多少（1 = 原本，只拉長後面小聲的部分）
 * - 土：thump = 悶響音量（土上沒有石板的聲音）、tail 同上；rustle = 沙沙聲音量倍率、rustlePitch = 沙沙聲音高倍率
 */
export const STEP_TUNE = {
  stone: { thump: 0.35, body: 0.06, pitch: 70, tail: 1.5 },
  soil: { thump: 0.5, tail: 1, rustle: 0.75, rustlePitch: 1 },
  thump: { walk: 1, run: 0.6, crouch: 0.5 }, // 悶響（石板、土都是）依移動方式再乘的倍率：跑步一踩就走、蹲走躡手躡腳，都比較沒有踏實的悶響（跑步整體還是比較大聲：levels）
}

/**
 * Footsteps：腳步聲
 * 沒有給音檔時用 Web Audio 即時合成（石板地）：
 *   腳跟：低沉的悶響（低通雜訊 + 往下掉音高的低頻正弦波）+ 鞋底擦地（帶通雜訊），最後整體過低通（悶）
 *   腳尖：腳跟之後 50 ~ 80 ms，比較輕的第二下
 *   碎石：落地後幾十毫秒內幾個很短的高頻小聲響
 * 每一步的音高、音色、音量都隨機變化一點，左右腳稍微偏左 / 偏右
 * 給了音檔（urls）且載入完成：改成每步隨機挑一個音檔播放（播放速度稍微隨機）
 *
 * 跟 TorchSounds 共用 three.js 的 AudioContext（同一個 resume 就能播放）
 */
export class Footsteps {
  constructor(options) {
    const def = {
      urls: [], // 腳步音檔（例如 ['./src/sound/step_01.mp3', ...]）；空 = 用合成的
      volume: 1, // 整體音量
      levels: { walk: 1, run: 1.25, crouch: 0.4 }, // 每種狀態的音量倍率
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. internal state
    this.ctx = THREE.AudioContext.getContext()
    this.master = this.ctx.createGain()
    this.master.connect(getCaveReverb().input) // 經過洞穴的回音
    this.muffle = this.ctx.createBiquadFilter() // 合成的聲音整體再過一道低通：比較悶（音檔不經過這裡）
    this.muffle.type = 'lowpass'
    this.muffle.frequency.value = 900
    this.muffle.Q.value = 0.5
    this.muffle.connect(this.master)
    this.soft = this.ctx.createBiquadFilter() // 踩在土上：沙沙聲要留一點高音，低通放寬
    this.soft.type = 'lowpass'
    this.soft.frequency.value = 1800 // 沙沙聲壓低一點（不要太尖）
    this.soft.Q.value = 0.5
    this.soft.connect(this.master)
    this.noise = this._createNoise()
    this.tune = { stone: { ...STEP_TUNE.stone }, soil: { ...STEP_TUNE.soil }, thump: { ...STEP_TUNE.thump } } // 設定面板改這裡
    this.buffers = []
    this.isLeft = false
    this.setVolume(this.volume)
    if (this.urls.length) this._loadSamples()
  }

  // public

  setVolume(volume) {
    this.volume = volume
    this.master.gain.value = volume
  }

  /**
   * 踩一步：mode = 'walk' | 'run' | 'crouch'；音量依 levels，跑步的碎石聲多一點
   * place = 別的玩家踩的：{ gain = 遠近（0 ~ 1）, pan = 從左邊（-1）還是右邊（1）傳來 }
   */
  step({ mode = 'walk', surface = 'stone', place = null } = {}) {
    const isRun = mode === 'run'
    if (this.ctx.state !== 'running') return
    this.isLeft = !this.isLeft
    const pan = this.ctx.createStereoPanner()
    pan.pan.value = place ? place.pan : (this.isLeft ? -1 : 1) * rand(0.08, 0.18)
    const level = this.ctx.createGain()
    level.gain.value = (this.levels[mode] ?? 1) * (place?.gain ?? 1)
    const t = this.ctx.currentTime + 0.005
    const isSample = this.buffers.length > 0
    const isSoil = surface === 'soil' && !isSample
    pan.connect(level).connect(isSample ? this.master : isSoil ? this.soft : this.muffle)
    this.tail = (isSoil ? this.tune.soil : this.tune.stone).tail
    this.thumpScale = this.tune.thump[mode] ?? 1
    if (isSample) {
      this._playSample(pan, t, isRun)
      return
    }
    const weight = rand(0.85, 1.1)
    if (isSoil) {
      this._soil(pan, t, weight, isRun)
      return
    }
    this._impact(pan, t, weight, rand(0.8, 0.95))
    this._impact(pan, t + rand(0.05, 0.08) * (isRun ? 0.7 : 1), weight * rand(0.3, 0.45), rand(0.9, 1.05)) // 腳尖
    this._grit(pan, t + 0.01, isRun ? rand(4, 8) : rand(2, 5))
  }

  /** 只有踩在土上的「沙沙」聲（沒有悶悶的落地聲）：裝土壤用，跟走路的沙沙聲一模一樣 */
  rustle() {
    if (this.ctx.state !== 'running' || this.buffers.length) return
    const pan = this.ctx.createStereoPanner()
    const level = this.ctx.createGain()
    level.gain.value = (this.levels.walk ?? 1) * 2 // 比走路大聲 2 倍
    pan.connect(level).connect(this.soft)
    this.tail = this.tune.soil.tail
    this._soil(pan, this.ctx.currentTime + 0.005, rand(0.85, 1.1), false, false)
  }

  // internal

  /** 一下落地：低頻悶響 + 擦地聲；tone = 音高倍率 */
  _impact(out, t, weight, tone) {
    const ctx = this.ctx
    // 悶響：低通雜訊
    const { stone } = this.tune
    this._noiseBurst(out, t, { type: 'lowpass', freq: 140 * tone, q: 1, gain: stone.thump * this.thumpScale * weight, attack: 0.004, decay: 0.1 })
    // 鞋底擦地：帶通雜訊
    this._noiseBurst(out, t, { type: 'bandpass', freq: rand(500, 900) * tone, q: 0.8, gain: 0.14 * weight, attack: 0.003, decay: 0.05 })
    // 身體重量：往下掉音高的低頻
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(stone.pitch * tone, t)
    osc.frequency.exponentialRampToValueAtTime(stone.pitch * 0.51 * tone, t + 0.09)
    gain.gain.setValueAtTime(0.0001, t)
    if (!(stone.body > 0.0002)) return
    gain.gain.exponentialRampToValueAtTime(stone.body * weight, t + 0.005)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1)
    osc.connect(gain).connect(out)
    osc.start(t)
    osc.stop(t + 0.12)
  }

  /**
   * 踩在土上：悶一點的落地聲，加上一陣「沙沙」的摩擦聲（好幾段高頻雜訊疊在一起，比石板上的長、軟）
   * （試做的版本：不好聽的話 step 不要傳 surface 就回到原本的聲音）
   */
  _soil(out, t, weight, isRun, isThump = true) {
    const { soil } = this.tune
    if (isThump) this._noiseBurst(out, t, { type: 'lowpass', freq: rand(90, 130), q: 0.7, gain: soil.thump * this.thumpScale * weight, attack: 0.006, decay: 0.1 })
    const scuffs = isRun ? rand(4, 6) : rand(3, 4)
    for (let k = 0; k < Math.round(scuffs); k++) {
      this._noiseBurst(out, t + rand(0, 0.03), { type: 'bandpass', freq: rand(650, 1500) * soil.rustlePitch, q: rand(0.6, 1.1), gain: rand(0.045, 0.08) * soil.rustle * weight, attack: rand(0.004, 0.01), decay: rand(0.06, 0.12) }) // 跟落地同時：不要晚一拍
    }
    this._noiseBurst(out, t + rand(0.015, 0.03), { type: 'bandpass', freq: rand(900, 1300) * soil.rustlePitch, q: 0.6, gain: 0.035 * soil.rustle * weight, attack: 0.01, decay: 0.12 }) // 腳尖拖過土面
  }

  /** 碎石：幾個很短的高頻小聲響 */
  _grit(out, t, count) {
    for (let k = 0; k < Math.round(count); k++) {
      this._noiseBurst(out, t + rand(0, 0.06), { type: 'bandpass', freq: rand(900, 1800), q: 0.7, gain: rand(0.03, 0.08), attack: 0.001, decay: rand(0.008, 0.02) })
    }
  }

  /** 一段濾波後的雜訊，指數衰減 */
  _noiseBurst(out, t, { type, freq, q, gain, attack, decay }) {
    if (!(gain > 0.0002)) return // 音量 0（設定面板調到 0）：不發聲（指數衰減不能到 0，會出錯）
    const ctx = this.ctx
    const tail = decay * 4 * (this.tail ?? 1) // 從開頭到完全消失：開頭照原本的速度降到 1/4，之後小聲的尾巴拉長
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = freq
    filter.Q.value = q
    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, t)
    env.gain.exponentialRampToValueAtTime(gain, t + attack)
    env.gain.exponentialRampToValueAtTime(gain * 0.25, t + attack + decay * 1.4)
    env.gain.exponentialRampToValueAtTime(0.0001, t + attack + Math.max(decay * 1.5, tail))
    src.connect(filter).connect(env).connect(out)
    const length = Math.min(this.noise.duration * 0.95, attack + Math.max(decay * 1.5, tail) + 0.02) // 雜訊只有 1 秒長
    src.start(t, Math.random() * (this.noise.duration - length), length)
  }

  _playSample(out, t, isRun) {
    const src = this.ctx.createBufferSource()
    src.buffer = this.buffers[Math.floor(Math.random() * this.buffers.length)]
    src.playbackRate.value = rand(0.92, 1.08)
    const gain = this.ctx.createGain()
    gain.gain.value = rand(0.8, 1)
    src.connect(gain).connect(out)
    src.start(t)
  }

  _createNoise() {
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let k = 0; k < data.length; k++) data[k] = Math.random() * 2 - 1
    return buffer
  }

  _loadSamples() {
    const loader = new THREE.AudioLoader()
    this.urls.forEach(url => loader.load(url, buffer => this.buffers.push(buffer)))
  }
}

function rand(min, max) {
  return min + Math.random() * (max - min)
}
