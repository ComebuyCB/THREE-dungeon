/** QuestPanel：畫面右邊、小地圖下面的任務清單（教學以外的地圖），完成的打勾、變綠色 */
export class QuestPanel {
  constructor({ el = '.js-quest', listEl = '.js-quest-list' } = {}) {
    this.el = document.querySelector(el)
    this.listEl = document.querySelector(listEl)
  }

  /** list = [{ id, text, total, count }]；空陣列 = 不顯示 */
  render(list) {
    document.body.classList.toggle('has_quest', list.length > 0)
    this.listEl.replaceChildren(...list.map(({ text, total, count }) => {
      const row = document.createElement('li')
      row.innerHTML = `<i aria-hidden="true"></i><span>${text}</span><b>${count}/${total}</b>`
      row.classList.toggle('is_done', count >= total)
      return row
    }))
    this.el.classList.toggle('is_complete', list.every(q => q.count >= q.total))
  }
}
