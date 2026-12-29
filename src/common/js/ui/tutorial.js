/**
 * 教學要學的動作，分組顯示（id = ItemManager、BagWindow 的 onAction，或 update 自己判斷的 move / run / jump / crouch）
 * keys 會畫成按鍵的樣子
 */
const GROUPS = [
  {
    title: '移動',
    steps: [
      { id: 'move', keys: 'W A S D', text: '走動，用滑鼠環顧四周' },
      { id: 'run', keys: 'Shift', text: '切換奔跑；再按一次或停下就變回走路（會消耗體力）' },
      { id: 'jump', keys: '空白鍵', text: '跳躍' },
      { id: 'crouch', keys: 'C', text: '蹲下慢慢走，再按一次站起來' },
    ],
  },
  {
    title: '互動',
    steps: [
      { id: 'pick', keys: 'E', text: '對準地上的藥水，撿起來（手上有東西時會放進背包）' },
      { id: 'drink', keys: '按住右鍵', text: '切換到藥水再喝下，喝完會留下空瓶' },
      { id: 'toss', keys: 'Q', text: '點一下，把手上的東西丟到前面' },
      { id: 'takeTorch', keys: 'E', text: '對準牆上的火把，拿下來' },
      { id: 'relight', keys: '點右鍵', text: '拿著熄滅的火把對準燒著的火，讀條跑完就點燃' },
      { id: 'swing', keys: '點左鍵', text: '攻擊（揮擊）' },
      { id: 'throw', keys: 'Q + 左鍵', text: '按住 Q 再按住左鍵蓄力（Q 可以放開），放開左鍵投擲' },
      { id: 'hotkey', keys: '1 ～ 5', text: '切換手上的東西（也可以用滾輪）' },
    ],
  },
  {
    title: '背包',
    steps: [
      { id: 'bag', keys: 'Tab', text: '打開、關上地圖與背包' },
      { id: 'bagTake', keys: '右鍵', text: '指著一個東西，拿到手上' },
      { id: 'bagMove', keys: '左鍵', text: '拿起東西，移到別格' },
      { id: 'bagDrop', keys: 'Q', text: '指著一個東西，丟掉' },
      { id: 'switchHands', keys: '中鍵', text: '關上背包，左右手的東西交換' },
    ],
  },
  {
    title: '對抗',
    steps: [
      { id: 'cleanse', keys: '按住右鍵', text: '史萊姆出現在通往出口的房間！拿著聖水瓶（背包裡有一瓶），把聖水灑向牠消滅牠' },
    ],
  },
]
const MOVE_DISTANCE = 2 // 走（跑）多遠才算學會（公尺）
const END_DELAY = 2.5 // 全部做完後停多久才結束（秒）
const NEXT_DELAY = 1.2 // 一頁做完後停多久才換下一頁（秒）

/**
 * Tutorial：教學的指引（左邊），漸進式：一次一頁（移動 → 互動 → 背包 → 對抗），標題寫「遊戲教學 1 / 4」
 * 這一頁的做完的打勾、整行變綠色（同一頁裡不用照順序做；別頁的動作不算）；一頁做完停一下換下一頁，全部做完後等一下呼叫 onComplete
 */
export class Tutorial {
  constructor(options) {
    const def = {
      el: '.js-tutorial',
      listEl: '.js-tutorial-list',
      titleEl: '.js-tutorial-title',
      player: null, // FirstPersonController
      onComplete: null, // () → 全部做完了
      onPage: null, // (title) → 換到這一頁（main.js：對抗那一頁…）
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
    this.listEl = document.querySelector(def.listEl)

    // 4. setup runtime state
    this.isActive = false
    this.isDone = false // 全部做完了
  }

  // public

  start() {
    this.isActive = true
    this.isDone = false
    this._setPage(0)
  }

  stop() {
    this.isActive = false
    this._render()
  }

  /** 現在這一頁的名稱（移動、互動、背包、對抗） */
  get pageTitle() {
    return GROUPS[this.page]?.title ?? ''
  }

  /** 做了一個動作（不在這一頁上的、做過的不理） */
  complete(id) {
    if (!this.isActive || !this.rows.has(id) || this.done.has(id)) return
    this.done.add(id)
    this._render()
  }

  /** 每個畫面：走路、跑步、跳躍、蹲下；一頁做完後倒數換頁，全部做完後倒數結束（暫停時 delta = 0，不會倒數） */
  update(delta) {
    if (!this.isActive) return
    const { velocity, walkSpeed, isCrouch, isAirborne, riseSpeed } = this.player
    const speed = Math.hypot(velocity.x, velocity.z)
    this.moved.move += speed * delta
    if (speed > walkSpeed * 1.2) this.moved.run += speed * delta
    Object.entries(this.moved).forEach(([id, distance]) => distance > MOVE_DISTANCE && this.complete(id))
    if (isCrouch) this.complete('crouch')
    if (isAirborne && riseSpeed > 0) this.complete('jump')
    if (this.done.size < this.rows.size) return
    this.waitTime -= delta
    if (this.waitTime > 0) return
    if (this.page < GROUPS.length - 1) {
      this._setPage(this.page + 1)
      return
    }
    this.stop()
    this.isDone = true
    this.onComplete?.()
  }

  // internal

  /** 換到第 page 頁：重畫清單 */
  _setPage(page) {
    this.page = page
    this.done = new Set()
    this.moved = { move: 0, run: 0 }
    const isLast = page === GROUPS.length - 1
    this.waitTime = isLast ? END_DELAY : NEXT_DELAY
    const { title, steps } = GROUPS[page]
    this.listEl.innerHTML = ''
    const head = document.createElement('li')
    head.className = 'index_tutorial-group'
    head.textContent = title
    this.listEl.appendChild(head)
    this.rows = new Map(steps.map(({ id, keys, text }) => {
      const row = document.createElement('li')
      row.innerHTML = `<i aria-hidden="true"></i><kbd>${keys}</kbd><span>${text}</span>`
      this.listEl.appendChild(row)
      return [id, row]
    }))
    this._render()
    this.onPage?.(title)
  }

  _render() {
    document.body.classList.toggle('is_tutorial', this.isActive)
    if (!this.isActive) return
    const isPageDone = this.done.size === this.rows.size
    const isAll = isPageDone && this.page === GROUPS.length - 1
    this.titleEl.textContent = isAll ? '教學完成！' : `遊戲教學 ${this.page + 1} / ${GROUPS.length}`
    this.el.classList.toggle('is_complete', isPageDone)
    this.rows.forEach((row, id) => row.classList.toggle('is_done', this.done.has(id)))
  }
}
