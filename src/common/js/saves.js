const SAVES_KEY = 'dungeonMake.saves'
const KEY_PREFIX = 'dungeonMake.' // 這個遊戲存在瀏覽器的東西都是這個開頭（存檔、設定、名字、畫質…）
const VERSION = 2
export const SLOT_COUNT = 5 // 手動存檔有幾格
export const LAST = 'last' // 「上次進度」的編號；手動存檔的編號 = 0 ~ 4

/**
 * Saves：存檔（localStorage）：「上次進度」一個（自動）＋手動存檔 5 格；下載成檔案，到別的裝置匯入
 * - 內容 { version, last, slots }；一筆 = { seed, floor, time, isDone, health, bag }：只記一層的開頭，讀檔 = 那一層從頭再來
 * - health = 進這一層時的生命值；bag = { slots, left } 背包每一格的物件種類（空格 = null）；null = 剛開始玩，用預設的
 * - 上次進度：開始玩、走到下一層時自動更新；手動存檔只能在換層的時候存（跟上次進度一樣的內容）
 * - time = 存的時間（毫秒）；isDone = 已經通關，不能再接著玩
 * - 每次寫入前先重讀：同時開兩個分頁也不會蓋掉對方的手動存檔
 */
export class Saves {
  constructor(options) {
    const def = {
      hasFloor: () => true, // (floor) → 遊戲有沒有這一層（比較新的版本存的，可能還沒有）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.last = null
    this.slots = Array(SLOT_COUNT).fill(null)

    // 5. init
    this.load()
  }

  // public

  load() {
    try {
      const data = JSON.parse(localStorage.getItem(SAVES_KEY))
      if (data?.version !== VERSION) return // 沒有存檔、以前的格式：當成空的
      this.last = clean(data.last)
      this.slots = this.slots.map((_, k) => clean(data.slots?.[k]))
    } catch {
      // 無痕模式、內容壞了：用目前記得的
    }
  }

  /** 標題的「繼續遊戲」：還能接著玩的上次進度；沒有 = null */
  get latest() {
    return this.canPlay(this.last) ? this.last : null
  }

  /** key = LAST 或第幾格 */
  get(key) {
    return (key === LAST ? this.last : this.slots[key]) ?? null
  }

  canPlay(save) {
    return !!save && !save.isDone && this.hasFloor(save.floor)
  }

  /** 從 next 開始玩（null = 新的一局）會不會弄丟上次進度：還能玩、不是同一個進度、也沒有手動存起來 */
  willLose(next) {
    const { last } = this
    return this.canPlay(last) && !isSame(last, next) && !this.slots.some(save => isSame(save, last))
  }

  /** 更新上次進度；回傳存好的那一筆 */
  record(save) {
    this._change(() => (this.last = clean({ ...save, time: Date.now() })))
    return this.last
  }

  /** 把上次進度存到第 k 格 */
  keep(k) {
    this._change(() => (this.slots[k] = this.last))
  }

  remove(k) {
    this._change(() => (this.slots[k] = null))
  }

  /** 匯入檔案：放進空的格子；回傳 { count, full }：放了幾個、放不下幾個。不是存檔就丟出錯誤 */
  merge(text) {
    const { saves } = JSON.parse(text)
    if (!Array.isArray(saves)) throw new Error('不是存檔')
    const result = { count: 0, full: 0 }
    this._change(() => {
      saves.map(clean).filter(save => save && !this.slots.some(other => isSame(other, save))).forEach(save => {
        const k = this.slots.indexOf(null)
        if (k < 0) return result.full++
        this.slots[k] = save
        result.count++
      })
    })
    return result
  }

  /** 檔案的內容 */
  static toFile(save) {
    return JSON.stringify({ version: VERSION, saves: [save] }, null, 2)
  }

  /** 刪掉這個遊戲存在瀏覽器的全部資料（存檔、設定、名字、畫質…）；同一個網址的其他專案不受影響 */
  static clearAll() {
    Object.keys(localStorage).filter(key => key.startsWith(KEY_PREFIX)).forEach(key => localStorage.removeItem(key))
  }

  // internal

  _change(run) {
    this.load()
    run()
    try {
      localStorage.setItem(SAVES_KEY, JSON.stringify({ version: VERSION, last: this.last, slots: this.slots }))
    } catch (err) {
      console.warn('存檔寫不進瀏覽器', err)
    }
  }
}

/** 是不是同一個進度（不管什麼時候存的） */
export function isSame(a, b) {
  const text = ({ seed, floor, health, bag }) => JSON.stringify([seed, floor, health ?? null, bag ?? null])
  return !!a && !!b && text(a) === text(b)
}

/** 只留認得的欄位；種子碼、樓層不對 = null */
function clean(save) {
  const isCount = value => Number.isSafeInteger(value) && value > 0
  if (!save || !isCount(save.seed) || !isCount(save.floor)) return null
  const { seed, floor, time, isDone, health, bag } = save
  const typeOf = value => (typeof value === 'string' ? value : null)
  return {
    seed,
    floor,
    time: isCount(time) ? time : 1,
    isDone: isDone === true,
    health: isCount(health) ? health : null,
    bag: Array.isArray(bag?.slots) ? { slots: bag.slots.map(typeOf), left: typeOf(bag.left) } : null,
  }
}
