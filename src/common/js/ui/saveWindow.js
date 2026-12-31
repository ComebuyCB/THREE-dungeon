/**
 * SaveWindow：標題的「讀取存檔」頁：從某一個存檔開始玩、刪除、下載成檔案、從檔案匯入（換裝置用）
 * - 點一列 = 選來下載（picked）
 * - 「選擇」要按兩次：第二次變成金色的「繼續遊戲」，按下就開始；從多人遊戲打開的 = 「確定選擇」，回到房間
 */
export class SaveWindow {
  constructor(options) {
    const def = {
      saves: null, // Saves
      getCurrent: null, // () → 標題選中的存檔（沒有 = null）
      isRoom: () => false, // 是不是從多人遊戲的房間打開的
      onSelect: null, // (save) → 標題換成這一個（房間裡選的；刪掉原本的 = 最近玩的，都沒有就是 null）
      onStart: null, // (save, button) → 從這個存檔開始玩；button = 按下的按鈕
      screenEl: '#startScreen', // 整個選單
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
    this.list = document.querySelector(def.listEl)
    this.note = document.querySelector(def.noteEl)
    this.download = document.querySelector(def.downloadEl)
    this.file = document.querySelector(def.fileEl)

    // 4. setup runtime state
    this.isOpen = false
    this.picked = null // 選來下載的（種子碼）
    this.asking = '' // 選中的那一列按了一次哪個按鈕（select、remove）：再按一次才算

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
    document.querySelector(this.importEl).addEventListener('click', () => this.file.click())
    this.file.addEventListener('change', () => this._import())
    this.list.addEventListener('click', e => {
      const row = e.target.closest('li[data-seed]')
      if (row) this._press(Number(row.dataset.seed), e.target.closest('button'))
    })
  }

  // public

  toggle(isOpen) {
    this.isOpen = isOpen
    this.picked = null
    this.asking = ''
    this.screen.classList.toggle('is_saves', isOpen)
    if (!isOpen) return
    this.saves.load() // 別的分頁可能改過
    this._write('')
    this.render()
  }

  render() {
    const { saves } = this
    const current = this.getCurrent()?.seed
    const isRoom = this.isRoom()
    if (!saves.find(this.picked)) this.picked = current ?? saves.sorted[0]?.seed ?? null
    this.download.disabled = !saves.list.length
    if (!saves.list.length) return this.list.replaceChildren(create('li', 'index_saves-empty', '還沒有存檔'))
    this.list.replaceChildren(
      ...saves.sorted.map(save => {
        const isPicked = save.seed === this.picked
        const isSet = isRoom && save.seed === current // 房間已經是這一個
        const asking = isPicked ? this.asking : ''
        const row = create('li', `index_saves-item${isPicked ? ' is_picked' : ''}`)
        row.dataset.seed = save.seed
        const pick = createButton('pick', 'index_saves-pick')
        pick.setAttribute('aria-pressed', isPicked)
        pick.append(create('span', 'index_saves-floor', save.isDone ? '已通關' : `第 ${save.floor} 層`), create('span', 'index_saves-info', `種子碼 ${save.seed}`), create('span', 'index_saves-info', formatTime(save.time)))
        const isSure = asking === 'select'
        const select = createButton('select', `index_start-sub${isSure ? ' is_sure' : ''}`, isSet ? '已選擇' : !isSure ? '選擇' : isRoom ? '確定選擇' : '繼續遊戲')
        select.disabled = isSet || !saves.canPlay(save)
        const remove = createButton('remove', 'index_start-sub is_remove', asking === 'remove' ? '確定刪除' : '刪除')
        row.append(pick, select, remove)
        return row
      })
    )
  }

  // internal

  /** 點了某一列（button = 點到的按鈕，空白的地方 = undefined） */
  _press(seed, button) {
    const action = button?.dataset.action ?? 'pick'
    const isSure = action !== 'pick' && this.picked === seed && this.asking === action
    if (isSure && action === 'select') return this._select(seed, button)
    this.picked = seed
    this.asking = isSure || action === 'pick' ? '' : action
    if (isSure) this._remove(seed)
    this.render()
    this.list.querySelector(`[data-seed="${seed}"] [data-action="${action}"]`)?.focus() // 整個清單重畫了
  }

  _select(seed, button) {
    const save = this.saves.find(seed)
    if (!this.isRoom()) return this.onStart(save, button) // 這一頁留著跟著退場，進去之後才關
    this.onSelect(save)
    this.toggle(false)
  }

  _remove(seed) {
    const isCurrent = this.getCurrent()?.seed === seed
    this.saves.remove(seed)
    if (isCurrent) this.onSelect(this.saves.latest)
  }

  _download() {
    const save = this.saves.find(this.picked)
    if (!save) return
    const url = URL.createObjectURL(new Blob([this.saves.toText([save])], { type: 'application/json' }))
    const link = create('a')
    link.href = url
    link.download = `dungeon-save-${save.seed}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    this._write(`已下載種子碼 ${save.seed}，到另一台裝置的這一頁按「匯入」`)
  }

  async _import() {
    const [file] = this.file.files
    if (!file) return
    try {
      const count = this.saves.merge(await file.text())
      this._write(count ? `匯入了 ${count} 個存檔` : '這些存檔都已經有了')
      if (!this.getCurrent() && this.saves.latest) this.onSelect(this.saves.latest)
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
