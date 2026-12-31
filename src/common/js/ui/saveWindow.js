import { Saves, isSame, SLOT_COUNT, LAST } from '../saves.js'

/**
 * SaveWindow：存檔視窗，兩種用法：
 * - 讀取（標題的「讀取存檔」）：上次進度 + 5 格手動存檔；從某一個開始玩、刪除、下載成檔案、從檔案匯入（換裝置用）
 *   點一列 = 選來下載（picked）；「選擇」要按兩次：第二次變成金色的「繼續遊戲」，按下就開始；從多人遊戲打開的 = 「確定選擇」，回到房間
 * - 存檔（isKeeping，過關結算的「存檔」）：把上次進度存進 5 格的其中一格，已經有東西的要按兩次
 */
export class SaveWindow {
  constructor(options) {
    const def = {
      saves: null, // Saves
      getCurrent: null, // () → 標題選中的存檔（沒有 = null）
      isRoom: () => false, // 是不是從多人遊戲的房間打開的
      onSelect: null, // (save) → 標題換成這一個（房間裡選的）
      onStart: null, // (save, button) → 從這個存檔開始玩；button = 按下的按鈕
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
    this.download = document.querySelector(def.downloadEl)
    this.import = document.querySelector(def.importEl)
    this.file = document.querySelector(def.fileEl)

    // 4. setup runtime state
    this.isOpen = false
    this.isKeeping = false // 存檔（不是讀取）
    this.picked = '' // 選來下載的（LAST 或第幾格，文字）
    this.asking = '' // 選中的那一列按了一次哪個按鈕（select、keep、remove）：再按一次才算

    // 5. init
    this.init()
  }

  init() {
    this.bindEvents()
  }

  bindEvents() {
    document.querySelector(this.openEl).addEventListener('click', () => this.toggle(true))
    document.querySelector(this.closeEl).addEventListener('click', () => this.toggle(false))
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
    this.isOpen = isOpen
    this.isKeeping = isOpen && isKeeping
    this.picked = ''
    this.asking = ''
    this.screen.classList.toggle('is_saves', isOpen)
    if (!isOpen) return
    this.saves.load() // 別的分頁可能改過
    this.title.textContent = isKeeping ? '存檔' : '讀取存檔'
    this.download.hidden = isKeeping
    this.import.hidden = isKeeping
    this._write('')
    this.render()
  }

  render() {
    this.download.disabled = !this.saves.get(this.picked)
    const slots = [...Array(SLOT_COUNT).keys()].map(k => this._row(String(k), `存檔 ${k + 1}`))
    this.list.replaceChildren(...(this.isKeeping ? slots : [this._row(LAST, '上次進度'), ...slots]))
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
    if (save) pick.append(create('span', 'index_saves-floor', save.isDone ? '已通關' : `第 ${save.floor} 層`), create('span', 'index_saves-info', `種子碼 ${save.seed}`), create('span', 'index_saves-info', formatTime(save.time)))
    else pick.append(create('span', 'index_saves-empty', '空'))
    row.append(pick)
    if (this.isKeeping) {
      const isKept = isSame(save, this.saves.last)
      const keep = createButton('keep', `index_start-sub${asking === 'keep' ? ' is_sure' : ''}`, isKept ? '已存檔' : asking === 'keep' ? '確定覆蓋' : '存檔')
      keep.disabled = isKept
      row.append(keep)
    } else if (save) {
      const isRoom = this.isRoom()
      const isSet = isRoom && isSame(save, this.getCurrent()) // 房間已經是這一個
      const isSure = asking === 'select'
      const select = createButton('select', `index_start-sub${isSure ? ' is_sure' : ''}`, isSet ? '已選擇' : !isSure ? '選擇' : isRoom ? '確定選擇' : '繼續遊戲')
      select.disabled = isSet || !this.saves.canPlay(save)
      row.append(select)
      if (key !== LAST) row.append(createButton('remove', 'index_start-sub is_remove', asking === 'remove' ? '確定刪除' : '刪除'))
    }
    return row
  }

  /** 點了某一列（button = 點到的按鈕，空白的地方 = undefined） */
  _press(key, button) {
    const save = this.saves.get(key)
    const action = button?.dataset.action ?? 'pick'
    if (action === 'pick' && (this.isKeeping || !save)) return
    const isSure = action !== 'pick' && ((this.picked === key && this.asking === action) || (action === 'keep' && !save)) // 存進空的格子：不用再問
    if (isSure && action === 'select') return this._select(save, button)
    this.picked = key
    this.asking = isSure || action === 'pick' ? '' : action
    this._write(this.asking === 'select' && !this.isRoom() && this.saves.willLose(save) ? '繼續之後，「上次進度」會換成這一個' : '')
    if (isSure && action === 'remove') this.saves.remove(key)
    if (isSure && action === 'keep') {
      this.saves.keep(key)
      this._write(`已存到「存檔 ${Number(key) + 1}」`)
    }
    this.render()
    this.list.querySelector(`[data-key="${key}"] [data-action="${action}"]`)?.focus() // 整個清單重畫了
  }

  _select(save, button) {
    if (!this.isRoom()) return this.onStart(save, button) // 這一頁留著跟著退場，進去之後才關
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

  _write(text) {
    this.note.textContent = text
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
