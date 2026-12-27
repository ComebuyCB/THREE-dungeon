const WHEEL = '<svg viewBox="0 0 16 22" width="14" height="19" aria-hidden="true"><path d="M8 1.5a6 6 0 0 1 6 6v7a6 6 0 0 1-12 0v-7a6 6 0 0 1 6-6z" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="6" y="4" width="4" height="7" rx="2" fill="currentColor"/></svg>'
/** 滑鼠圖示：side = 按哪一鍵（那一半塗滿；middle = 滾輪塗滿） */
const mouseIcon = side => side === 'middle' ? WHEEL : `<svg viewBox="0 0 16 22" width="14" height="19" aria-hidden="true"><path d="${side === 'right' ? 'M8 1.5a6 6 0 0 1 6 6V10H8z' : 'M8 1.5a6 6 0 0 0-6 6V10h6z'}" fill="currentColor"/><path d="M8 1.5a6 6 0 0 1 6 6v7a6 6 0 0 1-12 0v-7a6 6 0 0 1 6-6zM2 10h12M8 1.5V10" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`

/** 按鍵 → 顯示的樣子；沒有列的（E）直接寫字 */
const KEYS = {
  右鍵: mouseIcon('right'),
  中鍵: mouseIcon('middle'),
  長按右鍵: `${mouseIcon('right')}長按`,
  長按左鍵: `${mouseIcon('left')}長按`,
}

/** 正在做的時候怎麼取消（key = 開始時的按鍵）：按一下切換的 = 同一個鍵再按一次；要一直按住的 = 放開；蓄力投擲 = 按右鍵 */
const cancelOf = key => key === '長按右鍵' ? { key: '右鍵', name: '放開取消' } : { key: key === '長按左鍵' ? '右鍵' : key, name: '取消' }

/**
 * ActionPrompt：準心周圍的提示（平常在準心下面置中；讀條時圓圈右邊 = 正在做的事，下面 = 怎麼取消）
 * - 圓圈讀條：正在讀條（點燃、喝藥水、裝水…）、蓄力投擲時，繞著準心轉一圈
 * - 名稱：對準的東西（金色）；正在讀條時換成正在做的事（白色，例如「熄滅」）
 * - 行為：名稱下面，[E] 拾取　[右鍵] 點燃（現在能做的才有，不能互動 = 只有名稱）；滑鼠用圖示。正在讀條時只剩怎麼取消（[E] 取消）
 */
export class ActionPrompt {
  constructor({ promptEl, ringEl, aimEl }) {
    this.el = promptEl
    this.ringEl = ringEl
    this.aimEl = aimEl // 讀條時圈的中間要看得到準心
    this.actionsEl = promptEl.querySelector('.js-prompt-actions')
    this.nameEl = promptEl.querySelector('.js-prompt-name')
    this.name = ''
    this.actions = [] // 對準的東西能做的事：{ key, name }
    this.active = null // 正在讀條的：{ key, name }
  }

  // public

  setTarget(name, actions) {
    Object.assign(this, { name, actions })
    this._render()
  }

  /** ratio 0 ~ 1；name = 正在做什麼（空字串 = 沒有在讀條）、key = 哪個按鍵 */
  setHold(ratio, name, key) {
    this.ringEl.style.setProperty('--ratio', ratio)
    if (name === (this.active?.name ?? '')) return
    this.active = name ? { key, name } : null
    this.ringEl.classList.toggle('is_on', !!name)
    this.aimEl.classList.toggle('is_holding', !!name)
    this._render()
  }

  // internal

  _render() {
    const { name, actions, active } = this
    const list = active ? [cancelOf(active.key)] : actions
    this.el.classList.toggle('is_hide', !name && !list.length)
    if (!name && !list.length) return // 淡出時文字留著
    this.el.classList.toggle('is_active', !!active) // 淡出時不改，文字才不會跳到別的位置
    this.actionsEl.replaceChildren(...list.map(action => {
      const el = document.createElement('span')
      const key = document.createElement('kbd')
      if (KEYS[action.key]) key.innerHTML = KEYS[action.key]
      else key.textContent = action.key
      key.ariaLabel = action.key
      el.append(key, action.name)
      return el
    }))
    this.nameEl.textContent = active?.name ?? name
  }
}
