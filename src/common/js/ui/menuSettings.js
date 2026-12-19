import { SettingsPanel } from './settingsPanel.js'

/** 選單的設定：data-key（settings 的欄位）→ 顯示的文字 */
const FORMATS = {
  mouseSpeed: value => value.toFixed(2),
  brightness: value => `${Math.round(value * 100)}%`,
  volume: value => `${Math.round(value * 100)}%`,
}

/**
 * MenuSettings：選單裡的「設定」頁（畫質、滑鼠靈敏度、亮度、音量），給玩家用的；細項在右側的設定面板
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
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.screen = document.querySelector(def.screenEl)
    this.inputs = [...document.querySelector(def.el).querySelectorAll('input[data-key]')]

    // 4. setup runtime state
    this.isOpen = false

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
        this.game.torchSounds.resume() // 還沒進入過遊戲時，聲音還沒開
        this.game.footsteps.step({ mode: 'walk' })
      })
    })
  }

  // public

  toggle(isOpen) {
    this.isOpen = isOpen
    this.screen.classList.toggle('is_setting', isOpen)
    if (isOpen) this.refresh()
  }

  /** 滑桿與數字換成目前的值 */
  refresh() {
    const { settings, defaults } = this.game
    this.inputs.forEach(input => {
      const { key } = input.dataset
      input.value = settings[key]
      input.nextElementSibling.textContent = FORMATS[key](settings[key], defaults[key])
    })
  }

  // internal

  _apply() {
    this.game.applySettings()
    SettingsPanel.save(this.game.settings, this.game.defaults)
    this.refresh()
  }
}
