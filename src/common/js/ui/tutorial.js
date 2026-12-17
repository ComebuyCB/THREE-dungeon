/**
 * 教學要學的動作（id = ItemManager、BagWindow 的 onAction，或 update 自己判斷的 move / run / crouch）
 * keys 會畫成按鍵的樣子
 */
const STEPS = [
  { id: 'move', keys: 'W A S D', text: '走動，滑鼠看四周' },
  { id: 'run', keys: 'Shift', text: '按住往前跑' },
  { id: 'crouch', keys: 'C', text: '蹲下慢走，再按一次站起來' },
  { id: 'pick', keys: '右鍵', text: '空手對準地上的藥水，拿到手上' },
  { id: 'swap', keys: '右鍵', text: '手上有東西時對準另一個，直接交換' },
  { id: 'drink', keys: '按住右鍵', text: '使用手上的藥水' },
  { id: 'toss', keys: 'Q', text: '丟下手上的物品' },
  { id: 'throw', keys: '按住左鍵', text: '扔出手上的物品，按越久越遠' },
  { id: 'hotkey', keys: '1 ～ 5', text: '（或滾輪）切換手上的物品' },
  { id: 'takeTorch', keys: '右鍵', text: '對準牆上的火把，拿下來' },
  { id: 'putTorch', keys: '右鍵', text: '拿著火把對準空的火把台，放回去' },
  { id: 'extinguish', keys: '按住右鍵', text: '熄滅手上的火把' },
  { id: 'relight', keys: '按住右鍵', text: '拿著熄滅的火把對準篝火或火盆，點燃' },
  { id: 'bag', keys: 'E', text: '打開背包，再按一次關閉' },
  { id: 'bagTake', keys: '右鍵', text: '背包裡：指著物品，拿在手上' },
  { id: 'bagMove', keys: '左鍵', text: '背包裡：拿起物品，放到別格' },
  { id: 'bagDrop', keys: 'Q', text: '背包裡：指著物品，丟掉' },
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

  /** skip = 這張地圖做不到的步驟，不顯示 */
  start(skip = []) {
    this.isActive = true
    this.done = new Set()
    this.total = STEPS.length - skip.length
    this.rows.forEach((row, id) => (row.hidden = skip.includes(id)))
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
    if (!this.isActive || !this.rows.has(id) || this.rows.get(id).hidden || this.done.has(id)) return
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
    if (this.done.size < this.total) return
    this.endTime -= delta
    if (this.endTime > 0) return
    this.stop()
    this.onComplete?.()
  }

  // internal

  _render() {
    document.body.classList.toggle('is_tutorial', this.isActive)
    if (!this.isActive) return
    const isAll = this.done.size === this.total
    this.titleEl.textContent = isAll ? '教學完成！前往新的地下城…' : `遊戲教學 ${this.done.size} / ${this.total}`
    this.el.classList.toggle('is_complete', isAll)
    this.rows.forEach((row, id) => row.classList.toggle('is_done', this.done.has(id)))
  }
}
