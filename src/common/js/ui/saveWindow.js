import { Saves, isSame, SLOT_COUNT, LAST, ROOM } from '../saves.js'

/**
 * SaveWindow：存檔視窗，兩種用法：
 * - 讀取（標題的「讀取存檔」）：上次進度（單人、多人）+ 5 格手動存檔；從某一個開始玩、刪除、下載成檔案、從檔案匯入（換裝置用）
 *   點一列 = 選中（picked），下面的「開始遊戲」才能按；從多人遊戲打開的 = 「選擇存檔」，回到房間
 * - 多人的存檔寫著「多人」，只有從多人遊戲的房間打開才能用
 * - 存檔（isKeeping，過關結算的「存檔」）：把上次進度存進 5 格的其中一格，已經有東西的要按兩次
 */
export class SaveWindow {
  constructor(options) {
    const def = {
      saves: null, // Saves
      onClose: null, // () → 關掉了
      getCurrent: null, // () → 標題選中的存檔（沒有 = null）
      isRoom: () => false, // 是不是從多人遊戲的房間打開的
      onSelect: null, // (save) → 標題換成這一個（房間裡選的）
      onStart: null, // (save, button) → 從這個存檔開始玩；button = 按下的按鈕
      startEl: '.js-saves-start',
      screenEl: '#startScreen', // 整個選單
      titleEl: '#savesTitle',
      openEl: '.js-saves-open',
      closeEl: '.js-saves-close',
      listEl: '.js-saves-list',
      noteEl: '.js-saves-note',
      downloadEl: '.js-saves-download',
      importEl: '.js-saves-import',
      fileEl: '.js-saves-file',
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.screen = document.querySelector(def.screenEl)
    this.title = document.querySelector(def.titleEl)
    this.list = document.querySelector(def.listEl)
    this.note = document.querySelector(def.noteEl)
    this.start = document.querySelector(def.startEl)
    this.download = document.querySelector(def.downloadEl)
    this.import = document.querySelector(def.importEl)
    this.file = document.querySelector(def.fileEl)

    // 4. setup runtime state
    this.isOpen = false
    this.isKeeping = false // 存檔（不是讀取）
    this.picked = '' // 選中的（LAST 或第幾格，文字）
    this.asking = '' // 選中的那一列按了一次哪個按鈕（keep、remove）：再按一次才算

    // 5. init
    this.init()
  }

  init() {
    this.bindEvents()
  }

  bindEvents() {
    document.querySelector(this.openEl).addEventListener('click', () => this.toggle(true))
    document.querySelector(this.closeEl).addEventListener('click', () => this.toggle(false))
    this.start.addEventListener('click', () => this._start())
    this.download.addEventListener('click', () => this._download())
    this.import.addEventListener('click', () => this.file.click())
    this.file.addEventListener('change', () => this._import())
    this.list.addEventListener('click', e => {
      const row = e.target.closest('li[data-key]')
      if (row) this._press(row.dataset.key, e.target.closest('button'))
    })
  }

  // public

  toggle(isOpen, isKeeping = false) {
    const wasOpen = this.isOpen
    this.isOpen = isOpen
    this.isKeeping = isOpen && isKeeping
    this.picked = ''
    this.asking = ''
    this.screen.classList.toggle('is_saves', isOpen)
    if (!isOpen) return void (wasOpen && this.onClose?.())
    this.saves.load() // 別的分頁可能改過
    this.title.textContent = isKeeping ? '存檔' : '讀取存檔'
    this.download.hidden = isKeeping
    this.import.hidden = isKeeping
    this.start.hidden = isKeeping
    this._write('')
    this.render()
  }

  render() {
    const save = this.saves.get(this.picked)
    const isSet = this.isRoom() && !!save && isSame(save, this.getCurrent()) // 房間已經是這一個
    this.download.disabled = !save
    this.start.disabled = !this.saves.canPlay(save, this.isRoom()) || isSet || this.asking === 'remove' // 正在確認刪除：先不能開始
    this.start.textContent = !this.isRoom() ? '開始遊戲' : isSet ? '已選擇' : '選擇存檔'
    const slots = [...Array(SLOT_COUNT).keys()].map(k => this._row(String(k), `存檔 ${k + 1}`))
    this.list.replaceChildren(...(this.isKeeping ? slots : [this._row(LAST, '上次進度'), ...(this.saves.room ? [this._row(ROOM, '上次多人')] : []), ...slots]))
  }

  // internal

  /** 一列：名稱、內容（沒有 = 空）、按鈕 */
  _row(key, name) {
    const save = this.saves.get(key)
    const isPicked = key === this.picked
    const asking = isPicked ? this.asking : ''
    const row = create('li', `index_saves-item${isPicked ? ' is_picked' : ''}${save ? '' : ' is_empty'}`)
    row.dataset.key = key
    const pick = createButton('pick', 'index_saves-pick')
    pick.disabled = this.isKeeping || !save
    pick.setAttribute('aria-pressed', isPicked)
    pick.append(create('span', 'index_saves-name', name))
    if (save) pick.append(create('span', 'index_saves-info', formatTime(save.time)), create('span', 'index_saves-floor', save.isDone ? '已通關' : `第 ${save.floor} 層`), create('span', 'index_saves-room', save.isRoom ? '多人' : ''), create('span', 'index_saves-info', `種子碼 ${save.seed}`))
    else pick.append(create('span', 'index_saves-empty', '空'))
    row.append(pick)
    if (this.isKeeping) {
      const isKept = isSame(save, this.getCurrent())
      const keep = createButton('keep', `index_start-sub${asking === 'keep' ? ' is_sure' : ''}`, isKept ? '已存檔' : asking === 'keep' ? '確定覆蓋' : '存檔')
      keep.disabled = isKept
      row.append(keep)
    } else if (save && key !== LAST && key !== ROOM) row.append(createButton('remove', 'index_start-sub is_remove', asking === 'remove' ? '確定刪除' : '刪除'))
    return row
  }

  /** 點了某一列（button = 點到的按鈕，空白的地方 = undefined） */
  _press(key, button) {
    const save = this.saves.get(key)
    const action = button?.dataset.action ?? 'pick'
    if (action === 'pick' && (this.isKeeping || !save)) return
    const isSure = action !== 'pick' && ((this.picked === key && this.asking === action) || (action === 'keep' && !save)) // 存進空的格子：不用再問
    this.picked = key
    this.asking = isSure || action === 'pick' ? '' : action
    if (action === 'pick' && save.isDone) this._write('這個存檔已經通關')
    else if (action === 'pick' && save.isRoom && !this.isRoom()) this._write('這是多人遊戲的存檔：到「多人遊戲」主持房間，再選它')
    else this._write(...(action === 'pick' && !this.isRoom() && this.saves.willLose(save) ? ['即將覆蓋上次進度', true] : ['']))
    if (isSure && action === 'remove') {
      this.saves.remove(key)
      this.picked = ''
    }
    if (isSure && action === 'keep') {
      this.saves.keep(key, this.getCurrent())
      this._write(`已存到「存檔 ${Number(key) + 1}」`)
    }
    this.render()
    this.list.querySelector(`[data-key="${key}"] [data-action="${action}"]`)?.focus() // 整個清單重畫了
  }

  /** 用選中的存檔開始；房間裡 = 選好，回到房間 */
  _start() {
    const save = this.saves.get(this.picked)
    if (!this.saves.canPlay(save, this.isRoom())) return
    if (!this.isRoom()) return this.onStart(save, this.start) // 這一頁留著跟著退場，進去之後才關
    this.onSelect(save)
    this.toggle(false)
  }

  _download() {
    const save = this.saves.get(this.picked)
    if (!save) return
    const url = URL.createObjectURL(new Blob([Saves.toFile(save)], { type: 'application/json' }))
    const link = create('a')
    link.href = url
    link.download = `dungeon-save-${save.seed}-${save.floor}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    this._write(`已下載種子碼 ${save.seed}，到另一台裝置的這一頁按「匯入」`)
  }

  async _import() {
    const [file] = this.file.files
    if (!file) return
    try {
      const { count, full } = this.saves.merge(await file.text())
      this._write(full ? `存檔滿了，有 ${full} 個放不下：先刪除一格` : count ? `匯入了 ${count} 個存檔` : '這個存檔已經有了')
    } catch (err) {
      console.warn(err)
      this._write('這個檔案不是存檔')
    }
    this.file.value = '' // 同一個檔案可以再選一次
    this.render()
  }

  _write(text, isWarn = false) {
    this.note.textContent = text
    this.note.classList.toggle('is_warn', isWarn)
  }
}

function create(tag, className = '', text = '') {
  const el = document.createElement(tag)
  if (className) el.className = className
  el.textContent = text
  return el
}

function createButton(action, className, text) {
  const button = create('button', className, text)
  button.type = 'button'
  button.dataset.action = action
  return button
}

/** 2026/01/31 08:05 */
export function formatTime(time) {
  const date = new Date(time)
  const two = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}/${two(date.getMonth() + 1)}/${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`
}
