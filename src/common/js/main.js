import * as THREE from 'three'
import { generateLayout, DIRS } from './dungeon/layout.js'
import { createDungeonMaterials, setMoss } from './dungeon/textures.js'
import { DungeonBuilder } from './dungeon/dungeonBuilder.js'
import { TorchLights } from './dungeon/torchLights.js'
import { TorchSounds } from './dungeon/torchSounds.js'
import { Footsteps } from './player/footsteps.js'
import { FirstPersonController } from './player/firstPersonController.js'
import { Minimap } from './ui/minimap.js'
import { SettingsPanel } from './ui/settingsPanel.js'

/**
 * DungeonGame：第一人稱走在隨機拼接的地下城裡（規格見 SPEC.md）
 * - 網址加 ?seed=123 指定種子（同一個種子 = 同一個地下城）；R 換一個新的
 * - 從 1 號圖塊（西南角）的中央出發
 */
class DungeonGame {
  constructor(options) {
    const def = {
      el: '#stage',
      startEl: '#startScreen',
      startButtonEl: '#startButton',
      minimapEl: '#minimap',
      infoEl: '.js-hud-info',
      seed: null, // null = 網址的 ?seed=，沒有就隨機
      layout: { size: 5 }, // generateLayout 的選項（tileSize、loopChance 在 settings）
      flameUrl: null, // 火焰動畫 GLB（null = 程式畫的火焰）
      fireSoundUrl: './src/sound/campfire.mp3', // 火的燃燒聲（有點燃的火把 0.1、火盆 0.2）
      stepSoundUrls: [], // 腳步音檔（例如 ['./src/sound/step_01.mp3', ...]，每步隨機挑一個）；空 = 程式合成的腳步聲
      // 可以在右側設定面板調整的值（預設值；面板改過的值存在瀏覽器，優先使用）
      settings: {
        exposure: 1.5, // 整體亮度（tone mapping 曝光）
        surfaceBrightness: 1.2, // 牆、地板、石頭的顏色亮度倍率
        fov: 72, // 視野角度
        mossAmount: 1, // 青苔多寡（0 = 沒有）
        mossColor: '#3e5a24',
        grimeAmount: 1, // 髒污、水痕多寡（0 = 沒有）
        showMinimap: true,
        ambientIntensity: 1.6, // 環境光：沒有火把的地方也看得到輪廓
        ambientSky: '#5d606e',
        ambientGround: '#1c1915',
        fogDensity: 0.04, // 指數霧濃度：0.04 約 3 個圖塊外看不到
        fogColor: '#0a0807',
        torchIntensity: 16,
        torchDistance: 16,
        torchDecay: 1.4,
        torchCount: 12, // 同時有點光源的火把數（離鏡頭最近的幾支）
        torchFade: 6, // 燈光淡入距離（公尺）：越大越平順，走近火把時不會突然變亮
        torchColor: '#ffa25a',
        flameScale: 1,
        fireVolume: 1, // 火聲音量倍率（0 = 靜音）
        // 移動：走路 / 跑步（Shift）/ 蹲走（C）各自的速度、每秒步數、腳步音量
        walkSpeed: 2.2,
        walkStepRate: 1.75,
        walkStepVolume: 1,
        runSpeed: 4.2,
        runStepRate: 3.5,
        runStepVolume: 1.25,
        crouchSpeedScale: 0.65, // 走路速度的倍率
        crouchStepRate: 1.15,
        crouchStepVolume: 0.4,
        eyeHeight: 1.65,
        mouseSpeed: 1, // 滑鼠靈敏度倍率
        bobAmount: 0.035, // 走路時鏡頭上下晃的幅度（公尺）
        stepVolume: 0.5, // 腳步聲總音量（0 = 靜音）
        crouchEyeHeight: 1.1, // 蹲著慢走（C）時的眼睛高度（公尺）
        loopChance: 0.25, // 地下城的環路機率（見 layout.js）
        tileSize: 16, // 每塊圖塊的大小（公尺）：16、20、24、28、32（4 的倍數，貼圖才接得上）
      },
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (def[k]?.constructor === Object) {
        Object.assign(def[k], options?.[k])
      } else if (options?.[k] !== undefined) {
        def[k] = options[k]
      }
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.stageEl = document.querySelector(def.el)
    this.startScreenEl = document.querySelector(def.startEl)
    this.startButtonEl = document.querySelector(def.startButtonEl)
    this.infoEl = document.querySelector(def.infoEl)

    // 4. setup runtime state
    this.defaults = { ...this.settings }
    this.settings = { ...this.defaults, ...SettingsPanel.load(this.defaults) }
    this.isMouseFree = false // Alt 放開滑鼠（不暫停，可以操作設定面板）
    this.clock = new THREE.Clock()
    this.currentSeed = null
    this.currentCell = null

    // 5. init
    this.init()
  }

  init() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.stageEl.appendChild(this.renderer.domElement)

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color()
    this.scene.fog = new THREE.FogExp2(0x000000, 0)
    this.ambientLight = new THREE.HemisphereLight()
    this.scene.add(this.ambientLight)

    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.05, 120)

    this.materials = createDungeonMaterials(this.renderer)
    this.baseColors = Object.fromEntries(Object.entries(this.materials).map(([k, m]) => [k, m.color.clone()])) // 亮度倍率的基準
    this.dungeon = new DungeonBuilder({ scene: this.scene, materials: this.materials })
    this.torchLights = new TorchLights({ scene: this.scene, flameUrl: this.flameUrl })
    this.torchSounds = new TorchSounds({ scene: this.scene, camera: this.camera, url: this.fireSoundUrl })
    this.footsteps = new Footsteps({ urls: this.stepSoundUrls })
    this.player = new FirstPersonController({
      onStep: step => this.footsteps.step(step),
      camera: this.camera,
      domElement: this.renderer.domElement,
      getColliders: (x, z) => this.dungeon.getColliders(x, z),
      // 解除鎖定：Alt 放開滑鼠時不顯示開始畫面（繼續玩、可以調設定），Esc 才顯示
      onLockChange: isLocked => {
        if (isLocked) this.isMouseFree = false
        if (isLocked) this.torchSounds.resume() // 使用者點過畫面，可以開始播放聲音
        this.startScreenEl.classList.toggle('is_hide', isLocked || this.isMouseFree)
      },
    })
    this.minimapCanvas = document.querySelector(this.minimapEl)
    this.minimap = new Minimap({ canvas: this.minimapCanvas })

    this.applySettings()
    this.bindEvents()
    const urlSeed = Number(new URLSearchParams(location.search).get('seed'))
    this.regenerate(this.seed ?? (urlSeed || randomSeed()))
    this.settingsPanel = new SettingsPanel({ game: this })
    this.settingsPanel.setSeed(this.currentSeed)
    this.renderer.setAnimationLoop(() => this._tick())
  }

  bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight
      this.camera.updateProjectionMatrix()
      this.renderer.setSize(window.innerWidth, window.innerHeight)
    })
    this.startButtonEl.addEventListener('click', () => this.player.lock())
    // 放開滑鼠時點畫面：鎖回去
    this.renderer.domElement.addEventListener('click', () => {
      if (this.isMouseFree) this.player.lock()
    })
    document.addEventListener('keydown', e => {
      if (e.key === 'Alt') {
        e.preventDefault() // 不要讓瀏覽器把焦點移到選單列
        if (!e.repeat) this.toggleMouse()
        return
      }
      if (isTyping(e)) return
      if (e.code === 'KeyR' && !e.repeat) this.regenerate(randomSeed())
    })
    document.addEventListener('keyup', e => {
      if (e.key === 'Alt') e.preventDefault()
    })
  }

  // public

  /** Alt：滑鼠在「控制視角」與「自由移動（操作設定面板）」之間切換；開始畫面顯示時不理 */
  toggleMouse() {
    if (this.player.isLocked) {
      this.isMouseFree = true
      document.exitPointerLock()
    } else if (this.isMouseFree) {
      this.player.lock()
    }
  }

  /** 套用 settings（設定面板改了值就呼叫） */
  applySettings() {
    const s = this.settings
    this.renderer.toneMappingExposure = s.exposure
    Object.entries(this.materials).forEach(([k, m]) => m.color.copy(this.baseColors[k]).multiplyScalar(s.surfaceBrightness))
    setMoss(this.materials, { amount: s.mossAmount, color: s.mossColor, brightness: s.surfaceBrightness, grime: s.grimeAmount })
    this.camera.fov = s.fov
    this.camera.updateProjectionMatrix()
    this.minimapCanvas.parentElement.classList.toggle('is_hide', !s.showMinimap)
    this.ambientLight.intensity = s.ambientIntensity
    this.ambientLight.color.set(s.ambientSky)
    this.ambientLight.groundColor.set(s.ambientGround)
    this.scene.fog.color.set(s.fogColor)
    this.scene.fog.density = s.fogDensity
    this.scene.background.set(s.fogColor)
    this.torchLights.configure({ intensity: s.torchIntensity, distance: s.torchDistance, decay: s.torchDecay, fade: s.torchFade, count: s.torchCount, color: s.torchColor, flameScale: s.flameScale })
    this.torchSounds?.setMaster(s.fireVolume)
    Object.assign(this.player, { walkSpeed: s.walkSpeed, runSpeed: s.runSpeed, eyeHeight: s.eyeHeight, crouchEyeHeight: s.crouchEyeHeight, crouchSpeedScale: s.crouchSpeedScale, walkStepRate: s.walkStepRate, runStepRate: s.runStepRate, crouchStepRate: s.crouchStepRate, sensitivity: 0.0022 * s.mouseSpeed })
    this.player.bob.amount = s.bobAmount
    this.footsteps.setVolume(s.stepVolume)
    Object.assign(this.footsteps.levels, { walk: s.walkStepVolume, run: s.runStepVolume, crouch: s.crouchStepVolume })
    this.layout.loopChance = s.loopChance
    this.layout.tileSize = s.tileSize
  }

  /** 用 seed 重新產生地下城，玩家回到 1 號圖塊中央、面向一個開口 */
  regenerate(seed) {
    this.currentSeed = seed
    const layout = generateLayout({ ...this.layout, seed })
    this.dungeon.build(layout)
    this.torchLights.setTorches(this.dungeon.torches)
    this.torchSounds.setSources(this.dungeon.torches.filter(t => t.isLit !== false).map(t => ({ position: t.position, volume: t.size > 1 ? 0.2 : 0.1 })))
    this.minimap.setLayout(layout)
    const start = layout.cells[0]
    const dir = DIRS.find(d => start.mask & d.bit)
    this.player.setPose(start.x, start.z, Math.atan2(-dir.x, -dir.z))
    const url = new URL(location.href)
    url.searchParams.set('seed', seed)
    history.replaceState(null, '', url)
    this.settingsPanel?.setSeed(seed)
  }

  // internal

  _tick() {
    const delta = Math.min(this.clock.getDelta(), 0.05)
    this.player.update(delta)
    this.torchLights.update(delta, this.camera.position)
    this.torchSounds.update(this.camera.position)
    const cell = this.dungeon.getCell(this.player.position.x, this.player.position.z)
    this.minimap.draw({ x: this.player.position.x, z: this.player.position.z, yaw: this.player.yaw }, cell)
    if (cell !== this.currentCell) {
      this.currentCell = cell
      this.infoEl.textContent = `種子 ${this.currentSeed}\n圖塊 ${cell ? `${cell.n}（${cell.type} 型，轉 ${cell.rotation * 90}°）` : '—'}`
    }
    this.renderer.render(this.scene, this.camera)
  }
}

/** 正在設定面板的輸入框打字（按鍵不要拿去移動、重新生成） */
function isTyping(e) {
  const tag = e.target?.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function randomSeed() {
  return Math.floor(Math.random() * 1e9) + 1
}

window.game = new DungeonGame()
