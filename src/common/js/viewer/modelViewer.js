import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { createDungeonMaterials, setMoss } from '../dungeon/textures.js'
import { createWaterMaterials } from '../dungeon/water.js'
import { nextFrame } from '../ui/loadingScreen.js'
import { QUALITY_NAMES } from '../quality.js'
import { explorerReady } from '../character/explorer.js'
import { createModelList, createPerson } from './modelList.js'
import { countMap, USAGE_SEED } from './mapUsage.js'

const KEY = 'dungeonMake.viewer' // localStorage：畫質、試調的值、筆記
const QUALITIES = ['low', 'mid', 'high']
// 火把光：跟遊戲的 settings 一樣（main.js 的 torch…、ambient…、exposure、surfaceBrightness）
const TORCH = { color: 0xffa25a, distance: 20, decay: 1.25 }
const EXPOSURE = { bright: 1.1, torch: 1.4 * 1.5 } // 遊戲的整體亮度 × 牆面亮度
const AMBIENT = { sky: 0x5d606e, ground: 0x1c1915, intensity: 1.4 }
const LIGHT = { power: 16, angle: 40, height: 1.6, away: 1 } // 火把光的滑桿：亮度（16 = 遊戲裡的火把）、方向（度，0 = 正前方）、高度、離物件邊緣多遠（公尺）
const SIZE_NAMES = ['最小', '一般', '最大'] // modelList.js 的 sizes
const VERDICTS = { less: '面太多', ok: '剛好', more: '面太少' }
const MOSS = { amount: 0.6, color: 0x4f5f2c, grime: 1 }
const SIZES = [[0.01, 0xff2a2a], [0.05, 0xffc02a], [0.25, 0x46d070], [1, 0x3a7dff]].map(([size, color]) => [Math.log(size), new THREE.Color(color)]) // 面的大小 → 顏色（viewer.html 的圖例）
const MATERIAL_NAMES = {
  wall: '牆石', floor: '地板石', trap: '陷阱石', mortar: '石縫', rock: '石頭', tomb: '墓碑石', statue: '石像', pillar: '石柱', dirt: '土', iron: '鐵', steel: '鐵甲', gold: '黃銅', water: '水', ember: '炭火', timber: '木頭', bone: '骨頭', vine: '藤蔓',
  canopy: '樹葉', canopyWood: '上面的樹枝', puddle: '水窪', glass: '玻璃', liquid: '液體', sprout: '嫩芽', cork: '瓶塞', cord: '細繩', blade: '劍身', guard: '護手', grip: '握柄', leather: '皮革', pages: '書頁', gem: '寶石', silver: '銀', leatherSkill: '皮革', leatherEntry: '皮革', gemSkill: '寶石', gemEntry: '寶石', runeSkill: '發光的圖案', runeEntry: '發光的圖案', rune: '法陣',
  core: '核', robe: '長袍', cloak: '兜帽、披肩', inner: '內裡', rope: '繩子', trousers: '褲子', boots: '靴子', sole: '鞋底', skin: '皮膚', trim: '布邊', beard: '鬍子', eye: '眼睛', eyeWhite: '眼白', metal: '金屬', strap: '皮帶', body: '身體', shine: '眼睛反光', blush: '腮紅',
}

const $ = selector => document.querySelector(selector)
const number = value => Math.round(value).toLocaleString('en-US')
const length = meters => (meters < 1 ? `${Number((meters * 100).toFixed(meters < 0.1 ? 1 : 0))} 公分` : `${meters.toFixed(2)} 公尺`)

/**
 * ModelViewer：物件檢視（viewer.html）：一次看一種物件，切換低、中、高畫質，看面數、試調減面
 * 大小跟遊戲裡一樣（石頭有大有小，可以切換），旁邊站著主角當比例尺
 * 試調的值只在這一頁有用，不會改到遊戲；用「複製」拿出來，再寫回 propKinds.js、quality.js
 */
class ModelViewer {
  constructor(options) {
    const def = {
      stageEl: '.js-stage',
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.stage = $(def.stageEl)
    this.listEl = $('.js-list')
    this.labels = $('.js-labels')
    this.status = $('.js-status')

    // 4. setup runtime state
    const saved = readSaved()
    this.quality = QUALITIES.includes(saved.quality) ? saved.quality : 'high'
    this.tunes = saved.tunes ?? {} // 試調過的：'畫質/物件' → 值
    this.verdicts = saved.verdicts ?? {} // 物件 → less、ok、more
    this.size = 1 // 會縮放的（石頭）看哪一個：0 最小、1 一般、2 最大
    this.isPersonOn = saved.isPersonOn ?? true // 旁邊站著主角
    this.isTorchOn = saved.isTorchOn ?? false // 光源：false = 明亮、true = 火把光
    this.light = { ...LIGHT, ...saved.light }
    this.sort = 'group'
    this.mode = 'real'
    this.isCompare = false
    this.isDrawn = false // 貼圖畫好了沒
    this.index = 0
    this.variant = 0
    this.stats = new Map() // '物件/款式/值' → 面數等等
    this.usages = {} // 畫質 → countMap 的結果
    this.shown = [] // 畫面上的 { quality, group }
    this.scan = 0 // 第幾次算清單的面數（換了就停掉舊的）

    // 5. init
    this.init()
  }

  init() {
    const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true }))
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.stage.prepend(renderer.domElement)
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0x2b2724)
    const env = new THREE.PMREMGenerator(renderer)
    this.scene.environment = env.fromScene(new RoomEnvironment(), 0.04).texture
    env.dispose()
    const light = (color, intensity, ...at) => {
      const sun = new THREE.DirectionalLight(color, intensity)
      sun.position.set(...at)
      return sun
    }
    // 兩組光源，一次只開一組（_applyLight）
    this.bright = new THREE.Group().add(light(0xffe2bc, 4, 3, 5, 4), light(0x9fc0ff, 1.6, -4, 3, -3), new THREE.HemisphereLight(0xcfd8e8, 0x4a3f34, 1.6))
    this.dark = new THREE.Group()
    this.torch = new THREE.PointLight(TORCH.color, LIGHT.power, TORCH.distance, TORCH.decay)
    this.torch.add(new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffc27a, toneMapped: false }))) // 看得到光在哪
    this.dark.add(this.torch, new THREE.HemisphereLight(AMBIENT.sky, AMBIENT.ground, AMBIENT.intensity))
    this.scene.add(this.bright, this.dark)
    this.root = new THREE.Group()
    this.scene.add(this.root)
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.005, 200)
    this.controls = new OrbitControls(this.camera, renderer.domElement)
    this.controls.enableDamping = true
    this.controls.autoRotateSpeed = 1.5
    this.controls.zoomToCursor = true // 主角旁邊的小石子：滑鼠指著它滾輪就能靠近看

    const { materials, draw } = createDungeonMaterials(renderer)
    this.materials = { ...materials, ...createWaterMaterials() }
    this.clay = new THREE.MeshStandardMaterial({ color: 0xb8b0a4, roughness: 0.8, side: THREE.DoubleSide })
    this.density = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
    this.wire = new THREE.MeshBasicMaterial({ color: 0x35e0ff, wireframe: true, transparent: true, opacity: 0.4, toneMapped: false })
    this.list = createModelList(this.materials)
    this.person = createPerson()
    this.scene.add(this.person)
    this.index = Math.max(0, this.list.findIndex(entry => entry.id === decodeURIComponent(location.hash.slice(1))))

    this.bindEvents()
    this.resize()
    this.renderList()
    this.show(true)
    this._scanList()
    renderer.setAnimationLoop(() => this._update())
    this.write('正在畫貼圖…')
    draw().then(() => {
      this.isDrawn = true
      this.write('')
      this._applyMode()
    }, err => {
      console.error(err)
      this.write('貼圖畫不出來，先用素色顯示')
    })
  }

  bindEvents() {
    new ResizeObserver(() => this.resize()).observe(this.stage)
    const tabs = (selector, run) => $(selector).addEventListener('click', e => {
      const button = e.target.closest('button')
      if (button) run(button.dataset.value)
    })
    tabs('.js-quality', value => this.setQuality(value))
    tabs('.js-mode', value => this.setMode(value))
    tabs('.js-light', value => this.setLight(value === 'torch'))
    $('.js-light-tune').addEventListener('input', e => {
      this.light[e.target.dataset.key] = Number(e.target.value)
      this._save()
      this._applyLight()
    })
    $('.js-light-reset').addEventListener('click', () => {
      this.light = { ...LIGHT }
      this._save()
      this._applyLight()
    })
    tabs('.js-scale', value => this.setSize(Number(value)))
    tabs('.js-sort', value => {
      this.sort = value
      this.renderList()
    })
    tabs('.js-verdict', value => {
      const { id } = this.entry
      if (this.verdicts[id] === value) delete this.verdicts[id] // 再按一次 = 取消
      else this.verdicts[id] = value
      this._save()
      this.renderList()
      this.renderPanel()
    })
    this.listEl.addEventListener('click', e => {
      const button = e.target.closest('button')
      if (button) this.go(this.list.findIndex(entry => entry.id === button.dataset.id))
    })
    $('.js-prev').addEventListener('click', () => this.step(-1))
    $('.js-next').addEventListener('click', () => this.step(1))
    $('.js-variant-prev').addEventListener('click', () => this.stepVariant(-1))
    $('.js-variant-next').addEventListener('click', () => this.stepVariant(1))
    $('.js-compare').addEventListener('change', e => this.setCompare(e.target.checked))
    $('.js-person').addEventListener('change', e => this.setPerson(e.target.checked))
    $('.js-turn').addEventListener('change', e => (this.controls.autoRotate = e.target.checked))
    $('.js-tune').addEventListener('input', e => this._tune(e.target))
    $('.js-tune-reset').addEventListener('click', () => {
      delete this.tunes[this._tuneKey()]
      this._changed()
    })
    $('.js-usage-run').addEventListener('click', () => this._countMap())
    $('.js-copy').addEventListener('click', () => this._copy())
    window.addEventListener('hashchange', () => {
      const k = this.list.findIndex(entry => entry.id === decodeURIComponent(location.hash.slice(1)))
      if (k >= 0 && k !== this.index) this.go(k)
    })
    window.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input[type="range"], textarea')) return
      const run = {
        ArrowLeft: () => this.step(-1),
        ArrowRight: () => this.step(1),
        ArrowUp: () => this.stepVariant(-1),
        ArrowDown: () => this.stepVariant(1),
        Digit1: () => this.setQuality('low'),
        Digit2: () => this.setQuality('mid'),
        Digit3: () => this.setQuality('high'),
        KeyW: () => this.setMode(this.mode === 'wire' ? 'real' : 'wire'),
        KeyS: () => this.entry.sizes && this.setSize((this.size + 1) % SIZE_NAMES.length),
        KeyL: () => this.setLight(!this.isTorchOn),
        KeyP: () => this.setPerson(!this.isPersonOn),
        KeyC: () => this.setCompare(!this.isCompare),
      }[e.code]
      if (!run) return
      e.preventDefault()
      run()
    })
  }

  // public

  get entry() {
    return this.list[this.index]
  }

  /** 上一個、下一個（照左邊清單目前的順序，頭尾相接） */
  step(by) {
    const order = this._order()
    const k = order.indexOf(this.entry)
    this.go(this.list.indexOf(order[(k + by + order.length) % order.length]))
  }

  go(index) {
    this.index = index
    this.variant = 0
    history.replaceState(null, '', `#${this.entry.id}`)
    this.renderList()
    this.show(true)
  }

  stepVariant(by) {
    const { count } = this.entry
    if (count < 2) return
    this.variant = (this.variant + by + count) % count
    this.show()
  }

  /** 換畫質：鏡頭不動，才看得出差別 */
  setQuality(quality) {
    this.quality = quality
    this._save()
    this.show()
    this.renderList()
    this._scanList()
  }

  /** 換大小：鏡頭不動，才看得出差多少 */
  setSize(size) {
    this.size = size
    this.show()
  }

  setPerson(isPersonOn) {
    this.isPersonOn = isPersonOn
    this._save()
    this.show(true)
  }

  /** 換光源：明亮（看清楚形狀）、火把光（跟遊戲裡一樣暗） */
  setLight(isTorchOn) {
    this.isTorchOn = isTorchOn
    this._save()
    this._applyLight()
    this.renderTabs()
  }

  setMode(mode) {
    this.mode = mode
    this._applyMode()
    this.renderTabs()
  }

  setCompare(isCompare) {
    this.isCompare = isCompare
    setMoss(this.materials, isCompare ? { ...MOSS, amount: 0, grime: 0 } : MOSS) // 青苔、髒污跟位置有關：並排時拿掉才好比
    $('.js-compare').checked = isCompare
    this.show(true)
  }

  write(text) {
    this.status.textContent = text
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.stage
    if (!w || !h) return
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  /** 重做目前的物件；isFit = 鏡頭對好整個物件 */
  show(isFit = false) {
    this.shown.forEach(({ group }) => dispose(group))
    this.root.clear()
    const { entry } = this
    const list = this.isCompare ? QUALITIES : [this.quality]
    this.shown = list.map(quality => ({ quality, group: this._build(entry, this.variant, quality) }))
    const boxes = this.shown.map(({ group }) => new THREE.Box3().setFromObject(group))
    const gap = Math.max(...boxes.map(box => box.max.x - box.min.x)) * 1.2
    this.shown.forEach((item, k) => {
      item.group.position.x += (k - (list.length - 1) / 2) * gap
      item.top = boxes[k].max.y
      this.root.add(item.group)
    })
    this.root.updateMatrixWorld(true)
    this._placePerson()
    this._applyLight()
    this._grid(this._bounds().getSize(new THREE.Vector3()).x)
    this._applyMode()
    if (isFit) this._fit()
    this.labels.replaceChildren(...(this.isCompare ? this.shown.map(({ quality }) => create('span', quality === this.quality ? 'is_current' : '', `${QUALITY_NAMES[quality]}　${number(this._statsOf(entry, this.variant, quality).faces)} 面`)) : []))
    this.renderPanel()
    this.renderTabs()
  }

  renderTabs() {
    const press = (selector, value) => $(selector).querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', button.dataset.value === value))
    press('.js-quality', this.quality)
    press('.js-mode', this.mode)
    press('.js-sort', this.sort)
    press('.js-light', this.isTorchOn ? 'torch' : 'bright')
    $('.js-light-panel').hidden = !this.isTorchOn
    press('.js-scale', String(this.size))
    $('.js-scale').hidden = !this.entry.sizes
    $('.js-person').checked = this.isPersonOn
    press('.js-verdict', this.verdicts[this.entry.id])
    $('.js-legend').hidden = this.mode !== 'density'
  }

  /** 左邊的清單：名字、目前畫質的面數（第 1 款）；還沒算到的先空著 */
  renderList() {
    const nodes = []
    let group = ''
    this._order().forEach(entry => {
      if (this.sort === 'group' && entry.group !== group) nodes.push(create('h2', '', (group = entry.group)))
      const isNoted = this.verdicts[entry.id] || QUALITIES.some(quality => this.tunes[this._tuneKey(entry, quality)])
      const button = create('button', `viewer_item${entry === this.entry ? ' is_current' : ''}${isNoted ? ' is_noted' : ''}`)
      button.type = 'button'
      button.dataset.id = entry.id
      const stats = this.stats.get(this._statsKey(entry, 0, this.quality))
      button.append(create('span', '', entry.name), create('span', '', stats ? number(stats.faces) : '…'))
      nodes.push(button)
    })
    const { scrollTop } = this.listEl
    this.listEl.replaceChildren(...nodes)
    this.listEl.scrollTop = scrollTop
    this.listEl.querySelector('.is_current')?.scrollIntoView({ block: 'nearest' })
    this.renderTabs()
  }

  /** 右邊的數值 */
  renderPanel() {
    const { entry, variant, quality } = this
    $('.js-name').textContent = entry.name
    $('.js-variant-row').hidden = entry.count < 2
    $('.js-variant').textContent = `第 ${variant + 1} / ${entry.count} 款`

    // 三種畫質的比較
    const stats = Object.fromEntries(QUALITIES.map(q => [q, this._statsOf(entry, variant, q)]))
    const row = (name, text) => {
      const tr = create('tr')
      tr.append(create('th', '', name), ...QUALITIES.map(q => create('td', q === quality ? 'is_current' : '', text(stats[q], q))))
      return tr
    }
    const head = create('tr')
    head.append(create('th'), ...QUALITIES.map(q => create('th', q === quality ? 'is_current' : '', QUALITY_NAMES[q])))
    $('.js-table').replaceChildren(
      head,
      row('面', s => number(s.faces)),
      row('跟高比', s => `${Math.round((s.faces / stats.high.faces) * 100)}%`),
      row('頂點', s => number(s.vertices)),
      row('網格', s => s.meshes),
      row('記憶體', s => `${number(s.bytes / 1024)} KB`),
    )
    const now = stats[quality]
    const sizeText = scale => ['x', 'y', 'z'].map(axis => length(now.size[axis] * scale)).join(' × ')
    $('.js-size').textContent = [
      `遊戲裡的大小（寬 × 高 × 深）：${sizeText(this._scaleOf(entry))}。`,
      entry.sizes && `這種東西有大有小，寬從 ${length(now.size.x * entry.sizes[0])}到 ${length(now.size.x * entry.sizes[2])}，現在看的是「${SIZE_NAMES[this.size]}」。`,
      entry.lift < 1 && '下面有一部分埋在地下。',
      entry.note,
    ].filter(Boolean).join('')

    // 每種材質
    const parts = Object.entries(now.parts).sort((a, b) => b[1] - a[1])
    $('.js-parts').replaceChildren(...parts.map(([key, faces]) => {
      const item = create('li')
      const bar = create('i')
      bar.style.width = `${(faces / parts[0][1]) * 100}%`
      item.append(create('span', '', MATERIAL_NAMES[key] ?? key), create('span', '', `${number(faces)}（${Math.round((faces / now.faces) * 100)}%）`), bar)
      return item
    }))

    this._renderTunes()
    this._renderUsage()
    this._renderNotes()
  }

  // internal

  _order() {
    if (this.sort === 'group') return this.list
    const faces = entry => this.stats.get(this._statsKey(entry, 0, this.quality))?.faces ?? 0
    return [...this.list].sort((a, b) => faces(b) - faces(a))
  }

  /** 遊戲裡縮放幾倍 */
  _scaleOf(entry) {
    return entry.sizes?.[this.size] ?? 1
  }

  _tuneKey(entry = this.entry, quality = this.quality) {
    return `${quality}/${entry.id}`
  }

  /** 目前用的值：遊戲的設定 + 這一頁試調的 */
  _values(entry, quality) {
    return { ...entry.base(quality), ...this.tunes[this._tuneKey(entry, quality)] }
  }

  _statsKey(entry, variant, quality) {
    return `${entry.id}/${variant}/${JSON.stringify(this._values(entry, quality))}`
  }

  _statsOf(entry, variant, quality) {
    const key = this._statsKey(entry, variant, quality)
    if (!this.stats.has(key)) {
      const group = this._build(entry, variant, quality) // 會順便算好
      dispose(group)
    }
    return this.stats.get(key)
  }

  /** 做出一個物件、算好它的數值；每個網格記著原本的材質（userData.real）、材質名稱（userData.key） */
  _build(entry, variant, quality) {
    const made = entry.build(variant, this._values(entry, quality))
    let group = made
    if (Array.isArray(made)) {
      group = new THREE.Group()
      made.forEach(([key, geometry, matrix]) => {
        const mesh = new THREE.Mesh(geometry, this.materials[key])
        mesh.userData.key = key
        if (matrix) mesh.applyMatrix4(matrix)
        group.add(mesh)
      })
    }
    const names = new Map(Object.entries(group.userData.materials ?? {}).map(([key, material]) => [material, key]))
    const hidden = []
    group.traverse(obj => {
      if (!obj.isMesh) return
      if (!obj.visible) return hidden.push(obj) // 對準時的外框、喝藥水時才換上的
      obj.userData.key ??= names.get(obj.material) ?? '其他'
      obj.userData.real = obj.material
    })
    hidden.forEach(obj => {
      obj.removeFromParent()
      obj.geometry.dispose()
    })
    group.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(group)
    const scale = this._scaleOf(entry) // 數值（measure）記的是還沒縮放的，換大小不用重算
    group.scale.multiplyScalar(scale)
    if (entry.lift) group.position.y -= box.min.y * scale * entry.lift
    const key = this._statsKey(entry, variant, quality)
    if (!this.stats.has(key)) this.stats.set(key, measure(group, box))
    return group
  }

  _update() {
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    const { clientWidth: w, clientHeight: h } = this.stage
    ;[...this.labels.children].forEach((label, k) => {
      const { group, top } = this.shown[k]
      const p = new THREE.Vector3(group.position.x, top, 0).project(this.camera)
      label.style.transform = `translate(${((p.x + 1) / 2) * w}px, ${((1 - p.y) / 2) * h - 12}px) translate(-50%, -100%)`
    })
  }

  /** 主角站在物件左邊；正在看主角自己就不用 */
  _placePerson() {
    const { person } = this
    person.visible = this.isPersonOn && this.entry.id !== 'explorer'
    person.position.x = 0
    const half = new THREE.Box3().setFromObject(person).max.x
    person.position.x = new THREE.Box3().setFromObject(this.root).min.x - half - 0.2
  }

  /** 開關兩組光源，把火把光擺到滑桿的位置（繞著物件轉） */
  _applyLight() {
    const { isTorchOn, torch, light } = this
    this.bright.visible = !isTorchOn
    this.dark.visible = isTorchOn
    this.renderer.toneMappingExposure = EXPOSURE[isTorchOn ? 'torch' : 'bright']
    this.scene.environmentIntensity = isTorchOn ? 0 : 0.5 // 遊戲裡沒有環境反射
    const box = new THREE.Box3().setFromObject(this.root)
    const center = box.getCenter(new THREE.Vector3())
    const far = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2 + light.away
    const angle = THREE.MathUtils.degToRad(light.angle)
    torch.intensity = light.power
    torch.position.set(center.x + Math.sin(angle) * far, light.height, center.z + Math.cos(angle) * far)
    $('.js-light-tune').querySelectorAll('input').forEach(input => {
      const { key, unit } = input.dataset
      input.value = light[key]
      input.nextElementSibling.textContent = `${light[key]}${unit}`
    })
  }

  /** 畫面上全部的東西的範圍 */
  _bounds() {
    const box = new THREE.Box3().setFromObject(this.root)
    return this.person.visible ? box.union(new THREE.Box3().setFromObject(this.person)) : box
  }

  _fit() {
    const box = this._bounds()
    const { center, radius } = box.getBoundingSphere(new THREE.Sphere())
    const size = box.getSize(new THREE.Vector3())
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))
    const distance = Math.max(size.y / 2 / tan, Math.hypot(size.x, size.z) / 2 / tan / this.camera.aspect, radius * 0.9 / tan * 0.8) * 1.35 + size.z / 2
    this.camera.position.copy(center).add(new THREE.Vector3(this.isCompare ? 0 : 0.55, 0.38, 1).normalize().multiplyScalar(distance))
    this.controls.target.copy(center)
    this.controls.update()
  }

  /** 地上的格線：一格 10 公分（小東西）或 1 公尺 */
  _grid(width) {
    this.grid?.removeFromParent()
    this.grid?.dispose()
    const step = width < 1.5 ? 0.1 : 1
    const count = Math.max(4, Math.ceil((width * 1.4) / step / 2) * 2)
    this.grid = new THREE.GridHelper(count * step, count, 0x7a6a55, 0x443c34)
    this.grid.position.y = -0.001
    this.scene.add(this.grid)
    $('.js-grid').textContent = `地上一格 ${step < 1 ? '10 公分' : '1 公尺'}`
  }

  _applyMode() {
    const mode = !this.isDrawn && this.mode === 'real' ? 'clay' : this.mode
    this.shown.forEach(({ group }) => {
      const meshes = []
      group.traverse(obj => {
        if (obj.isMesh && obj.userData.real) meshes.push(obj)
      })
      meshes.forEach(mesh => {
        const { userData: data } = mesh
        data.wire?.removeFromParent()
        data.wire = null
        mesh.geometry = data.plain ?? mesh.geometry
        mesh.material = mode === 'clay' || (mode === 'wire' && !this.isDrawn) ? this.clay : data.real
        if (mode === 'wire') {
          // 實心的往後推一點，線才不會被自己的面蓋住
          Object.assign(mesh.material, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
          data.wire = new THREE.Mesh(mesh.geometry, this.wire)
          data.wire.renderOrder = 3
          mesh.add(data.wire)
        } else if (mode === 'density') {
          data.plain ??= mesh.geometry
          data.colored ??= colorBySize(mesh)
          mesh.geometry = data.colored
          mesh.material = this.density
        }
      })
    })
  }

  // ── 試調

  _renderTunes() {
    const { entry, quality } = this
    const base = entry.base(quality)
    const values = this._values(entry, quality)
    $('.js-tune-title').textContent = `${QUALITY_NAMES[quality]}畫質的設定`
    $('.js-tune-note').textContent = !entry.tunes.length ? '這個物件沒有畫質設定，三種畫質都一樣。要改面數得改模型的程式。' : `${entry.usage?.prop ? '減面只能把面變少：關掉減面就是原始模型，已經是最精細的，要更精細得改模型的程式。' : ''}拉動看看效果，不會改到遊戲。`
    $('.js-tune-reset').hidden = !entry.tunes.length
    $('.js-tune-reset').disabled = !this.tunes[this._tuneKey()]
    const box = $('.js-tune')
    const id = this._tuneKey()
    if (box.dataset.id !== id) {
      // 正在拉的滑桿不要重做，不然會斷掉
      box.dataset.id = id
      box.replaceChildren(...entry.tunes.map(({ key, name, min, max, step, hint }) => {
        const row = create('label', 'viewer_row')
        const input = create('input')
        input.dataset.key = key
        input.type = min === undefined ? 'checkbox' : 'range'
        if (min !== undefined) Object.assign(input, { min, max, step })
        row.append(create('span', '', name), input, create('output'))
        if (hint) row.append(create('small', '', hint))
        return row
      }))
    }
    box.querySelectorAll('input').forEach(input => {
      const { key } = input.dataset
      const isToggle = input.type === 'checkbox'
      if (isToggle) input.checked = values[key]
      else input.value = values[key]
      input.disabled = !isToggle && values.isOn === false // 沒有減面：其他的沒有作用
      input.nextElementSibling.textContent = isToggle ? (values[key] ? '開' : '關') : values[key]
      input.closest('label').classList.toggle('is_changed', values[key] !== base[key])
    })
  }

  _tune(input) {
    const { entry, quality } = this
    const base = entry.base(quality)
    const values = this._values(entry, quality)
    values[input.dataset.key] = input.type === 'checkbox' ? input.checked : Number(input.value)
    const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== base[key]))
    if (Object.keys(changed).length) this.tunes[this._tuneKey()] = changed
    else delete this.tunes[this._tuneKey()]
    this._changed()
  }

  _changed() {
    this._save()
    cancelAnimationFrame(this.tuneFrame)
    this.tuneFrame = requestAnimationFrame(() => {
      this.show()
      this.renderList()
    })
  }

  // ── 整張地圖的用量

  _renderUsage() {
    const { entry, quality } = this
    const usage = this.usages[quality]
    const button = $('.js-usage-run')
    button.hidden = !!usage
    button.disabled = !!this.isCounting
    button.textContent = this.isCounting ? '計算中…' : `算一次（${QUALITY_NAMES[quality]}畫質，種子碼 ${USAGE_SEED}）`
    $('.js-usage').textContent = !usage ? '產生一張地圖，數這個物件放了幾次、一共幾面。面多但只出現一次的，減了也沒什麼差。' : `${usageText(usage, entry, this._facesOf(entry, quality))}整張地圖一共 ${number(usage.total)} 面（種子碼 ${USAGE_SEED}，${QUALITY_NAMES[quality]}畫質）。`
  }

  /** 每一款的面數 { base, now }：遊戲的設定、試調之後 */
  _facesOf(entry, quality) {
    const key = this._tuneKey(entry, quality)
    return variant => {
      const now = this._statsOf(entry, variant, quality).faces
      const tune = this.tunes[key]
      delete this.tunes[key]
      const base = this._statsOf(entry, variant, quality).faces
      if (tune) this.tunes[key] = tune
      return { base, now }
    }
  }

  async _countMap() {
    if (this.isCounting) return
    const { quality } = this
    this.isCounting = true
    this._renderUsage()
    try {
      this.usages[quality] = await countMap(quality, this.materials, ratio => this.write(`正在產生地圖 ${Math.round(ratio * 100)}%`))
      this.write('')
    } catch (err) {
      console.error(err)
      this.write('地圖算不出來')
    }
    this.isCounting = false
    this._renderUsage()
  }

  // ── 筆記

  /** 全部的試調與筆記，一行一個 */
  _notes() {
    return this.list.flatMap(entry => {
      const verdict = this.verdicts[entry.id]
      const lines = QUALITIES.filter(quality => this.tunes[this._tuneKey(entry, quality)]).map(quality => {
        const base = entry.base(quality)
        const changes = Object.entries(this.tunes[this._tuneKey(entry, quality)]).map(([key, value]) => `${key} ${base[key]} → ${value}`)
        return `${QUALITY_NAMES[quality]}（${quality}）：${changes.join('、')}，第 1 款 ${number(this._statsOf(entry, 0, quality).faces)} 面`
      })
      if (!verdict && !lines.length) return []
      return [`${entry.name}（${entry.id}）${verdict ? ` ${VERDICTS[verdict]}` : ''}${lines.length ? `\n  ${lines.join('\n  ')}` : ''}`]
    })
  }

  _renderNotes() {
    const count = this.list.filter(entry => this.verdicts[entry.id] || QUALITIES.some(quality => this.tunes[this._tuneKey(entry, quality)])).length
    $('.js-notes').textContent = count ? `已經記了 ${count} 個物件（清單上有 ● 的）。` : '標記這個物件，或拉動上面的設定，都會記下來。'
    $('.js-copy').disabled = !count
    $('.js-text').hidden = true
  }

  async _copy() {
    const text = this._notes().join('\n')
    try {
      await navigator.clipboard.writeText(text)
      this.write('已複製')
      setTimeout(() => this.status.textContent === '已複製' && this.write(''), 2000)
    } catch {
      const area = $('.js-text') // 不是 https、localhost：瀏覽器不准複製，讓人自己選
      area.hidden = false
      area.value = text
      area.select()
    }
  }

  /** 把整個清單的面數算完（一個畫面算幾個，不卡住） */
  async _scanList() {
    const id = ++this.scan
    let end = performance.now() + 12
    for (const entry of this.list) {
      if (this.stats.has(this._statsKey(entry, 0, this.quality))) continue
      if (performance.now() > end) {
        await nextFrame()
        if (id !== this.scan) return
        end = performance.now() + 12
      }
      this._statsOf(entry, 0, this.quality)
      const cell = this.listEl.querySelector(`[data-id="${entry.id}"] span:last-child`)
      if (cell) cell.textContent = number(this.stats.get(this._statsKey(entry, 0, this.quality)).faces)
    }
    this.renderList()
  }

  _save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ quality: this.quality, tunes: this.tunes, verdicts: this.verdicts, isPersonOn: this.isPersonOn, isTorchOn: this.isTorchOn, light: this.light }))
    } catch {
      // 無痕模式等存不了：這次還是可以用
    }
  }
}

/** 面數、頂點、佔多少記憶體、每種材質幾面 */
function measure(group, box) {
  const stats = { faces: 0, vertices: 0, meshes: 0, bytes: 0, parts: {}, size: box.getSize(new THREE.Vector3()) }
  group.traverse(({ isMesh, geometry, userData }) => {
    if (!isMesh) return
    const { count } = geometry.getAttribute('position')
    const faces = (geometry.index?.count ?? count) / 3
    stats.faces += faces
    stats.vertices += count
    stats.meshes++
    stats.bytes += Object.values(geometry.attributes).reduce((sum, { array }) => sum + array.byteLength, geometry.index?.array.byteLength ?? 0)
    stats.parts[userData.key] = (stats.parts[userData.key] ?? 0) + faces
  })
  return stats
}

/** 每一面依大小上色：小 = 紅（面很密）、大 = 藍；大小 = 同面積的正三角形的邊長 */
function colorBySize(mesh) {
  const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
  Object.keys(g.attributes).forEach(name => name !== 'position' && g.deleteAttribute(name))
  const pos = g.getAttribute('position')
  const colors = new Float32Array(pos.count * 3)
  const [a, b, c] = [0, 1, 2].map(() => new THREE.Vector3())
  const color = new THREE.Color()
  for (let i = 0; i < pos.count; i += 3) {
    ;[a, b, c].forEach((p, k) => p.fromBufferAttribute(pos, i + k).applyMatrix4(mesh.matrixWorld))
    const area = b.sub(a).cross(c.sub(a)).length() / 2
    const size = Math.log(Math.max(1e-5, Math.sqrt((area * 4) / Math.sqrt(3))))
    const k = Math.max(1, SIZES.findIndex(([at]) => size < at))
    const n = size >= SIZES.at(-1)[0] ? SIZES.length - 1 : k
    const [[s0, c0], [s1, c1]] = [SIZES[n - 1], SIZES[n]]
    color.lerpColors(c0, c1, THREE.MathUtils.clamp((size - s0) / (s1 - s0), 0, 1))
    for (let v = 0; v < 3; v++) color.toArray(colors, (i + v) * 3)
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  g.computeVertexNormals()
  return g
}

/** 這個物件在整張地圖的用量；facesOf(第幾款) → { base, now }（遊戲的設定、試調之後） */
function usageText(usage, { usage: by }, facesOf) {
  if (by?.prop) {
    const counts = usage.props.get(by.prop) ?? []
    const times = counts.reduce((sum, n) => sum + (n ?? 0), 0)
    if (!times) return '這張地圖沒有放。'
    const sum = key => counts.reduce((total, n, variant) => total + (n ? n * facesOf(variant)[key] : 0), 0)
    const [base, now] = [sum('base'), sum('now')]
    const change = now === base ? '' : `試調之後變成 ${number(now)} 面（${now < base ? '少' : '多'} ${number(Math.abs(now - base))}，整張地圖的 ${((Math.abs(now - base) / usage.total) * 100).toFixed(1)}%）。`
    return `放了 ${number(times)} 個，共 ${number(base)} 面，佔 ${((base / usage.total) * 100).toFixed(1)}%。${change}`
  }
  const faces = by?.material && usage.materials[by.material]
  if (faces) return `${by.label ?? '全部'}共 ${number(faces)} 面，佔 ${((faces / usage.total) * 100).toFixed(1)}%。`
  return '這個物件不是一般的擺設，沒有算進去。'
}

function dispose(group) {
  group.traverse(({ isMesh, geometry, userData }) => {
    if (!isMesh) return
    geometry.dispose()
    userData.plain?.dispose()
    userData.colored?.dispose()
  })
}

function create(tag, className = '', text = '') {
  const el = document.createElement(tag)
  if (className) el.className = className
  el.textContent = text
  return el
}

function readSaved() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? {}
  } catch {
    return {}
  }
}

await explorerReady
window.viewer = new ModelViewer()
