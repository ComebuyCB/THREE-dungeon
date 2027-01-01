import { PLAYER_COLORS } from '../net/remotePlayer.js'
import { formatTime } from './saveWindow.js'

const NAME_KEY = 'dungeonMake.playerName'

/**
 * RoomWindow：標題的「多人遊戲」頁
 * - 名字：在房間裡改（開始之前），記在瀏覽器；沒填 = 「玩家 1 ~ 4」
 * - 主持房間：房號（可以複製）、從頭開始（種子碼可以改、隨機）或讀取存檔（按 ✕ = 變回從頭開始），等人進來再開始；加入房間：輸入房號
 * - 在房間裡：四個位置（顏色），點空的就換過去
 * - 網址有 ?room=房號 = 打開頁面就直接加入；「返回」回上一層，在房間裡 = 離開房間
 */
export class RoomWindow {
  constructor(options) {
    const def = {
      multiplayer: null, // Multiplayer
      onStart: null, // () → 房主按了開始
      onHost: null, // () → 按了主持房間：先選好上次的多人進度
      onLeave: null, // () → 離開這一頁：選的存檔換回單人的
      onNew: null, // () → 房主要從頭開始（換新的種子碼）
      onSaves: null, // () → 房主要選存檔
      getWarning: () => '', // () → 開始之後會不會弄丟自己的上次多人進度（提醒的文字）
      getRun: null, // () → { run, seed }：房主選的存檔（沒有 = null）與種子碼
      screenEl: '#startScreen', // 整個選單
      openEl: '.js-room-open',
      closeEl: '.js-room-close',
      nameEl: '.js-room-name',
      menuEl: '.js-room-menu', // 還沒有房間：主持、加入
      joinEl: '.js-room-join', // 輸入房號
      lobbyEl: '.js-room-lobby', // 在房間裡：房號、名單
      hostEl: '.js-room-host',
      guestEl: '.js-room-guest',
      savesEl: '.js-room-saves',
      saveEl: '.js-room-save', // 選了哪一個存檔
      newEl: '.js-room-new', // ✕：不用存檔了
      formEl: '.js-room-form',
      inputEl: '.js-room-input',
      codeEl: '.js-room-code',
      copyEl: '.js-room-copy',
      listEl: '.js-room-list',
      startEl: '.js-room-start',
      startRowEl: '.js-room-start-row', // 房主才有：讀取存檔、開始、種子碼
      seedEl: '.js-room-seed-row',
      noteEl: '.js-room-note',
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.screen = document.querySelector(def.screenEl)
    this.menu = document.querySelector(def.menuEl)
    this.name = document.querySelector(def.nameEl)
    this.join = document.querySelector(def.joinEl)
    this.save = document.querySelector(def.saveEl)
    this.saves = document.querySelector(def.savesEl)
    this.newRun = document.querySelector(def.newEl)
    this.lobby = document.querySelector(def.lobbyEl)
    this.host = document.querySelector(def.hostEl)
    this.input = document.querySelector(def.inputEl)
    this.code = document.querySelector(def.codeEl)
    this.list = document.querySelector(def.listEl)
    this.start = document.querySelector(def.startEl)
    this.startRow = document.querySelector(def.startRowEl)
    this.seed = document.querySelector(def.seedEl)
    this.note = document.querySelector(def.noteEl)

    // 4. setup runtime state
    this.isOpen = false
    this.isJoining = false // 在輸入房號那一頁
    this.isBusy = false // 正在連線
    this.tries = 0 // 第幾次連線：按了返回，之前的就不算

    // 5. init
    this.name.value = readName()
    this.multiplayer.room.rename(this.name.value)
    this.bindEvents()
    this.render()
  }

  bindEvents() {
    document.querySelector(this.openEl).addEventListener('click', () => this.toggle(true))
    document.querySelector(this.closeEl).addEventListener('click', () => this.back())
    this.name.addEventListener('change', () => this._rename())
    this.name.addEventListener('keydown', e => e.key === 'Enter' && !e.isComposing && this.name.blur())
    this.host.addEventListener('click', () => {
      this.onHost?.()
      this._connect('正在建立房間…', room => room.host())
    })
    document.querySelector(this.guestEl).addEventListener('click', () => {
      this.isJoining = true
      this.write('')
      this.render()
      this.input.focus()
    })
    this.saves.addEventListener('click', () => this.onSaves?.())
    this.newRun.addEventListener('click', () => this.onNew?.())
    this.list.addEventListener('click', e => {
      const button = e.target.closest('button')
      if (button) this.multiplayer.room.sit(Number(button.dataset.seat))
    })
    document.querySelector(this.formEl).addEventListener('submit', e => {
      e.preventDefault()
      this._join(this.input.value)
    })
    document.querySelector(this.copyEl).addEventListener('click', () => this._copy())
    this.start.addEventListener('click', () => this.onStart?.())
  }

  // public

  /** 打開、關上；關上 = 離開房間（開始遊戲用 hide） */
  toggle(isOpen) {
    this._leave()
    this.isJoining = false
    this._show(isOpen)
    if (!isOpen) this.onLeave?.()
  }

  /** 返回上一層：房間 → 主持／加入 → 標題 */
  back() {
    if (!this.multiplayer.room.isOn && !this.isJoining && !this.isBusy) return this.toggle(false)
    this._leave()
    this.isJoining = false
    this.render()
  }

  /** 開始遊戲：關上，留在房間裡 */
  hide() {
    this._show(false)
  }

  /** 網址有房號：直接加入 */
  openFromUrl() {
    const url = new URL(location.href)
    const code = url.searchParams.get('room')
    if (!code) return
    url.searchParams.delete('room') // 重新整理就回到一般的標題
    history.replaceState(null, '', url)
    this.toggle(true)
    this.isJoining = true
    this._join(code)
  }

  render() {
    const { room } = this.multiplayer
    this.menu.hidden = room.isOn || this.isJoining
    this.join.hidden = room.isOn || !this.isJoining
    this.lobby.hidden = !room.isOn
    this.host.disabled = this.isBusy
    this.startRow.hidden = !room.isHost
    this.start.disabled = room.players.length < 2
    this.code.textContent = room.code
    const { run, seed } = this.getRun()
    this.save.querySelector('.js-room-seed').textContent = run ? `${formatTime(run.time)}　第 ${run.floor} 層　種子碼 ${seed}` : ''
    this.save.hidden = !run || !room.isHost
    this.saves.hidden = !!run
    this.seed.hidden = !!run // 從頭開始：種子碼可以改（menuSettings.js）
    this.list.replaceChildren(...PLAYER_COLORS.slice(0, room.size).map((color, seat) => this._seat(room, color, seat)))
    if (room.isOn) this.write(!room.isHost ? `等房主開始…${this.getWarning()}` : `${room.players.length < 2 ? '' : '人到齊就可以開始。'}${run ? '' : this.getWarning()}`)
  }

  write(text) {
    this.note.textContent = text
  }

  // internal

  /** 一個位置：空的可以點 */
  _seat(room, color, seat) {
    const player = room.players.find(player => player.seat === seat)
    const isMe = !!player && player.index === room.index
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `index_room-seat${player ? ' is_taken' : ''}${isMe ? ' is_me' : ''}`
    button.style.setProperty('--seat', color)
    button.dataset.seat = seat
    button.disabled = !!player
    const name = document.createElement('span')
    name.textContent = room.nameOf(player ?? { seat })
    const state = document.createElement('small')
    state.textContent = !player ? '選這個' : [player.index === 0 && '房主', isMe && '你'].filter(Boolean).join('・') || '已加入'
    button.append(name, state)
    item.append(button)
    return item
  }

  _rename() {
    const { room } = this.multiplayer
    room.rename(this.name.value)
    this.name.value = room.name
    try {
      localStorage.setItem(NAME_KEY, room.name)
    } catch {
      // 無痕模式等存不了：下次再填
    }
  }

  _leave() {
    this.multiplayer.leave()
    this.tries++
    this.isBusy = false
    this.write('')
  }

  _show(isOpen) {
    this.isOpen = isOpen
    this.screen.classList.toggle('is_room', isOpen)
    this.render()
  }

  _join(value) {
    const code = value.trim().toUpperCase()
    this.input.value = code
    if (code) this._connect('正在加入…', room => room.join(code))
  }

  async _connect(text, run) {
    if (this.isBusy) return
    this.isBusy = true
    const id = ++this.tries
    this.render()
    this.write(text)
    let note = ''
    try {
      await run(this.multiplayer.room)
    } catch (err) {
      console.warn(err)
      note = err.message
    }
    if (id !== this.tries) return // 等的時候按了返回
    this.isBusy = false
    this.render()
    if (note) this.write(note)
  }

  async _copy() {
    try {
      await navigator.clipboard.writeText(this.multiplayer.room.code)
      this.write('已複製房號')
    } catch {
      this.write('瀏覽器不能複製，請直接告訴朋友房號') // 例如不是 https
    }
  }
}

function readName() {
  try {
    return localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}
