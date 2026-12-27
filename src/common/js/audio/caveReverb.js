import * as THREE from 'three'
import { createMasterOutput } from './masterOutput.js'

/**
 * 洞穴的回音：全部的聲音（腳步、物件、火）都接到這裡，再分成兩路送出去
 * - 原音（dry）
 * - 回音（wet）：先延遲一點點（聲音碰到石牆再回來），再過一個「洞穴的殘響」（程式產生的脈衝響應：
 *   前面幾下明顯的早期反射 + 慢慢消失的雜訊尾巴），最後用低通濾掉高音（石頭吸掉高頻，回音比較悶）
 * 共用 three.js 的 AudioContext，只建一次
 */

const LENGTH = 2.6 // 殘響多長（秒）
const DECAY = 3.2 // 尾巴消失得多快（越大越快）
const PRE_DELAY = 0.025 // 回音比原音晚多少（秒）
const TONE = 2600 // 回音的低通頻率（Hz）

let bus = null

/** 取得共用的回音：{ input（聲音接到這裡）, master（原音 + 回音合起來的最後一站，見 masterOutput.js）, setAmount(0 ~ 1) } */
export function getCaveReverb() {
  if (bus) return bus
  const ctx = THREE.AudioContext.getContext()
  const input = ctx.createGain()
  const delay = ctx.createDelay(0.2)
  delay.delayTime.value = PRE_DELAY
  const convolver = ctx.createConvolver()
  convolver.buffer = caveImpulse(ctx)
  const tone = ctx.createBiquadFilter()
  tone.type = 'lowpass'
  tone.frequency.value = TONE
  const wet = ctx.createGain()
  const master = createMasterOutput(ctx)
  input.connect(master.input)
  input.connect(delay).connect(convolver).connect(tone).connect(wet).connect(master.input)
  bus = {
    input,
    master,
    /** 回音多大聲（0 = 沒有回音） */
    setAmount: amount => wet.gain.setTargetAtTime(amount, ctx.currentTime, 0.05),
  }
  bus.setAmount(0.35)
  return bus
}

/** 洞穴的脈衝響應：左右聲道各自的雜訊（聽起來比較寬），前 0.15 秒有幾下比較強的反射 */
function caveImpulse(ctx) {
  const rate = ctx.sampleRate
  const length = Math.round(rate * LENGTH)
  const buffer = ctx.createBuffer(2, length, rate)
  const echoes = [0.011, 0.023, 0.041, 0.067, 0.097, 0.13].map(t => ({ at: Math.round(t * rate), gain: 0.55 * Math.exp(-t * 9) }))
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < length; i++) {
      const t = i / length
      const fadeIn = Math.min(1, i / (rate * 0.008)) // 開頭不要突然一下
      data[i] = (Math.random() * 2 - 1) * (1 - t) ** DECAY * fadeIn * 0.5
    }
    echoes.forEach(({ at, gain }) => {
      const k = at + (c ? Math.round(rate * 0.003) : 0) // 右聲道晚一點點
      if (k < length) data[k] += (Math.random() < 0.5 ? -1 : 1) * gain
    })
  }
  return buffer
}
