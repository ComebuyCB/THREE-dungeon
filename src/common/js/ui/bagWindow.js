import { ITEM_TYPES } from '../items/itemTypes.js'
import { LEFT } from '../items/inventory.js'

/**
 * BagWindow：背包視窗（Tab，跟大地圖一起打開，在畫面右邊）與畫面下方的快捷列
 * - 左鍵拿起物件（跟著鼠標），再按：空格 = 放下、有物件 = 互換、視窗外 = 丟棄；也可以按住拖過去放開
 * - 指著物件按右鍵：拿在手上（選那一格）；按 Q：丟棄
 * - 六格 = 快捷鍵 1 ~ 6；選中的那格亮起來 = 拿在手上。快捷列也一樣
 * - 最左邊多一格 = 左手（LEFT），一樣可以拿起、放下；對它按右鍵 = 左右手交換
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
      this._setHover(this._cellAt(e))
    })
    this.el.addEventListener('pointerdown', e => {
      if (e.button === 2) this._equip(this._cellAt(e))
      if (e.button !== 0) return
      this.cursorEl.style.transform = `translate(${e.clientX}px, ${e.clientY - document.body.offsetTop}px)`
      const k = this._cellAt(e)
      this.isPicking = k !== -1 && !this.inventory.cursor
      this._click(e, k)
    })
    // 按住拖到別格（或視窗外）放開 = 放下；在原本那格放開 = 繼續跟著鼠標
    this.el.addEventListener('pointerup', e => {
      const k = this._cellAt(e)
      if (e.button === 0 && this.isPicking && this.inventory.cursor && k !== this.from) this._click(e, k)
      this.isPicking = false
    })
  }

  // public

  toggle(isOpen) {
    if (isOpen === this.isOpen) return
    this.isOpen = isOpen
    if (!isOpen) this._putBack()
    this.hover = -1
    this.el.classList.toggle('is_open', isOpen)
    this.render()
    if (isOpen) this.onAction?.('bag')
  }

  /** Q：丟掉指著的物件（游標上有物件時不理） */
  discardHover() {
    const { inventory, itemManager, hover } = this
    const item = inventory.get(hover)
    if (!item || inventory.cursor) return
    itemManager.discard(item)
    this.onAction?.('bagDrop')
  }

  /** 數字鍵：跟平常一樣選那一格（游標上有物件時不理） */
  select(k) {
    if (!this.inventory.cursor) this.itemManager.select(k)
  }

  render() {
    const { slots, cursor } = this.inventory
    ;[this.cells, this.hotCells].forEach(row => row.forEach(cell => this._fill(cell, this.inventory.get(cell.k), cell.k === this.itemManager.selected)))
    this.cursorEl.innerHTML = cursor ? `<img src="${this.icons[cursor.type]}" alt="">` : ''
    const item = cursor ?? this.inventory.get(this.hover)
    this.nameEl.textContent = item ? ITEM_TYPES[item.type].name : ''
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
    this.heldNameEl.textContent = ITEM_TYPES[item.type].name
    this.heldNameEl.classList.add('is_on')
    this.nameTimer = setTimeout(() => this.heldNameEl.classList.remove('is_on'), 2000)
  }

  // internal

  _fill(cell, item, isSelected) {
    const src = item ? this.icons[item.type] ?? '' : '' // 圖示還沒做好（走進來的時候，介面看不到）= 空的
    cell.img.hidden = !item
    if (item && cell.img.getAttribute('src') !== src) cell.img.src = src
    cell.el.classList.toggle('is_selected', isSelected)
    cell.el.title = item ? ITEM_TYPES[item.type].name : ''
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

  /** 按在第 k 格（-1 = 不在格子上） */
  _click(e, k) {
    const { inventory, itemManager } = this
    const item = inventory.cursor
    if (k === -1) {
      if (!item || document.elementFromPoint(e.clientX, e.clientY)?.closest('.index_bag-box')) return // 視窗裡的空白處不算外面
      inventory.cursor = null
      itemManager.discard(item)
      this.onAction?.('bagMove')
    } else {
      const other = inventory.swap(k, item)
      inventory.cursor = item ? null : other
      if (!item) this.from = k
      else {
        if (other) inventory.swap(this.from, other) // 互換：原本在這格的放到拿起來的那一格
        this.onAction?.('bagMove')
      }
      itemManager.syncHand()
    }
    this.render()
  }

  /** 右鍵：把第 k 格的物件拿在手上 */
  _equip(k) {
    if (!this.inventory.get(k) || this.inventory.cursor) return
    if (k === LEFT) this.itemManager.switchHands()
    else this.itemManager.select(k)
    this.onAction?.('bagTake')
  }

  /** 關掉視窗時游標上還有物件：放回原本那格，被佔走了就找別的空格 */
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
