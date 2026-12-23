/**
 * LoadingScreen：全畫面的載入進度條（第一次開啟、重新生成地下城時顯示）
 * HTML 一開始就顯示，所以 three.js 還在下載時也看得到
 */
export class LoadingScreen {
  constructor(options) {
    const def = {
      el: '#loading',
      barEl: '.js-loading-bar',
      textEl: '.js-loading-text',
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 3. setup DOM cache
    this.el = document.querySelector(def.el)
    this.barEl = this.el.querySelector(def.barEl)
    this.textEl = this.el.querySelector(def.textEl)
  }

  // public

  /** 顯示，進度從 0 開始；回傳的 Promise 在畫面真的出現後完成 */
  show(text) {
    this.el.classList.remove('is_hide')
    this.barEl.style.transition = 'none' // 從上次的 100% 直接回到 0，不要倒著跑
    this.set(0, text)
    this.barEl.getBoundingClientRect()
    this.barEl.style.transition = ''
    return nextFrame()
  }

  /** 進度 0 ~ 1；text 不給 = 維持原本的文字 */
  set(ratio, text) {
    const percent = Math.round(Math.min(1, Math.max(0, ratio)) * 100)
    this.barEl.style.transform = `scaleX(${percent / 100})`
    this.el.setAttribute('aria-valuenow', percent)
    if (text) this.text = text
    this.textEl.textContent = `${this.text} ${percent}%`
  }

  hide() {
    this.el.classList.add('is_hide')
  }

  /** 載入失敗：停在這個畫面顯示訊息 */
  fail(message) {
    this.el.classList.remove('is_hide')
    this.textEl.textContent = message
  }
}

/**
 * 讓瀏覽器畫一次畫面再繼續
 * 分頁在背景時不用畫面，而且 requestAnimationFrame 會停住、setTimeout 被限制成每秒一次 → 改用不受限制的 MessageChannel，照常載入
 * 等到一半才切換分頁：靠時間上限繼續
 */
export function nextFrame() {
  return new Promise(resolve => {
    if (document.hidden) {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => {
        port1.close()
        resolve()
      }
      port2.postMessage(null)
      return
    }
    const timer = setTimeout(resolve, 100)
    requestAnimationFrame(() => {
      clearTimeout(timer)
      setTimeout(resolve, 0)
    })
  })
}
