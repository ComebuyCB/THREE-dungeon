import { ITEM_TYPES } from '../items/itemTypes.js'
import { LEFT } from '../items/inventory.js'

const DRAG = 6 // 按著左鍵移動超過幾像素才算拖曳，不到 = 點一下

/**
 * BagWindow：背包視窗（Tab，跟大地圖一起打開，在畫面右邊）與畫面下方的快捷列
 * - 左鍵拖曳：放到別格 = 換位置（有物件 = 互換），放到視窗外 = 丟棄；左鍵點一下 = 右手換成那個物件（選那一格）
 * - 指著物件按右鍵：喝藥水、讀書（關掉背包、打開書；其他的沒有作用）；按中鍵：丟棄；按 Q：跟左手的交換
 * - 六格 = 快捷鍵 1 ~ 6；選中的那格亮起來 = 拿在手上。快捷列也一樣
 * - 最左邊多一格 = 左手（LEFT），一樣可以拿起、放下；點一下 = 左右手交換
 */
export class BagWindow {
  constructor(options) {
    const def = {
      el: '.js-bag',
      cellsEl: '.js-bag-cells',
      nameEl: '.js-bag-name',
      noteEl: '.js-bag-note',
      cursorEl: '.js-bag-cursor',
      hotbarEl: '.js-hotbar',
      heldNameEl: '.js-held-name', // 換物品時，快捷列上面顯示的名稱
      inventory: null, // Inventory
      itemManager: null, // ItemManager
      icons: {}, // createItemIcons()
      onRead: null, // () → 打開書來讀：背包要關掉才看得到
      onAction: null, // (name) → 做了什麼（教學用）：bag、bagMove、bagTake、bagDrop
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.el = document.querySelector(def.el)
    this.nameEl = document.querySelector(def.nameEl)
    this.noteEl = document.querySelector(def.noteEl)
    this.cursorEl = document.querySelector(def.cursorEl)
    this.heldNameEl = document.querySelector(def.heldNameEl)
    const createRow = el => [LEFT, ...this.inventory.slots.keys()].map(k => createCell(document.querySelector(el), k))
    this.cells = createRow(def.cellsEl)
    this.hotCells = createRow(def.hotbarEl)

    // 4. setup runtime state
    this.isOpen = false
    this.hover = -1 // 滑鼠指著第幾格（-1 = 沒有、LEFT = 左手）
    this.from = -1 // 游標上的物件原本在第幾格
    this.press = null // 按著左鍵：{ k, x, y }（從第幾格、哪裡開始按）
    this.shown = undefined // 上次顯示名稱時手上是什麼（'type' 或 null；undefined = 還沒開始）

    // 5. init
    this.init()
  }

  init() {
    this.bindEvents()
    this.render()
  }

  bindEvents() {
    this.el.addEventListener('pointermove', e => {
      this.cursorEl.style.transform = `translate(${e.clientX}px, ${e.clientY - document.body.offsetTop}px)`
      const { press } = this
      if (press && !this.inventory.cursor && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG) this._drag(press.k)
      this._setHover(this._cellAt(e))
    })
    this.el.addEventListener('pointerdown', e => {
      if (e.button === 1) this._discard(this._cellAt(e))
      if (e.button === 2 && !this.inventory.cursor && this.itemManager.drinkSlot(this._cellAt(e))) this.onRead?.()
      if (e.button !== 0) return
      const k = this._cellAt(e)
      if (!this.inventory.get(k)) return
      this.press = { k, x: e.clientX, y: e.clientY }
      this.el.setPointerCapture(e.pointerId) // 拖到瀏覽器外面放開也收得到
    })
    this.el.addEventListener('mousedown', e => e.button === 1 && e.preventDefault()) // 中鍵：不要變成瀏覽器的自動捲動
    this.el.addEventListener('pointerup', e => {
      const { press } = this
      this.press = null
      if (this.inventory.cursor) this._drop(e)
      else if (press && this._cellAt(e) === press.k) this._equip(press.k)
    })
    this.el.addEventListener('pointercancel', () => {
      this.press = null
      this._putBack()
      this.render()
    })
  }

  // public

  toggle(isOpen) {
    if (isOpen === this.isOpen) return
    this.isOpen = isOpen
    this.press = null
    if (!isOpen) this._putBack()
    this.hover = -1
    this.el.classList.toggle('is_open', isOpen)
    this.render()
    if (isOpen) this.onAction?.('bag')
  }

  /** Q：指著的物件跟左手的交換；沒有指著別格 = 跟平常一樣左右手交換（游標上有物件時不理） */
  switchHover() {
    const { inventory, itemManager, hover } = this
    if (inventory.cursor) return
    if ([-1, LEFT, itemManager.selected].includes(hover)) {
      itemManager.switchHands()
      return
    }
    const item = inventory.get(hover)
    if (!item) return
    inventory.swap(hover, inventory.swap(LEFT, item))
    itemManager.syncHand()
    this.render()
    this.onAction?.('switchHands')
  }

  /** 數字鍵：跟平常一樣選那一格（游標上有物件時不理） */
  select(k) {
    if (!this.inventory.cursor) this.itemManager.select(k)
  }

  render() {
    const { slots, cursor } = this.inventory
    ;[this.cells, this.hotCells].forEach(row => row.forEach(cell => this._fill(cell, this.inventory.get(cell.k), cell.k === this.itemManager.selected)))
    this.cursorEl.innerHTML = cursor ? `<img src="${this.icons[this._iconOf(cursor)]}" alt="">` : ''
    const item = cursor ?? this.inventory.get(this.hover)
    this.nameEl.textContent = item ? this.itemManager.nameOf(item) : ''
    const { kind } = ITEM_TYPES[item?.type] ?? {}
    if (kind) this.nameEl.append(Object.assign(document.createElement('small'), { textContent: kind }))
    this.noteEl.textContent = item ? ITEM_TYPES[item.type].note : ''
    this._showHeldName(slots[this.itemManager.selected])
  }

  /** 手上換了（換格子、撿起來、喝完變空瓶…）：快捷列上面顯示名稱 2 秒，再淡出；換成空手就直接淡出 */
  _showHeldName(item) {
    const key = item ? `${this.inventory.slots.indexOf(item)}:${item.type}` : null
    if (key === this.shown) return
    const isFirst = this.shown === undefined
    this.shown = key
    clearTimeout(this.nameTimer)
    if (!item || isFirst) return this.heldNameEl.classList.remove('is_on')
    this.heldNameEl.textContent = this.itemManager.nameOf(item)
    this.heldNameEl.classList.add('is_on')
    this.nameTimer = setTimeout(() => this.heldNameEl.classList.remove('is_on'), 2000)
  }

  // internal

  /** 用哪一張圖示（itemIcons.js）：技能的書、寫著下一層入口的書跟一般的不一樣 */
  _iconOf(item) {
    const look = ITEM_TYPES[item.type].looks && this.itemManager.quests?.bookKind(item)
    return look && look !== 'common' ? `${item.type}_${look}` : item.type
  }

  _fill(cell, item, isSelected) {
    const src = item ? this.icons[this._iconOf(item)] ?? '' : '' // 圖示還沒做好（走進來的時候，介面看不到）= 空的
    cell.img.hidden = !item
    if (item && cell.img.getAttribute('src') !== src) cell.img.src = src
    cell.el.classList.toggle('is_selected', isSelected)
    cell.el.title = item ? this.itemManager.nameOf(item) : ''
  }

  _cellAt(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.index_cell')
    return this.cells.find(cell => cell.el === el)?.k ?? -1
  }

  _setHover(k) {
    if (k === this.hover) return
    this.hover = k
    this.render()
  }

  /** 開始拖曳第 k 格的物件：跟著鼠標 */
  _drag(k) {
    const { inventory } = this
    inventory.cursor = inventory.swap(k, null)
    this.from = k
    this.itemManager.syncHand()
    this.render()
  }

  /** 拖曳放開：別格 = 放下（有物件 = 互換）、視窗外 = 丟棄、原本那格或視窗裡的空白處 = 放回去 */
  _drop(e) {
    const { inventory, itemManager, from } = this
    const k = this._cellAt(e)
    const item = inventory.cursor
    if (k === -1 && !document.elementFromPoint(e.clientX, e.clientY)?.closest('.index_bag-box')) {
      inventory.cursor = null
      itemManager.discard(item)
      this.onAction?.('bagMove')
    } else {
      if (k !== -1 && k !== from) {
        inventory.cursor = inventory.swap(k, item) // 原本在這格的放到拖出來的那一格
        this.onAction?.('bagMove')
      }
      this._putBack()
      itemManager.syncHand()
    }
    this.render()
  }

  /** 中鍵：丟掉第 k 格的物件（游標上有物件時不理） */
  _discard(k) {
    const { inventory, itemManager } = this
    const item = inventory.get(k)
    if (!item || inventory.cursor) return
    itemManager.discard(item)
    this.onAction?.('bagDrop')
  }

  /** 左鍵點一下：把第 k 格的物件拿在右手 */
  _equip(k) {
    if (!this.inventory.get(k) || this.inventory.cursor) return
    if (k === LEFT) this.itemManager.switchHands()
    else this.itemManager.select(k)
    this.onAction?.('bagTake')
  }

  /** 游標上還有物件：放回原本那格，被佔走了就找別的空格 */
  _putBack() {
    const { inventory, itemManager, from } = this
    const item = inventory.cursor
    if (!item) return
    inventory.cursor = null
    if (!inventory.get(from)) inventory.swap(from, item)
    else inventory.add(item)
    itemManager.syncHand()
  }
}

/** 一格：圖示 + 左上角的快捷鍵數字（左手那格寫「左手」） */
function createCell(parent, k) {
  const el = document.createElement('div')
  el.className = `index_cell${k === LEFT ? ' is_left' : ''}`
  el.innerHTML = `<img alt="" hidden draggable="false"><span>${k === LEFT ? '左手' : k + 1}</span>`
  parent.appendChild(el)
  return { k, el, img: el.firstChild }
}
