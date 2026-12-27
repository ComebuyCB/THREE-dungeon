import * as THREE from 'three'
import { getCaveReverb } from '../audio/caveReverb.js'

const HOLD = 3 // 「最大」是最近幾秒內的
const FLOOR = -60 // 音量條最左邊（dB）；最右邊是 0 dB
const SAMPLES = 4096 // 一次量多長（48 kHz 約 0.085 秒）：比一個畫面長，短促的聲音也不會漏掉
const SQUASHED = 10 // 限制器壓低超過幾 dB 就變紅（聲音太大，會被壓扁）
const TEXT_EVERY = 0.1 // 數字多久更新一次（秒），太快會看不清楚

/**
 * SoundMeter：音量計（除錯用，右下角），調整各個聲音的大小時參考
 * - 量的是最後真正播出去的聲音（全部混在一起，含回音、限制器）
 * - 音量條、數字 = 平均音量（RMS，比瞬間的峰值接近耳朵聽到的大小），直線 = 最近 3 秒最大的音量
 * - 聲音太大、被限制器壓低很多（SQUASHED）時，最近 3 秒內顯示紅色；有限制器所以不會破音，但聽起來會扁掉
 * 時間用聲音的時鐘（AudioContext）：暫停時聲音停住，數字也停在原地
 */
export class SoundMeter {
  constructor(el) {
    this.el = el
    this.nowEl = el.querySelector('.js-sound-now')
    this.maxEl = el.querySelector('.js-sound-max')
    this.ctx = THREE.AudioContext.getContext()
    // 左右聲道分開量：混成單聲道的話，偏一邊的聲音會變小
    this.master = getCaveReverb().master
    const splitter = this.ctx.createChannelSplitter(2)
    this.master.output.connect(splitter)
    this.analysers = [0, 1].map(channel => {
      const analyser = this.ctx.createAnalyser()
      analyser.fftSize = SAMPLES
      splitter.connect(analyser, channel)
      return analyser
    })
    this.data = new Float32Array(SAMPLES)
    this.history = [] // 最近 HOLD 秒：{ time, level（dB）, isLoud }
    this.textTime = -1
  }

  /** 每個畫面 */
  update() {
    if (this.el.hidden || this.ctx.state !== 'running') return
    const time = this.ctx.currentTime
    const level = this._measure()
    const isLoud = this.master.getReduction() > SQUASHED
    this.history = this.history.filter(h => time - h.time < HOLD)
    this.history.push({ time, level, isLoud })
    const max = Math.max(...this.history.map(h => h.level))
    this.el.style.setProperty('--level', ratio(level))
    this.el.style.setProperty('--max', ratio(max))
    this.el.classList.toggle('is_loud', this.history.some(h => h.isLoud))
    if (time - this.textTime < TEXT_EVERY) return
    this.textTime = time
    this.nowEl.textContent = format(level)
    this.maxEl.textContent = format(max)
  }

  // internal

  /** 現在的平均音量（dB） */
  _measure() {
    let sum = 0
    this.analysers.forEach(analyser => {
      analyser.getFloatTimeDomainData(this.data)
      for (const v of this.data) sum += v * v
    })
    return 10 * Math.log10(sum / (SAMPLES * 2) + 1e-12)
  }
}

/** dB → 音量條的位置 0 ~ 1 */
function ratio(level) {
  return Math.min(1, Math.max(0, 1 - level / FLOOR)).toFixed(3)
}

function format(level) {
  return level <= FLOOR ? '靜音' : `${level.toFixed(1)} dB`
}
