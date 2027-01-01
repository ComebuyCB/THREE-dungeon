const SAVES_KEY = 'dungeonMake.saves'
const KEY_PREFIX = 'dungeonMake.' // 這個遊戲存在瀏覽器的東西都是這個開頭（存檔、設定、名字、畫質…）
const VERSION = 2
export const SLOT_COUNT = 5 // 手動存檔有幾格
export const LAST = 'last' // 「上次進度」（單人）的編號；手動存檔的編號 = 0 ~ 4
export const ROOM = 'room' // 「上次多人進度」的編號

/**
 * Saves：存檔（localStorage）：「上次進度」單人、多人各一個（自動）＋手動存檔 5 格；下載成檔案，到別的裝置匯入
 * - 內容 { version, last, room, slots }；一筆 = { seed, floor, time, isDone, isRoom, health, bag, known }：只記一層的開頭，讀檔 = 那一層從頭再來
 * - health = 進這一層時的生命值；bag = { slots, left } 背包每一格的物件種類（空格 = null）；null = 剛開始玩，用預設的
 * - known = 前面幾層得到的見聞（quests/knowledge.js 的編號）
 * - isRoom = 多人遊戲的存檔：只能在多人遊戲的房間裡用（每個人各自存自己的生命、背包）；單人的可以帶進多人，之後就變成多人的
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
    this.room = null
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
      this.room = clean(data.room)
      this.slots = this.slots.map((_, k) => clean(data.slots?.[k]))
    } catch {
      // 無痕模式、內容壞了：用目前記得的
    }
  }

  /** 標題的「繼續遊戲」：還能接著玩的上次進度；沒有 = null */
  get latest() {
    return this.canPlay(this.last) ? this.last : null
  }

  /** 多人遊戲的上次進度（主持房間時先選好它）；沒有 = null */
  get latestRoom() {
    return this.canPlay(this.room, true) ? this.room : null
  }

  /** key = LAST、ROOM 或第幾格 */
  get(key) {
    return (key === LAST ? this.last : key === ROOM ? this.room : this.slots[key]) ?? null
  }

  /** isRoom = 在多人遊戲的房間裡：多人的存檔只有這時候能用 */
  canPlay(save, isRoom = false) {
    return !!save && !save.isDone && this.hasFloor(save.floor) && (isRoom || !save.isRoom)
  }

  /** 自己在多人遊戲這一層的存檔（跟著房主進去時，用自己的生命、背包）；沒有 = null */
  findRoom(seed, floor) {
    return [this.room, ...this.slots].find(save => save?.isRoom && save.seed === seed && save.floor === floor && !save.isDone) ?? null
  }

  /** 從 next 開始玩（null = 新的一局）會不會弄丟上次進度（isRoom = 多人的）：還能玩、不是同一個進度、也沒有手動存起來 */
  willLose(next, isRoom = false) {
    const last = isRoom ? this.room : this.last
    return this.canPlay(last, isRoom) && !isSame(last, next) && !this.slots.some(save => isSame(save, last))
  }

  /** 更新上次進度（多人的另外一個）；回傳存好的那一筆 */
  record(save) {
    const next = clean({ ...save, time: Date.now() })
    this._change(() => (this[next.isRoom ? ROOM : LAST] = next))
    return next
  }

  /** 把 save（上次進度）存到第 k 格 */
  keep(k, save) {
    this._change(() => (this.slots[k] = save))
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
      localStorage.setItem(SAVES_KEY, JSON.stringify({ version: VERSION, last: this.last, room: this.room, slots: this.slots }))
    } catch (err) {
      console.warn('存檔寫不進瀏覽器', err)
    }
  }
}

/** 是不是同一個進度（不管什麼時候存的） */
export function isSame(a, b) {
  const text = ({ seed, floor, isRoom, health, bag }) => JSON.stringify([seed, floor, !!isRoom, health ?? null, bag ?? null])
  return !!a && !!b && text(a) === text(b)
}

/** 只留認得的欄位；種子碼、樓層不對 = null */
function clean(save) {
  const isCount = value => Number.isSafeInteger(value) && value > 0
  if (!save || !isCount(save.seed) || !isCount(save.floor)) return null
  const { seed, floor, time, isDone, isRoom, health, bag, known } = save
  const typeOf = value => (typeof value === 'string' ? value : null)
  return {
    seed,
    floor,
    time: isCount(time) ? time : 1,
    isDone: isDone === true,
    isRoom: isRoom === true,
    health: isCount(health) ? health : null,
    bag: Array.isArray(bag?.slots) ? { slots: bag.slots.map(typeOf), left: typeOf(bag.left) } : null,
    known: Array.isArray(known) ? known.filter(typeOf) : [],
  }
}
