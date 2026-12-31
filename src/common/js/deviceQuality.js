/**
 * 量一下顯示卡多快，挑跑得動的畫質當預設（每個瀏覽器只量一次，記下來；玩家自己選過的畫質優先）
 * 量法：在看不到的小畫布上畫幾次很花計算的圖，跟基準的顯示卡（Intel HD 530）比，推算遊戲每個畫面要幾毫秒
 */

const DEVICE_KEY = 'dungeonMake.deviceQuality'
const BASE = { draw: 23, pixels: 1.63e6, high: 180, mid: 55 } // 基準的顯示卡：畫一次測試圖幾毫秒；遊戲在這麼多像素時，高、中畫質每個畫面幾毫秒（實測）
const LIMIT = { high: 36, mid: 85 } // 推算出來每個畫面不超過幾毫秒才用這個畫質（中畫質太慢會自動降解析度，降完約快三成，所以放寬到基準的顯示卡用 1080p 也選中畫質）
const SIZE = 512 // 測試圖的邊長
const ENOUGH = 12 // 一輪至少要量到幾毫秒才準：太快就一次多畫幾張
const TOO_SLOW = 150 // 一張就超過這麼久（沒有顯示卡、軟體模擬）：不用再量了
const ROUNDS = 5

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`

// 跟火把的光差不多的計算：距離、方向、衰減，重複很多次
const FRAGMENT = `#version 300 es
precision highp float;
out vec4 color;
void main() {
  vec3 p = vec3(gl_FragCoord.xy * 0.01, 1.0);
  float sum = 0.0;
  for (int k = 0; k < 200; k++) {
    vec3 d = fract(p * float(k + 1) * 0.137) - 0.5;
    float r = dot(d, d) + 0.01;
    sum += max(0.0, dot(normalize(d), vec3(0.3, 0.5, 0.8))) / r;
    p += d * 0.01;
  }
  color = vec4(fract(sum));
}`

/**
 * 這台裝置適合的畫質
 * @returns {{ quality: 'low' | 'mid' | 'high' | null, isNew: boolean }} quality = null：量不出來，用原本的預設；isNew = 這次才量的（瀏覽器還沒有記錄）
 */
export function findDeviceQuality() {
  const saved = read()
  if (saved) return { quality: saved, isNew: false }
  const time = measure()
  if (time === null) return { quality: null, isNew: false }
  const quality = pickQuality(time, screen.width * screen.height, window.devicePixelRatio)
  try {
    localStorage.setItem(DEVICE_KEY, quality)
  } catch {
    // 無痕模式等存不了：下次再量一次
  }
  return { quality, isNew: true }
}

/** 畫一次測試圖 time 毫秒、螢幕 pixels 個像素（CSS）、像素倍率 ratio → 畫質 */
export function pickQuality(time, pixels, ratio) {
  const slow = (time / BASE.draw) * (pixels / BASE.pixels) // 是基準的幾倍慢
  if (BASE.high * slow * Math.min(ratio, 2) ** 2 <= LIMIT.high) return 'high' // 高畫質最多用 2 倍像素（quality.js）
  return BASE.mid * slow * Math.min(ratio, 1) ** 2 <= LIMIT.mid ? 'mid' : 'low'
}

function read() {
  try {
    const quality = localStorage.getItem(DEVICE_KEY)
    return ['low', 'mid', 'high'].includes(quality) ? quality : null
  } catch {
    return null
  }
}

/** 畫一次測試圖要幾毫秒（取最快的一次）；沒有 WebGL2、出錯 = null */
function measure() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const gl = canvas.getContext('webgl2', { antialias: false })
  if (!gl) return null
  try {
    const program = gl.createProgram()
    ;[[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]].forEach(([type, source]) => {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
    })
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
    gl.useProgram(program)
    const pixel = new Uint8Array(4)
    const draw = count => {
      const start = performance.now()
      for (let k = 0; k < count; k++) gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel) // 等顯示卡真的畫完
      return (performance.now() - start) / count
    }
    draw(1) // 第一次包含準備 shader 的時間，不算
    let best = draw(1)
    if (best > TOO_SLOW) return best
    let count = 1
    while (best * count < ENOUGH && count < 128) {
      count *= 2
      best = Math.min(best, draw(count))
    }
    for (let k = 0; k < ROUNDS; k++) best = Math.min(best, draw(count)) // 顯示卡閒著時會降速，多畫幾輪才是真正的速度
    return gl.isContextLost() ? null : best
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext() // 量完就放掉
  }
}
