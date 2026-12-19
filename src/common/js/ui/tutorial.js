/**
 * 教學要學的動作，分組顯示（id = ItemManager、BagWindow 的 onAction，或 update 自己判斷的 move / run / jump / crouch）
 * keys 會畫成按鍵的樣子
 */
const GROUPS = [
  {
    title: '移動',
    steps: [
      { id: 'move', keys: 'W A S D', text: '走動，滑鼠環顧四周' },
      { id: 'run', keys: 'Shift', text: '切換奔跑，再按一次或停下就變回走路（消耗體力）' },
      { id: 'jump', keys: '空白鍵', text: '跳躍' },
      { id: 'crouch', keys: 'C', text: '蹲下慢行，再按一次站起' },
    ],
  },
  {
    title: '手持物品',
    steps: [
      { id: 'hotkey', keys: '1 ～ 5', text: '切換手上的物品（也可用滾輪）' },
      { id: 'swing', keys: '點左鍵', text: '揮擊' },
      { id: 'throw', keys: '按住左鍵', text: '蓄力投擲，按越久丟越遠' },
      { id: 'toss', keys: 'Q', text: '放下手上的物品' },
      { id: 'drink', keys: '按住右鍵', text: '喝下手上的藥水（放開即中斷）' },
    ],
  },
  {
    title: '互動',
    steps: [
      { id: 'pick', keys: '右鍵', text: '空手對準地上的藥水，撿起來' },
      { id: 'swap', keys: '右鍵', text: '手上有物品時對準另一個，直接交換' },
      { id: 'takeTorch', keys: '右鍵', text: '對準牆上的火把，取下來' },
      { id: 'putTorch', keys: '右鍵', text: '拿著火把對準空的火把台，插回去' },
      { id: 'relight', keys: '點右鍵', text: '拿著熄滅的火把對準火源，讀條完成即點燃（再點一下中斷）' },
    ],
  },
  {
    title: '背包',
    steps: [
      { id: 'bag', keys: 'E', text: '開啟／關閉背包' },
      { id: 'bagTake', keys: '右鍵', text: '指著物品，拿到手上' },
      { id: 'bagMove', keys: '左鍵', text: '拿起物品，移到別格' },
      { id: 'bagDrop', keys: 'Q', text: '指著物品，丟棄' },
    ],
  },
]
const STEPS = GROUPS.flatMap(g => g.steps)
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
    this.rows = new Map(GROUPS.flatMap(({ title, steps }) => {
      const head = document.createElement('li')
      head.className = 'index_tutorial-group'
      head.textContent = title
      list.appendChild(head)
      return steps.map(({ id, keys, text }) => {
        const row = document.createElement('li')
        row.innerHTML = `<i aria-hidden="true"></i><kbd>${keys}</kbd><span>${text}</span>`
        list.appendChild(row)
        return [id, row]
      })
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

  /** 每個畫面：走路、跑步、跳躍、蹲下；全部做完後倒數（暫停時 delta = 0，不會倒數） */
  update(delta) {
    if (!this.isActive) return
    const { velocity, walkSpeed, isCrouch, isAirborne, riseSpeed } = this.player
    const speed = Math.hypot(velocity.x, velocity.z)
    this.moved.move += speed * delta
    if (speed > walkSpeed * 1.2) this.moved.run += speed * delta
    Object.entries(this.moved).forEach(([id, distance]) => distance > MOVE_DISTANCE && this.complete(id))
    if (isCrouch) this.complete('crouch')
    if (isAirborne && riseSpeed > 0) this.complete('jump')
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
