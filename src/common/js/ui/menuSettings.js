import { SettingsPanel } from './settingsPanel.js'
import { Saves } from '../saves.js'

/** 選單的設定：data-key（settings 的欄位）→ 顯示的文字 */
const FORMATS = {
  mouseSpeed: value => value.toFixed(2),
  brightness: value => `${Math.round(value * 100)}%`,
  volume: value => `${Math.round(value * 100)}%`,
}

/** 「刪除本機所有儲存資料」每按一次換成下一句，按完最後一句才刪 */
const CLEAR_STEPS = ['刪除本機所有儲存資料', '確定要刪除？存檔與設定都會不見', '最後確認：刪除後無法復原']

/**
 * MenuSettings：選單裡的「設定」頁（畫質、滑鼠靈敏度、亮度、音量），給玩家用的；細項在右側的設定面板
 * 種子碼在標題的「單人遊戲」頁（還沒開始才能改）
 * 畫質由 main.js 處理（要重建地下城）；其他的拉動就立刻套用並存在瀏覽器；開著的時候背景變透明，看得到亮度的變化
 */
export class MenuSettings {
  constructor(options) {
    const def = {
      game: null, // DungeonGame
      el: '.js-menu-settings', // 設定頁
      screenEl: '#startScreen', // 整個選單
      openEl: '.js-settings-open',
      closeEl: '.js-settings-close',
      resetEl: '.js-settings-reset',
      clearEl: '.js-data-clear', // 刪除本機所有儲存資料
      seedEl: '.js-seed-input', // 種子碼（標題的「單人遊戲」頁、多人遊戲的房間）
      randomEl: '.js-seed-random',
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.screen = document.querySelector(def.screenEl)
    this.seedInputs = [...document.querySelectorAll(def.seedEl)]
    this.inputs = [...document.querySelector(def.el).querySelectorAll('input[data-key]')]

    this.clear = document.querySelector(def.clearEl)

    // 4. setup runtime state
    this.isOpen = false
    this.clearStep = 0 // 刪除資料按到第幾次確認

    // 5. init
    this.init()
  }

  init() {
    this.bindEvents()
    this.refresh()
  }

  bindEvents() {
    document.querySelector(this.openEl).addEventListener('click', () => this.toggle(true))
    document.querySelector(this.closeEl).addEventListener('click', () => this.toggle(false))
    document.querySelector(this.resetEl).addEventListener('click', () => {
      this.inputs.forEach(({ dataset: { key } }) => (this.game.settings[key] = this.game.defaults[key]))
      this._apply()
      this.game.setQuality(this.game.defaults.quality)
    })
    this.clear.addEventListener('click', () => {
      if (this.clearStep < CLEAR_STEPS.length - 1) return this._askClear(this.clearStep + 1)
      Saves.clearAll()
      location.reload()
    })
    this.clear.addEventListener('blur', () => this._askClear(0)) // 點別的地方 = 不刪了
    // 種子碼：填好（按 Enter、點別的地方）就換；只能填數字（程式改過內容，瀏覽器就不一定發出 change，所以用 blur）
    this.seedInputs.forEach(input => {
      input.addEventListener('input', () => (input.value = input.value.replace(/\D/g, '')))
      // 直接打就換掉原本的；不用 click：已經全選時再點，瀏覽器在 click 之後會取消選取，滿 9 碼就打不進去
      input.addEventListener('mousedown', e => {
        e.preventDefault()
        input.focus()
        input.select()
      })
      input.addEventListener('blur', () => this._setSeed(Number(input.value)))
      input.addEventListener('keydown', e => e.key === 'Enter' && input.blur())
    })
    document.querySelectorAll(this.randomEl).forEach(button => button.addEventListener('click', () => this._setSeed()))
    // 按住亮度的滑桿：設定視窗變透明（只留那一行），放開恢復
    const box = document.querySelector(this.el)
    box.querySelectorAll('.js-peek').forEach(row => {
      const input = row.querySelector('input')
      const peek = isOn => {
        box.classList.toggle('is_peek', isOn)
        row.classList.toggle('is_active', isOn)
      }
      input.addEventListener('pointerdown', () => peek(true))
      ;['pointerup', 'pointercancel', 'blur'].forEach(type => input.addEventListener(type, () => peek(false)))
    })
    this.inputs.forEach(input => {
      input.addEventListener('input', () => {
        this.game.settings[input.dataset.key] = Number(input.value)
        this._apply()
      })
      // 放開時踩一步，聽得出大小聲
      if (input.dataset.key !== 'volume') return
      input.addEventListener('change', () => {
        this.game.previewVolume()
      })
    })
  }

  // public

  toggle(isOpen) {
    this.isOpen = isOpen
    this.screen.classList.toggle('is_setting', isOpen)
    this._askClear(0)
    if (isOpen) this.refresh()
  }

  /** 滑桿與數字換成目前的值 */
  refresh() {
    const { settings, defaults } = this.game
    this._showSeed()
    this.inputs.forEach(input => {
      const { key } = input.dataset
      input.value = settings[key]
      input.nextElementSibling.textContent = FORMATS[key](settings[key], defaults[key])
    })
  }

  // internal

  _askClear(step) {
    this.clearStep = step
    this.clear.textContent = CLEAR_STEPS[step]
    this.clear.classList.toggle('is_sure', step > 0)
  }

  /** 換種子碼；不給 = 隨機；填 0、空白 = 不換 */
  _setSeed(seed) {
    if (seed !== 0 && seed !== this.game.titleSeed) this.game.setTitleSeed(seed)
    this._showSeed()
  }

  _showSeed() {
    this.seedInputs.forEach(input => (input.value = this.game.titleSeed ?? ''))
  }

  _apply() {
    this.game.applySettings()
    SettingsPanel.save(this.game.settings, this.game.defaults)
    this.refresh()
  }
}
