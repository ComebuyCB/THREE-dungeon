/**
 * 教學要學的動作（id = ItemManager、BagWindow 的 onAction，或 update 自己判斷的 move / run / crouch）
 * keys 會畫成按鍵的樣子
 */
const STEPS = [
  { id: 'move', keys: 'W A S D', text: '走動，滑鼠看四周' },
  { id: 'run', keys: 'Shift', text: '按住往前跑' },
  { id: 'crouch', keys: 'C', text: '蹲下慢走，再按一次站起來' },
  { id: 'pick', keys: 'E', text: '對準地上的藥水，拿到手上' },
  { id: 'drink', keys: '右鍵', text: '喝掉手上的藥水' },
  { id: 'stow', keys: 'E', text: '手上有東西時再撿一個，會放進背包' },
  { id: 'toss', keys: '左鍵', text: '丟出手上的物品' },
  { id: 'hotkey', keys: '1 ～ 5', text: '拿出背包第一排的物品，再按一次收起來' },
  { id: 'takeTorch', keys: 'E', text: '對準牆上的火把，拿下來' },
  { id: 'putTorch', keys: 'E', text: '拿著火把對準空的火把台，放回去' },
  { id: 'bag', keys: 'Q', text: '打開背包，再按一次關閉' },
  { id: 'bagTake', keys: 'E', text: '背包裡：指著物品，拿到手上' },
  { id: 'bagMove', keys: '左鍵', text: '背包裡：拿起物品放到別格，放到視窗外就丟掉' },
]
const MOVE_DISTANCE = 2 // 走（跑）多遠才算學會（公尺）
const END_DELAY = 2.5 // 全部做完後停多久才結束（秒）

/**
 * Tutorial：教學的指引清單（左邊），做完的打勾、整行變綠色；不用照順序做
 * 全部做完後等一下呼叫 onComplete
 */
export class Tutorial {
  constructor(options) {
    const def = {
      el: '.js-tutorial',
      listEl: '.js-tutorial-list',
      titleEl: '.js-tutorial-title',
      player: null, // FirstPersonController
      onComplete: null, // () → 全部做完了
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.el = document.querySelector(def.el)
    this.titleEl = document.querySelector(def.titleEl)
    const list = document.querySelector(def.listEl)
    this.rows = new Map(STEPS.map(({ id, keys, text }) => {
      const row = document.createElement('li')
      row.innerHTML = `<i aria-hidden="true"></i><kbd>${keys}</kbd><span>${text}</span>`
      list.appendChild(row)
      return [id, row]
    }))

    // 4. setup runtime state
    this.isActive = false
  }

  // public

  start() {
    this.isActive = true
    this.done = new Set()
    this.moved = { move: 0, run: 0 }
    this.endTime = END_DELAY
    this._render()
  }

  stop() {
    this.isActive = false
    this._render()
  }

  /** 做了一個動作（不在清單上的、做過的不理） */
  complete(id) {
    if (!this.isActive || !this.rows.has(id) || this.done.has(id)) return
    this.done.add(id)
    this._render()
  }

  /** 每個畫面：走路、跑步、蹲下；全部做完後倒數（暫停時 delta = 0，不會倒數） */
  update(delta) {
    if (!this.isActive) return
    const { velocity, walkSpeed, isCrouch } = this.player
    const speed = Math.hypot(velocity.x, velocity.z)
    this.moved.move += speed * delta
    if (speed > walkSpeed * 1.2) this.moved.run += speed * delta
    Object.entries(this.moved).forEach(([id, distance]) => distance > MOVE_DISTANCE && this.complete(id))
    if (isCrouch) this.complete('crouch')
    if (this.done.size < STEPS.length) return
    this.endTime -= delta
    if (this.endTime > 0) return
    this.stop()
    this.onComplete?.()
  }

  // internal

  _render() {
    document.body.classList.toggle('is_tutorial', this.isActive)
    if (!this.isActive) return
    const isAll = this.done.size === STEPS.length
    this.titleEl.textContent = isAll ? '教學完成！前往新的地下城…' : `遊戲教學 ${this.done.size} / ${STEPS.length}`
    this.el.classList.toggle('is_complete', isAll)
    this.rows.forEach((row, id) => row.classList.toggle('is_done', this.done.has(id)))
  }
}
