/** QuestPanel：畫面右邊、小地圖下面的目標（教學以外的地圖）：要做什麼、下面一行提示（知道方法之後有數量），達成變綠色 */
export class QuestPanel {
  constructor({ el = '.js-quest', textEl = '.js-quest-text', hintEl = '.js-quest-hint' } = {}) {
    this.el = document.querySelector(el)
    this.textEl = document.querySelector(textEl)
    this.hintEl = document.querySelector(hintEl)
  }

  /** goal = { text, hint, progress, isDone }；null = 不顯示 */
  render(goal) {
    document.body.classList.toggle('has_quest', !!goal)
    if (!goal) return
    const { text, hint, progress, isDone } = goal
    this.textEl.textContent = text
    this.hintEl.textContent = hint
    if (progress) this.hintEl.append(Object.assign(document.createElement('b'), { textContent: progress }))
    this.el.classList.toggle('is_complete', !!isDone)
  }
}
