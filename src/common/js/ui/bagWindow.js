import { ITEM_TYPES } from '../items/itemTypes.js'

/**
 * BagWindow：背包視窗（Q）與畫面下方的快捷列
 * - 左鍵拿起物件（跟著鼠標），再按：空格 = 放下、有物件 = 互換、視窗外 = 丟棄；也可以按住拖過去放開
 * - 指著物件按 E：拿到手上
 * - 第一排 = 快捷鍵 1 ~ 5，畫面下方的快捷列就是這一排
 * - 手上的物件不在背包裡時，多一格「手上」
 */
export class BagWindow {
  constructor(options) {
    const def = {
      el: '.js-bag',
      cellsEl: '.js-bag-cells',
      handEl: '.js-bag-hand',
      nameEl: '.js-bag-name',
      cursorEl: '.js-bag-cursor',
      hotbarEl: '.js-hotbar',
      inventory: null, // Inventory
      itemManager: null, // ItemManager
      icons: {}, // createItemIcons()
      onAction: null, // (name) → 做了什麼（教學用）：bag、bagMove、bagTake
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.el = document.querySelector(def.el)
    this.handEl = document.querySelector(def.handEl)
    this.nameEl = document.querySelector(def.nameEl)
    this.cursorEl = document.querySelector(def.cursorEl)
    const { slots, columns } = this.inventory
    const label = k => (k < columns ? k + 1 : '')
    this.cells = slots.map((_, k) => createCell(document.querySelector(def.cellsEl), label(k)))
    this.cells.push(createCell(this.handEl)) // 最後一格 = 手上
    this.hotCells = slots.slice(0, columns).map((_, k) => createCell(document.querySelector(def.hotbarEl), label(k)))

    // 4. setup runtime state
    this.isOpen = false
    this.hover = -1 // 滑鼠指著第幾格（-1 = 沒有）
    this.from = -1 // 游標上的物件原本在第幾格

    // 5. init
    this.init()
  }

  init() {
    this.bindEvents()
    this.render()
  }

  bindEvents() {
    this.el.addEventListener('pointermove', e => {
      this.cursorEl.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
      this._setHover(this._cellAt(e))
    })
    this.el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return
      this.cursorEl.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
      const k = this._cellAt(e)
      this.isPicking = k >= 0 && !this.inventory.cursor
      this._click(e, k)
    })
    // 按住拖到別格（或視窗外）放開 = 放下；在原本那格放開 = 繼續跟著鼠標
    this.el.addEventListener('pointerup', e => {
      const k = this._cellAt(e)
      if (e.button === 0 && this.isPicking && this.inventory.cursor && k !== this.from) this._click(e, k)
      this.isPicking = false
    })
    this.el.addEventListener('contextmenu', e => e.preventDefault())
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

  /** E：把指著的物件拿到手上 */
  takeOut() {
    const item = this.inventory.slots[this.hover]
    if (!item || this.inventory.cursor) return
    this.itemManager.takeOut(item)
    this.onAction?.('bagTake')
  }

  /** 數字鍵：跟平常一樣從第一排拿到手上、收起來（游標上有物件時不理） */
  useHotkey(k) {
    if (!this.inventory.cursor) this.itemManager.useHotkey(k)
  }

  render() {
    const { slots, cursor, size } = this.inventory
    const { held, isLoose } = this.itemManager
    const items = [...slots, isLoose ? held : null]
    ;[...this.cells, ...this.hotCells].forEach((cell, n) => {
      const item = items[n < this.cells.length ? n : n - this.cells.length]
      this._fill(cell, item, !!item && item === held)
    })
    this.handEl.parentElement.classList.toggle('is_hide', !isLoose && !(cursor && this.from === size)) // 剛從「手上」拿起來的還可以放回去
    this.cursorEl.innerHTML = cursor ? `<img src="${this.icons[cursor.type]}" alt="">` : ''
    const item = cursor ?? items[this.hover]
    this.nameEl.textContent = item ? ITEM_TYPES[item.type].name : ''
  }

  // internal

  _fill(cell, item, isHeld) {
    const src = item ? this.icons[item.type] : ''
    cell.img.hidden = !item
    if (item && cell.img.getAttribute('src') !== src) cell.img.src = src
    cell.el.classList.toggle('is_held', isHeld)
    cell.el.title = item ? ITEM_TYPES[item.type].name : ''
  }

  _cellAt(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.index_cell')
    return this.cells.findIndex(cell => cell.el === el)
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
    if (k < 0) {
      if (!item || document.elementFromPoint(e.clientX, e.clientY)?.closest('.index_bag-box')) return // 視窗裡的空白處不算外面
      inventory.cursor = null
      itemManager.discard(item)
      this.onAction?.('bagMove')
    } else {
      if (item) this.onAction?.('bagMove')
      inventory.cursor = null
      inventory.cursor = k < inventory.size ? inventory.swap(k, item) : itemManager.swapHeld(item)
      this.from = k
    }
    this.render()
  }

  /** 關掉視窗時游標上還有物件：放回原本那格，被佔走了就找別的空格 */
  _putBack() {
    const { inventory, itemManager, from } = this
    const item = inventory.cursor
    if (!item) return
    inventory.cursor = null
    if (from < inventory.size && !inventory.slots[from]) inventory.swap(from, item)
    else if (from === inventory.size && !itemManager.held) itemManager.swapHeld(item)
    else if (!inventory.add(item)) itemManager.swapHeld(item)
  }
}

/** 一格：圖示 + 左上角的快捷鍵數字 */
function createCell(parent, key = '') {
  const el = document.createElement('div')
  el.className = 'index_cell'
  el.innerHTML = `<img alt="" hidden draggable="false"><span>${key}</span>`
  parent.appendChild(el)
  return { el, img: el.firstChild }
}
