/**
 * 聲音的最後一站：整體放大，再壓住太大聲的瞬間，才不會破音（爆音）
 * 1. input：整體放大（dB，設定面板「聲音 → 整體放大」）
 * 2. limiter：超過 THRESHOLD 的部分壓到 1/20；平常的聲音不到這裡，不受影響
 * 3. shaper：限制器來不及反應的尖峰（敲擊的第一下）圓滑地收在 CEILING 以內，保證不會超過上限
 */

const THRESHOLD = -3 // 限制器從多大聲開始壓（dB）
const RATIO = 20
const KNEE = 0.8 // shaper：這個振幅以下完全不變
const CEILING = 0.98 // 最大的振幅（1 = 上限）
const RANGE = 8 // shaper 處理到多大的振幅

/** { input, output（真正播出去的，音量計量這裡）, setBoost(dB), getReduction()（限制器正在壓低幾 dB，0 = 沒有）} */
export function createMasterOutput(ctx) {
  const input = ctx.createGain()
  input.channelCount = 2 // 固定兩聲道：單聲道的聲音左右都有
  input.channelCountMode = 'explicit'

  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = THRESHOLD
  limiter.knee.value = 0
  limiter.ratio.value = RATIO
  limiter.attack.value = 0.003
  limiter.release.value = 0.05

  // 瀏覽器的壓縮器會自動補音量（規格：滿音量時壓低的量 × 0.6），這裡扣回來，沒壓到的聲音才會維持原本的大小
  const makeup = -THRESHOLD * (1 - 1 / RATIO) * 0.6
  const trim = ctx.createGain()
  trim.gain.value = toGain(-makeup) / RANGE // shaper 的輸入只能是 -1 ~ 1，先縮小，曲線裡再放大回來

  const shaper = ctx.createWaveShaper()
  shaper.curve = softClipCurve()

  const output = ctx.createGain()
  input.connect(limiter).connect(trim).connect(shaper).connect(output).connect(ctx.destination)
  return {
    input,
    output,
    setBoost: db => input.gain.setTargetAtTime(toGain(db), ctx.currentTime, 0.05),
    getReduction: () => -limiter.reduction,
  }
}

function toGain(db) {
  return 10 ** (db / 20)
}

/** KNEE 以下是直線，以上慢慢彎，最後貼近 CEILING */
function softClipCurve() {
  const curve = new Float32Array(16385)
  const room = CEILING - KNEE
  for (let k = 0; k < curve.length; k++) {
    const x = ((k / (curve.length - 1)) * 2 - 1) * RANGE
    const size = Math.abs(x)
    curve[k] = size <= KNEE ? x : Math.sign(x) * (KNEE + room * Math.tanh((size - KNEE) / room))
  }
  return curve
}
