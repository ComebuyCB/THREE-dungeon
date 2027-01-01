import * as THREE from 'three'
import { DIRS } from '../dungeon/layout.js'
import { onSlope, onRect } from '../player/firstPersonController.js'
import { slimeOutline } from '../items/targetOutline.js'
import { TREE, HILL } from '../dungeon/tree.js'
import { SoilSpill } from '../items/soilSpill.js'
import { ITEM_TYPES, SLIME_CORE } from '../items/itemTypes.js'
import { damageOf, KNOCK_DECAY } from '../player/vitals.js'
import { BARRIER } from '../dungeon/camp.js'
import { Track } from '../net/track.js'

/**
 * 生怪的規則（教學沒有）
 * - 一開始就有：中央大廳四個角落各一隻、出口房（鐵柵欄前面）一隻
 * - 遊戲開始（開始走路）startAt 秒後生第一隻，之後每 cooldown 秒一隻（從開始竄出算）；找不到地方就每 every 秒再找一次
 * - 位置：中央大廳潮濕的地方（樹下淋得到雨的泥土、角落滴水的水窪；大水池樣式 = 水池邊），有一塊 floor × floor 公尺的空地，
 *   離玩家 minDistance 公尺以外（沿著能走的路，不是直線）；不管亮度
 * - 從地板慢慢竄出來（rise 秒）
 * - 聖水（按住右鍵灑出去，不用對準）：水滴噴到史萊姆附近就有效，史萊姆慢慢融化沉進地板（melt 秒）
 */
export const SPAWN = { startAt: 3 * 60, cooldown: 2 * 60, minDistance: 20, floor: 2, rise: 6, melt: 4, tries: 14, every: 0.5 }
const WET = { puddle: 0.6, soil: HILL.r - 0.6, pool: [5.6, 7.4] } // 潮濕的地方：離水窪中心多近；樹下的泥土從離樹多遠開始（再裡面是土堆）；離水池中心多遠
export const STATS = { health: 500, attack: 50, defense: 10, knock: 0.3, hops: 2 } // knock = 打到玩家時，玩家往後退幾公尺；hops = 每跳幾下（落地的「啵」）攻擊一次
const GROWTH = { health: 1, attack: 0.5 } // 變大之後的數值：原本的 × (1 + 變大幾倍 × 這個)，例如大 0.5 倍 = 生命 1.5 倍、攻擊 1.25 倍
const statOf = (slime, key) => STATS[key] * (1 + (slime.size - 1) * GROWTH[key])
const maxHealth = slime => Math.round(statOf(slime, 'health'))
const TOUCH = 0.08 // 追到離玩家身體多近就停下來（公尺）；這個距離內就會攻擊
const HURT_TIME = 0.25 // 被打到：縮一下幾秒
const STONE = { hit: 0.3, reach: 2.4, front: 0.7, up: 0.5, gap: 0.12 } // 土壤碰到身體外多近就變成石頭；多近搬得起來；搬著時在玩家前面多遠、眼睛高度的幾成；放下時跟玩家隔多遠（公尺）
const STRIKE = { angle: 0.9, up: 0.5 } // 揮擊打得到：左右偏多少以內（弧度）、不能抬頭看太高
const SLOPE_STEP = 0.4 // 斜坡邊緣比腳下高出這麼多就爬不上去（公尺，跟玩家一樣）
const SCALE = 1.1 // 整隻多大（1 = 一開始設計的大小；裡面的核不跟著變）
export const SIZE = { r: 0.48 * SCALE, h: 0.62 * SCALE, core: 0.1824 } // 史萊姆：比寶箱大一點（寬約 1.1 m、高約 0.7 m）；core = 裡面的核的半徑
// 灑出去（聖水、土壤）：從手上往前拋，掉到地上停住、淡掉；聖水的水滴碰到史萊姆附近（hit 公尺內）就有效
const SPLASH = { speed: 7.5, pass: 4, spread: 1, gravity: 9.8, fade: 0.8, hit: 0.5 } // speed = 跟丟瓶子（最小力道）一樣；pass = 水經過準心線上多遠的那一點；spread = 散開的倍數
const POUR = {
  holyWater: { count: 230, color: 0x9fd8ff, size: 0.055, isHoly: true },
  lifeSoil: { count: 110, isSoil: true, time: 0.5, spread: 1.7 }, // 一粒一粒的土（soilSpill.js，每一條拋物線好幾粒），比水散、倒得久一點
}
const HOP = 0.62 // 跳一下幾秒（壓扁 → 彈起來）
// 頭上的記號：? = 察覺到東西（發現玩家、還沒開始追；被聲音引過去），! = 在追玩家；size = 多大（公尺）、gap = 離頭頂多高、pop = 換記號時彈出來幾秒
// 外圈 = 讀條：? 是察覺的累計（滿了就追），! 是還會追多久（空了就放棄）；被聲音引過去的 ? 沒有外圈
const MARK = { size: 0.72, gap: 0.2, pop: 0.3, colors: { '?': '#ffd75a', '!': '#ff4a30' } }
const DIRS_OF = cell => DIRS.filter(d => cell.mask & d.bit) // 這個圖塊有洞口的那幾邊
const DIR_VEC = new THREE.Vector3()
const HEAR = 16 // 跳的聲音最遠聽得到幾公尺（沿著能走的路）
// 追擊：玩家進到視野（前方左右共 fov 度、上下共 tall 度、range 公尺內），身體有 part 以上看得到（沒被牆、擺設擋住）才會察覺；追的時候四面八方都看得到、也看得比較遠（chase 公尺）
// notice = 累計察覺到玩家幾秒才開始追（速度 1 倍時；幾倍看 CLUE），沒有線索就慢慢降回 0；forget = 追的時候連續幾秒看不到就放棄（又看到就重新算）
// 躲起來：沒在追的時候，以及追到「!」的外圈剩不到 weak（幾成）之後才有用
//   dark = 玩家那裡的亮度低於這個，看得到的距離就照比例變短，亮度 0 = 完全看不到
//   still = 離這麼遠以外站著不動：? 不會增加，連續不動 calm 秒後開始降；追的時候 = 看不到
const SIGHT = { fov: 60, tall: 90, range: 12, chase: 15, part: 0.5, notice: 2, forget: 4, focus: 2, every: 0.2, dark: 3, still: 4, calm: 1, weak: 0.5 }
// 察覺的速度（倍）：seen = 看到站著不動、moving = 看到在移動，near 公尺內每靠近 1 公尺再加 closer；walk = 走路聲、落地聲，run = 跑步聲，knock = 敲到東西的聲音
// 看到在移動時，走路、跑步、落地的聲音不另外算；其他同時有好幾個 = 最大的那個，再每多一個加 stack
const CLUE = { seen: 1, moving: 1.5, near: 4, closer: 0.1, walk: 1, run: 1.2, knock: 1, stack: 0.25 }
const BACKSTAB = 3 // 從背後打還沒在追的史萊姆：傷害幾倍
// 沒在追：往前面走一段（leg 公尺，左右偏 turn 弧度以內，每秒最多轉 spin 弧度；前面走不了才轉別的方向），到了面向那邊停 wait 秒再走；平常不離開家（生出來的地方）range 公尺
// 每次有 roam 的機率走遠一點（far 公尺，可以穿過門到隔壁），那裡就變成新的家；near = 教學的史萊姆不走遠：{ range, leg }
const WANDER = { range: 8, leg: [3, 8], turn: 1, spin: 2, wait: [3, 6], roam: 0.35, far: [8, 16], near: { range: 4, leg: [1.5, 4] } }
const DIGEST = 10 // 吞進去的東西（瓶子、史萊姆核心、華麗書本）幾秒後消化掉（聖水瓶：消化的那一刻自己也融化）
const STATES = ['rise', 'live', 'splashed', 'melt', 'stone', 'carried'] // 多人：狀態的編號；前 4 個只會往後走
const ASK = { every: 1, shove: 0.1 } // 多人的其他人：同一件事幾秒內只請房主做一次；推史萊姆幾秒送一次
const STEER = { step: 0.6, most: 3 } // 繞過擋路的東西：每次多偏幾度（弧度，約 35°）、最多偏多少（約 170°：卡在凹進去的角落要先往回走）
const LURE = { range: 10, soft: 5, wait: 6, near: 0.25, look: 2, face: 0.8, stuck: 1.5 } // 東西掉在附近的聲音：投擲 range、輕輕丟出 soft 公尺內（沿著能走的路）會過去看，到了面向那邊停 wait 秒（一直是 ?）；near = 離多近算踩到；look 公尺內一直看著它（繞路也是）、face 公尺內不再轉方向；stuck 秒沒有更靠近（在桌上、縫裡）= 停在它前面
const BODY = { up: [0.1, 0.3, 0.5, 0.7, 0.9], side: [-0.2, 0, 0.2], head: 0.15 } // 看玩家身體的哪幾點：高度（腳到頭頂的比例）、左右（公尺）；head = 頭頂比眼睛高多少
const SENSE = { walk: 6, run: 12, hold: 1 } // 聽得到腳步：走路 6 m、跑步 12 m 內（沿著能走的路）；蹲著走聽不到；跳起來落地 = 走路、敲到東西 = 跑步的距離；響一聲總共算 hold 秒：一半馬上加上去，另一半照平常的速度累計

/**
 * Slimes：可愛的史萊姆（綠色半透明、大眼睛），會慢慢跳向玩家（速度 = 蹲走）
 * 走法：導航網格（navigation.js，Recast）的最短路徑，會繞開牆角、擺設；還沒生成好時用 dungeon.soundPath 沿路的洞口
 * 戰鬥：碰到玩家就攻擊（onBite）；被揮擊打到扣生命，歸零就融化。會擋路，玩家走過來會被慢慢推開（bodies）
 * 被土壤撒到：整隻變成石頭（stone），永遠不能動，當成擋路的石頭（stones，站得上去）；還是可以攻擊、灑聖水，也可以搬到別的地方（target.carry）
 * 被聖水融化、打死：裡面的核掉出來，變成物件「史萊姆核心」
 * 碰到別的東西（別隻史萊姆、地上的物件）就推開、斜著繞過去
 * 安全房的藍牆（getBarrier）：靠近就被往外推（_repel）；進到安全房裡的人不追
 * 多人：只有房主那一台在算（people = 每個人，每隻各自挑一個人追：slime.prey = 那個人的編號，null = 自己），pack() 的結果一直送給大家；
 * 其他人（isPuppet）照收到的位置播放（receive），自己打到、灑到、搬、推都是請房主做（onAsk → answer）；房主離開 = 每台各自接著算
 */
export class Slimes {
  constructor(options) {
    const def = {
      scene: null,
      dungeon: null, // DungeonBuilder：getCell、getColliders、soundPath
      navigation: null, // DungeonNavigation：findPath（導航網格的最短路徑；還沒生成好 = 用 soundPath 的洞口）
      player: null, // FirstPersonController：position、walkSpeed、crouchSpeedScale
      camera: null, // 聖水從手上（鏡頭右下前方）灑出去
      rayDistance: null, // (from, direction, max) → 往那個方向多遠會碰到牆（灑出去的水碰到牆就順著牆流下來）
      applyLight: null, // (materials) → 接上火把的燈光
      sounds: null, // ItemSounds：squish（跳一下落地的聲音）
      items: null, // ItemManager：foodNear、swallow、spitOut、destroy（吞地上的東西）
      canSee: null, // (from, to) → 中間沒有牆擋住
      getLight: null, // (position) → 那裡的亮度（左下角除錯的亮度，不含環境光）；沒有 = 都很亮
      isClear: null, // (from, to) → 中間沒有牆、也沒有擺設擋住（看玩家身體的每一點用）
      getBarrier: null, // () → 安全房的藍牆 { matrix, half }；沒有 = null（camp.js）
      onRepel: null, // () → 有史萊姆碰到藍牆
      onAsk: null, // (message) → 多人、自己不是房主：請房主做的事（answer）
      onLoseCarry: null, // () → 正在搬的石頭其實被別人先搬走了
      onCleanse: null, // () → 有一隻被消滅（教學用）
      onBite: null, // ({ attack, knock, x, z }, id) → 碰到玩家、攻擊；往 (x, z) 的方向擊退 knock 公尺；id = 哪個玩家（null = 自己）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup
    this.group = new THREE.Group()
    this.group.name = 'slimes'
    this.scene.add(this.group)
    this.materials = {
      body: new THREE.MeshStandardMaterial({ color: 0x62d46e, emissive: 0x0c3a14, roughness: 0.18, metalness: 0, transparent: true, opacity: 0.82 }),
      stone: new THREE.MeshStandardMaterial({ color: 0x8a5f38, emissive: 0x120a04, roughness: 0.95, metalness: 0, transparent: true, opacity: 0.86 }), // 變成石頭的身體
      core: new THREE.MeshStandardMaterial(SLIME_CORE),
      eye: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 }),
      shine: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      blush: new THREE.MeshBasicMaterial({ color: 0xff8fa8, transparent: true, opacity: 0.55 }),
    }
    this.soilMaterial = SoilSpill.createMaterial()
    this.applyLight?.({ ...this.materials, soil: this.soilMaterial })
    this.geometries = createGeometries()
    this.splashes = [] // 灑聖水的水滴：{ points, drops: { from, to, delay, vel }[], time, slime }
    this.dropMaterial = new THREE.PointsMaterial({ color: 0x9fd8ff, size: 0.055, map: dropTexture(), transparent: true, opacity: 0.9, depthWrite: false }) // 圓的水滴（不是方塊）

    this.markTextures = Object.fromEntries(Object.entries(MARK.colors).map(([text, color]) => [text, markTexture(text, color)]))

    // 4. runtime state
    this.isShownOnMap = true // 測試：小地圖顯示史萊姆
    this._squash = new THREE.Vector3()
    this.isPuppet = false // 多人、自己不是房主：只播放房主送來的
    this.people = [] // 每個玩家 { id（null = 自己）, body, isIgnored, noise }
    this.list = [] // { id, mesh, body, x, z, state: 'rise' | 'live' | 'splashed' | 'melt' | 'stone' | 'carried', health, time, yaw, hop, path, pathTime }
    this.reset()
  }

  // public

  /** 新的地下城：清掉全部、冷卻歸零（到 startAt 那一刻馬上生第一隻）；一開始的那幾隻等地下城都做好再放（update） */
  reset() {
    this.list.forEach(slime => this._remove(slime))
    this.list = []
    this.count = 0 // 生過幾隻（編號用）
    this.gone = new Set() // 多人：已經拿掉的編號
    this.meals = new Map() // 多人：編號 → 被吞進去、但是那隻還沒出現的東西
    this.splashes?.forEach(s => {
      this.group.remove(s.points)
      s.dispose?.()
    })
    this.splashes = []
    this.noise = { walk: 0, run: 0 } // 玩家剛弄出的聲音還要算幾秒（makeNoise）
    this.cooldown = 0
    this.searchTime = 0
    this.isPlaced = false // 一開始的那幾隻放好了沒
    this.status = '還沒開始'
  }

  /**
   * 每個畫面
   * @param {number} delta
   * @param {{ isActive: boolean, people: object[], isPuppet: boolean, elapsed: number, canSpawn: boolean, isVisible: (cell) => boolean }} state
   *   isActive = 遊戲進行中（暫停、逃生後不動）；people = 每個玩家 [{ id, body, isIgnored（倒地、在安全房裡：不追、不攻擊）, noise }]，第一個 = 自己；canSpawn = 這張地圖會生怪（教學沒有）；isPuppet = 多人、自己不是房主；elapsed = 遊戲開始幾秒了
   */
  update(delta, { isActive, people, isPuppet = false, now = null, elapsed, canSpawn, isVisible }) {
    this.people = people
    if (this.isPuppet && !isPuppet) this._takeOver()
    this.isPuppet = isPuppet
    this.now = now // 多人：現在播放到房主的什麼時間
    this.barrier = null
    const barrier = this.getBarrier?.()
    if (barrier) this.barrier = { ...barrier, inverse: barrier.matrix.clone().invert(), way: new THREE.Vector3(0, 0, -1).transformDirection(barrier.matrix) }
    this.canRoam = canSpawn // 教學的史萊姆留在原地附近
    this.list.forEach(slime => {
      const cell = this.dungeon.getCell(slime.x, slime.z)
      slime.mesh.visible = !cell || isVisible(cell)
    })
    if (!isActive) return
    people.forEach(({ noise }) => Object.keys(noise).forEach(k => (noise[k] = Math.max(0, noise[k] - delta))))
    this.list = this.list.filter(slime => {
      const isAlive = isPuppet ? this._updatePuppet(slime, delta) : this._updateSlime(slime, delta)
      slime.mesh.scale.multiplyScalar(slime.size) // 動畫的伸縮 × 消化後變大的倍數
      this._flinch(slime, delta)
      this._updateMark(slime, delta)
      return isAlive
    })
    this.splashes = this.splashes.filter(splash => splash instanceof SoilSpill ? this._updateSoil(splash, delta) : this._updateSplash(splash, delta))
    if (isPuppet) return void (this.status = '由房主那一台算')
    if (!canSpawn) {
      this.status = '這張地圖不生怪'
      return
    }
    if (!this.dungeon.isComplete) return // 遠處的房間還在產生
    if (!this.isPlaced) this._placeFirst()
    if (elapsed < SPAWN.startAt) {
      this.status = `${Math.ceil(SPAWN.startAt - elapsed)} 秒後開始生`
      return
    }
    this.cooldown = Math.max(0, this.cooldown - delta)
    const { size, tileSize } = this.dungeon.layout
    const most = Math.round((size * tileSize) / 10) // 整張地圖最多幾隻：地圖一邊每 10 m 一隻（120 m = 12 隻）
    if (this.list.filter(slime => !isStone(slime)).length >= most) {
      this.status = `已達上限 ${most} 隻`
      return
    }
    if (this.cooldown > 0) {
      this.status = `冷卻 ${Math.ceil(this.cooldown)} 秒`
      return
    }
    this.searchTime -= delta
    if (this.searchTime > 0) return
    this.searchTime = SPAWN.every
    const spot = this._findSpot()
    if (!spot) {
      this.status = '潮濕的地方都離玩家太近、或被擋住'
      return
    }
    this._spawn(spot.x, spot.z)
    this.cooldown = SPAWN.cooldown
  }

  /** 在出口房、鐵柵欄前面那一塊的正中央（柵欄裡面，不是樓梯那邊）生一隻（教學用） */
  spawnAtExit() {
    const { x, z } = this._exitCell()
    this._spawn(x, z)
  }

  /** 載入時先編譯 shader 用（main.js 的 _warmUp）：史萊姆、灑出去的水滴與土 */
  createSamples() {
    const at = new THREE.Vector3()
    const soil = new SoilSpill(this.soilMaterial, [{ at, vel: new THREE.Vector3(1, 0, 0), time: 0, start: at, wall: 1 }], null)
    const drops = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)), this.dropMaterial)
    return [createSlime(this.geometries, this.materials), new THREE.Mesh(this.geometries.body, this.materials.stone), soil.points, drops, new THREE.Sprite(markMaterial(this.markTextures['?']))]
  }

  /** 一隻只拿來看的（標題畫面 ui/titleScene.js）：不會動、不算在 list 裡 */
  createModel() {
    return createSlime(this.geometries, this.materials)
  }

  /** 測試用：在玩家前方 distance 公尺（找不到空的地板就近一點、偏一點）生一隻，不管距離、冷卻；回傳有沒有生出來 */
  spawnInFront(distance = 5) {
    const p = this.player.position
    const yaw = this.player.yaw
    for (const d of [distance, distance - 1.5, distance + 1.5, 3]) {
      for (const side of [0, -1.5, 1.5, -3, 3]) {
        const x = p.x - Math.sin(yaw) * d - Math.cos(yaw) * side
        const z = p.z - Math.cos(yaw) * d + Math.sin(yaw) * side
        if (!this._isFree(x, z, SPAWN.floor / 2)) continue
        this._spawn(x, z)
        return true
      }
    }
    return false
  }

  /** 玩家弄出一聲：kind = 'walk'（跳起來落地）或 'run'（敲到東西），跟走路、跑步一樣遠聽得到；一半馬上加上去（burst），另一半照平常的速度（SENSE.hold） */
  makeNoise(kind, noise = this.noise) {
    if (this.isPuppet) return void this.onAsk?.({ do: 'noise', kind })
    noise[kind] = SENSE.hold / 2
    this.list.forEach(slime => Object.assign(slime, { lookTime: 0, burst: { noise, kind } })) // 馬上聽到
  }

  /** 有東西掉在地上、撞到牆：附近沒在追玩家的史萊姆過去看（追玩家優先）；同一個東西彈跳好幾下只算一次 */
  hear(item, isLoud) {
    if (this.isPuppet) return void (item.id && this.onAsk?.({ do: 'hear', item: item.id, isLoud }))
    const at = item.object.position
    const cell = this.dungeon.getCell(at.x, at.z)
    if (!cell) return
    const range = isLoud ? LURE.range : LURE.soft
    this.list.forEach(slime => {
      if (slime.state !== 'live' || slime.isChasing || slime.lure?.item === item) return
      if (Math.hypot(at.x - slime.x, at.z - slime.z) > range) return
      if (this.dungeon.soundPath(new THREE.Vector3(slime.x, 0, slime.z), at, cell).distance > range) return
      slime.lure = { item, x: at.x, z: at.z, best: Infinity, stuck: 0, wait: 0, isThere: false }
      slime.path = null // 馬上轉過去
    })
  }

  /** 準心對到史萊姆時顯示名字：拿著聖水瓶 = 亮起來（對牠有效），其他 = 淡淡的名字（isPassive） */
  getTargets(held) {
    return this.list.filter(canHit).map(slime => {
      slime.target.isPassive = held !== 'holyWater' && slime.state !== 'stone'
      slime.target.name = `${slime.state === 'stone' ? '石頭史萊姆' : '史萊姆'}（${slime.health} / ${maxHealth(slime)}）`
      return slime.target
    })
  }

  /** 會擋路、推得動的（玩家的碰撞用）：活的 */
  get bodies() {
    return this.list.filter(slime => slime.state === 'live').map(slime => ({
      x: slime.x,
      z: slime.z,
      r: SIZE.r * slime.size,
      top: slime.mesh.position.y + SIZE.h * slime.size,
      push: (nx, nz, distance) => this._shove(slime, nx, nz, distance),
    }))
  }

  /** 推不動的（玩家的碰撞用）：變成石頭的，跟擺設一樣站得上去 */
  get stones() {
    return this.list.filter(slime => slime.state === 'stone').map(slime => slime.collider)
  }

  /** 玩家揮擊：打前面最近的一隻，往後退 knock 公尺（一直揮擊就碰不到玩家：可以無傷打怪）；回傳 { distance, surface }，沒打到 = null */
  strike(origin, forward, reach, attack, knock) {
    const hit = this._findHit(origin, forward, reach)
    return hit && { ...this._land(hit.slime, origin, attack, knock), distance: hit.distance }
  }

  /** 現在揮過去會打到的那一隻：{ distance, at = 身體中心 }，沒有 = null（揮擊時手、武器對準用） */
  aimAt(origin, forward, reach) {
    const hit = this._findHit(origin, forward, reach)
    return hit && { distance: hit.distance, at: this._centerOf(hit.slime, origin) }
  }

  /** 身體的中心，往 origin（打的人的眼睛）拉到身體表面：從他那邊看過去，剛好在史萊姆正中間 */
  _centerOf({ x, z, mesh, size }, origin) {
    const [r, h] = [SIZE.r * size, SIZE.h * size * 0.5]
    const at = new THREE.Vector3(x, mesh.position.y + h, z)
    const way = origin.clone().sub(at).normalize()
    return at.addScaledVector(way, 1 / Math.hypot(Math.hypot(way.x, way.z) / r, way.y / h))
  }

  _findHit(origin, forward, reach) {
    const facing = Math.atan2(forward.x, forward.z)
    const near = this.list.filter(canHit).map(slime => {
      const [dx, dz] = [slime.x - origin.x, slime.z - origin.z]
      const off = Math.atan2(dx, dz) - facing
      return { slime, distance: Math.max(0, Math.hypot(dx, dz) - SIZE.r * slime.size), off: Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) }
    }).filter(({ slime, distance, off }) => distance < reach && off < STRIKE.angle && forward.y < STRIKE.up && Math.abs(slime.mesh.position.y + SIZE.h * 0.5 - origin.y) < reach + 0.5 && (!this.canSee || this.canSee(origin, new THREE.Vector3(slime.x, 0.4, slime.z))))
    return near.sort((a, b) => a.distance - b.distance)[0] ?? null
  }

  /** 投擲的劍：劍尖從 from 劃到 to，刺到最近的一隻；回傳同 strike */
  pierce(from, to, attack, knock) {
    const line = new THREE.Line3(from, to)
    const at = new THREE.Vector3()
    const hits = this.list.filter(canHit).filter(slime => {
      const center = new THREE.Vector3(slime.x, slime.mesh.position.y + SIZE.h * slime.size * 0.5, slime.z)
      return line.closestPointToPoint(center, true, at).distanceTo(center) < SIZE.r * slime.size + 0.12
    })
    const [slime] = hits.sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z))
    return slime ? { ...this._land(slime, from, attack, knock), distance: 0 } : null
  }

  /** 打中這一隻：從 origin 來的；回傳 { surface（slime、變成石頭的 = stone）, isBack, at（火花在哪裡） } */
  _land(slime, origin, attack, knock, by = null) {
    const surface = slime.state === 'stone' ? 'stone' : 'slime'
    const at = this._centerOf(slime, origin)
    const isBack = slime.state === 'live' && !slime.isChasing && Math.cos(Math.atan2(origin.x - slime.x, origin.z - slime.z) - slime.yaw) < 0 // 背刺：人在牠的後半邊
    if (this.isPuppet) {
      this.onAsk?.({ do: 'hit', id: slime.id, attack, knock, x: round(origin.x), y: round(origin.y), z: round(origin.z) })
      Object.assign(slime, { hurtTime: HURT_TIME, hitAt: performance.now() })
      return { surface, isBack, at }
    }
    this._hurt(slime, attack, isBack ? BACKSTAB : 1, by)
    if (slime.state === 'live') {
      slime.hops = 0 // 攻擊被打斷，重新數：背後有牆退不了也咬不到
      const d = Math.hypot(slime.x - origin.x, slime.z - origin.z) || 1
      slime.knock = { x: (slime.x - origin.x) / d, z: (slime.z - origin.z) / d, speed: knock * KNOCK_DECAY }
    }
    return { surface, isBack, at }
  }

  /** 把瓶子裡的東西灑出去（聖水、土壤）：從瓶口 from（世界座標）往前拋 */
  pour(type, from) {
    const kind = POUR[type]
    if (!kind) return
    const cam = this.camera
    cam.updateMatrixWorld()
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion)
    // 跟丟瓶子一樣的力道：抬高一點角度，讓拋物線剛好經過準心（畫面正中間）那條線上 pass 公尺遠的點（前面有牆、地板就是碰到的那一點），每一滴方向、力道散開一點
    const reach = this.rayDistance ? this.rayDistance(cam.position, forward, SPLASH.pass) : SPLASH.pass
    const aim = cam.position.clone().addScaledVector(forward, Math.max(1, reach - 0.05))
    const d = aim.sub(from)
    const h = Math.hypot(d.x, d.z)
    const v = SPLASH.speed
    const g = SPLASH.gravity
    const disc = v ** 4 - g * (g * h * h + 2 * d.y * v * v)
    const angle = disc >= 0 ? Math.atan((v * v - Math.sqrt(disc)) / (g * h)) : Math.PI / 4 // 低的那條拋物線；太遠丟不到就用 45°
    const toward = new THREE.Vector3((d.x / h) * Math.cos(angle), Math.sin(angle), (d.z / h) * Math.cos(angle))
    const side = new THREE.Vector3(-toward.z, 0, toward.x).normalize()
    const up = new THREE.Vector3().crossVectors(side, toward)
    const drops = Array.from({ length: kind.count }, () => {
      const spread = () => (Math.random() + Math.random() - 1) * SPLASH.spread * (kind.spread ?? 1) // 中間多、旁邊少
      const vel = toward.clone().addScaledVector(side, spread() * 0.22).addScaledVector(up, spread() * 0.12).normalize()
      vel.multiplyScalar(SPLASH.speed * (0.8 + Math.random() * 0.4))
      const flat = new THREE.Vector3(vel.x, 0, vel.z).normalize()
      const wall = this.rayDistance ? this.rayDistance(from, flat, 12) - 0.08 : Infinity // 這一滴往前多遠會碰到牆
      return { at: from.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.06)), vel, delay: Math.random() * 0.3, time: kind.time, landed: -1, start: from.clone(), wall }
    })
    if (kind.isSoil) {
      const soil = new SoilSpill(this.soilMaterial, drops, this.rayDistance)
      this.group.add(soil.points)
      this.splashes.push(soil)
      return
    }
    const material = this.dropMaterial.clone()
    material.color.set(kind.color)
    material.size = kind.size
    const points = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(drops.length * 3), 3)), material)
    points.frustumCulled = false
    this.group.add(points)
    this.splashes.push({ points, drops, time: 0, kind })
  }

  /** 被打到：扣生命（傷害 × scale），歸零就融化；活的會開始追玩家 */
  _hurt(slime, attack, scale = 1, by = null) {
    slime.health = Math.max(0, slime.health - damageOf(attack, STATS.defense) * scale)
    slime.hurtTime = HURT_TIME
    if (!slime.health) return this._cleanse(slime)
    if (slime.state !== 'live') return
    if (slime.isChasing && slime.focus > 0 && slime.prey !== by) return // 正在專心追另一個人
    this._chase(slime, by)
  }

  /** 開始追（或改追）這個人：先專心追他 SIGHT.focus 秒，這段時間知道他在哪裡、不會換人 */
  _chase(slime, prey) {
    Object.assign(slime, { isChasing: true, prey, focus: SIGHT.focus, notice: 0, lost: 0, trace: null, isThere: false, path: null }) // path：馬上轉過去
  }

  /** 追的時候現在知道玩家在哪裡嗎：剛開始追的那幾秒、看得到、聽得到 */
  _isSensing(slime) {
    return slime.focus > 0 || slime.sight === 'seen'
  }

  /** 被打到的那一下：壓扁再彈回來 */
  _flinch(slime, delta) {
    if (!(slime.hurtTime > 0)) return
    slime.hurtTime -= delta
    const t = Math.sin(Math.max(0, slime.hurtTime / HURT_TIME) * Math.PI) * (slime.state === 'stone' ? 0.05 : 0.25)
    slime.mesh.scale.multiply(this._squash.set(1 + t, 1 - t, 1 + t))
  }

  /** 頭上的記號：追玩家 = !，察覺到東西 = ?，其他沒有；換記號時彈出來；外圈 = 讀條 */
  _updateMark(slime, delta) {
    const { mark, mesh } = slime
    const text = slime.state !== 'live' ? '' : slime.isChasing ? '!' : slime.lure || slime.notice > 0 ? '?' : ''
    if (text !== slime.markText) Object.assign(slime, { markText: text, markTime: 0 })
    mark.visible = !!text
    if (!text) return
    const { material } = mark
    material.map = this.markTextures[text]
    const { ring } = material.userData
    ring.color.value.set(MARK.colors[text])
    ring.fill.value = slime.isChasing ? 1 - (slime.lost ?? 0) / SIGHT.forget : slime.notice > 0 ? slime.notice / SIGHT.notice : -1 // -1 = 沒有外圈
    slime.markTime += delta
    const t = Math.min(1, slime.markTime / MARK.pop)
    const size = MARK.size * (1 - (1 - t) ** 3 + Math.sin(t * Math.PI) * 0.35) // 彈大一點再縮回來
    const { x, y, z } = mesh.scale // 記號不跟著身體壓扁、變大
    mark.scale.set(size / ((x + z) / 2), size / y, 1)
    mark.position.y = SIZE.h + (MARK.gap + MARK.size / 2) / y
  }

  /** 落地時碰到玩家、正在追（還沒發現玩家的不會，可以從背後偷襲）、離上次攻擊跳滿 STATS.hops 下：攻擊（玩家受傷後短暫無敵：player/vitals.js） */
  _bite(slime) {
    const prey = this._preyOf(slime)
    if (!prey || prey.isIgnored || !slime.isChasing || slime.hops < STATS.hops) return
    const { position: p } = prey.body
    if (Math.hypot(p.x - slime.x, p.z - slime.z) > this._touchAt(slime) + 0.1) return
    if (p.y > slime.mesh.position.y + SIZE.h * slime.size || p.y + 1 < slime.mesh.position.y) return // 跳過去、站在高的地方：碰不到
    slime.hops = 0
    this.onBite?.({ attack: statOf(slime, 'attack'), knock: STATS.knock, x: p.x - slime.x, z: p.z - slime.z }, prey.id)
  }

  /** 被打到往後退，越來越慢；撞到牆就停在牆邊 */
  _knockBack(slime, delta) {
    const { knock } = slime
    if (!knock) return
    this._shove(slime, knock.x, knock.z, knock.speed * delta)
    knock.speed *= Math.exp(-KNOCK_DECAY * delta)
    if (knock.speed < 0.3) slime.knock = null
  }

  /** 中心離玩家多遠就停下來 */
  _touchAt(slime) {
    return this.player.radius + SIZE.r * slime.size + TOUCH
  }

  /** 被玩家推：回傳真的移動了多遠（後面有牆就推不動）；多人 = 請房主推，這裡先讓人走過去一點（疊進去太多 = 推不動） */
  _shove(slime, nx, nz, distance) {
    if (distance <= 0) return 0
    if (this.isPuppet) {
      const { position: p, radius } = this.player
      if (Math.hypot(p.x - slime.x, p.z - slime.z) < (radius + SIZE.r * slime.size) * 0.7) return 0
      const shove = (slime.shove ??= { x: 0, z: 0, at: 0 })
      shove.x += nx * distance
      shove.z += nz * distance
      return distance
    }
    const [x0, z0] = [slime.x, slime.z]
    slime.x += nx * distance
    slime.z += nz * distance
    this._collide(slime, true)
    slime.mesh.position.x = slime.x
    slime.mesh.position.z = slime.z
    return THREE.MathUtils.clamp((slime.x - x0) * nx + (slime.z - z0) * nz, 0, distance)
  }

  /** 被土壤撒到：變成石頭，留在原地 */
  _harden(slime) {
    if (this.isPuppet) return this._ask(slime, 'harden')
    slime.body.material = this.materials.stone
    Object.assign(slime, { isChasing: false, lure: null, path: null })
    this._settle(slime)
    this.sounds?.knockOn('stone', 0.76)
  }

  /** 石頭放在 (slime.x, slime.z) 的地上：碰撞、搬運 */
  _settle(slime) {
    const { mesh, x, z, size } = slime
    slime.state = 'stone'
    slime.ground = this._groundAt(slime, Infinity)
    mesh.position.set(x, slime.ground, z)
    mesh.rotation.y = slime.yaw
    slime.collider = { type: 'circle', x, z, r: SIZE.r * size, top: slime.ground + SIZE.h * size }
    slime.target.range = STONE.reach
    slime.target.carry = {
      start: () => {
        Object.assign(slime, { state: 'carried', carrier: null, lockAt: performance.now() })
        if (this.isPuppet) this.onAsk?.({ do: 'carry', id: slime.id })
      },
      place: isForced => this._place(slime, isForced),
    }
  }

  /** 搬著的放到玩家前面；前面放不下就往左右找；isForced = 都不行也放在現在的位置 */
  _place(slime, isForced) {
    const { position: p, yaw, radius } = this.player
    const r = SIZE.r * slime.size
    const far = radius + r + STONE.gap
    const spot = [0, 0.4, -0.4, 0.8, -0.8].map(turn => ({ x: p.x - Math.sin(yaw + turn) * far, z: p.z - Math.cos(yaw + turn) * far })).find(({ x, z }) => this._isFree(x, z, r, slime) && (!this.canSee || this.canSee(p, new THREE.Vector3(x, p.y, z))))
    if (!spot && !isForced) return false
    Object.assign(slime, spot, { lockAt: performance.now() })
    this._settle(slime)
    if (this.isPuppet) this.onAsk?.({ do: 'place', id: slime.id, x: round(slime.x), z: round(slime.z), yaw: round(slime.yaw) })
    this.sounds?.knockOn('stone', 0.8)
    return true
  }

  /** 搬著走：在那個人胸口前面，跟他面向同一邊；人不見了（斷線）= 放在原地 */
  _follow(slime) {
    const person = this.people.find(({ id }) => id === (slime.carrier ?? null))
    if (!person) return this.isPuppet || this._settle(slime)
    const { position: p, yaw, eye } = person.body
    slime.yaw = yaw + Math.PI
    slime.x = p.x - Math.sin(yaw) * STONE.front
    slime.z = p.z - Math.cos(yaw) * STONE.front
    slime.mesh.position.set(slime.x, p.y + eye * STONE.up, slime.z)
    slime.mesh.rotation.y = slime.yaw
  }

  /** 被聖水噴到、生命歸零：縮一下，然後慢慢融化沉下去 */
  _cleanse(slime) {
    if (!canHit(slime)) return
    if (this.isPuppet) return this._ask(slime, 'cleanse')
    slime.state = 'splashed'
    slime.time = 0
    this.onCleanse?.()
  }

  // internal

  /** 一開始就有的：中央大廳四個角落、出口房各一隻（不用竄出來，已經在那裡跳） */
  _placeFirst() {
    this.isPlaced = true
    const hall = this._hall()
    const corner = hall.half - 2.2 // 牆裡面、放得下一隻
    const corners = hall.half ? [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sz]) => ({ x: hall.x + sx * corner, z: hall.z + sz * corner })) : []
    ;[...corners, this._exitCell()].forEach(at => {
      const spot = at && this._spotNear(at.x, at.z)
      if (spot) this._spawn(spot.x, spot.z, true)
    })
  }

  /** 離 (x, z) 最近、放得下又走得出去（不是被擺設圍住）的地方；6 m 內都沒有 = null */
  _spotNear(x, z) {
    const steps = Array.from({ length: 25 }, (_, k) => (k - 12) * 0.5)
    const around = steps.flatMap(dx => steps.map(dz => ({ x: x + dx, z: z + dz, d: Math.hypot(dx, dz) }))).sort((a, b) => a.d - b.d)
    const cell = this.dungeon.getCell(x, z)
    const free = around.filter(p => {
      const at = this.dungeon.getCell(p.x, p.z)
      return at && (at === cell || (cell.room && at.room === cell.room)) && this._isFree(p.x, p.z, SIZE.r + 0.1)
    })
    return free.find(p => this._pathLength(p, this.player.position) !== null) ?? free[0] ?? null
  }

  /** 中央大廳：正中央在哪、半邊多長（沒有大廳 = 0） */
  _hall() {
    const { cells, tileSize } = this.dungeon.layout
    const list = cells.filter(c => c.isCenter)
    const middle = key => list.reduce((sum, c) => sum + c[key], 0) / (list.length || 1)
    return { x: middle('x'), z: middle('z'), half: (Math.sqrt(list.length) * tileSize) / 2 }
  }

  /** 出口房、鐵柵欄前面那一塊 */
  _exitCell() {
    const { exit, cells } = this.dungeon.layout
    return DIRS_OF(exit).map(d => cells.find(c => c.i === exit.i + d.di && c.j === exit.j + d.dj)).find(c => c?.room?.kind === 'exit')
  }

  /** 沿著導航網格從 a 走到 b 多遠（公尺）；走不到 = null */
  _pathLength(a, b) {
    const path = this.navigation?.isReady ? this.navigation.findPath(new THREE.Vector3(a.x, 0, a.z), new THREE.Vector3(b.x, 0, b.z)) : null
    return path?.isComplete ? path.points.reduce((sum, p, k) => sum + (k ? p.distanceTo(path.points[k - 1]) : 0), 0) : null
  }

  /** 沿著能走的路離玩家夠遠嗎（直線就夠遠的一定夠遠，不用找路） */
  _isFar(x, z) {
    return this.people.every(({ body: { position: p } }) => {
      if (Math.hypot(x - p.x, z - p.z) >= SPAWN.minDistance) return true
      const length = this._pathLength({ x, z }, p) ?? this.dungeon.soundPath(new THREE.Vector3(x, 0, z), p).distance
      return length >= SPAWN.minDistance
    })
  }

  /** 中央大廳潮濕的地方隨機一點（SPAWN 的說明）；離中心多遠用面積平均 */
  _wetSpot() {
    const hall = this._hall()
    const puddles = this.dungeon.features.filter(f => f.kind === 'drip')
    const a = Math.random() * Math.PI * 2
    if (this.dungeon.layout.hallStyle === 'pool') {
      const d = THREE.MathUtils.randFloat(...WET.pool)
      return { x: hall.x + Math.sin(a) * d, z: hall.z + Math.cos(a) * d }
    }
    if (puddles.length && Math.random() < 0.5) {
      const { position: p } = puddles[Math.floor(Math.random() * puddles.length)]
      const d = Math.random() * WET.puddle
      return { x: p.x + Math.sin(a) * d, z: p.z + Math.cos(a) * d }
    }
    const spread = () => (Math.random() * 2 - 1) * TREE.soil
    let [x, z] = [spread(), spread()]
    while (Math.hypot(x, z) < WET.soil) [x, z] = [spread(), spread()] // 土堆外面那一圈
    return { x: hall.x + x, z: hall.z + z }
  }

  /** 在潮濕的地方隨機找幾個點：放得下、離玩家夠遠 */
  _findSpot() {
    for (let k = 0; k < SPAWN.tries; k++) {
      const { x, z } = this._wetSpot()
      if (this._isFree(x, z, SPAWN.floor / 2, null, true) && this._isFar(x, z)) return { x, z }
    }
    return null
  }

  /** 以 (x, z) 為中心、半邊 half 的正方形放得下（沒有牆、擺設、土丘；也不跟別隻史萊姆重疊，self 自己不算）；isOnHill = 大樹下的土堆邊緣可以（很平） */
  _isFree(x, z, half, self = null, isOnHill = false) {
    if (this.list.some(slime => slime !== self && Math.hypot(slime.x - x, slime.z - z) < half + SIZE.r * 2)) return false
    const clamp = THREE.MathUtils.clamp
    return this.dungeon.getColliders(x, z).every(c => {
      if (isOnHill && c.dome?.r === HILL.r) return true
      if (c.type === 'slope') return !isOnSlope(c, x, z, half)
      if (c.type === 'circle') return Math.hypot(c.x - clamp(c.x, x - half, x + half), c.z - clamp(c.z, z - half, z + half)) > Math.max(c.r, c.dome?.r ?? 0)
      if (c.type === 'rect') return onRect(c, x, z).distance > half * Math.SQRT2
      return c.maxX < x - half || c.minX > x + half || c.maxZ < z - half || c.minZ > z + half
    })
  }

  /** isAwake = 已經在那裡（不用從地板竄出來） */
  _spawn(x, z, isAwake = false) {
    const mesh = createSlime(this.geometries, this.materials)
    mesh.position.set(x, -SIZE.h, z)
    const yaw = Math.random() * Math.PI * 2
    mesh.rotation.y = yaw
    this.group.add(mesh)
    const slime = { id: this.count++, prey: null, carrier: null, beats: 0, mesh, body: mesh.getObjectByName('body'), x, z, state: 'rise', time: 0, yaw, hop: Math.random(), hops: 0, knock: null, path: null, pathTime: 0, size: 1, stomach: [], health: STATS.health }
    slime.target = { name: '史萊姆', position: new THREE.Vector3(x, SIZE.h * 0.5, z), aim: 0.75, cover: 0.8, range: 6, isPassive: true, isCreature: true, anchor: slime.body, getOutline: () => slimeOutline(slime.body) }
    slime.mark = new THREE.Sprite(markMaterial(this.markTextures['?']))
    slime.mark.visible = false
    mesh.add(slime.mark)
    slime.ground = this._groundAt(slime, Infinity)
    if (isAwake) {
      slime.state = 'live'
      mesh.position.y = slime.ground
    }
    this.list.push(slime)
    return slime
  }

  /** 一隻史萊姆：竄出來、跳向玩家；回傳 false = 拿掉 */
  _updateSlime(slime, delta) {
    slime.time += delta
    const { mesh } = slime
    slime.target.position.set(slime.x, mesh.position.y + SIZE.h * 0.5 * slime.size, slime.z)
    if (isStone(slime)) {
      if (slime.state === 'carried') this._follow(slime)
      mesh.scale.set(1, 1, 1)
      this._digest(slime, 0) // 肚子裡的瓶子跟著走，不會再消化
      return true
    }
    if (slime.state === 'splashed') {
      // 被噴到：縮一下嚇到
      const t = Math.min(1, slime.time / 0.25)
      mesh.scale.set(1 + t * 0.08, 1 - t * 0.1, 1 + t * 0.08)
      if (t < 1) return true
      slime.state = 'melt'
      slime.time = 0
      slime.from = mesh.position.y
      this._dropCore(slime)
      return true
    }
    if (slime.state === 'melt') {
      // 被聖水灑到：一開始抖一抖，慢慢攤平、沉進地板
      const t = Math.min(1, slime.time / SPAWN.melt)
      const ease = t * t * (3 - 2 * t)
      const shake = Math.sin(slime.time * 30) * 0.05 * Math.max(0, 1 - t * 3)
      mesh.scale.set(1 + ease * 0.45 + shake, Math.max(0.02, 1 - ease * 0.7), 1 + ease * 0.45 - shake)
      mesh.position.y = slime.from - ease * (SIZE.h * slime.size + 0.05)
      if (t < 1) return true
      if (!this.isPuppet) this._spitAll(slime)
      this._remove(slime)
      return false
    }
    if (slime.state === 'rise') {
      // 從地板慢慢竄出來：一邊左右扭、一邊長高
      const t = Math.min(1, slime.time / SPAWN.rise)
      const ease = t * t * (3 - 2 * t)
      mesh.position.y = slime.ground - SIZE.h * (1 - ease)
      const wiggle = Math.sin(slime.time * 9) * 0.08 * (1 - t)
      mesh.scale.set(1 + wiggle, 1 - wiggle * 0.5, 1 - wiggle)
      if (t >= 1) {
        slime.state = 'live'
        mesh.scale.set(1, 1, 1)
      }
      return true
    }
    this._digest(slime, delta)
    if (slime.state !== 'live') return true // 消化了聖水瓶：開始融化
    if (slime.lure) this._updateLure(slime, delta)
    this._look(slime, delta)
    if (slime.isChasing) slime.lure = null // 去看東西的途中發現玩家：改追玩家
    this._knockBack(slime, delta)
    this._hopToward(slime, delta)
    this._repel(slime, delta)
    this._swallow(slime)
    return true
  }

  /** 看得到玩家嗎：前方 fov 度、range 公尺內、中間沒有牆；累計察覺 notice 秒（線索越多越快）→ 追，走到最後知道他在的地方，還是看不到 forget 秒 → 放棄（SIGHT） */
  _look(slime, delta) {
    const people = this.people.filter(person => !person.isIgnored)
    const isGone = !people.some(({ id }) => id === slime.prey) // 看著的那個人倒地、進了安全房、斷線
    if (isGone) slime.notice = 0
    if (isGone && slime.isChasing) Object.assign(slime, { isChasing: false, wander: null, home: { x: slime.x, z: slime.z } })
    if (!people.length) return
    slime.lookTime = isGone ? 0 : (slime.lookTime ?? 0) - delta
    if (slime.lookTime <= 0) {
      slime.lookTime += SIGHT.every
      // 好幾個人：注意最明顯的那個；正在追 = 前 focus 秒不換人，之後改追有被察覺到的人裡最近的
      const clues = people.map(person => ({ prey: person.id, ...this._clues(slime, person) }))
      const now = clues.find(({ prey }) => prey === slime.prey)
      const best = clues.reduce((a, b) => (b.alert > a.alert ? b : a), now ?? clues[0])
      const far = ({ prey }) => {
        const { x, z } = people.find(({ id }) => id === prey).body.position
        return Math.hypot(x - slime.x, z - slime.z)
      }
      const [nearest = now] = slime.isChasing && !(slime.focus > 0) ? clues.filter(({ alert }) => alert > 0).sort((a, b) => far(a) - far(b)) : []
      const next = slime.isChasing ? nearest : best
      if (next.prey !== slime.prey && slime.isChasing) this._chase(slime, next.prey)
      Object.assign(slime, next)
      if (!slime.isChasing) slime.notice = (slime.notice ?? 0) + next.jump
      slime.burst = null
    }
    if (slime.isChasing) {
      slime.focus = Math.max(0, (slime.focus ?? 0) - delta)
      if (this._isSensing(slime)) slime.lost = 0 // 又看到：重新算
      else if (slime.isThere) slime.lost = (slime.lost ?? 0) + delta // 走到最後知道的地方才開始算
      if (slime.lost < SIGHT.forget) return
      slime.isChasing = false
      slime.notice = 0
      this._rest(slime) // 先看著那邊停一下，再在這裡附近亂逛
      return
    }
    slime.calm = slime.sight === 'still' ? (slime.calm ?? 0) + delta : 0 // 看著玩家連續不動幾秒了
    slime.notice = Math.max(0, (slime.notice ?? 0) + { seen: delta * slime.alert, still: slime.calm > SIGHT.calm ? -delta : 0, none: -delta }[slime.sight])
    if (slime.notice < SIGHT.notice) return
    this._chase(slime, slime.prey)
  }

  /**
   * 現在察覺得到玩家嗎：{ sight, alert }
   * sight = 'seen'（看得到或聽得到）、'none'、'still'（看得到，但是站著不動、離得夠遠）
   * alert = 察覺的速度是幾倍（CLUE），沒察覺到 = 0；jump = 剛響的一聲馬上加幾秒
   */
  _clues(slime, person) {
    const { body } = person
    const p = body.position
    const dist = Math.hypot(p.x - slime.x, p.z - slime.z)
    const isPrey = slime.isChasing && slime.prey === person.id // 正在追他；追別人時，跟沒在追一樣算
    const canHide = !isPrey || this._isLosing(slime)
    const range = (isPrey ? SIGHT.chase : SIGHT.range) * (canHide ? this._clarity(body) : 1)
    const isInSight = dist < range && this._seenPart(slime, dist, body) >= SIGHT.part
    const isStill = this._isStill(body)
    const isSeen = isInSight && !(canHide && dist > SIGHT.still && isStill)
    const { step, knock } = this._hears(slime, dist, person)
    const move = !(isSeen && !isStill) && step // 看到在移動：移動的聲音不另外算
    const isBurst = slime.burst?.noise === person.noise
    const jump = isBurst ? ((slime.burst.kind === 'run' ? knock : move && CLUE.walk) * SENSE.hold) / 2 : 0
    const clues = [
      isSeen && (isStill ? CLUE.seen : CLUE.moving) + CLUE.closer * Math.max(0, CLUE.near - dist),
      move,
      knock,
    ].filter(Boolean)
    const alert = clues.length ? Math.max(...clues) + CLUE.stack * (clues.length - 1) : 0
    return { alert, jump, sight: alert ? 'seen' : isInSight ? 'still' : 'none' }
  }

  /** 追的時候快要跟丟了（! 的外圈剩不到一半）：躲在暗處、站著不動才有用，也不再知道玩家走到哪裡 */
  _isLosing(slime) {
    return (slime.lost ?? 0) >= SIGHT.forget * (1 - SIGHT.weak)
  }

  /** 玩家夠不夠亮：0（全黑，看不到）~ 1 */
  _clarity({ position: { x, y, z } }) {
    if (!this.getLight) return 1
    return Math.min(1, this.getLight(new THREE.Vector3(x, y + 1.2, z)) / SIGHT.dark)
  }

  /** 玩家站著（蹲著）不動；轉頭沒關係 */
  _isStill({ velocity: v, isAirborne }) {
    return !isAirborne && Math.hypot(v.x, v.z) < 0.2
  }

  /** 玩家的身體看得到多少（0 ~ 1）：從眼睛往身體的每一點（BODY）看，要在視野裡、中間沒有東西擋住 */
  _seenPart(slime, dist, { position: p, eye }) {
    const from = new THREE.Vector3(slime.x, (slime.ground ?? 0) + SIZE.h * 0.58 * slime.size, slime.z)
    const { degToRad } = THREE.MathUtils
    const [sx, sz] = dist > 1e-3 ? [(p.z - slime.z) / dist, -(p.x - slime.x) / dist] : [1, 0] // 從史萊姆看過去的左右
    const points = BODY.side.flatMap(side => BODY.up.map(up => new THREE.Vector3(p.x + sx * side, p.y + (eye + BODY.head) * up, p.z + sz * side)))
    const isInView = to => {
      const [x, z] = [to.x - from.x, to.z - from.z]
      const yaw = Math.atan2(x, z) - slime.yaw
      return Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw))) < degToRad(SIGHT.fov / 2) && Math.abs(Math.atan2(to.y - from.y, Math.hypot(x, z))) < degToRad(SIGHT.tall / 2)
    }
    const inView = points.filter(isInView)
    if (inView.length < points.length * SIGHT.part) return 0 // 不用再看有沒有被擋住
    return inView.filter(to => !this.isClear || this.isClear(from, to)).length / points.length
  }

  /** 被聲音吸引：跟著那個東西（還在滾就追過去），踩到或過不去就停下來 LURE.wait 秒，然後恢復平常的樣子（看得到玩家就追） */
  _updateLure(slime, delta) {
    const { lure } = slime
    if (lure.isThere) {
      lure.wait += delta
      if (lure.wait < LURE.wait) return
      slime.lure = null
      slime.wander = null
      slime.path = null
      slime.lookTime = 0
      slime.lost = 0
      slime.home = { x: slime.x, z: slime.z }
      return
    }
    if (lure.item.body || lure.item.isLoose) Object.assign(lure, { x: lure.item.object.position.x, z: lure.item.object.position.z }) // 被撿走、吞進去：留在最後的位置
    const dist = Math.hypot(lure.x - slime.x, lure.z - slime.z)
    if (dist > LURE.face || lure.yaw == null) lure.yaw = Math.atan2(lure.x - slime.x, lure.z - slime.z) // 走過去的方向：踩到之後就一直面向這邊，不再轉
    lure.stuck = dist < lure.best - 0.1 ? 0 : lure.stuck + delta
    lure.best = Math.min(lure.best, lure.stuck ? lure.best : dist)
    lure.isThere = dist < LURE.near || lure.stuck > (dist < 2 ? LURE.stuck : LURE.stuck * 3) // 還遠：可能正在繞路，多等一下
  }

  /** 感應到腳步：走路 6 m、跑步 12 m 內（沿著能走的路，隔著牆要繞過去）；蹲著走、站著不動感應不到；跳起來落地、敲到東西也聽得到（makeNoise）；回傳 { step = 移動的聲音、knock = 敲到東西 } 各讓察覺快幾倍（CLUE），0 = 沒聽到 */
  _hears(slime, dist, { body: player, noise }) {
    const { dungeon } = this
    const v = player.velocity
    const speed = Math.hypot(v.x, v.z)
    const step = player.isCrouch || speed < 0.5 ? 0 : speed > (player.walkSpeed + player.runSpeed) / 2 ? SENSE.run : SENSE.walk // 跟腳步聲一樣分走路、跑步（沒體力跑不動 = 走路）
    const move = Math.max(step, noise.walk > 0 ? SENSE.walk : 0) // 落地 = 走路
    const knock = noise.run > 0 ? SENSE.run : 0
    if (dist >= Math.max(move, knock)) return { step: 0, knock: 0 }
    const cell = dungeon.getCell(player.position.x, player.position.z)
    if (!cell) return { step: 0, knock: 0 }
    const { distance } = dungeon.soundPath(new THREE.Vector3(slime.x, 0, slime.z), player.position, cell)
    return { step: distance >= move ? 0 : move === SENSE.run ? CLUE.run : CLUE.walk, knock: distance < knock ? CLUE.knock : 0 }
  }

  /** 經過地上的瓶子、史萊姆核心、華麗書本：吞進身體裡（看得到在裡面） */
  _swallow(slime) {
    if (!this.items || (slime.stomach?.length ?? 0) >= 3) return
    this.items.foodNear(slime.x, slime.z, SIZE.r * slime.size + 0.05, SIZE.h * slime.size + 0.3).forEach(item => {
      if ((slime.stomach ??= []).length >= 3) return
      this.items.swallow(item)
      const k = slime.stomach.length
      const local = new THREE.Vector3(Math.sin(k * 2.4) * 0.14, 0.12 + k * 0.05, Math.cos(k * 2.4) * 0.14) // 在身體裡的位置（史萊姆自己的座標）
      const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5 + Math.random() * 0.6, Math.random() * Math.PI * 2, 0, 'YXZ'))
      slime.stomach.push({ item, time: 0, local, turn })
      item.eater = slime.id
      this.sounds?.squish(Math.max(0, 1 - (slime.heard ?? Infinity) / HEAR) ** 2)
    })
  }

  /** 肚子裡的東西：DIGEST 秒後消化掉（最後 2 秒慢慢縮小）；消化的是聖水瓶 → 跟灑到聖水一樣融化 */
  _digest(slime, delta) {
    if (!slime.stomach?.length) return
    slime.mesh.updateMatrixWorld()
    slime.stomach = slime.stomach.filter(entry => {
      if (!entry.item.isSwallowed) return false // 被玩家拿回去了
      entry.time += delta
      const left = DIGEST - entry.time
      if (left > 0) {
        // 跟著身體走（位置、轉向；東西本身不會跟著史萊姆變大）
        const { object } = entry.item
        object.position.copy(entry.local).applyMatrix4(slime.mesh.matrixWorld)
        object.quaternion.copy(slime.mesh.quaternion).multiply(entry.turn)
        object.scale.setScalar(0.85 * Math.min(1, 0.15 + (left / 2) * 0.85)) // 最後 2 秒慢慢縮小
        return true
      }
      if (this.isPuppet) return true // 等房主通知
      const isHoly = entry.item.type === 'holyWater'
      this.items.destroy(entry.item)
      if (isHoly) this._cleanse(slime) // 消化聖水瓶：自己也融化
      else this._grow(slime, ITEM_TYPES[entry.item.type].food)
      return false
    })
  }

  /** 消化掉一個：變大 amount 倍（瓶子、書 0.1，史萊姆核心 0.2；1 → 1.1 → 1.3 …，沒有上限；太大可能過不了門）；生命、攻擊跟著變高（GROWTH），多出來的生命直接加上去（受的傷還在） */
  _grow(slime, amount) {
    const before = maxHealth(slime)
    slime.size = Math.round((slime.size + amount) * 100) / 100
    slime.health += maxHealth(slime) - before
  }

  /** 死掉（融化）：肚子裡還沒消化完的東西掉出來 */
  _spitAll(slime) {
    slime.stomach?.forEach(({ item }) => item.isSwallowed && this.items.spitOut(item, item.object.position.clone()))
    slime.stomach = []
  }

  /** 開始融化：模型裡的核換成掉在原地的物件（身體在它周圍慢慢攤平），撿得起來 */
  _dropCore(slime) {
    const core = slime.mesh.getObjectByName('core')
    core.visible = false
    if (!this.items || this.isPuppet) return
    const { bottom } = ITEM_TYPES.slimeCore
    const at = core.getWorldPosition(new THREE.Vector3())
    at.y = Math.max(at.y - bottom, (slime.ground ?? 0) + 0.02) // 還沒整隻竄出來的：從地板上開始
    this.items.add('slimeCore', at, slime.yaw)
  }

  _updateSoil(soil, delta) {
    const isLeft = soil.update(delta)
    this.list.filter(slime => slime.state === 'live' || slime.state === 'rise').forEach(slime => {
      const top = slime.mesh.position.y + SIZE.h * slime.size + STONE.hit
      if (soil.flying.some(at => at.y < top && Math.hypot(at.x - slime.x, at.z - slime.z) < SIZE.r * slime.size + STONE.hit)) this._harden(slime)
    })
    if (isLeft) return true
    this.group.remove(soil.points)
    soil.dispose()
    return false
  }

  /** 灑出去的水滴：拋物線往前飛，掉到地上停住；全部落地後淡掉。聖水碰到史萊姆附近就有效 */
  _updateSplash(splash, delta) {
    splash.time += delta
    const pos = splash.points.geometry.attributes.position
    const targets = splash.kind.isHoly ? this.list.filter(canHit) : []
    let flying = 0
    splash.drops.forEach((d, k) => {
      if (splash.time >= d.delay && d.landed < 0) {
        d.vel.y -= SPLASH.gravity * delta
        d.at.addScaledVector(d.vel, delta)
        if (Math.hypot(d.at.x - d.start.x, d.at.z - d.start.z) > d.wall) {
          // 碰到牆：停在牆面上，順著牆往下流
          d.at.x -= d.vel.x * delta
          d.at.z -= d.vel.z * delta
          d.vel.set(0, Math.min(0, d.vel.y) * 0.3, 0)
          d.wall = Infinity
        }
        if (d.at.y <= 0.02) {
          d.at.y = 0.02
          d.landed = splash.time
        }
        targets.forEach(slime => {
          const top = slime.mesh.position.y + SIZE.h * slime.size + SPLASH.hit
          if (d.at.y < top && Math.hypot(d.at.x - slime.x, d.at.z - slime.z) < SIZE.r * slime.size + SPLASH.hit) this._cleanse(slime)
        })
      }
      if (d.landed < 0) flying++
      pos.setXYZ(k, d.at.x, splash.time < d.delay ? -10 : d.at.y, d.at.z) // 還沒灑出來的藏在地板下，不會在瓶口堆成一團
    })
    pos.needsUpdate = true
    if (flying) return true
    splash.fadeTime = (splash.fadeTime ?? 0) + delta
    splash.points.material.opacity = 0.9 * Math.max(0, 1 - splash.fadeTime / SPLASH.fade)
    if (splash.fadeTime < SPLASH.fade) return true
    this.group.remove(splash.points)
    splash.points.geometry.dispose()
    splash.points.material.dispose()
    return false
  }

  /** 跳向玩家：沿著能走的路（下一個洞口），速度 = 蹲走；壓扁 → 彈起來的時候才前進 */
  _hopToward(slime, delta) {
    const { player, dungeon } = this
    const prey = this._preyOf(slime)?.body ?? player // 追的那個人
    const { lure } = slime
    const isNoticing = !slime.isChasing && !lure && slime.notice > 0 // 察覺到玩家、還沒開始追（降回 0 之前都算）：停下來不動
    if (!slime.isChasing && !lure && !isNoticing) {
      // 沒在追：往前走一段，到了停一下再走
      slime.waitTime = (slime.waitTime ?? 0) - delta
      const isThere = slime.wander && Math.hypot(slime.wander.x - slime.x, slime.wander.z - slime.z) < 0.3
      if (!slime.wander || (slime.isWaiting && slime.waitTime <= 0)) {
        const spot = this._wanderSpot(slime)
        if (spot) {
          slime.wander = spot
          slime.isWaiting = false
          slime.path = null
          slime.waitTime = 3 + (spot.length / (player.walkSpeed * player.crouchSpeedScale)) * 1.5 // 走太久還沒到（被擋住）：先停下來，再換地方
        } else this._rest(slime) // 沒有地方可以走：再停一下
      } else if (!slime.isWaiting && (isThere || slime.waitTime <= 0)) this._rest(slime, slime.wander.isFar)
    }
    const isSensing = slime.isChasing && this._isSensing(slime)
    if (isSensing || (slime.isChasing && !slime.trace)) Object.assign(slime, { trace: { x: prey.position.x, z: prey.position.z, best: Infinity, stuck: 0 }, isThere: false }) // 看不到了：走到最後知道的地方
    const target = lure ?? (slime.isChasing ? slime.trace : slime.wander ?? slime)
    slime.pathTime -= delta
    if (slime.pathTime <= 0 || !slime.path) {
      slime.pathTime = 0.3
      const cell = dungeon.getCell(target.x, target.z)
      const from = new THREE.Vector3(slime.x, 0, slime.z)
      const goal = new THREE.Vector3(target.x, 0, target.z)
      const { points, distance } = cell ? dungeon.soundPath(from, goal, cell) : { points: null, distance: Infinity }
      slime.path = this._navPoint(slime, goal) ?? this._nextPoint(slime, points) ?? goal
      if (slime.isChasing && prey === player) slime.heard = distance // 沿著路離玩家多遠（跳的聲音大小）
    }
    const dx = slime.path.x - slime.x
    const dz = slime.path.z - slime.z
    const dist = Math.hypot(dx, dz)
    const toTarget = Math.hypot(target.x - slime.x, target.z - slime.z)
    const isMoving = (lure ? !lure.isThere : slime.isChasing ? toTarget > (isSensing ? this._touchAt(slime) : 0.3) : !slime.isWaiting && !isNoticing && toTarget > 0.25) && dist > 0.05 && !slime.knock
    if (this._bounce(slime, slime.hop + delta / HOP, delta, !(isSensing && prey === player))) {
      slime.hops++
      this._bite(slime)
    }
    if (slime.isChasing && !isSensing && !slime.isThere) {
      const { trace } = slime
      trace.stuck = toTarget < trace.best - 0.1 ? 0 : trace.stuck + delta
      trace.best = Math.min(trace.best, toTarget)
      slime.isThere = toTarget <= 0.3 || trace.stuck > (toTarget < 2 ? LURE.stuck : LURE.stuck * 3) // 走不到（在高的地方、被擋住）= 當作到了
    }
    const air = Math.max(0, Math.sin(slime.hop * Math.PI * 2))
    const { mesh } = slime
    if (!isMoving) {
      if (lure) this._turnTo(slime, lure.yaw, delta) // 面向東西那邊
      if (isSensing) this._turnTo(slime, Math.atan2(prey.position.x - slime.x, prey.position.z - slime.z), delta) // 停在玩家面前：面向玩家
      return
    }
    if (!slime.isChasing && !lure && !slime.wander.isFacing) {
      // 閒晃：要往旁邊、後面走，先在原地慢慢轉過去再走
      const yaw = Math.atan2(dx, dz)
      this._turnTo(slime, yaw, delta, 3, WANDER.spin)
      slime.wander.isFacing = Math.cos(yaw - slime.yaw) > 0.8
      return
    }
    const speed = player.walkSpeed * player.crouchSpeedScale * (0.4 + air * 1.6) // 平均 = 蹲走的速度，跳在空中時走得比較快
    const step = Math.min(dist, speed * delta)
    const yaw = this._steer(slime, Math.atan2(dx, dz), step)
    if (slime.isChasing) this._turnTo(slime, yaw, delta)
    else if (lure) this._turnTo(slime, toTarget < LURE.look ? lure.yaw : yaw, delta)
    else this._turnTo(slime, yaw, delta, 3, WANDER.spin)
    mesh.position.x = slime.x
    mesh.position.z = slime.z
  }

  /** 跳到一下的哪裡（hop：0 ~ 1，超過 1 = 下一下）：高度、壓扁、落地的「啵」（isFar = 沿著路的距離要自己算）；回傳剛剛是不是落地了（停著也一直在彈） */
  _bounce(slime, hop, delta, isFar) {
    const { dungeon, player } = this
    const before = slime.hop
    slime.beats += Math.floor(hop)
    const h = (slime.hop = hop - Math.floor(hop))
    const isLanded = before < 0.5 && h >= 0.5
    if (isLanded) {
      if (isFar && (slime.hearTime = (slime.hearTime ?? 0) - HOP) <= 0) {
        slime.hearTime = 1.5 // 不用每次算
        const cell = dungeon.getCell(player.position.x, player.position.z)
        slime.heard = cell ? dungeon.soundPath(new THREE.Vector3(slime.x, 0, slime.z), player.position, cell).distance : Infinity
      }
      this.sounds?.squish(Math.max(0, 1 - (slime.heard ?? Infinity) / HEAR) ** 2)
    }
    const air = Math.max(0, Math.sin(h * Math.PI * 2)) // 0 ~ 1：彈起來
    const squash = Math.max(0, -Math.sin(h * Math.PI * 2)) // 壓扁
    slime.ground = this._groundAt(slime, delta)
    slime.mesh.position.y = slime.ground + air * 0.22
    slime.mesh.scale.set(1 + squash * 0.18, 1 - squash * 0.22 + air * 0.08, 1 + squash * 0.18)
    return isLanded
  }

  /** 停在這裡、面向現在的方向 WANDER.wait 秒；isHome = 之後在這裡附近逛 */
  _rest(slime, isHome = true) {
    slime.isWaiting = true
    slime.waitTime = THREE.MathUtils.randFloat(...WANDER.wait)
    slime.wander = { x: slime.x, z: slime.z }
    if (isHome) slime.home = { x: slime.x, z: slime.z }
  }

  /** 閒晃的下一個地方：{ x, z, length = 沿著路多遠, isFar }；要走得到、差不多直直走過去，不上出口的樓梯；先找前面的，都不行才找別的方向；找不到 = null */
  _wanderSpot(slime) {
    const isFar = !!this.canRoam && Math.random() < WANDER.roam
    const { range, leg } = this.canRoam ? WANDER : WANDER.near
    const home = (slime.home ??= { x: slime.x, z: slime.z })
    for (let k = 0; k < 20; k++) {
      const a = slime.yaw + (Math.random() * 2 - 1) * (k < 12 ? WANDER.turn : Math.PI)
      const d = THREE.MathUtils.randFloat(...(isFar ? WANDER.far : leg))
      const spot = { x: slime.x + Math.sin(a) * d, z: slime.z + Math.cos(a) * d, isFar }
      const cell = this.dungeon.getCell(spot.x, spot.z)
      if (!cell || cell.isVoid || cell.isExit || cell.isStairsPart || cell.isCamp || (!isFar && Math.hypot(spot.x - home.x, spot.z - home.z) > range) || !this._isFree(spot.x, spot.z, SIZE.r * slime.size, slime)) continue
      spot.length = this.navigation?.isReady ? this._pathLength(slime, spot) : d
      if (spot.length !== null && spot.length < d * (isFar ? 2 : 1.4)) return spot
    }
    return null
  }

  /** 腳下的高度：斜坡（樓梯）、土丘頂上；平順地跟過去 */
  _groundAt(slime, delta) {
    const ground = this.dungeon.getColliders(slime.x, slime.z).reduce((top, c) => {
      if (c.type === 'slope') {
        const on = onSlope(c, slime.x, slime.z)
        return on.distance === 0 ? Math.max(top, on.y) : top
      }
      const { dome } = c
      if (!dome) return top
      const t = 1 - ((slime.x - c.x) ** 2 + (slime.z - c.z) ** 2) / dome.r ** 2
      return t > 0 ? Math.max(top, dome.y + dome.h * Math.sqrt(t)) : top
    }, 0)
    const now = slime.ground ?? ground
    return now + (ground - now) * (1 - Math.exp(-10 * delta))
  }

  _turnTo(slime, yaw, delta, speed = 6, max = Infinity) {
    const turn = Math.atan2(Math.sin(yaw - slime.yaw), Math.cos(yaw - slime.yaw)) * Math.min(1, delta * speed)
    slime.yaw += THREE.MathUtils.clamp(turn, -max * delta, max * delta) // max = 每秒最多轉多少（弧度）
    slime.mesh.rotation.y = slime.yaw
  }

  /** 導航網格的路徑上，下一個要走到的轉折點（跳過已經到了的）；沒有導航網格、找不到路 = null */
  _navPoint(slime, goal) {
    const nav = this.navigation?.isReady ? this.navigation.findPath(new THREE.Vector3(slime.x, 0, slime.z), goal) : null
    if (!nav) return null
    const next = nav.points.slice(1).find(p => Math.hypot(p.x - slime.x, p.z - slime.z) > 0.3)
    return next ? new THREE.Vector3(next.x, 0, next.z) : goal
  }

  /**
   * 沒有導航網格時：下一個要走到的點：沿路的轉彎點（dungeon.soundPath 的 points）裡，直線走得過去的最遠那一點（大房間裡直接走過去，不會繞到交界的正中間）
   * 連第一個洞口都走不過去（斜斜地貼著牆）：先走到洞口正前方；已經到了轉彎點：直接往下一點
   */
  _nextPoint(slime, points) {
    if (!points?.length) return null
    const { dungeon } = this
    const at = new THREE.Vector3(slime.x, 0, slime.z)
    const walk = { r: SIZE.r * slime.size * 0.8 }
    let k = dungeon.farthestOpen(at, points, 0, walk)
    if (k === 0 && points.length > 1 && !dungeon.isLineOpen(at, points[0], walk)) return this._throughDoor(slime, points[0])
    while (k < points.length - 1 && Math.hypot(points[k].x - slime.x, points[k].z - slime.z) < 0.6) k++
    return points[k]
  }

  /**
   * 要穿過洞口到隔壁圖塊（直線走不過去的時候）：toward = 洞口的中心（在交界上）
   * 還離洞口遠：先走到洞口正前方 1.2 m；到了之後：穿過洞口，走到隔壁圖塊裡 1.5 m（不會卡在洞口中間停住）
   */
  _throughDoor(slime, toward) {
    if (!toward) return null
    const cell = this.dungeon.getCell(slime.x, slime.z)
    if (!cell) return toward
    const half = this.dungeon.layout.tileSize / 2
    const d = DIRS_OF(cell).find(d => (d.x ? Math.abs(cell.x + d.x * half - toward.x) : Math.abs(cell.z + d.z * half - toward.z)) < 0.1 && Math.abs(d.x ? toward.z - cell.z : toward.x - cell.x) < half)
    if (!d) return toward
    const offset = (d.x ? -d.x : d.z) * (cell.openings?.[d.key]?.door ?? 0) // 洞口中心偏多少（東西牆 = z、南北牆 = x）
    const door = new THREE.Vector3(d.x ? toward.x : cell.x + offset, 0, d.x ? cell.z + offset : toward.z)
    const inside = door.clone().addScaledVector(DIR_VEC.set(d.x, 0, d.z), -1.2) // 洞口正前方（自己這一塊）
    const across = Math.abs((slime.x - door.x) * d.x + (slime.z - door.z) * d.z) // 離洞口那面牆多遠
    const side = Math.abs(d.x ? slime.z - door.z : slime.x - door.x) // 跟洞口中心橫著差多少
    if (across > 1.4 || side > 0.9) return inside
    return door.addScaledVector(DIR_VEC.set(d.x, 0, d.z), 1.5) // 穿過去
  }

  /**
   * 往 yaw 的方向走 step 公尺；被擺設、牆角擋住就往旁邊斜著繞（像摸著牆走）：
   * turn = 現在偏了多少，每次先試著往原本的方向轉回來一格，不行就維持、再偏多一點；一邊都不行才換另一邊
   * 回傳實際走的方向
   */
  _steer(slime, yaw, step) {
    const [x0, z0] = [slime.x, slime.z]
    if (step < 1e-4) return yaw
    slime.side ??= Math.random() < 0.5 ? 1 : -1
    const cur = slime.turn ?? 0
    const s = slime.side
    const at = k => THREE.MathUtils.clamp(cur + k * s * STEER.step, -STEER.most, STEER.most)
    const order = cur === 0 ? [0, 1, 2, 3, 4, 5].map(k => k * s * STEER.step) : [-1, 0, 1, 2, 3, 4, 5].map(at)
    const other = [1, 2, 3, 4, 5].map(k => -k * s * STEER.step) // 這一邊都不行：換另一邊
    let best = null
    for (const turn of [...new Set(order), ...other]) {
      const a = yaw + turn
      slime.x = x0 + Math.sin(a) * step
      slime.z = z0 + Math.cos(a) * step
      this._collide(slime)
      const moved = Math.hypot(slime.x - x0, slime.z - z0)
      const along = (slime.x - x0) * Math.sin(a) + (slime.z - z0) * Math.cos(a) // 沿著想走的方向走了多少（被推到旁邊的不算）
      if (along > step * 0.6) {
        best = { x: slime.x, z: slime.z, turn }
        break
      }
      if (!best || moved > best.moved) best = { x: slime.x, z: slime.z, turn: cur, moved }
    }
    slime.x = best.x
    slime.z = best.z
    if (Math.sign(best.turn) && Math.sign(best.turn) !== s) slime.side = -s
    slime.turn = best.turn
    return yaw + best.turn
  }

  /** 推開牆、擺設、別隻史萊姆、玩家（isShoved = 正在被玩家推：不算玩家） */
  _collide(slime, isShoved = false) {
    const r = SIZE.r * slime.size
    const { player } = this
    for (let pass = 0; pass < 3; pass++) {
      this.dungeon.getColliders(slime.x, slime.z).forEach(c => {
        if (c.type === 'slope') {
          // 斜坡（出口的樓梯、倒下的長桌、地板的石板）：從低的那端爬上去；從旁邊、高的那端，比腳下高太多就擋住（跟玩家一樣）
          const on = onSlope(c, slime.x, slime.z)
          if (on.distance === 0 || on.distance >= r || on.y - (slime.ground ?? 0) <= SLOPE_STEP) return
          slime.x = on.x + ((slime.x - on.x) / on.distance) * r
          slime.z = on.z + ((slime.z - on.z) / on.distance) * r
          return
        }
        if (c.type === 'rect') {
          if ((c.top || Infinity) - (slime.ground ?? 0) <= SLOPE_STEP) return
          const on = onRect(c, slime.x, slime.z)
          if (on.distance >= r) return
          slime.x = on.x + on.nx * r
          slime.z = on.z + on.nz * r
          return
        }
        if (c.type === 'circle') {
          // 矮的石頭、土丘（跟玩家一樣：頂端比腳下高不到 SLOPE_STEP）：直接爬上去（_groundAt 跟著變高）
          const rise = (c.dome ? c.dome.y + c.dome.h : c.top || Infinity) - (slime.ground ?? 0)
          if (rise <= SLOPE_STEP) return
          const R = Math.max(c.r, (c.dome?.r ?? 0) * 0.8) + r
          const [dx, dz] = [slime.x - c.x, slime.z - c.z]
          const d = Math.hypot(dx, dz)
          if (d >= R || d < 1e-6) return
          slime.x = c.x + (dx / d) * R
          slime.z = c.z + (dz / d) * R
          return
        }
        const [nx, nz] = [THREE.MathUtils.clamp(slime.x, c.minX, c.maxX), THREE.MathUtils.clamp(slime.z, c.minZ, c.maxZ)]
        const [dx, dz] = [slime.x - nx, slime.z - nz]
        const d = Math.hypot(dx, dz)
        if (d >= r) return
        if (d < 1e-6) return
        slime.x = nx + (dx / d) * r
        slime.z = nz + (dz / d) * r
      })
      this.list.forEach(other => {
        if (other === slime || (other.state !== 'live' && other.state !== 'stone')) return
        const [dx, dz] = [slime.x - other.x, slime.z - other.z]
        const d = Math.hypot(dx, dz)
        if (d >= r * 2 || d < 1e-6) return
        slime.x = other.x + (dx / d) * r * 2
        slime.z = other.z + (dz / d) * r * 2
      })
      if (isShoved || !player) continue
      this.people.forEach(({ body: { position: p } }) => {
        const [dx, dz] = [slime.x - p.x, slime.z - p.z]
        const d = Math.hypot(dx, dz)
        const min = r + player.radius
        if (d >= min || d < 1e-6 || p.y > slime.mesh.position.y + SIZE.h * slime.size) return
        slime.x = p.x + (dx / d) * min
        slime.z = p.z + (dz / d) * min
      })
    }
  }

  /** 正在追（或注意）的那個人；不在了 = undefined */
  _preyOf(slime) {
    return this.people.find(({ id }) => id === slime.prey)
  }

  /** 安全房的藍牆：靠近就慢慢往外推，越近推得越快，永遠過不去 */
  _repel(slime, delta) {
    const { barrier } = this
    if (!barrier) return
    const at = this._squash.set(slime.x, 0, slime.z).applyMatrix4(barrier.inverse)
    const r = SIZE.r * slime.size
    const gap = -at.z - r // 離牆多遠（牆的這一面）
    if (Math.abs(at.x) > barrier.half + r || gap > BARRIER.reach || at.z > 2) return
    const { x, z } = barrier.way
    const push = gap < 0 ? -gap : 0
    this._shove(slime, x, z, push + BARRIER.push * (1 - Math.max(0, gap) / BARRIER.reach) * delta)
    if (gap < BARRIER.reach * 0.5) this.onRepel?.()
  }

  _remove(slime) {
    this.gone?.add(slime.id)
    this.group.remove(slime.mesh)
    slime.body.geometry.dispose()
    slime.mark.material.dispose()
  }

  // 多人

  /** 房主：現在每一隻的樣子（送給大家）：[編號, 狀態, x, z, 面向, 跳了幾下, 大小, 生命, 記號, 外圈, 這個狀態幾秒了, 誰搬著] */
  pack() {
    return this.list.map(slime => {
      const mark = slime.state !== 'live' ? 0 : slime.isChasing ? 2 : slime.lure || slime.notice > 0 ? 1 : 0
      const ring = slime.isChasing ? 1 - (slime.lost ?? 0) / SIGHT.forget : slime.notice > 0 ? slime.notice / SIGHT.notice : -1
      return [slime.id, STATES.indexOf(slime.state), round(slime.x), round(slime.z), round(slime.yaw), round(slime.beats + slime.hop), slime.size, slime.health, mark, round(ring), round(slime.time), slime.carrier ?? 0]
    })
  }

  /** 其他人：收到房主的 pack()；time = 房主送出的時間、me = 自己的編號 */
  receive(list, time, me) {
    if (!this.isPuppet) this.reset()
    this.isPuppet = true
    const ids = new Set(list.map(([id]) => id))
    this.list = this.list.filter(slime => ids.has(slime.id) || this._remove(slime))
    list.forEach(([id, code, x, z, yaw, beat, size, health, mark, ring, age, carrier]) => {
      if (this.gone.has(id)) return // 這裡已經融化完了
      const state = STATES[code]
      let slime = this.list.find(slime => slime.id === id)
      if (!slime) {
        slime = this._spawn(x, z, state !== 'rise')
        Object.assign(slime, { id, yaw, size, health, track: new Track(), time: age })
        this.meals.get(id)?.forEach(item => this.eat(id, item))
        this.meals.delete(id)
      }
      slime.track.push(time, [x, z, yaw, beat])
      if (health < slime.health && !(performance.now() - slime.hitAt < 600)) slime.hurtTime = HURT_TIME // 別人打的；自己打的已經縮過了
      Object.assign(slime, { size, health, isChasing: mark === 2, lost: mark === 2 ? (1 - ring) * SIGHT.forget : 0, notice: mark === 1 && ring > 0 ? ring * SIGHT.notice : 0, lure: mark === 1 && ring < 0 ? {} : null })
      this._become(slime, state, { x, z, yaw, carrier: carrier === me ? null : carrier })
    })
  }

  /** 其他人：換成房主說的狀態 */
  _become(slime, state, { x, z, yaw, carrier }) {
    const isLocked = performance.now() - slime.lockAt < ASK.every * 1000 // 剛剛自己搬起來、放下的：房主那邊還沒跟上
    if (isLocked) return
    if (slime.state === 'carried' && slime.carrier === null && !(state === 'carried' && carrier === null)) this.onLoseCarry?.()
    if (state === 'stone') {
      if (slime.state === 'stone' && slime.x === x && slime.z === z) return
      if (slime.state === 'live' || slime.state === 'rise') this.sounds?.knockOn('stone', 0.76 * Math.max(0, 1 - (slime.heard ?? Infinity) / HEAR))
      slime.body.material = this.materials.stone
      Object.assign(slime, { x, z, yaw, carrier: null })
      return this._settle(slime)
    }
    if (state === 'carried') {
      if (slime.state !== 'stone' && slime.state !== 'carried') {
        slime.body.material = this.materials.stone
        this._settle(slime)
      }
      return void Object.assign(slime, { state, carrier })
    }
    if (STATES.indexOf(state) > STATES.indexOf(slime.state) || isStone(slime)) Object.assign(slime, { state, time: 0, from: slime.mesh.position.y })
    if (slime.state === 'melt') slime.mesh.getObjectByName('core').visible = false
  }

  /** 其他人：每個畫面照收到的播放；回傳 false = 拿掉 */
  _updatePuppet(slime, delta) {
    if (slime.state !== 'live') return this._updateSlime(slime, delta)
    const values = slime.track.sample(this.now ?? Infinity)
    const { mesh } = slime
    if (values) {
      const [x, z, yaw, beat] = values
      Object.assign(slime, { x, z, yaw })
      mesh.position.x = x
      mesh.position.z = z
      mesh.rotation.y = yaw
      this._bounce(slime, Math.max(0, beat - slime.beats), delta, true)
    }
    slime.target.position.set(slime.x, mesh.position.y + SIZE.h * 0.5 * slime.size, slime.z)
    this._digest(slime, delta)
    const { shove } = slime
    if (shove && performance.now() - shove.at > ASK.shove * 1000 && (shove.x || shove.z)) {
      this.onAsk?.({ do: 'shove', id: slime.id, x: round(shove.x), z: round(shove.z) })
      slime.shove = { x: 0, z: 0, at: performance.now() }
    }
    return true
  }

  /** 其他人：房主說這個東西被 id 那一隻吞進去了（item 已經沒有物理） */
  eat(id, item) {
    const slime = this.list.find(slime => slime.id === id)
    if (!slime) return void this.meals.set(id, [...(this.meals.get(id) ?? []), item])
    Object.assign(item, { isSwallowed: true, eater: id })
    const k = slime.stomach.length + 1
    slime.stomach.push({ item, time: 0, local: new THREE.Vector3(Math.sin(k * 2.4) * 0.14, 0.12 + k * 0.05, Math.cos(k * 2.4) * 0.14), turn: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.8, k * 2, 0, 'YXZ')) })
  }

  /** 其他人：請房主做一件事，還沒回應之前不要一直送 */
  _ask(slime, name) {
    if (performance.now() - slime.askAt < ASK.every * 1000) return
    slime.askAt = performance.now()
    this.onAsk?.({ do: name, id: slime.id })
  }

  /** 房主：做別人請的事；by = 誰、noise = 他弄出的聲音、findItem(id) → 物件 */
  answer(message, by, { noise, findItem }) {
    if (message.do === 'noise') return this.makeNoise(message.kind, noise)
    if (message.do === 'hear') {
      const item = findItem(message.item)
      return item && this.hear(item, message.isLoud)
    }
    const slime = this.list.find(slime => slime.id === message.id)
    if (!slime) return
    const { x, y, z } = message
    if (message.do === 'hit' && canHit(slime)) this._land(slime, new THREE.Vector3(x, y, z), message.attack, message.knock, by)
    if (message.do === 'harden' && (slime.state === 'live' || slime.state === 'rise')) this._harden(slime)
    if (message.do === 'cleanse') this._cleanse(slime)
    if (message.do === 'carry' && slime.state === 'stone') Object.assign(slime, { state: 'carried', carrier: by })
    if (message.do === 'place' && slime.state === 'carried' && slime.carrier === by) {
      Object.assign(slime, { x, z, yaw: message.yaw, carrier: null })
      this._settle(slime)
    }
    if (message.do === 'shove' && slime.state === 'live') {
      const d = Math.hypot(x, z)
      if (d > 1e-4) this._shove(slime, x / d, z / d, Math.min(d, 0.5))
    }
  }

  /** 房主離開了：這一台自己接著算 */
  _takeOver() {
    this.isPlaced = true
    this.cooldown = SPAWN.cooldown
    this.count = 1 + Math.max(0, ...this.list.map(slime => slime.id), ...this.gone)
    this.list.forEach(slime => Object.assign(slime, { prey: null, isChasing: false, focus: 0, trace: null, lure: null, notice: 0, wander: null, path: null, home: null, knock: null }))
  }
}

const round = value => Math.round(value * 1000) / 1000

/** 變成石頭的（放在地上、被搬著） */
function isStone({ state }) {
  return state === 'stone' || state === 'carried'
}

/** 打得到、灑得到的 */
function canHit({ state }) {
  return state === 'live' || state === 'rise' || state === 'stone'
}

/** 幾何共用：身體（下面平的水滴形）、裡面的核、眼睛、眼睛的反光、腮紅 */
function createGeometries() {
  const body = new THREE.SphereGeometry(SIZE.r, 40, 28)
  const p = body.attributes.position
  for (let i = 0; i < p.count; i++) {
    let y = p.getY(i)
    const k = y < 0 ? 0.45 : 1 // 下半部比較扁（攤在地上）
    y = y * k * (SIZE.h / (SIZE.r * 1.45))
    const bulge = 1 + (y < 0.05 ? 0.06 : 0) // 底部稍微往外攤
    p.setXYZ(i, p.getX(i) * bulge, y, p.getZ(i) * bulge)
  }
  body.computeBoundingBox()
  body.translate(0, -body.boundingBox.min.y, 0)
  body.computeVertexNormals()
  return {
    body,
    core: new THREE.SphereGeometry(SIZE.core, 20, 14),
    eye: new THREE.SphereGeometry(0.075 * SCALE, 16, 12),
    shine: new THREE.SphereGeometry(0.024 * SCALE, 10, 8),
    blush: new THREE.CircleGeometry(0.06 * SCALE, 16),
  }
}

/** 一隻史萊姆的模型（正面 = +z）；身體的幾何每隻一份（拿掉時一起釋放） */
function createSlime(g, m) {
  const mesh = new THREE.Group()
  const body = new THREE.Mesh(g.body.clone(), m.body)
  body.name = 'body'
  body.renderOrder = 2 // 半透明：在裡面的核、眼睛之後畫
  const core = new THREE.Mesh(g.core, m.core)
  core.name = 'core'
  core.position.set(0, SIZE.h * 0.38, -0.04)
  mesh.add(core, body)
  ;[-1, 1].forEach(side => {
    const eye = new THREE.Mesh(g.eye, m.eye)
    eye.position.set(side * 0.15 * SCALE, SIZE.h * 0.58, SIZE.r * 0.86)
    eye.scale.set(1, 1.25, 0.6)
    const shine = new THREE.Mesh(g.shine, m.shine)
    shine.position.set((side * 0.15 + 0.025) * SCALE, SIZE.h * 0.58 + 0.035 * SCALE, SIZE.r * 0.86 + 0.045 * SCALE)
    const blush = new THREE.Mesh(g.blush, m.blush)
    blush.position.set(side * 0.26 * SCALE, SIZE.h * 0.44, SIZE.r * 0.88)
    blush.rotation.y = side * 0.45
    blush.scale.set(1, 0.6, 1)
    mesh.add(eye, shine, blush)
  })
  return mesh
}

/** 頭上記號的貼圖：粗體字 + 深色的邊；旁邊留空給外圈 */
function markTexture(text, color) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')
  Object.assign(ctx, { font: '900 142px "Arial Black", Arial, sans-serif', textAlign: 'center', textBaseline: 'middle', lineJoin: 'round', lineWidth: 20, strokeStyle: '#1a0f08', fillStyle: color })
  ctx.strokeText(text, 128, 134)
  ctx.fillText(text, 128, 134)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/** 頭上記號的材質（每隻一個）：中間是字，外圈從正上方順時針填滿 userData.ring.fill（0 ~ 1，負的 = 沒有外圈）；不吃燈光、霧：暗處也看得到，會被牆擋住 */
function markMaterial(map) {
  const material = new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false })
  const ring = (material.userData.ring = { fill: { value: -1 }, color: { value: new THREE.Color() } })
  material.onBeforeCompile = shader => {
    shader.uniforms.uRingFill = ring.fill
    shader.uniforms.uRingColor = ring.color
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uRingFill;\nuniform vec3 uRingColor;').replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      if (uRingFill >= 0.0) {
        vec2 ringAt = vMapUv * 2.0 - 1.0;
        float ringR = length(ringAt);
        float ringSoft = fwidth(ringR);
        float ringEdge = smoothstep(0.74 - ringSoft, 0.74, ringR) * (1.0 - smoothstep(0.98 - ringSoft, 0.98, ringR));
        float ringBand = smoothstep(0.79 - ringSoft, 0.79, ringR) * (1.0 - smoothstep(0.93 - ringSoft, 0.93, ringR));
        float ringTurn = fract(atan(ringAt.x, ringAt.y) / 6.2831853 + 1.0);
        float ringOn = ringBand * step(ringTurn, uRingFill);
        vec4 ring = vec4(mix(vec3(0.01, 0.005, 0.002), uRingColor, ringOn), ringEdge * mix(0.6, 1.0, ringOn));
        diffuseColor = mix(diffuseColor, ring, step(0.001, ringEdge));
      }`
    )
  }
  material.customProgramCacheKey = () => 'slimeMark'
  return material
}

/** 水滴的貼圖：中間亮、邊緣淡掉的圓 */
function dropTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.55, 'rgba(255,255,255,.85)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 32, 32)
  return new THREE.CanvasTexture(canvas)
}

/** 在斜坡（土丘、石堆）上面：平的地板石板（高度 < 0.3）不算 */
function isOnSlope(c, x, z, r) {
  if (Math.max(c.y0, c.y1) < 0.3) return false
  const [u, v] = [(x - c.x) * c.dx + (z - c.z) * c.dz, -(x - c.x) * c.dz + (z - c.z) * c.dx]
  return Math.abs(u) < c.half + r && Math.abs(v) < c.side + r
}
