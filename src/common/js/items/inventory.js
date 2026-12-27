/**
 * Inventory：背包的資料（畫面見 ui/bagWindow.js，拿在手上見 itemManager.js）
 * - 每一格放一個物件，不會疊加；只有一排，每一格就是快捷鍵 1 ~ 6
 * - 左手另外一格（left，編號 = LEFT）：撿東西不會自動放進去，只有滑鼠中鍵、在背包視窗裡移過去
 */
export const LEFT = 'left'

export class Inventory {
  constructor(options) {
    const def = {
      size: 6, // 幾格，也是快捷鍵的數量
      onChange: null, // () → 內容變了，重畫
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.clear()
  }

  // public

  clear() {
    this.slots = Array(this.size).fill(null)
    this.left = null // 左手拿著的
    this.cursor = null // 背包視窗裡游標拿著的
    this.onChange?.()
  }

  /** 第 k 格的物件（k = 0 ~ 5 或 LEFT） */
  get(k) {
    return (k === LEFT ? this.left : this.slots[k]) ?? null
  }

  /** 放進第一個空格；滿了 = false */
  add(item) {
    const k = this.slots.indexOf(null)
    if (k < 0) return false
    this.slots[k] = item
    this.onChange?.()
    return true
  }

  /** 離開背包：空出格子 */
  remove(item) {
    this.slots = this.slots.map(i => (i === item ? null : i))
    if (this.left === item) this.left = null
    this.onChange?.()
  }

  /** 把 item（null = 清空）放進第 k 格，回傳原本在那裡的 */
  swap(k, item) {
    const before = this.get(k)
    if (k === LEFT) this.left = item
    else this.slots[k] = item
    this.onChange?.()
    return before
  }
}
