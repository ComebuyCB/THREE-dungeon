const SAVES_KEY = 'dungeonMake.saves'
const VERSION = 1

/**
 * Saves：存檔（localStorage），可以有很多個；下載成檔案，到別的裝置匯入
 * - 內容 { version, saves: [{ seed, floor, time, isDone }] }：只記種子碼與走到第幾層，讀檔 = 那一層從頭再來
 * - 一個種子碼只有一個存檔：重新開始（換了種子碼）才會多一個
 * - time = 上次開始玩的時間（毫秒）；isDone = 已經通關，只留紀錄、不能再接著玩
 * - 每次寫入前先重讀：同時開兩個分頁也不會蓋掉對方的存檔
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
    this.list = []

    // 5. init
    this.load()
  }

  // public

  load() {
    try {
      const text = localStorage.getItem(SAVES_KEY)
      this.list = text ? parse(text) : []
    } catch {
      // 無痕模式、內容壞了：用目前記得的
    }
  }

  /** 最近玩的（標題的「繼續遊戲」）；沒有 = null */
  get latest() {
    return this.sorted.find(save => this.canPlay(save)) ?? null
  }

  /** 新的在前面 */
  get sorted() {
    return [...this.list].sort((a, b) => b.time - a.time)
  }

  canPlay(save) {
    return !save.isDone && this.hasFloor(save.floor)
  }

  find(seed) {
    return this.list.find(save => save.seed === seed) ?? null
  }

  /** 開始玩這個種子碼：有玩到一半的就接著玩，沒有、已經通關 = 從第 1 層開始 */
  start(seed) {
    this._change(() => {
      const before = this.find(seed)
      const floor = before && this.canPlay(before) ? before.floor : 1
      this.list = [...this.list.filter(save => save !== before), { seed, floor, time: Date.now(), isDone: false }]
    })
    return this.find(seed)
  }

  /** 改某一個存檔（values：floor、time、isDone）；回傳改好的，已經被刪掉 = null */
  update(seed, values) {
    this._change(() => (this.list = this.list.map(save => (save.seed === seed ? { ...save, ...values } : save))))
    return this.find(seed)
  }

  remove(seed) {
    this._change(() => (this.list = this.list.filter(save => save.seed !== seed)))
  }

  /** 檔案的內容（list = 要放哪幾個） */
  toText(list = this.list) {
    return JSON.stringify({ version: VERSION, saves: list }, null, 2)
  }

  /** 匯入檔案：跟現有的合併，同一個種子碼留進度比較遠的；回傳新增、更新了幾個。不是存檔就丟出錯誤 */
  merge(text) {
    const saves = parse(text)
    let count = 0
    this._change(() => {
      saves.forEach(save => {
        const k = this.list.findIndex(other => other.seed === save.seed)
        if (k >= 0 && progress(save) <= progress(this.list[k])) return
        if (k >= 0) this.list[k] = save
        else this.list.push(save)
        count++
      })
    })
    return count
  }

  // internal

  _change(run) {
    this.load()
    run()
    try {
      localStorage.setItem(SAVES_KEY, this.toText())
    } catch (err) {
      console.warn('存檔寫不進瀏覽器', err)
    }
  }
}

/** 檔案、localStorage 的文字 → 存檔；不對的項目丟掉，整個格式不對就丟出錯誤 */
function parse(text) {
  const { saves } = JSON.parse(text)
  if (!Array.isArray(saves)) throw new Error('不是存檔')
  const isCount = value => Number.isSafeInteger(value) && value > 0
  return saves
    .filter(save => save && isCount(save.seed) && isCount(save.floor))
    .map(({ seed, floor, time, isDone }) => ({ seed, floor, time: isCount(time) ? time : 1, isDone: isDone === true }))
}

function progress({ floor, isDone }) {
  return isDone ? Infinity : floor
}
