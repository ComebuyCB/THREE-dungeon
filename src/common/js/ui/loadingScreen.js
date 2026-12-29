/**
 * LoadingScreen：載入畫面。剛開啟頁面（is_opening）= 「地下城」與進度條；之後（按開始、教學、換畫質）= 正中央轉圈、正在載入什麼、幾 %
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

    // 4. setup runtime state
    this.from = 0 // 進度從哪裡開始算（分兩段載入：第二段的 0 ~ 1 = from ~ 1）
  }

  // public

  /** 顯示，進度從 0 開始；isOver = 透明的，後面的畫面看得到（走進來的動畫）；回傳的 Promise 在畫面真的出現後完成 */
  show(text, isOver = false) {
    this.from = 0
    if (isOver) this.el.classList.remove('is_opening')
    this.el.classList.toggle('is_over', isOver)
    this.el.classList.remove('is_hide')
    this.barEl.style.transition = 'none' // 從上次的 100% 直接回到 0，不要倒著跑
    this.set(0, text)
    this.barEl.getBoundingClientRect()
    this.barEl.style.transition = ''
    return nextFrame()
  }

  /** 進度 0 ~ 1；text 不給 = 維持原本的文字 */
  set(ratio, text) {
    const percent = Math.round(Math.min(1, Math.max(0, this.from + ratio * (1 - this.from))) * 100)
    this.barEl.style.transform = `scaleX(${percent / 100})`
    this.el.setAttribute('aria-valuenow', percent)
    if (text) this.text = text
    this.textEl.textContent = `${this.text} ${percent}%`
  }

  /** 剛開啟頁面載入完：「地下城」往上移到選單標題（titleEl）的位置，進度條淡掉；移好才完成 */
  async rise(titleEl) {
    const middle = el => {
      const { top, height } = el.getBoundingClientRect()
      return top + height / 2
    }
    this.el.style.setProperty('--rise', `${middle(titleEl) - middle(this.el.querySelector('.index_loading-title'))}px`)
    this.el.classList.add('is_done')
    await new Promise(resolve => setTimeout(resolve, 1200)) // 跟 CSS 的動畫一樣長
  }

  hide() {
    this.el.classList.add('is_hide')
  }

  /** 載入失敗：停在這個畫面顯示訊息 */
  fail(message) {
    this.el.classList.remove('is_hide')
    this.el.classList.add('is_fail')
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
