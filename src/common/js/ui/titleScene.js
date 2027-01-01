import * as THREE from 'three'
import { TileBuilder } from '../dungeon/tileBuilder.js'
import { DIRS, generateTitleLayout } from '../dungeon/layout.js'
import { createRandom, mixSeed } from '../dungeon/random.js'
import { makeMatrix } from '../dungeon/geometry.js'
import { chestLid } from '../dungeon/chest.js'
import { gateParts } from '../dungeon/shrines.js'
import { nextFrame } from './loadingScreen.js'
import { TITLE_THEMES } from './titleThemes.js'

const TILE = 14.5 // 圖塊大小（公尺）：比遊戲裡的 10 m 大，一塊就是一間寬 12 m 的房間
const FACE = TILE / 2 - 1.1 // 後面那道牆的牆面離房間中心多遠；titleThemes.js 的 z 都是「離牆面多遠」
const CAMERA = { y: 1.75, z: 9.2, look: 2.15, fov: 46, width: 12 } // width = 後面的牆至少看得到多寬（公尺）：畫面窄就把視角拉大
const SWAY = { x: 0.16, y: 0.07, mouse: [0.45, 0.16] } // 鏡頭慢慢晃多少、跟著滑鼠移多少（公尺）
const GATE = { width: 4.9, height: 4.4 } // 拉起來的鐵柵欄
const EDGE = -1.1 // 樓梯從牆面後面多遠開始（圖塊的邊）
const DRAFT = { tone: 0.3, intensity: 3, distance: 9, decay: 1.6, ambient: 0.3 } // 草稿：沒有貼圖，顏色乘多少；火把燈光、環境光的倍率（故意比完整版暗很多：看得出還在載入，沒有材質也不明顯）
const HOP = { time: 0.62, rest: 1.6 } // 史萊姆：跳一下幾秒、停幾秒

/** 標題的房間：牆、地板、天花板、藤蔓跟遊戲裡一樣產生，只有火把與擺設的位置是指定的（theme，titleThemes.js） */
class TitleBuilder extends TileBuilder {
  _planTorches(cell, rng, ctx) {
    ctx.statueWall = null
    ctx.lateTorches = new Set()
    return new Map(Object.entries(this.theme.torches).map(([key, us]) => [DIRS.find(d => d.key === key), us]))
  }

  /** 有洞口的那面牆：藤蔓在左右兩邊，不要長到標題後面 */
  _planVines(isOpen, ...rest) {
    const plants = super._planVines(isOpen, ...rest)
    return isOpen ? this.theme.vines.map(([x, length]) => ({ kind: 'hang', u: -x, width: 0.45, y: this.height - 0.05, length })) : plants
  }

  *_buildProps(R) {
    const at = (x, y, z) => new THREE.Vector3(x, y, z - FACE)
    this.theme.props.forEach(({ name, variant = 0, x, z, yaw, scale = 1 }) => {
      const prop = this.props.get(name, variant)
      const matrix = makeMatrix(at(x, 0, z), { y: yaw }, scale)
      R.addProp(prop, matrix)
      if (prop.lid) prop.lid.forEach(([key, geometry]) => R.addReady(key, geometry.clone().applyMatrix4(matrix.clone().multiply(chestLid(name.replace('chest_', ''))).multiply(new THREE.Matrix4().makeRotationX(-0.45))))) // 寶箱打開一點點
    })
    const { gateUp } = this.theme
    if (gateUp !== null) gateParts(GATE).forEach(g => R.addReady('iron', g.translate(0, gateUp, 0.6 - TILE / 2)))
  }
}

/**
 * TitleScene：標題畫面後面的 3D 場景（還沒產生地下城，所以是另外一個小場景）
 * 一間小房間（layout.js 的 generateTitleLayout），用遊戲的 TileBuilder 蓋：石牆、青苔、髒污、火光、霧、環境光都跟遊戲裡一樣，設定改了也跟著變；
 * 材質、擺設的樣板、火光都是遊戲那一份，所以標題準備好的，按開始後遊戲不用再載入一次
 * 第一次開啟時 shader 與貼圖要等十秒左右：先用簡單的材質畫同一間房間（草稿，compileDraft），好了再淡入成完整的（upgrade）
 * 中間 = 通往黑暗的洞口，標題與按鈕疊在上面；東西都放在左右兩邊
 * 按下開始（enter）：鏡頭往前走到洞口前面停下來（isAtDoor），等載入完（run）再跑進去、跑下樓梯，火光跟著變暗；剛踏上樓梯、全黑了（isInside），main.js 換成遊戲的場景接著走
 */
export class TitleScene {
  constructor(options) {
    const def = {
      renderer: null, // THREE.WebGLRenderer
      from: null, // 遊戲的 THREE.Scene（霧、背景共用；顯示標題時換成黑暗的霧，離開後 main.js 的 _resetFog 換回來）
      getFog: null, // () → 平常的霧 { density, color }
      ambientLight: null, // 遊戲的環境光（跟著它變）
      tileBuilder: null, // 遊戲的 TileBuilder（材質、擺設的樣板、畫質）
      torchLights: null, // TorchLights：顯示標題時借來用，dispose 還回去
      stairs: null, // EntryStairs：門後面往下的樓梯（跟遊戲同一份）
      slime: null, // 一隻史萊姆（slimes.js 的 createModel）
      floor: 1, // 地下城第幾層：標題的樣子跟著換（titleThemes.js）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.theme = TITLE_THEMES[this.floor] ?? TITLE_THEMES[1]
    this.scene = new THREE.Scene()
    this.scene.background = this.from.background
    this.scene.fog = this.from.fog
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.1, 60)
    this.time = 0
    this.pointer = { x: 0, y: 0, sx: 0, sy: 0 } // 滑鼠在畫面的位置（-1 ~ 1）、慢慢跟上的
    this.isReady = false // show 之後才畫
    this.isDraft = true // 還在用簡單的材質（upgrade 之後 = false）
    this.drafts = new Map() // 遊戲的材質 → 草稿的材質
    this.lamps = [] // 草稿的火把燈光（完整版的火光在材質的 shader 裡算）
    this.isDisposed = false
    this.walk = null // 走進去的動畫（enter）
    this.groups = [] // 房間
    this.torches = []
    this.uploads = [] // 排隊傳到顯示卡的圖塊（遊戲的房間，先做好的）：走路時一個畫面傳一塊，停在門前時多傳幾塊
    this.isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // 5. init
    this.init()
  }

  init() {
    // 燈的種類、數量要跟遊戲的場景一樣（環境光 + 一盞月光），shader 才能共用，不用另外編譯
    this.light = new THREE.HemisphereLight()
    this.glow = new THREE.PointLight(0xffffff, 0, 12, 1.2) // 跑進去時：從起點房照上樓梯的火光
    this.scene.add(this.light, this.glow, this.slime)
    this.slime.visible = !!this.theme.slime
    this.lamps = Object.values(this.theme.torches).flat().map(() => new THREE.PointLight(this.torchLights.color, DRAFT.intensity, DRAFT.distance, DRAFT.decay))
    this.scene.add(...this.lamps)
    this._swap(true)
    this.onMove = e => Object.assign(this.pointer, { x: (e.clientX / window.innerWidth) * 2 - 1, y: (e.clientY / window.innerHeight) * 2 - 1 })
    window.addEventListener('pointermove', this.onMove)
  }

  // public

  /** 產生房間（每隔一小段時間讓瀏覽器更新畫面） */
  async build() {
    const { materials, props, stoneDetail, vineDensity, pebbleDensity, isSimple } = this.tileBuilder
    const builder = new TitleBuilder({ materials, stoneDetail, vineDensity, pebbleDensity, isSimple, half: TILE / 2 })
    builder.props = props
    builder.theme = this.theme
    const { seed } = this.theme
    const layout = (this.layout = generateTitleLayout({ tileSize: TILE, seed }))
    builder.planOpenings(layout)
    layout.cells.forEach(cell => (cell.torchPattern = 'half')) // 鏡頭後面那支固定是點著的
    let last = performance.now()
    for (const { id, cells } of layout.rooms.filter(room => room.kind === 'room')) {
      const steps = builder.roomSteps(cells, cell => createRandom(mixSeed(seed, cell.n)), createRandom(mixSeed(seed, 70000 + id)))
      for (;;) {
        const { done, value } = steps.next()
        if (done) {
          value.forEach((tile, k) => this._addTile(cells[k], tile))
          break
        }
        if (performance.now() - last < 12) continue
        await nextFrame()
        if (this.isDisposed) return steps.return()
        last = performance.now()
      }
    }
    const [{ x, z }] = layout.rooms[0].cells
    this.origin = new THREE.Vector3(x, 0, z - FACE) // 後面那道牆的牆面、正中間、地板
    const { stairs } = this
    await stairs.build()
    if (this.isDisposed) return
    stairs.group.rotation.set(0, 0, 0) // 三個軸都要：從遊戲搬回來時，轉 180 度可能寫在 x、z
    stairs.group.position.set(x, -stairs.heightAt(stairs.length), this.origin.z + EDGE - stairs.length)
    stairs.close(false)
    this.scene.add(stairs.group)
    if (this.isDraft) this._swap(true, stairs.group)
    this.slime.rotation.y = -0.35
    this._hop()
    this.lamps.forEach((lamp, k) => lamp.position.copy(this.torches[k].position).addScaledVector(this.torches[k].normal, 0.5))
  }

  /** 編譯草稿的 shader（很快）：房間還沒做好，用遊戲的材質樣本代替；要在遊戲的 shader 送出去之前做，不然會排在後面 */
  async compileDraft() {
    const samples = this.tileBuilder.createSamples().filter(mesh => mesh.material.isMeshStandardMaterial || mesh.material.isMeshBasicMaterial)
    samples.forEach(mesh => (mesh.material = this._draft(mesh.material)))
    const { group } = this.torchLights
    this.scene.add(...samples, group)
    const compiled = this.renderer.compileAsync(this.scene, this.camera)
    this.scene.remove(...samples)
    this.from.add(group)
    await compiled
    samples.forEach(mesh => mesh.geometry.dispose())
  }

  /** 這個畫面用到的遊戲材質 → 用它的一個物件（build 之後才齊）；main.js 只準備這些 */
  get used() {
    const used = new Map()
    this.scene.traverse(mesh => {
      const material = mesh.userData.real ?? mesh.material
      if (material && !used.has(material)) used.set(material, mesh)
    })
    return used
  }

  /** 換成遊戲的材質（shader、貼圖都好了才呼叫）；已經在畫草稿的話，舊的畫面疊在上面慢慢淡掉 */
  upgrade() {
    if (this.isReady) this._fadeOut()
    this.isDraft = false
    this.scene.remove(...this.lamps)
    this._swap(false)
    this.drafts.forEach((draft, real) => draft !== real && draft.dispose())
    this.drafts.clear()
    this.renderer.compile(this.scene, this.camera)
    if (this.isReady) this.render(0)
  }

  /** 開始畫：火焰與火光借來用 */
  show() {
    const { torchLights } = this
    this.scene.add(torchLights.group)
    this.see = torchLights.lighting.see
    torchLights.lighting.see = () => new Set(this.layout.cells)
    torchLights.setTorches(this.torches, this.layout)
    torchLights.update(0)
    torchLights.bake(this.renderer, true)
    torchLights.setDim(1)
    this.isReady = true
  }

  /** 走到門前停下來（stairs.start）：walk = 每秒幾公尺、speed = 之後跑進去時的、eye / fov = 走路時的眼睛高度與視角、bob = 上下晃多少、rate = 每公尺幾步、onStep = 踩一步 */
  enter(options) {
    this.walk = { ...options, top: options.walk, goal: this.stairs.length + CAMERA.z - EDGE - this.stairs.start, at: 0, now: 0, phase: 0 }
  }

  /** 從門前起跑，跑進門、跑下樓梯 */
  run() {
    Object.assign(this.walk, { top: this.walk.speed, goal: Infinity })
  }

  /** 走到門前停好了 */
  get isAtDoor() {
    return !!this.walk && this.walk.at >= this.walk.goal
  }

  /** 踏上樓梯、全黑了 */
  get isInside() {
    return !!this.walk && this.depth <= this.stairs.cut
  }

  /** 走進去時：離下面那道門多遠（stairs 的 d） */
  get depth() {
    return this.stairs.length + CAMERA.z - (this.walk?.at ?? 0) - EDGE
  }

  /** 起跑前：起點房（objects，遊戲裡的位置）放在樓梯底下那道門後面（還是全黑的）；matrix = 樓梯在遊戲裡的位置 */
  openDoor(objects, matrix) {
    const room = new THREE.Group()
    room.add(...objects.map(object => Object.assign(object.clone(), { visible: true }))) // 幾何、材質跟遊戲同一份（dispose 不能丟）
    this.stairs.group.updateWorldMatrix(true, false)
    room.applyMatrix4(matrix.clone().invert().premultiply(this.stairs.group.matrixWorld))
    this.scene.add(room)
  }

  render(delta) {
    if (!this.isReady) return
    this.time += delta
    this._place()
    if (this.walk) this._step(delta)
    this.stairs.darken(this.scene, this.getFog(), this.depth)
    this._hop()
    this.light.copy(this.ambientLight)
    if (this.isDraft) this.light.intensity *= DRAFT.ambient
    this.torchLights.update(delta)
    this.torchLights.bake(this.renderer)
    this.lamps.forEach((lamp, k) => (lamp.intensity = DRAFT.intensity * (this.torchLights.torches[k]?.flicker ?? 1)))
    const uploads = this.isDraft ? [] : this.uploads.splice(0, this.isAtDoor ? 3 : 1).map(group => ({ group, parent: group.parent })).filter(({ parent }) => parent) // 沒有 parent = 已經換了一座地下城
    uploads.forEach(({ group }) => {
      // 放在很深的地底下畫一次：幾何就傳到顯示卡了，畫面上看不到
      this.scene.add(group)
      group.visible = true
      group.position.y = -500
      group.children.forEach(mesh => (mesh.frustumCulled = false))
    })
    this.renderer.render(this.scene, this.camera)
    uploads.forEach(({ group, parent }) => {
      group.position.y = 0
      group.children.forEach(mesh => (mesh.frustumCulled = mesh.name !== 'drops'))
      parent.add(group)
    })
  }

  dispose() {
    this.isDisposed = true
    window.removeEventListener('pointermove', this.onMove)
    this.cover?.remove()
    if (this.isDraft) this._swap(false) // 樓梯是共用的，材質要換回來
    this.drafts.forEach((draft, real) => draft !== real && draft.dispose())
    this.groups.forEach(group => group.children.forEach(mesh => mesh.geometry.dispose())) // 材質是遊戲的，不能丟
    this.slime.getObjectByName('body').geometry.dispose() // 其他的幾何是共用的
    if (!this.isReady) return
    this.isReady = false
    this.torchLights.setTorches([], this.layout)
    this.torchLights.lighting.see = this.see
    this.from.add(this.torchLights.group)
  }

  // internal

  _addTile(cell, { group, torches }) {
    group.position.set(cell.x, 0, cell.z)
    this.scene.add(group)
    this.groups.push(group)
    if (this.isDraft) this._swap(true, group)
    this.torches.push(...torches.map(t => ({ ...t, position: t.position.clone().add(group.position), cell })))
  }

  /** 遊戲的材質 → 簡單的材質：同樣的顏色，沒有貼圖、青苔、火光的 shader（不受光的材質照用） */
  _draft(real) {
    if (!real.isMeshStandardMaterial) return real
    if (!this.drafts.has(real)) {
      const { roughness, vertexColors, side, transparent, opacity, emissive } = real
      const draft = new THREE.MeshStandardMaterial({ roughness, vertexColors, side, transparent, opacity, emissive })
      draft.color.copy(real.color).multiplyScalar(real.map ? DRAFT.tone : 1)
      this.drafts.set(real, draft)
    }
    return this.drafts.get(real)
  }

  /** 房間、史萊姆的材質換成草稿（isDraft）或換回遊戲的 */
  _swap(isDraft, root = this.scene) {
    root.traverse(mesh => {
      if (!mesh.isMesh || mesh.material.isShaderMaterial) return
      if (isDraft) {
        mesh.userData.real = mesh.material
        mesh.material = this._draft(mesh.material)
      } else if (mesh.userData.real) mesh.material = mesh.userData.real
    })
  }

  /** 現在的畫面複製一份蓋在上面，慢慢淡掉 */
  _fadeOut() {
    this.render(0)
    const { domElement } = this.renderer
    const cover = (this.cover = document.createElement('canvas'))
    cover.className = 'index_cover'
    cover.width = domElement.width
    cover.height = domElement.height
    cover.getContext('2d').drawImage(domElement, 0, 0)
    cover.addEventListener('animationend', () => cover.remove())
    domElement.after(cover)
  }

  /** 鏡頭：慢慢晃、跟著滑鼠移一點；畫面窄就把視角拉大，兩邊的東西才看得到 */
  _place() {
    const { camera, pointer, time, origin } = this
    const { clientWidth, clientHeight } = document.body
    const aspect = clientWidth / clientHeight
    const wide = THREE.MathUtils.radToDeg(2 * Math.atan(CAMERA.width / 2 / CAMERA.z / aspect))
    camera.aspect = aspect
    camera.fov = Math.min(75, Math.max(CAMERA.fov, wide))
    camera.updateProjectionMatrix()
    pointer.sx += (pointer.x - pointer.sx) * 0.04
    pointer.sy += (pointer.y - pointer.sy) * 0.04
    const move = this.isStill ? 0 : 1
    camera.position.set((Math.sin(time * 0.23) * SWAY.x + pointer.sx * SWAY.mouse[0]) * move, CAMERA.y + (Math.sin(time * 0.31) * SWAY.y - pointer.sy * SWAY.mouse[1]) * move, CAMERA.z).add(origin)
    camera.lookAt(origin.x, CAMERA.look, origin.z)
  }

  /** 走到門前（從現在的鏡頭慢慢換成走路的視角）、跑下樓梯 */
  _step(delta) {
    const { walk, camera, stairs, origin } = this
    const { smoothstep, lerp } = THREE.MathUtils
    const left = Math.max(0, walk.goal - walk.at)
    walk.now = Math.min(walk.top, walk.now + walk.top * 1.6 * delta, Math.sqrt(6 * left) + 0.1) // 起步；快到門前就慢下來
    if (this.isInside || !left) walk.now = 0 // 停在門前；遊戲的場景還沒好：停在黑暗裡等
    const before = Math.floor(walk.phase - 0.75)
    const moved = Math.min(left, walk.now * delta)
    walk.at = moved === left ? walk.goal : walk.at + moved
    walk.phase += moved * walk.rate
    if (Math.floor(walk.phase - 0.75) !== before) walk.onStep?.()
    const d = this.depth
    const blend = smoothstep(walk.at, 0, 4)
    camera.fov = lerp(camera.fov, walk.fov, blend)
    camera.updateProjectionMatrix()
    const { x, y } = camera.position
    const pitch = lerp(camera.rotation.x, stairs.pitchAt(d), blend)
    const bob = this.isStill ? 0 : Math.sin(walk.phase * Math.PI * 2) * walk.bob
    camera.position.set(lerp(x, origin.x, blend), lerp(y, walk.eye + stairs.heightAt(d) - stairs.heightAt(stairs.length) + bob, blend), origin.z + CAMERA.z - walk.at)
    camera.rotation.set(pitch, camera.rotation.y * (1 - blend), 0)
    stairs.shine(this.glow, this.torchLights.color, d)
    this.torchLights.setDim(smoothstep(d, stairs.cut + 0.2, stairs.cut + 5.5)) // 走近門口就越來越暗，換場景時剛好全黑
  }

  /** 史萊姆：跳兩下、停一下（停的時候身體微微起伏） */
  _hop() {
    if (!this.theme.slime) return
    const { x, z, size } = this.theme.slime
    const { time: hop, rest } = HOP
    const t = this.isStill ? hop * 2 : this.time % (hop * 2 + rest)
    const wave = t < hop * 2 ? Math.sin(((t % hop) / hop) * Math.PI * 2) : 0
    const [squash, air] = [Math.max(0, wave), Math.max(0, -wave)] // 先壓扁再彈起來
    const breath = t < hop * 2 ? 0 : Math.sin(((t - hop * 2) / rest) * Math.PI * 2) * 0.02
    this.slime.position.set(x, 0.01 + air * 0.24, z).add(this.origin)
    this.slime.scale.set(1 + squash * 0.18 - breath, 1 - squash * 0.22 + air * 0.08 + breath, 1 + squash * 0.18 - breath).multiplyScalar(size)
  }
}
