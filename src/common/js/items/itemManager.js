import * as THREE from 'three'
import { createRandom, mixSeed } from '../dungeon/random.js'
import { DIRS, roomOf } from '../dungeon/layout.js'
import { ITEM_TYPES, outline, pourLiquid, openBottle, bottleMouth } from './itemTypes.js'
import { fireOutline, outlineSample } from './targetOutline.js'
import { Physics, RAPIER } from './physics.js'
import { flinchOf } from '../player/firstPersonController.js'
import { LEFT } from './inventory.js'
import { setBook, pageMaterials } from './magicBook.js'
import { pagesOf } from '../quests/knowledge.js'

const DRINK_TIME = 2 // 喝一瓶藥水幾秒
const HOLD_TIME = 0.5 // 喝藥水要按住右鍵幾秒
const DOUSE_TIME = 1 // 熄滅要幾秒：對準的火 = 按一下開始、再按一下取消；手上的火把 = 一直按住
const FLY_TIME = 0.35 // 撿起來放進背包：飛到身上幾秒
const NOISE_TIME = 4 // 丟出去之後幾秒內，撞到東西的聲音會引來史萊姆
const POUR_TIME = 0.6 // 灑聖水、倒出土壤要按住右鍵幾秒
// 倒的動作：按住時瓶子往前倒 angle、往左斜 side 弧度（瓶口朝前面偏左、朝下一點，看得到瓶身）、手移動 move；倒出去後停 stay 秒，再花 back 秒收回來
const POUR_POSE = { angle: 1.85, side: 0.85, move: [0.03, 0, -0.14], stay: 0.55, back: 0.4 }
const FIRE_TIME = 1.5 // 點火要幾秒（火把點火把、火把點營火）
const CAMPFIRE_TIME = 1.5 // 從營火、火盆點燃火把要幾秒
// 接著做下一個動作（預約的攻擊、按著右鍵的格擋）不用等收回來：揮到 chain（幾成）就接過去，所以連續攻擊的間隔 = length × chain，要比受傷後的無敵 0.5 秒長一點，連續打中每一下才都有傷害
const SWING = { weapon: { length: 0.63, chain: 0.9, power: 0.7, reach: 2.1 }, other: { length: 0.55, chain: 1, power: 0.3, reach: 1.7 }, fist: { length: 0.55, chain: 1, power: 0.35, reach: 1.7 } } // 揮擊：揮一下幾秒、力道（0 ~ 1）、打得到多遠（公尺）；武器（鐵劍）揮得比較大、比較有力；fist = 空手出拳（姿勢在 avatar.js）
// 揮擊對準：打中的那一刻，物件的 tip（離原點多遠，公尺；沒寫 = 原點）剛好在「眼睛 → 被打的身體中心」這條線上；before、after = 打中的前後幾成的時間移過去、移回來，max = 最多移多遠
const AIM = { tip: { ironSword: 0.75, torch: 0.22, deadTorch: 0.22 }, before: 0.16, after: 0.22, max: 0.5, far: 1.2 }
const DROP_SOUND = 0.85 // 不是投擲的（輕輕丟出、從背包丟掉）：落地聲是投擲的幾倍
const BUMP_SPEED = 3 // 丟出去的東西打到別的玩家：這一下的速度改變超過多少（公尺 / 秒）對方才有受擊的反應（輕輕丟、擦到邊沒有）
const SWING_HITS = [0.35] // 普通的揮擊、出拳：揮到幾成時打到
const QUEUE = 0.3 // 揮擊結束前幾秒內再按左鍵 = 預約下一次攻擊
const BLEND = 0.05 // 劍的動作接動作（連續攻擊、攻擊接格擋）：從上一個姿勢移過去花幾秒
const TOSS_TIME = 0.2 // 中鍵按超過幾秒 = 開始蓄力投擲，不到 = 輕輕丟出
const THROW = { max: 2, speed: [7.5, 21] } // 投擲：max 秒蓄滿；丟出去的速度（公尺 / 秒）
// 學會「劍聖」、右手拿著劍類（itemTypes.js 的 isSword）：點左鍵 = X 形連砍兩下（hits = 揮到幾成時砍到，每一下都算一次攻擊）；
// 按住左鍵 = 蓄力下劈（跟投擲一樣 THROW.max 秒蓄滿），傷害是普通攻擊的 scale 倍（照蓄力多少平均增加），蓄力投擲的傷害也一樣；按住右鍵 = 格擋
const BLADE = { slash: { length: 0.64, half: 0.38, back: 0.76, chain: 0.9, hits: [0.18, 0.56] }, chop: { length: 0.68, back: 0.68, chain: 0.88, hits: [0.3] }, scale: [2, 5], tip: 1.34 } // half = 連砍的第二下從幾成開始、back = 從幾成開始收回來；tip = 劍尖離原點多遠（公尺）
// 投擲蓄力（像標槍引槍）：手舉到肩膀上方約 0.4 m，越按越往後，東西往後仰 tilt 弧度；丟出後手臂往前甩 follow 秒
// first = 第一人稱手的位置（鏡頭座標：畫面右上），third = 第三人稱比平常的拿法多移動多少（avatar.holdPose 會再放大）
const WINDUP = { first: [0.31, 0.14, -0.34], third: [0.04, 0.45, 0.3], tilt: 1.15, up: 1, follow: 0.28 }
// 劍聖的姿勢（第一人稱，鏡頭座標；第三人稱由 avatar.holdPose 換算）：格擋 = 劍斜橫在面前；下劈 = 蓄力最少（low）、蓄滿（high）、劈到底（end）時手的位置，tilt = 往後仰幾弧度
const BLOCK_POSE = { move: [0.2, -0.16, -0.46], turn: [-0.1, 0, 1.05] }
const CHOP_POSE = { low: [0.06, -0.22, -0.5], high: [0.02, 0.06, -0.46], end: [0, -0.3, -0.52], tilt: [-0.1, 0.75], down: -1.5, roll: -Math.PI / 2 } // roll = 劍繞著自己轉 90 度：用刀刃砍，不是用劍身的平面拍
// 閱讀（右鍵打開書）：舉到面前；desk = 讀書台桌上的書時，鏡頭離書多遠（拿在手上的幾倍）；first = 第一人稱（鏡頭座標），third = 第三人稱比平常的拿法多移動多少，tilt = 書頁往臉這邊立起來幾弧度，speed = 舉起來多快，open = 舉到幾成時翻開，turn = 翻一頁幾秒
const READ = { first: [0, 0.006, -0.3], wide: 1.45, third: [-0.16, 0.05, -0.06], tilt: 1.42, tiltThird: 0.75, desk: 1.18, speed: 9, open: 0.3, turn: 0.28 }
const FIRE_RADIUS = 0.6 // 篝火、火盆的木柴與鐵盆擋在火焰前面多厚（公尺），這個距離內不算被擋住
const SPOT_KINDS = { table: ['table', 'top'], wholeTable: ['table'], brokenBarrel: ['barrel'], tomb: ['tomb'], skeleton: ['skeleton'], shelf: ['shelf'], libraryBook: ['shelf', 'desk'], bookPile: ['bookPile'] } // near → 圖塊的 spots 是哪幾種

/**
 * ItemManager：可以互動的遊戲物件（跟地下城的擺設分開，地下城只負責場景）
 * - 放置（placements，main.js 設定）：指定圖塊與大概的位置，自動找最近的空位，不會跟擺設、牆、其他物件重疊
 * - E 對準東西（互動）：拿起（手上有東西就放進背包的空格，背包滿了才跟手上的交換）、拿下牆上的火把、把火把放回空的火把台
 * - 讀條：右鍵使用手上的物件（喝藥水、灑聖水、熄滅手上的火把）= 要一直按住右鍵，放開就取消；
 *   對準東西的（右鍵點火、熄滅、E 的任務）= 按一下開始，再按一下、移開準心、走遠就停止；
 *   點火：手上與對準的一個燒著、一個熄滅，熄滅的就會被點燃（1.5 秒；從營火、火盆點燃火把也是 1.5 秒；燒著的火把可以點燃沒有火的營火）
 * - 任務的東西（quests/questManager.js）：放到雕像手上、書台桌上，用空瓶裝，打開鐵柵欄
 * - 手上 = 背包裡選中的那一格（selected），用 1 ~ 6 或滾輪切換；空格 = 空手
 * - Q：左右手交換（右手空的 = 左手的拿回來）。左手的只是拿著（火把會亮），使用、攻擊、丟出都是右手
 * - 左鍵：揮擊（武器 = 揮砍）；學會「劍聖」之後拿著劍：連砍、蓄力下劈，右鍵 = 格擋（BLADE）
 * - 滑鼠中鍵：點一下 = 輕輕丟出；按住 = 蓄力投擲，放開丟出去，越久越遠（2 秒最遠），按右鍵取消
 * - 打開背包（Tab）：讀條、喝到一半的繼續做完（走遠、換了手上的物件才取消）；蓄力投擲會取消
 * - 搬運（變成石頭的史萊姆：target.carry）：E 搬起來、再按 E 放下；搬著的時候、倒地（setDown）時兩手都收起來，不能做別的事
 * - 走路碰到地上的物件會輕輕踢動
 *
 * placement = {
 *   type：ITEM_TYPES 的名字
 *   tile：圖塊編號、(cell) → 是不是這一塊（符合的都放）、圖塊的標記（'isStart' = 出發的圖塊、questPlan.js 的 'needsBarrel' 等，有標記的都放）、'random'、'nearest'（離出發點最近、有 near 那種地方的圖塊）
 *         或圖塊的標記（questPlan.js 的 needsBarrel、needsSkeleton：有標記的每一塊都放）
 *   near：'center'（中央）、'wall'（牆邊）、'corner'（角落）、'table'（桌面、木桶或木箱上）、'wholeTable'（完整的桌子上）、
 *         'brokenBarrel'（破木桶裡面）、'tomb'（墓碑前面）、'skeleton'（骷髏旁邊），或 { east, north }（離圖塊中央幾公尺）；那塊沒有桌子、木桶、墓碑就放地上
 *   count：幾個（預設 1）；chance：每一個有多少機率出現（預設一定有）
 *   most：有標記的圖塊很多時，最多挑幾塊放
 *   isSpotOnly：那塊沒有 near 那種地方就不放（不會改放地上）
 * }
 */
export class ItemManager {
  constructor(options) {
    const def = {
      scene: null, // THREE.Scene
      camera: null, // THREE.Camera
      dungeon: null, // DungeonBuilder
      player: null, // FirstPersonController
      inventory: null, // Inventory
      torchLights: null, // TorchLights
      sounds: null, // ItemSounds
      quests: null, // QuestManager（main.js 建立之後再設定）
      onTarget: null, // (name, actions) → 對準的東西的名字；空字串 = 沒有對準；actions = 現在能做的事 [{ key, name }]（只是看著、不能互動 = 空的）
      onNear: null, // (near) → 附近有沒有可以互動的東西：''、'near'、'seen'（看得到），見 _updateNear
      onAction: null, // (name) → 做了什麼（教學用）：pick、swap、takeTorch、putTorch、toss、throw、drink、hotkey、relight、swing、place、fill
      onHold: null, // (ratio, name, key) → 讀條 0 ~ 1；name = 正在做什麼（喝藥水、點燃、投擲…），空字串 = 沒有在讀條；key = 哪個按鍵
      onStrike: null, // (origin, forward, reach, { scale, isCombo, isPush }) → 揮擊有沒有打到生物：{ distance, surface }；沒有 = null；scale = 傷害幾倍、isCombo = 連砍的第二下、isPush = 會不會把對方打退
      onPierce: null, // (from, to, scale, id) → 投擲的劍這一下劃過去，有沒有刺到生物（id = 已經撞到那個玩家）；回傳同 onStrike
      onBlocked: null, // () → 搬著的東西這裡放不下
      onSelfRise: null, // () → 倒地時按 E
      onKnock: null, // () → 揮擊敲到東西，發出聲音（史萊姆聽得到）
      onNoise: null, // (item, isLoud) → 丟出去的東西撞到地板、牆（史萊姆會過去看）；isLoud = 蓄力投擲的
      onTorchTaken: null, // (torch) → 牆上的火把被拿走
      onFireLit: null, // (torch) → 沒有火的營火被點燃（dungeon.torches 的一筆）
      onFireOut: null, // (torch) → 篝火、火盆熄滅（陷阱）
      onPour: null, // (type, 瓶口的位置) → 聖水、土壤灑出去（main.js：史萊姆的灑出動畫與效果）
      onAim: null, // (origin, forward, reach) → 揮過去會打到誰：{ distance, at }，沒有 = null
      onHit: null, // (at, from, to, power) → 揮擊、刺到東西的聲音（itemSounds.js 的 hit），多人連線用
      onSpark: null, // (at, back, from, surface) → 打到東西的火花（hitSparks.js 的 spawn）
      onBump: null, // (id, { x, z }) → 丟出去、打飛的東西打到其他玩家
      getPeople: null, // () → 丟的東西撞得到的其他玩家（physics.js 的 movePeople）
      onDrop: null, // (item, 聲音的參數) → 物件撞到東西、發出聲音（多人連線用）
      onChange: null, // () → 手上的物件變了、變成別種（藥水喝完）
      reach: 2.4, // 多遠拿得到（公尺，從眼睛算）
      nearRange: 3, // 多近算附近（公尺，水平距離）
      aim: 0.2, // 準心離物件多近算對準（公尺）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.physics = null // startPhysics 才有
    this.materials = {} // 種類 → 材質
    this.waiting = [] // 還沒放的物件（圖塊還沒產生）：{ placement, rng }
    this.items = [] // 全部物件（包含背包裡的）：{ type, object, body（在地上時才有）, bracket（插在哪個火把台）, slot（放在任務的哪個位置）, fire（燒著的火把）, kickTime }
    this.selected = 0 // 選中背包第幾格
    this.held = null // 手上（右手）的物件 = 選中那一格的（syncHand）
    this.offhand = null // 左手的物件 = inventory.left（syncHand）
    this.flying = [] // 撿起來、正在飛進背包的：{ item, position, quaternion, scale, time }
    this.throwLift = 0 // 投擲蓄力：手舉多高 0 ~ 1（avatar.js 讓手掌朝內，不會翻轉）
    this.followTime = 0 // 剛丟出去：手臂還要往前甩幾秒
    this.castLift = 0 // 施法：右手舉多高 0 ~ 1（main.js 每個畫面設定）
    this.dims = [] // 陷阱：等一下要慢慢變暗的房間（dimCell）
    this.keepOut = [] // { x, z, r }：不放物件的地方（起點倒下的鐵柵欄附近，main.js 設定）
    this.target = null // 對準的：物件，或牆上的火把、空的火把台、篝火（dungeon.torches 的一筆）、任務的東西（quests.getTargets）
    this.targetState = ''
    this.near = ''
    this.outlined = null // 現在畫著外框的東西（_updateOutline）
    this.holding = null // 按住滑鼠讀條中：{ name, run, time, total, item, target }（E 的，按一下開始、再按一下停止；右鍵的要按住）；中鍵剛按下（isToss）、蓄力投擲沒有 run
    this.drinking = null // 正在喝：{ item, time, gulps }
    this.pourTilt = 0 // 倒聖水、土壤：瓶子往前倒了多少 0 ~ 1（avatar.js 的手也用）
    this.pourStay = 0 // 倒出去後還要停幾秒
    this.pourItem = null // 正在倒的那一瓶
    this.reading = null // 正在讀的書（手上的那一本，或書台桌上的）
    this.deskLift = 0 // 讀書台桌上的書：鏡頭靠過去多少（0 ~ 1）
    this.deskBook = null // 鏡頭靠過去的那一本
    this.readLift = 0 // 書舉到面前多少 0 ~ 1
    this.carrying = null // 正在搬的：對準的目標（有 carry：{ start(), place(isForced) }）
    this.isDown = false // 倒地
    this.swing = null // 正在揮砍：{ time, length, power, hits, count, item, kind }，item = 揮的東西（null = 出拳）；hits = 揮到幾成時打到、count = 打過幾下；kind = 劍聖的 slash（連砍）、chop（下劈）
    this.isSwordsman = false // 學會「劍聖」（main.js 設定）
    this.isBlocking = false // 按著右鍵格擋
    this.isBlockWanted = false // 揮到一半就按著右鍵：揮完馬上格擋
    this.queued = null // 揮到一半預約的下一次攻擊：{ item, time = 按了多久, isReleased = 放開了 }
    this.blockLift = 0 // 格擋：劍橫到面前多少 0 ~ 1
    this.blockShake = 0 // 剛擋下攻擊：劍震一下，1 → 0
    this._forward = new THREE.Vector3()
    this._v = new THREE.Vector3()
    this._q = new THREE.Quaternion()
    this._box = new THREE.Vector3()
    this._box2 = new THREE.Vector3()
    this.avatar = null // 第三人稱的人物（main.js 接上）：isOn 時手上的物件拿在人物手上

    // 牆上的火把跟牆合併在一起，對準時另外顯示外框
    this.torchOutline = outline([[0, 0], [0.028, 0], [0.028, 0.35], [0.075, 0.41], [0.098, 0.615]])
    this.torchOutline.matrixAutoUpdate = false
    this.torchOutline.material.transparent = true
    this.scene.add(this.torchOutline)
  }

  // public

  /** 物理世界：Physics.load() 好了之後、產生地下城之前 */
  startPhysics() {
    this.physics = new Physics({ dungeon: this.dungeon, onPerson: (body, id, speed, direction) => this._hitPerson(body, id, speed, direction), onImpact: (body, speed, surface) => this._impact(body, speed, surface) })
  }

  /** 依 placements 放置全部物件（會先清掉舊的，背包也清空）；同一個地下城種子 = 同樣的位置；bag = 一開始背包裡的 [{ type, count, slot }]（slot = 第幾格或 LEFT，沒有 = 空的第一格）；isPrebuilt = 固定形狀已經建好了（physics.prebuild），不要丟掉 */
  spawn(placements, bag = [], isPrebuilt = false) {
    this.dims = [] // 新的地下城：還沒變暗的陷阱不算了
    this.items.forEach(item => {
      if (item.body) this.physics.removeBody(item.body)
      if (item.fire) this.torchLights.remove(item.fire)
      this.scene.remove(item.object)
      item.object.traverse(obj => obj.geometry?.dispose())
    })
    this.items = []
    this.held = null
    this.offhand = null
    this.flying = []
    this.drinking = null
    this.reading = null
    this.swing = null
    this.carrying = null
    this.isDown = false
    this.stopHold()
    this._setTarget(null)
    this.inventory.clear()
    if (!isPrebuilt) this.physics.clearStatics()
    const { cells, seed } = this.dungeon.layout
    // 每一筆有自己的亂數：先放、後放（那個房間晚一點才產生）位置都一樣
    this.waiting = placements
      .flatMap((p, k) => {
        const isHere = typeof p.tile === 'function' ? p.tile : p.tile in cells[0] ? cell => cell[p.tile] : null
        if (!isHere) return p
        const list = cells.filter(isHere)
        return (p.most ? createRandom(mixSeed(seed, 791800 + k)).shuffle(list).slice(0, p.most) : list).map(cell => ({ ...p, tile: cell.n }))
      })
      .map((placement, k) => ({ placement, id: `p${k}`, rng: createRandom(mixSeed(seed, 791900 + k)) }))
    this.placeWaiting()
    bag.forEach(({ type, count = 1, slot }) => {
      if (slot !== undefined) return this.inventory.swap(slot, this._create(type))
      for (let k = 0; k < count; k++) this.inventory.add(this._create(type))
    })
    this.selected = Math.max(0, this.inventory.slots.indexOf(null)) // 一開始空手
    this.syncHand()
    this.onChange?.()
  }

  /** 放置：圖塊已經產生好的先放，其他的等產生好再放（main.js 每產生好一間就呼叫） */
  placeWaiting() {
    this.waiting = this.waiting.filter(({ placement, id, rng }) => {
      const tile = this._tileOf(placement, rng)
      if (!tile) return true
      for (let k = placement.count ?? 1; k > 0; k--) {
        if (placement.chance !== undefined && !rng.chance(placement.chance)) continue // 偶爾才有
        const position = this._findPlace(placement, tile, rng)
        const yaw = rng.range(0, Math.PI * 2)
        if (position) Object.assign(this.add(placement.type, position, position.yaw ?? yaw), { id: `${id}-${k}`, quietTime: 1 }) // 剛生成、落到地上的那一下不出聲
        else if (!placement.isSpotOnly) console.warn('[ItemManager] 找不到空位', placement)
      }
      return false
    })
  }

  /** 要放在哪一塊；還不能決定（那一塊、或更近的房間還沒產生）= null */
  _tileOf({ tile = 1, near }, rng) {
    const { tiles, isComplete, layout } = this.dungeon
    if (tile === 'random') return isComplete ? rng.pick(tiles.filter(t => !t.cell.isVoid && !t.cell.isStairsPart && !t.cell.isCamp)) : null
    if (tile !== 'nearest') return this.dungeon.isBuilt(tiles[tile - 1].cell) ? tiles[tile - 1] : null
    // 離出發點最近、有那種地方的圖塊；都沒有 = 出發點
    const { start } = layout
    const far = ({ cell }) => Math.hypot(cell.x - start.x, cell.z - start.z)
    const [best] = tiles.filter(t => t.spots.some(s => SPOT_KINDS[near]?.includes(s.kind))).sort((a, b) => far(a) - far(b))
    if (isComplete) return best ?? tiles[start.n - 1]
    return best && tiles.every(t => this.dungeon.isBuilt(t.cell) || far(t) > far(best)) ? best : null
  }

  /** 在世界座標放一個物件（position = 底部） */
  add(type, position, yaw = 0) {
    const item = this._create(type)
    item.object.position.copy(position)
    item.object.position.y += ITEM_TYPES[type].bottom + 0.01
    item.object.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw)
    this._addToWorld(item)
    return item
  }

  /** 把新的物件放到任務的位置（quests.slots） */
  addToSlot(slot, id) {
    this._fix(Object.assign(this._create(slot.type), { id }), slot)
  }

  /** 火把台上的火把是不是燒著（原本的、後來插上去的都算）；torch = dungeon.torches 的一筆 */
  isTorchLit(torch) {
    if (!torch.isTaken) return torch.isLit
    return this.items.some(item => item.bracket === torch && item.type === 'torch')
  }

  /**
   * 陷阱：等 delay 秒（陷阱的聲音結束），整個圖塊的火花 fade 秒慢慢變暗，最後熄滅（extinguishCell）
   * 變暗途中拿著火把走出房間也一樣會熄
   */
  dimCell(cell, delay, fade) {
    this.dims.push({ cell, delay, fade, time: 0, fires: null, items: null })
  }

  _updateDims(delta) {
    this.dims = this.dims.filter(dim => {
      dim.time += delta
      if (dim.time < dim.delay) return true
      if (!dim.fires) {
        // 開始變暗：牆上的火把、篝火、火盆（torchLights 的那一筆），房間裡燒著的火把物件
        const room = roomOf(dim.cell) // 整間房間（走廊 = 那一格）
        const sources = this.dungeon.torches.filter(t => room.includes(t.cell) && !t.isTaken && !t.isFixed && t.isLit !== false)
        dim.fires = this.torchLights.torches.filter(t => sources.includes(t.source))
        dim.items = this.items.filter(item => item.type === 'torch' && item.fire && !this.isInHand(item) && room.includes(this.dungeon.getCell(item.object.position.x, item.object.position.z))) // 手上的火把不會熄
        ;[...dim.fires, ...dim.items.map(item => item.fire)].forEach(fire => {
          fire.douse = dim.fade
          fire.goal = 0
        })
        if (dim.fires.length || dim.items.length) this.sounds?.extinguish([...dim.fires.map(fire => this._place(fire.source ?? fire)), ...dim.items.map(item => this._place(item))]) // 整間一起變暗：從那些火發出來
        return true
      }
      if (dim.time < dim.delay + dim.fade) return true
      dim.items.filter(item => this.isInHand(item) && item.fire).forEach(item => (item.fire.goal = 1)) // 變暗途中被撿到手上：火回來
      this.extinguishCell(dim.cell, dim.items.filter(item => !this.isInHand(item)))
      return false
    })
  }

  /**
   * 陷阱：整個圖塊的火全部熄滅（牆上的火把、插著的、地上的、手上的火把，篝火、火盆）；出口的藍火不算
   * onFireOut(fire) = 篝火、火盆熄滅（main.js 拿掉燈光與聲音）
   */
  extinguishCell(cell, also = []) {
    const room = roomOf(cell) // 整間房間
    this.dungeon.torches.forEach(torch => {
      if (!room.includes(torch.cell) || torch.isTaken || torch.isFixed || torch.isLit === false) return
      if (torch.prop) this._change(this._takeTorch(torch), 'deadTorch') // 牆上的火把：換成熄滅的火把物件插在原本的托架
      else this.onFireOut?.(torch)
    })
    this.items.forEach(item => {
      if (item.type !== 'torch' || !item.object.parent) return // 背包裡的不算
      const at = item.object.position
      if (!this.isInHand(item) && (room.includes(this.dungeon.getCell(at.x, at.z)) || also.includes(item))) this._change(item, 'deadTorch') // 手上的火把不會熄
    })
    this._setTarget(null)
    this.onChange?.()
  }

  /** 灑出去（聖水、土壤）：瓶子變回空瓶，灑出去的動畫與效果在 main.js（onPour） */
  _pour() {
    const { type, object } = this.held
    const mouth = bottleMouth(object)
    this.pourStay = POUR_POSE.stay
    this.changeHeld('emptyBottle', 'pour')
    this.onPour?.(type, mouth)
  }

  /** 顯示的名字：書 = 讀過沒、寫什麼（quests） */
  nameOf(item) {
    return this.quests?.bookName(item) ?? ITEM_TYPES[item.type].name
  }

  /** 拿在左手或右手上 */
  isInHand(item) {
    return !!item && (item === this.held || item === this.offhand)
  }

  /** 剛丟出去、手臂往前甩到哪裡：0 ~ 1；沒有 = null */
  get follow() {
    return this.followTime > 0 ? 1 - this.followTime / WINDUP.follow : null
  }

  /** 正在做別的事（喝、讀條、蓄力、揮擊、施法）：不能開始新的 */
  get isBusy() {
    return !!(this.drinking || this.holding || this.swing || this.castLift || this.isBlocking || this.isHandsFull)
  }

  /** 學會「劍聖」、右手拿著劍 */
  get isBlade() {
    return this.isSwordsman && !!ITEM_TYPES[this.held?.type]?.isSword
  }

  /** 兩手都沒空（搬東西、倒地）：手上的物件收起來，只能按 E */
  get isHandsFull() {
    return !!this.carrying || this.isDown
  }

  /** 點亮的技能（X）：點亮整間房間所有的火把（牆上的、插著的、地上的、手上的）與篝火、火盆；在走廊 = 這一格與相通的隔壁一格走廊；回傳點亮幾個 */
  igniteCell(cell) {
    const places = []
    const isCorridor = c => c?.room?.kind === 'corridor'
    const { cells, size } = this.dungeon.layout
    const beside = isCorridor(cell) ? DIRS.filter(d => cell.mask & d.bit).map(d => cells[(cell.j + d.dj) * size + cell.i + d.di]).filter(isCorridor) : []
    ;[...roomOf(cell), ...beside].forEach(c => this._igniteOne(c, places))
    if (places.length) this.sounds?.ignite(places) // 從點亮的那些火發出來
    if (places.length) this.onChange?.() // 手上熄滅的火把換了圖示
    return places.length
  }

  /** 點亮 cell 這一格的火；每點亮一個，把它的位置（聲音從那裡發出來）放進 places */
  _igniteOne(cell, places) {
    const at = item => (this.isInHand(item) ? this.camera : item.object).position
    this.dungeon.torches.filter(t => t.cell === cell && t.prop && !t.isLit && !t.isTaken && !t.isFixed).forEach(t => {
      const item = this._takeTorch(t)
      this._change(item, 'torch') // 牆上熄滅的：換成插在火把台上的物件再點燃（跟一般點燃一樣）
      places.push(this._place(item))
    })
    this.items.filter(item => item.type === 'deadTorch' && (item.body || item.bracket || this.isInHand(item)) && this.dungeon.getCell(at(item).x, at(item).z) === cell).forEach(item => {
      if (item === this.held) this.changeHeld('torch', 'relight')
      else this._change(item, 'torch')
      places.push(this._place(item))
    })
    this.dungeon.torches.filter(t => t.cell === cell && !t.prop && t.isLit === false).forEach(fire => {
      this.onFireLit?.(fire)
      places.push(this._place(fire))
    })
    if (places.length) this._setTarget(null)
  }

  /** 聲音從哪裡發出來：物件（手上的也是：火把頭在鏡頭前面）或火（牆上的火把、篝火、火盆）的位置 → { position, cell } */
  _place(source) {
    const position = source.object ? source.object.getWorldPosition(new THREE.Vector3()) : source.position.clone()
    return { position, cell: this.dungeon.getCell(position.x, position.z) }
  }

  /** 物件換成另一種（書台桌讀完書：瓶子變空瓶） */
  changeItem(item, type) {
    if (item === this.held) this.changeHeld(type, 'change')
    else this._change(item, type)
    this.onChange?.()
  }

  /** 史萊姆用：地上（有物理、沒插著）離 (x, z) r 公尺以內、高度 top 以下、吃得下去的東西（ITEM_TYPES 的 food：瓶子、史萊姆核心、華麗書本） */
  foodNear(x, z, r, top) {
    return this.items.filter(item => (item.body || (item.isLoose && item.net?.rest)) && ITEM_TYPES[item.type].food && item.object.position.y < top && Math.hypot(item.object.position.x - x, item.object.position.z - z) < r)
  }

  /** 史萊姆把東西吞進去：拿掉物理（模型留在場景，史萊姆每個畫面把它擺在自己身體裡）；玩家還是可以直接拿回來（isSwallowed 變回 false）；回傳模型 */
  swallow(item) {
    this.detach(item)
    item.isSwallowed = true
    return item.object
  }

  /** 史萊姆死掉：肚子裡的東西掉出來（世界座標 position，立著） */
  spitOut(item, position) {
    item.isSwallowed = false
    item.object.removeFromParent()
    item.object.position.copy(position)
    item.object.position.y = Math.max(position.y, ITEM_TYPES[item.type].bottom + 0.02)
    item.object.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.random() * Math.PI * 2)
    item.object.scale.setScalar(1)
    this._addToWorld(item)
  }

  /** 消化掉：整個拿掉 */
  destroy(item) {
    item.object.removeFromParent()
    item.object.traverse(obj => obj.geometry?.dispose())
    this.items = this.items.filter(other => other !== item)
  }

  /** 多人連線：拿掉一個物件，不管在哪裡（被別人拿走了） */
  erase(item) {
    if (this.holding?.item === item) this.stopHold()
    if (this.drinking?.item === item) this.drinking = null
    this.detach(item)
    if (this._isInBag(item)) this.inventory.remove(item)
    this.flying = this.flying.filter(fly => fly.item !== item)
    if (item === this.held) this.held = null
    if (item === this.offhand) this.offhand = null
    if (item.fire) this.torchLights.remove(item.fire)
    item.fire = null
    this.destroy(item)
    this.onChange?.()
  }

  _isInBag(item) {
    const { slots, left } = this.inventory
    return slots.includes(item) || left === item
  }

  /** 多人連線：從原本的地方拿下來（地上、火把台、任務的位置） */
  detach(item) {
    if (item.body) this.physics.removeBody(item.body)
    if (item.slot) item.slot.item = null
    Object.assign(item, { body: null, slot: null, bracket: null, isLoose: false, isSwallowed: false })
    item.object.scale.setScalar(1)
  }

  /** 多人連線：別人丟的東西停下來了（isLoose：之前沒有物理，只播放位置），變回地上的物件 */
  land(item, isStill) {
    item.isLoose = false
    this._addToWorld(item)
    if (isStill) item.body.sleep()
  }

  /** 多人連線：別的玩家的手：只有拿東西、揮擊、投擲的動作（_followCamera、_updateFire），沒有背包與物理 */
  static createHands({ camera, dungeon, torchLights, materials, quests }) {
    return Object.assign(Object.create(ItemManager.prototype), {
      ...{ camera, dungeon, torchLights, materials, quests },
      ...{ held: null, offhand: null, swing: null, holding: null, drinking: null, avatar: null, throwLift: 0, followTime: 0, castLift: 0, pourTilt: 0, isBlocking: false, blockLift: 0, blockShake: 0, reading: null, readLift: 0 },
      ...{ _v: new THREE.Vector3(), _q: new THREE.Quaternion(), _box: new THREE.Vector3(), _box2: new THREE.Vector3() },
    })
  }

  /** 測試用：放一個物件到背包（滿了就放在面前的地上） */
  giveItem(type) {
    if (!this.inventory.slots.includes(null)) {
      const forward = this._forward.set(0, 0, -1).applyQuaternion(this.camera.quaternion).setY(0).normalize()
      return this.add(type, this.camera.position.clone().addScaledVector(forward, 1).setY(this.camera.position.y - 0.6), Math.random() * Math.PI * 2)
    }
    const item = this._create(type)
    this.inventory.add(item)
    this.syncHand()
    this.onChange?.()
    return item
  }

  /** 手上的物件變成另一種（空瓶 → 聖水瓶） */
  changeHeld(type, action = 'fill') {
    this._change(this.held, type)
    this.held.pick = 1
    this.held.from = null
    this.onChange?.()
    this.onAction?.(action)
  }

  /** 地下城用別的畫質重建（位置都一樣）：固定形狀要重新建立，火把台換成新的那一筆 */
  refreshStatics() {
    this.items.forEach(item => item.bracket && (item.bracket = this.dungeon.torches.find(torch => torch.key === item.bracket.key)))
    this.physics.clearStatics()
    this._setTarget(null)
  }

  /** 按 E 互動：拿取優先（拿起物件、牆上的火把），再來是放火把、放到任務位置、任務的讀條（開寶箱、裝水…）；讀條是切換的（正在讀條 = 停止） */
  interact() {
    if (this.holding?.run) {
      this.stopHold()
      return
    }
    if (this.isDown) return this.onSelfRise?.()
    if (this.carrying) return this.putDown()
    if (this.isBusy) return
    if (this.reading) return (this.reading = null) // 正在讀書：闔上
    this._actions(this.target).find(action => action.key === 'E')?.run()
  }

  /** 倒地：手上的事全部中斷、搬著的放下；爬起來 = 手上的東西拿回來 */
  setDown(isDown) {
    if (isDown === this.isDown) return
    if (isDown && this.carrying) this.putDown(true)
    this.stopHold()
    this.isDown = isDown
    this.syncHand()
  }

  /** 倒地時讀條（念咒語爬起來）：E 開始，再按一次取消 */
  chant(name, time, run, onStart) {
    this._startHold(name, run, { time, onStart, isAimed: false, key: 'E' })
  }

  /** 放下搬著的；isForced = 不管放不放得下（倒地、離開） */
  putDown(isForced = false) {
    if (!this.carrying) return
    if (!this.carrying.carry.place(isForced)) return this.onBlocked?.()
    this.carrying = null
    this._setTarget(null)
    this.syncHand()
  }

  /** 正在搬的其實是別人先搬走的：空手 */
  dropCarry() {
    this.carrying = null
    this._setTarget(null)
    this.syncHand()
  }

  _carry(target) {
    this._setTarget(null)
    this.carrying = target
    this.syncHand()
    target.carry.start()
    this.onAction?.('carry')
  }

  /** Q：左右手交換（右手空的 = 把左手的拿回來，左手空的 = 放到左手） */
  switchHands() {
    if (this.isBusy) return
    const { held, offhand, inventory } = this
    if (!held && !offhand) return
    const [right, left] = [poseOf(offhand), poseOf(held)] // 從另一隻手移過來
    inventory.swap(this.selected, offhand)
    inventory.swap(LEFT, held)
    this.syncHand(right, left)
    this.onChange?.()
    this.onAction?.('switchHands')
  }

  /**
   * 按下右鍵：使用手上的物件。對準可以點的火（火把對火把、熄滅的火把對篝火…）= 點燃（讀條，點一下開始、再點一下停止），熄滅對準的火也是；
   * 使用手上物件的（喝藥水、灑聖水、倒土、熄滅手上的火把）要一直按住，放開就取消；正在蓄力投擲、讀條 = 取消；書 = 按一下打開、再按一下闔上
   */
  press() {
    if (this.holding) {
      this.stopHold() // 正在蓄力投擲（按著中鍵）：按右鍵取消，放開也不會丟出去；正在讀條：停止
      return
    }
    if (this.swing && this.isBlade) {
      this.isBlockWanted = true
      this.queued = null // 改成格擋
      return
    }
    if (this.isBusy) return
    if (this.reading) {
      this.reading = null
      return
    }
    const { held } = this
    const read = this._actions(this.target).find(action => action.isRead)
    if (read) return read.run()
    if (this.isBlade) return void (this.isBlocking = true)
    const action = this._actions(this.target).find(action => action.key.endsWith('右鍵'))
    if (action) action.run()
    else if (held && ITEM_TYPES[held.type].drink) this._startHold('喝藥水', () => this._startDrink(), { isPress: true })
    else if (held && ITEM_TYPES[held.type].pour) this._startHold(ITEM_TYPES[held.type].pour, () => this._pour(), { isPress: true, time: POUR_TIME })
    else if (held && ITEM_TYPES[held.type].isReadable) this.reading = held
    else if (held?.type === 'torch') this._startHold('熄滅', () => this._extinguish(), { isPress: true, time: DOUSE_TIME })
  }

  /** 在背包裡使用第 k 格的物件，先拿到右手：藥水 = 喝（不用一直按住，再按一次右鍵取消）；書 = 打開來讀，回傳 true（要關掉背包才看得到） */
  drinkSlot(k) {
    if (this.holding?.isKept) {
      this.stopHold()
      return
    }
    const item = this.inventory.get(k)
    const { drink, isReadable } = ITEM_TYPES[item?.type] ?? {}
    if (this.isBusy || (!drink && !isReadable)) return
    if (k === LEFT) this.switchHands()
    else this.select(k)
    if (isReadable && this.held === item) {
      this.reading = item
      return true
    }
    if (this.held === item) this._startHold('喝藥水', () => this._startDrink(), { isPress: true, isKept: true, key: '右鍵' })
  }

  /**
   * 對準的東西現在能做的事（按鍵與提示共用）：[{ key, name, run }]；E = 互動（拿取優先）、右鍵 = 用火（點燃、熄滅）、對史萊姆灑聖水
   */
  _actions(target) {
    if (!target) return []
    const { held } = this
    const actions = []
    if (target === this.carrying) return [{ key: 'E', name: '放下', run: () => this.putDown() }]
    if (target.sit) actions.push({ key: 'E', ...target.sit }) // 安全房的篝火
    if (target.isCreature) {
      const pour = ITEM_TYPES[held?.type]?.pour
      if (target.carry) actions.push({ key: 'E', name: '搬起來', run: () => this._carry(target) })
      return pour ? [...actions, { key: '長按右鍵', name: pour, run: () => this._startHold(pour, () => this._pour(), { isPress: true, time: POUR_TIME }) }] : actions
    }
    const learn = target.slot?.getUse?.() // 書台桌上的書：兩瓶都放好了 = 學習技能
    if (learn) actions.push({ key: 'E', name: learn.name, run: () => this._startHold(learn.name, learn.run, { ...learn, key: 'E' }) })
    else if ((target.object || target.prop) && !target.isFixed && !target.isTaken && !target.ghost && !('use' in target)) {
      actions.push({ key: 'E', name: held && !this.inventory.slots.includes(null) ? '交換' : '拾取', run: () => this._take(target) })
    } else if (target.isTaken) actions.push({ key: 'E', name: '插上火把', run: () => this._putTorch(target) })
    else if (target.ghost) actions.push({ key: 'E', name: '放置', run: () => this._putSlot(target) })
    else if (target.use) actions.push({ key: 'E', name: target.use.name, run: () => this._startHold(target.use.name, target.use.run, { ...target.use, key: 'E' }) })
    const book = target.slot?.item
    if (book && ITEM_TYPES[book.type].isReadable) actions.push({ key: '右鍵', name: '閱讀', isRead: true, run: () => this._readDesk(book) })
    if (this._isFirePair(target)) {
      const time = !target.object && !target.prop && held.type === 'deadTorch' ? CAMPFIRE_TIME : FIRE_TIME
      actions.push({ key: '右鍵', name: '點燃', run: () => this._startHold('點燃', () => this._ignite(target), { time, key: '右鍵' }) })
    } else if (this._isBurning(target)) {
      // 熄滅對準的火（手上拿著燒著的火把也是：對準的優先）
      actions.push({ key: '右鍵', name: '熄滅', run: () => this._startHold('熄滅', () => this._douse(target), { time: DOUSE_TIME, key: '右鍵' }) })
    }
    return this.isBlade ? actions.filter(({ key, isRead }) => isRead || key !== '右鍵') : actions // 劍聖：右鍵是格擋（讀書台桌上的書除外）
  }

  /** 滾輪：正在讀的書翻頁（step = 1 下一頁、-1 上一頁）；翻的途中、沒有那一頁 = 沒有反應 */
  turnPage(step) {
    const item = this.reading
    if (!item || item.turnTime) return
    const to = (item.readPage ?? 0) + step
    if (to < 0 || to >= pagesOf(this.quests.contentOf(item)).length) return
    item.pageTo = to
    this.sounds?.page()
  }

  /** 按下左鍵：揮擊；劍聖 = 先看按多久：點一下 = 連砍、按住 = 蓄力下劈（endAttack） */
  attack() {
    if (this.swing && this.swing.time > this.swing.length - QUEUE) this.queued = { item: this.held ?? null, time: 0, isReleased: false }
    if (this.isBusy) return
    this.reading = null
    if (this.isBlade) this.holding = { isToss: true, isChop: true, time: 0, item: this.held }
    else this._startSwing()
  }

  /** 放開左鍵（劍聖）：連砍，或蓄力多久就多重的下劈；取消了 = 沒有動作 */
  endAttack() {
    const { holding } = this
    if (this.queued) this.queued.isReleased = true
    if (!holding?.isChop) return
    this.stopHold()
    if (holding.item === this.held) this._startSwing(holding.isToss ? null : Math.min(1, holding.time / THROW.max))
  }

  /** 按著中鍵：準備丟出、蓄力投擲 */
  get isTossing() {
    return !!this.holding && !this.holding.run
  }

  /** 按下中鍵：準備丟出（按超過 TOSS_TIME 就變成蓄力投擲：_updateHold） */
  startToss() {
    if (!this.held || this.isBusy) return
    this.reading = null
    this.holding = { isToss: true, time: 0, item: this.held }
  }

  /** 放開中鍵：點一下 = 輕輕丟出，蓄力中 = 投擲（越久越遠）；取消了 = 沒有動作 */
  endToss() {
    const { holding } = this
    if (!this.isTossing || holding.isChop) return
    this.stopHold()
    if (holding.item !== this.held) return
    if (holding.isToss) {
      this.release(true)
      return
    }
    const power = Math.min(1, holding.time / THROW.max)
    this.discard(this.held, THREE.MathUtils.lerp(...THROW.speed, power), this.isBlade ? THREE.MathUtils.lerp(...BLADE.scale, power) : 0)
    this.followTime = WINDUP.follow
    this.onAction?.('throw')
  }

  /** 放開右鍵：使用手上物件的讀條（喝藥水、熄滅）取消；E 的讀條是切換的（再按一下才停），放開不影響 */
  letGo() {
    this.isBlocking = this.isBlockWanted = false
    if (this.holding?.isPress && !this.holding.isKept) this.stopHold()
  }

  /** 人物消失（逃生成功）：手上的東西一起不見 */
  vanish() {
    this.putDown(true)
    this.stopHold()
    this.swing = null
    this.drinking = null
    if (this.held) this._hide(this.held)
    if (this.offhand) this._hide(this.offhand)
    this.held = null
    this.offhand = null
  }

  /** 取消讀條 */
  stopHold() {
    if (!this.holding) return
    const { sound } = this.holding
    this.holding = null
    sound?.stop()
    this.onHold?.(0, '')
  }

  /** 選背包第 k 格（0 ~ 4）：拿著那一格的物件，空的就是空手 */
  select(k) {
    if (this.drinking || this.swing || this.isHandsFull || k === this.selected) return
    this.selected = k
    this.syncHand()
    this.onChange?.()
    this.onAction?.('hotkey')
  }

  /**
   * 右手 = 選中那一格的物件、左手 = 左手那一格的；格子換了就跟著換
   * from / leftFrom = 剛拿起的物件原本在世界的位置（poseOf；沒有 = 從背包拿出來，由下往上）
   */
  syncHand(from = null, leftFrom = null) {
    const { held, offhand } = this
    this.held = this.isHandsFull ? null : this.inventory.get(this.selected)
    this.offhand = this.isHandsFull ? null : this.inventory.left
    ;[held, offhand].forEach(item => item && !this.isInHand(item) && this._hide(item))
    ;[[this.held, held, from], [this.offhand, offhand, leftFrom]].forEach(([item, before, start]) => {
      if (!item || item === before) return
      this.flying = this.flying.filter(fly => fly.item !== item)
      item.pick = 0 // 0 → 1：移到手上
      item.from = start
      this.scene.add(item.object)
    })
  }

  /** 放開手上的物件：在面前落下；isToss = 輕輕往前丟 */
  release(isToss = false) {
    if (!this.held || this.drinking || this.swing) return
    this.discard(this.held, isToss ? 2.6 : 0)
    if (isToss) this.onAction?.('toss')
  }

  /** 丟掉一個物件（手上的、背包裡的、背包視窗游標上的）；speed = 往前丟的速度（公尺 / 秒，0 = 放開落下）；cut = 劍聖投擲的劍：劍尖朝前飛，刺到的傷害是普通攻擊的幾倍 */
  discard(item, speed = 0, cut = 0) {
    if (item === this.held) this.held = null
    if (item === this.offhand) this.offhand = null
    this.flying = this.flying.filter(fly => fly.item !== item)
    this.inventory.remove(item)
    const { camera } = this
    const { object, type } = item
    const forward = this._forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    // 面前 0.6 m；前面有牆、擺設、別的玩家就放近一點，不會塞進去
    const reach = Math.max(0.05, Math.min(0.6, this.physics.distance(camera.position, forward, 0.8, true) - 0.16))
    object.position.copy(camera.position).addScaledVector(forward, reach)
    object.position.y -= 0.12
    const aim = new THREE.Vector3().copy(forward)
    const front = this.physics.hit(camera.position, forward, 8, true)
    const goal = front?.isPerson ? front.distance : 8
    if (speed >= THROW.speed[0] && goal > 1) {
      // 蓄力投擲：從舉起來的手飛出去，往準心 8 m 遠的地方（對著別的玩家 = 飛向他身上）；手那邊有牆、人就在面前就照舊從正前方
      const hand = new THREE.Vector3(0.3, 0.1, -0.5).applyQuaternion(camera.quaternion)
      const far = hand.length()
      if (this.physics.distance(camera.position, hand.clone().divideScalar(far), far + 0.3, true) >= far + 0.25) {
        object.position.copy(camera.position).add(hand)
        aim.multiplyScalar(goal).sub(hand).normalize()
      }
    }
    object.quaternion.setFromEuler(new THREE.Euler(0.15 + Math.random() * 0.25, this.player.yaw, Math.random() * 0.4 - 0.2, 'YXZ'))
    object.scale.setScalar(1)
    if (cut) {
      // 劍尖朝前：往後移到劍尖不會插進前面的牆
      const front = this.physics.distance(object.position, aim, 2, true)
      object.position.addScaledVector(aim, -THREE.MathUtils.clamp(BLADE.tip + 0.15 - front, 0.4, 1.2))
      object.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, aim)
    }
    this._addToWorld(item)
    Object.assign(item, { cut, cutFrom: cut ? camera.position.clone() : null })
    item.isThrown = speed >= THROW.speed[0]
    item.noiseTime = speed ? NOISE_TIME : 0
    const v = this._v.copy(aim).multiplyScalar(speed || 0.35).add(this.player.velocity)
    v.y += speed ? 1 : 0
    item.body.setLinvel(v, true)
    if (speed) this.physics.setFlying(item.body, true) // 丟得到人
    if (speed && !cut) item.body.setAngvel({ x: Math.random() * 4 - 2, y: 0, z: Math.random() * 4 - 2 }, true)
    this.onChange?.()
  }

  /** 每個畫面：物理、手上的物件跟著鏡頭、找出對準的物件；isActive = 可以互動（不是選單、沒有打開背包）；isBag = 打開背包中：不能開始新的，已經在做的（讀條、喝藥水）繼續 */
  update(delta, isActive, isBag = false) {
    if (this.drinking && this.drinking.item !== this.held) this._stopDrink() // 喝到一半在背包裡移走、丟掉
    this._kick(delta)
    this.followTime = Math.max(0, this.followTime - delta)
    this._updateDims(delta)
    this.items.forEach(item => {
      item.dropTime -= delta
      item.quietTime -= delta
      item.noiseTime -= delta
    })
    this.physics.prepare(this.player.position.x, this.player.position.z)
    this.physics.movePeople(this.getPeople?.() ?? [])
    this.physics.update(delta, this.items.filter(item => item.body).map(item => item.body))
    this.items.forEach(item => {
      if (!item.body || item.body.isSleeping()) return
      item.object.position.copy(item.body.translation())
      item.object.quaternion.copy(item.body.rotation())
    })
    this.items.forEach(item => item.cut && this._pierce(item))
    if (!isActive || !this.isBlade || this.isHandsFull) this.isBlocking = this.isBlockWanted = false
    if (!isActive || !this.swing) this.queued = null
    else if (this.queued && !this.queued.isReleased) this.queued.time += delta
    this._updateBlock(delta)
    this._updatePour(delta)
    if (isBag) this.reading = null
    this._updateReading(delta)
    if (this.held) {
      this._followCamera(this.held, delta)
      if (ITEM_TYPES[this.held.type].pour) openBottle(this.held.object, this.pourTilt > 0.15, this.held.type === 'holyWater')
      if (this.drinking && (isActive || isBag)) this._drink(delta)
    }
    if (this.offhand) this._followCamera(this.offhand, delta)
    this._fly(delta)
    if (this.swing) this._swing(delta)
    this.items.forEach(item => {
      this._updateFire(item)
      this._updateBook(item)
    })
    const aimed = this.holding?.target
    const isFree = isActive && !this.drinking && !this.isHandsFull && !this.reading // 讀書時不對準東西（提示會擋住字）
    const target = isActive && this.carrying ? this.carrying : isFree ? this._findTarget() : isBag && aimed ? this._findTarget([aimed]) : null // 背包打開時：只看正在讀條的那個還在不在
    this._setTarget(target, target || !isFree ? null : this._findTarget(this._nearby(true))) // 不能互動的也顯示名字
    this._updateHold(delta, isActive || (isBag && !!this.holding?.run))
    this._updateOutline()
    this._updateNear()
  }

  // internal

  /** 做出一個物件（還沒放進場景）；prop = 從牆上拿下來的那一支火把的樣板 */
  _create(type, prop) {
    const item = { type, object: ITEM_TYPES[type].build(this._materialsOf(type), prop), body: null, bracket: null, slot: null, fire: null, kickTime: 0, dropTime: 0, dropSpeed: 0, quietTime: 0, noiseTime: 0, pick: 0, from: null }
    this.items.push(item)
    return item
  }

  /** 書頁的材質剛做好：接上火把的燈光 */
  get _lightPage() {
    return material => this.torchLights.applyTo({ page: material })
  }

  _materialsOf(type) {
    const def = ITEM_TYPES[type]
    if (!this.materials[type]) {
      this.materials[type] = def.materials?.(this.dungeon.materials) ?? this.dungeon.materials
      if (def.materials) this.torchLights.applyTo(this.materials[type])
    }
    return this.materials[type]
  }

  /** 載入時先編譯 shader 用（main.js 的 _warmUp）：每一種物件、半透明的形狀、外框各一個 */
  createSamples() {
    return [...Object.entries(ITEM_TYPES).flatMap(([type, def]) => [def.build(this._materialsOf(type)), ...(def.samples?.(this._materialsOf(type), this._lightPage) ?? []), def.ghost?.()]), outlineSample()].filter(Boolean)
  }

  /** 物件撞到東西：發出掉落的聲音；彈跳、滾動時一直碰到，所以隔 0.15 秒才再響（更用力的一下除外） */
  _impact(body, speed, surface) {
    const item = this.items.find(item => item.body === body)
    const isEdge = !!item?.cut
    if (isEdge) {
      // 劍聖投擲的劍撞到牆、地板
      item.isStopped = true
      const back = new THREE.Vector3().copy(item.object.position).sub(item.cutFrom).normalize().negate()
      this.onSpark?.(item.cutFrom.clone(), back, 'weapon', surface)
    }
    if (!item || item.quietTime > 0) return
    if (item.noiseTime > 0) this.onNoise?.(item, item.isThrown)
    if (item.dropTime > 0 && speed < item.dropSpeed * 1.5) return
    item.dropTime = 0.15
    item.dropSpeed = speed
    const position = new THREE.Vector3().copy(body.translation())
    const sound = [isEdge ? 'edge' : ITEM_TYPES[item.type].sound, surface, Math.min(1, speed / 6), { position, cell: this.dungeon.getCell(position.x, position.z) }, item.isThrown ? 1 : DROP_SOUND]
    this.sounds?.drop(...sound)
    this.onDrop?.(item, sound)
  }

  /** 丟出去、打飛的東西打到其他玩家：劍聖投擲的劍 = 刺傷，其他的只有受擊的反應 */
  _hitPerson(body, id, speed, direction) {
    const item = this.items.find(item => item.body === body)
    if (item?.cut) this._pierce(item, id)
    else if (speed > BUMP_SPEED) this.onBump?.(id, direction)
  }

  /** 劍聖投擲的劍：飛的時候劍尖一直朝前；劍尖劃過去的這一段刺到生物 = 傷害一次，掉到地上；撞到牆、地板 = 變成普通的掉落 */
  _pierce(item, id = null) {
    const { body, object } = item
    if (!body) return void (item.cut = 0)
    const forward = new THREE.Vector3().copy(body.linvel())
    const speed = forward.length()
    if (speed > 1) forward.divideScalar(speed)
    else forward.set(0, 1, 0).applyQuaternion(object.quaternion)
    const tip = new THREE.Vector3().copy(body.translation()).addScaledVector(forward, BLADE.tip)
    const hit = this.onPierce?.(item.cutFrom, tip, item.cut, id)
    if (hit) {
      body.setLinvel({ x: forward.x * -1.2, y: 1, z: forward.z * -1.2 }, true)
      body.setAngvel({ x: forward.z * 5, y: 0, z: forward.x * -5 }, true)
      this._strike('edge', hit.surface, 1, tip)
      this.onSpark?.(tip, forward.clone().negate(), 'weapon', hit.surface)
      Object.assign(item, { dropTime: 0.15, dropSpeed: Infinity }) // 同一下也算撞到他：不要再響一次掉落聲
    }
    if (hit || item.isStopped) return void Object.assign(item, { cut: 0, isStopped: false })
    item.cutFrom.copy(tip)
    body.setRotation(object.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, forward), true)
    body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  }

  _addToWorld(item) {
    Object.assign(item, { isThrown: false, cut: 0, isStopped: false })
    this.scene.add(item.object)
    item.body = this.physics.addBody(ITEM_TYPES[item.type].shapes(RAPIER), item.object.position, item.object.quaternion, ITEM_TYPES[item.type].sound)
  }

  /** 牆上的火把 → 物件（位置、樣子都一樣） */
  _takeTorch(torch) {
    const type = torchType(torch)
    const item = this._create(type, torch.prop)
    item.id = `t${torch.key}`
    item.bracket = torch
    torch.matrix.decompose(item.object.position, item.object.quaternion, item.object.scale)
    item.object.position.copy(this._v.set(0, ITEM_TYPES[type].bottom, 0).applyMatrix4(torch.matrix))
    this.scene.add(item.object)
    this.dungeon.takeTorch(torch)
    this.onTorchTaken?.(torch)
    return item
  }

  /** 手上的火把插回空的火把台（哪一支都可以；item = 左手的） */
  _putTorch(torch, item = this.held) {
    if (item === this.held) this.held = null
    else this.offhand = null
    this.inventory.remove(item)
    this._mount(item, torch)
    this.onChange?.()
    this.onAction?.('putTorch')
  }

  /** 固定在火把台上 */
  _mount(item, torch) {
    item.bracket = torch
    item.object.scale.setScalar(1)
    item.object.quaternion.setFromRotationMatrix(torch.matrix)
    item.object.position.set(0, ITEM_TYPES[item.type].bottom, 0).applyMatrix4(torch.matrix)
  }

  /** 手上的物件放到任務的位置：騎士的手、書台桌 */
  _putSlot(slot) {
    const item = this.held
    this.held = null
    this.inventory.remove(item)
    this._fix(item, slot)
    this.sounds?.put()
    this._setTarget(null)
    this.onChange?.()
    this.onAction?.('place')
  }

  /** 固定在任務的位置（沒有物理） */
  _fix(item, slot) {
    item.slot = slot
    slot.item = item
    slot.matrix.decompose(item.object.position, item.object.quaternion, item.object.scale)
    this.scene.add(item.object)
  }

  /** 一個燒著、一個熄滅：可以點燃（手上的與對準的） */
  _isFirePair(target) {
    const isHeld = { torch: true, deadTorch: false }[this.held?.type]
    if (isHeld === undefined || 'use' in target || target.ghost) return false // 柵欄、寶箱、水池、放東西的位置：不是火
    if (!target.object && !target.prop) return target.isLit === false ? isHeld : !isHeld // 篝火、火盆：燒著的點火把，沒火的被火把點
    const isTarget = target.object ? { torch: true, deadTorch: false }[target.type] : target.isLit
    return isTarget === !isHeld
  }

  /** 燒著的火：地上 / 火把台上燒著的火把物件、牆上燒著的火把、燒著的篝火與火盆（出口的藍火不算） */
  _isBurning(target) {
    if (!target || target.isFixed) return false
    if (target.object) return target.type === 'torch' && !!target.fire && target !== this.held
    return this.dungeon.torches.includes(target) && !target.isTaken && target.isLit !== false
  }

  /** 熄滅對準的火（右鍵）：火把換成熄滅的火把（牆上的換成物件插在原本的托架），篝火、火盆交給 main.js（onFireOut） */
  _douse(target) {
    this.sounds?.extinguish([this._place(target)])
    if (target.object) this._change(target, 'deadTorch')
    else if (target.prop) this._change(this._takeTorch(target), 'deadTorch')
    else this.onFireOut?.(target)
    this._setTarget(null)
    this.onChange?.()
    this.onAction?.('extinguish')
  }

  /** 熄滅手上的火把 */
  _extinguish() {
    this.sounds?.extinguish([this._place(this.held)])
    this.changeHeld('deadTorch', 'extinguish')
  }

  /** 點燃熄滅的那一個 */
  _ignite(target) {
    this.sounds?.ignite([this._place(this.held.type === 'deadTorch' ? this.held : target)]) // 點的是手上的火把：從手上；點別的：從那個火
    if (this.held.type === 'deadTorch') {
      this.changeHeld('torch', 'relight')
      return
    }
    if (!target.object && !target.prop) {
      // 沒有火的營火
      this.onFireLit?.(target)
      this._setTarget(null)
      this.onAction?.('relight')
      return
    }
    const item = target.object ? target : this._takeTorch(target) // 牆上的跟牆合併在一起，換成物件插在原本的火把台
    this._change(item, 'torch')
    this._setTarget(null)
    this.onAction?.('relight')
  }

  /** 拿起對準的物件、牆上的火把：空手 = 拿到手上，手上有東西 = 放進背包第一個空格；背包滿了才跟手上的交換位置（火把換火把 = 插上火把台；別的東西不能插在牆上、雕像手上，落在面前） */
  _take(target) {
    const { held } = this
    this._setTarget(null)
    const item = target.object ? target : this._takeTorch(target)
    const { bracket, slot } = item
    const from = poseOf(item)
    if (item.body) this.physics.removeBody(item.body)
    if (item.isSwallowed) item.object.scale.setScalar(1) // 從史萊姆肚子裡拿回來
    item.isSwallowed = false
    item.body = null
    item.bracket = null
    item.slot = null
    if (slot) slot.item = null
    const action = bracket ? 'takeTorch' : 'pick'
    if (held && this.inventory.add(item)) {
      this.flying.push({ item, ...from, time: 0 })
      this.onAction?.(action)
      return
    }
    if (held) this._putDown(held, from, bracket, slot)
    this.inventory.swap(this.selected, item)
    this.syncHand(from)
    this.onAction?.(held && !bracket ? 'swap' : action)
  }

  /** 背包滿了：手上的 item 換到剛拿起來的東西原本的位置（from） */
  _putDown(item, from, bracket, slot) {
    if (bracket && ITEM_TYPES[item.type].isTorch) this._putTorch(bracket, item)
    else if (bracket || slot) this.discard(item)
    else {
      if (item === this.held) this.held = null
      else this.offhand = null
      this.inventory.remove(item)
      item.object.scale.setScalar(1)
      item.object.position.copy(from.position).y += ITEM_TYPES[item.type].bottom
      item.object.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, this.player.yaw)
      this._addToWorld(item)
    }
  }

  /** 撿起來放進背包的：從原本的位置飛到身上、越來越小，到了就收起來 */
  _fly(delta) {
    const { camera } = this
    this.flying = this.flying.filter(fly => {
      fly.time += delta
      const t = Math.min(1, fly.time / FLY_TIME)
      if (t >= 1) {
        this._hide(fly.item)
        return false
      }
      const { object } = fly.item
      const ease = t * t * (3 - 2 * t)
      const to = this._v.set(0.08, -0.42, -0.22).applyQuaternion(camera.quaternion).add(camera.position)
      object.position.lerpVectors(fly.position, to, ease)
      object.position.y += Math.sin(t * Math.PI) * 0.12 // 微微往上拋的弧線
      object.quaternion.copy(fly.quaternion)
      object.scale.setScalar(fly.scale * (1 - ease * 0.65))
      return true
    })
  }

  /** 開始讀條：time 秒後執行 run；onTick = 讀條途中每隔一下呼叫（聲音）；onStart = 開始時呼叫，回傳整段的聲音 { stop }（讀條結束、取消就停；有它就不呼叫 onTick） */
  _startHold(name, run, { time: total = HOLD_TIME, onTick = null, onStart = null, isPress = false, isKept = false, isAimed = !isPress, key = '長按右鍵' } = {}) {
    this.holding = { name, key, run, time: 0, total, onTick, tick: 0, item: this.held, target: isAimed ? this.target : null, isPress, isKept, sound: onStart?.() } // 對著空氣的（喝、熄滅、灑出去）：準心移開不會中斷 // isPress = 要一直按住（放開就取消；isKept = 不用按住，背包裡喝藥水）；isAimed = 準心要一直對著
  }

  /** 讀條：換了物件、點火時移開準心、打開選單就取消（打開背包：蓄力投擲才取消） */
  _updateHold(delta, isActive) {
    const { holding } = this
    if (!holding) return
    if (!isActive || holding.item !== this.held || (holding.target && holding.target !== this.target)) {
      this.stopHold()
      return
    }
    holding.time += delta
    if (holding.isToss) {
      const { isChop, item } = holding
      if (holding.time >= TOSS_TIME) this.holding = { ...(isChop ? { name: '下劈', key: '長按左鍵' } : { name: '投擲', key: '長按中鍵' }), isChop, time: 0, item }
      return
    }
    if (!holding.run) {
      this.onHold?.(Math.min(1, holding.time / THROW.max), holding.name, holding.key)
      return
    }
    if (holding.time > holding.tick) {
      holding.tick += 0.18 + Math.random() * 0.16
      if (!holding.sound) holding.onTick?.()
    }
    this.onHold?.(Math.min(1, holding.time / holding.total), holding.name, holding.key)
    if (holding.time < holding.total) return
    this.stopHold()
    holding.run()
  }

  _startDrink() {
    this.drinking = { item: this.held, time: 0, gulps: 0 }
    this.held.pick = 1
    this.sounds?.pop()
  }

  /** 喝到一半中斷：還是滿的，瓶塞塞回去 */
  _stopDrink() {
    const { item } = this.drinking
    this.drinking = null
    openBottle(item.object, false)
  }

  /** 物件變成另一種：換模型，位置不變（拿在手上、插在火把台、在地上都可以） */
  _change(item, type) {
    const before = item.object
    const { object } = this._create(type)
    this.items.pop() // 只要新的模型，換到原本的物件上
    object.position.copy(before.position)
    object.quaternion.copy(before.quaternion)
    object.scale.copy(before.scale)
    this.scene.remove(before)
    before.traverse(obj => obj.geometry?.dispose())
    const isDoused = item.type === 'torch' && !ITEM_TYPES[type].flame // 熄滅：火留著慢慢縮小（_updateFire 縮到 0 才拿掉）
    if (item.fire && !isDoused) this.torchLights.remove(item.fire)
    if (!isDoused) item.fire = null
    item.isIgniting = item.type === 'deadTorch' && type === 'torch' // 點燃：火從 0 慢慢長大
    item.type = type
    item.object = object
    this.scene.add(object)
  }

  /** 從畫面上拿掉（在背包裡） */
  _hide(item) {
    this.scene.remove(item.object)
    item.object.scale.setScalar(1)
  }

  /** 手上的物件：固定在鏡頭右下方，左手的左右相反（縮小放近一點，靠牆時不會插進牆裡） */
  _followCamera(item, delta) {
    const { hold } = ITEM_TYPES[item.type]
    const { camera } = this
    const { object } = item
    const isLeft = item === this.offhand
    item.pick = Math.min(1, item.pick + delta / (item.pickTime ?? 0.22)) // pickTime：這一次拿出來花幾秒（開場慢慢拿出火把）
    if (item.pick >= 1) item.pickTime = undefined
    const t = 1 - (1 - item.pick) ** 3
    const offset = this._v.set(...hold.position)
    const euler = new THREE.Euler(...hold.rotation)
    if (!item.from) offset.y -= 0.3 * (1 - t)
    if (isLeft) {
      offset.x *= -1
      euler.set(euler.x, -euler.y, -euler.z)
    } else {
      this._poseWeapon(offset, euler)
      this._blendPose(offset, euler, delta)
      const tilt = THREE.MathUtils.smoothstep(this.pourTilt, 0, 1)
      offset.addScaledVector(this._box.set(...POUR_POSE.move), tilt)
      euler.x -= POUR_POSE.angle * tilt
      euler.z += POUR_POSE.side * tilt
      if (this.readLift > 0) {
        // 書舉到面前，書頁朝著臉
        const isThird = !!this.avatar?.isShown
        const far = Math.max(1, READ.wide / camera.aspect) // 畫面比較窄（寬不到高的 wide 倍）：放遠一點，左右才不會超出去
        offset.lerp(isThird ? this._box.set(...READ.third).add(this._box2.set(...hold.position)) : this._box.set(...READ.first).multiplyScalar(far), this.readLift)
        euler.set(THREE.MathUtils.lerp(euler.x, isThird ? READ.tiltThird : READ.tilt, this.readLift), euler.y * (1 - this.readLift), euler.z * (1 - this.readLift))
      }
    }
    if (isLeft && !this.avatar?.isShown) offset.x -= 0.12 * this.readLift // 左手的東西讓開，不要插進書裡
    if (this.drinking && !isLeft) {
      // 舉到嘴邊、瓶口朝自己，越喝瓶底抬得越高，最後放回來
      const { time } = this.drinking
      const up = THREE.MathUtils.smoothstep(time, 0, 0.45) * (1 - THREE.MathUtils.smoothstep(time, DRINK_TIME - 0.3, DRINK_TIME))
      const swallow = Math.sin(time * 14) * 0.003 * up
      offset.lerp(this._box.set(0.01, -0.05 + swallow, -0.21), up)
      euler.x += up * (1.3 + 0.75 * THREE.MathUtils.smoothstep(time, 0.4, DRINK_TIME - 0.35))
      euler.z *= 1 - up
    }
    const isBody = !!this.avatar?.isShown // 第三人稱、自由視角（P）：拿在人物的手上（實際大小），見 character/avatar.js
    const scale = isBody ? 1 : hold.scale
    const shift = !isLeft && this.swing?.aim ? this._aimShift(item, hold, scale, isBody) : null
    let position, quaternion
    if (isBody) this.avatar.holdPose(offset, euler, (position = this._box2.set(0, 0, 0)), (quaternion = this._q), hold.position, isLeft)
    else {
      const flinch = flinchOf(this.player?.hurt) // 被打到：手往下一震
      offset.y -= flinch * 0.04
      euler.x += flinch * 0.12
      position = offset.applyQuaternion(camera.quaternion).add(camera.position)
      quaternion = this._q.setFromEuler(euler).premultiply(camera.quaternion)
    }
    if (shift) position.add(shift)
    if (item.from) {
      object.position.lerpVectors(item.from.position, position, t)
      object.quaternion.slerpQuaternions(item.from.quaternion, quaternion, t)
      object.scale.setScalar(THREE.MathUtils.lerp(item.from.scale, scale, t))
    } else {
      object.position.copy(position)
      object.quaternion.copy(quaternion)
      object.scale.setScalar(scale)
    }
  }

  /** 揮擊時手上的東西要多移動多少（世界座標），打中的那一刻才會剛好經過目標（swing.aim） */
  _aimShift(item, hold, scale, isBody) {
    const { swing, camera, avatar } = this
    const t = swing.time / swing.length
    const hits = swing.hits ?? BLADE[swing.kind]?.hits ?? SWING_HITS
    const at = hits.reduce((best, hit) => (Math.abs(hit - t) < Math.abs(best - t) ? hit : best))
    const { smoothstep } = THREE.MathUtils
    const weight = t < at ? smoothstep(t, at - AIM.before, at) : 1 - smoothstep(t, at, at + AIM.after)
    const shift = new THREE.Vector3()
    if (weight <= 0) return shift
    // 打中那一刻的姿勢
    const offset = new THREE.Vector3(...hold.position)
    const euler = new THREE.Euler(...hold.rotation)
    const { throwLift } = this
    this.swing = { ...swing, time: at * swing.length }
    this._poseWeapon(offset, euler)
    this.swing = swing
    this.throwLift = throwLift
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const from = new THREE.Vector3() // 從哪裡看：第一人稱 = 眼睛，第三人稱 = 肩膀
    if (isBody) {
      avatar.holdPose(offset, euler, position, quaternion, hold.position)
      avatar.joints.rightArm.getWorldPosition(from)
    } else {
      position.copy(offset).applyQuaternion(camera.quaternion).add(camera.position)
      quaternion.setFromEuler(euler).premultiply(camera.quaternion)
      from.copy(camera.position)
    }
    const tip = new THREE.Vector3(0, (AIM.tip[item.type] ?? 0) * scale, 0).applyQuaternion(quaternion).add(position)
    shift.copy(this._aimPoint(isBody)).sub(from).setLength(tip.distanceTo(from)).add(from).sub(tip)
    return shift.clampLength(0, AIM.max).multiplyScalar(weight)
  }

  /** 往哪裡打（世界座標）：swing.aim 是眼睛的座標；別的玩家的手 = 他自己的眼睛 */
  _aimPoint(isBody) {
    const point = new THREE.Vector3(...this.swing.aim)
    if (!isBody) return point.applyQuaternion(this.camera.quaternion).add(this.camera.position)
    const { body } = this.avatar
    const eye = new THREE.Vector3().copy(body.position)
    eye.y += body.eye ?? body.eyeHeight
    return point.applyEuler(new THREE.Euler(body.pitch, body.yaw, 0, 'YXZ')).add(eye)
  }

  /** 揮擊要對準哪裡：會打到的人、史萊姆的身體中心，不然 = 最近的物件，都沒有 = 準心；打完最後一下就不再跟 */
  _updateAim(forward) {
    const { swing, camera } = this
    if (swing.count >= swing.hits.length) return
    let near = this.onAim?.(camera.position, forward, swing.reach) ?? null
    this.items.forEach(item => {
      if (!item.body) return
      const to = this._v.subVectors(item.object.position, camera.position)
      const distance = to.length()
      if (distance <= swing.reach && to.dot(forward) >= distance * 0.8 && distance < (near?.distance ?? Infinity)) near = { distance, at: item.object.position }
    })
    const aim = near ? near.at.clone().sub(camera.position).applyQuaternion(this._q.copy(camera.quaternion).invert()) : new THREE.Vector3(0, 0, -AIM.far)
    swing.aim = aim.toArray()
  }

  /** 左鍵：揮擊（每種物件都可以；武器揮得比較大、比較有力），空手 = 出拳；劍聖 = 連砍，charge 0 ~ 1 = 蓄力的下劈 */
  _startSwing(charge = null) {
    const item = this.held ?? null
    const isWeapon = !!ITEM_TYPES[item?.type]?.isWeapon
    const { length, chain, power, reach } = !item ? SWING.fist : isWeapon ? SWING.weapon : SWING.other
    this.swing = { time: 0, length, chain, power, reach, isWeapon, item, hits: SWING_HITS, count: 0, scale: 1 }
    if (this.isBlade) Object.assign(this.swing, charge === null ? { kind: 'slash', ...BLADE.slash } : { kind: 'chop', ...BLADE.chop, charge, power: 0.7 + charge * 0.3, scale: THREE.MathUtils.lerp(...BLADE.scale, charge) })
    this.sounds?.swing(this.swing.power)
    this.onAction?.('swing')
  }

  /** 揮擊途中：手上的東西劃過前面的那一刻，打飛前方地上的物件；打到東西：發出聲音（_strike）、火花 */
  _swing(delta) {
    const { swing, camera } = this
    swing.time += delta
    const t = swing.time / swing.length
    const isSame = (this.held ?? null) === swing.item
    if (isSame && t >= swing.chain && this._chain()) return
    if (!isSame || t >= 1) {
      this.swing = null
      return
    }
    if (swing.kind === 'slash' && !swing.isSecond && t > BLADE.slash.half) {
      swing.isSecond = true
      this.sounds?.swing(swing.power)
    }
    const forward = this._forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    this._updateAim(forward)
    if (!(t >= swing.hits[swing.count])) return
    const isCombo = swing.count++ > 0
    let touched = null // 打到的物件裡最近的 { distance, surface }
    this.items.forEach(item => {
      if (!item.body) return
      const to = this._v.subVectors(item.object.position, camera.position)
      const dist = to.length()
      if (dist > swing.reach || to.dot(forward) < dist * 0.8) return
      if (!touched || dist < touched.distance) touched = { distance: dist, surface: ITEM_TYPES[item.type].surface, sound: ITEM_TYPES[item.type].sound, at: item.object.position.clone() }
      const speed = 2.5 + swing.power * 5
      this.physics.push(item.body, { x: forward.x * speed, y: 1.5 + swing.power * 1.5, z: forward.z * speed })
      this.physics.setFlying(item.body, true)
      item.body.setAngvel({ x: Math.random() * 8 - 4, y: Math.random() * 8 - 4, z: Math.random() * 8 - 4 }, true)
    })
    const creature = this.onStrike?.(camera.position, forward, swing.reach, { scale: swing.scale, isCombo, isPush: swing.count === swing.hits.length })
    if (creature && !(touched?.distance < creature.distance)) touched = creature
    const hit = touched ?? this._hitSurface(camera.position, forward, swing.reach)
    if (!hit) return
    const at = hit.at ?? camera.position.clone().addScaledVector(forward, hit.distance)
    const { attackSound, sound } = ITEM_TYPES[swing.item?.type] ?? { sound: 'fist' }
    this._strike(attackSound ?? sound, hit.sound ?? hit.surface, swing.power, at)
    this.onSpark?.(at, forward.clone().negate(), !swing.item ? 'fist' : swing.isWeapon ? 'weapon' : 'item', hit.surface)
    this.onKnock?.()
  }

  /** 打到東西的聲音：打人的（from）+ 被打到的（to）；別台也聽得到 */
  _strike(from, to, power, at) {
    this.sounds?.hit(from, to, power)
    this.onHit?.(at, from, to, power)
  }

  /** 揮得差不多了：有預約的攻擊、按著右鍵 = 直接接過去，不用等收回來；回傳有沒有接 */
  _chain() {
    const { queued } = this
    if (!queued && !this.isBlockWanted) return false
    this.swing = null
    this.queued = null
    if (!queued) this.isBlocking = true
    else if (queued.item === (this.held ?? null)) {
      const { item, time, isReleased } = queued
      if (!this.isBlade || (isReleased && time < TOSS_TIME)) this._startSwing()
      else if (isReleased) this._startSwing((time - TOSS_TIME) / THROW.max)
      else this.holding = { isToss: true, isChop: true, time, item } // 還按著：接著蓄力
    }
    return true
  }

  /** 前方打到的場景 { distance, surface }：固定形狀，或會動的鐵柵欄、寶箱蓋子（不在物理世界裡），取近的；牆上的火把也沒有物理形狀：碰到它後面的牆 = 打到火把（木頭）、火把台（鐵）；沒打到 = null */
  _hitSurface(origin, direction, max) {
    const hit = this.physics.hit(origin, direction, max)
    const moving = this.quests?.hitMoving(origin, direction, hit?.distance ?? max)
    if (moving || !hit) return moving ?? hit
    const ray = new THREE.Ray(origin, direction)
    const at = new THREE.Vector3()
    const torch = this.dungeon.torches.find(({ prop, matrix }) => prop && at.set(0, 0.3, 0).applyMatrix4(matrix).distanceTo(origin) < hit.distance + 0.2 && ray.distanceToPoint(at) < 0.25)
    if (!torch) return hit
    const isWood = !torch.isFixed && (!torch.isTaken || this.items.some(item => item.bracket === torch))
    return { ...hit, surface: isWood ? 'wood' : 'metal' }
  }

  /**
   * 揮擊、投擲的動作（每種物件都一樣，武器的幅度比較大）
   * - 揮擊：從右上往左下揮過去，再回到原位
   * - 投擲蓄力：手舉到肩膀上方、越來越往後，東西往後仰，蓄滿了微微顫抖
   */
  _poseWeapon(offset, euler) {
    const { swing, holding } = this
    const { smoothstep, lerp } = THREE.MathUtils
    // 施法：舉高、稍微往中間
    offset.x -= 0.06 * this.castLift
    offset.y += 0.26 * this.castLift
    this.throwLift = 0
    const { blockLift, blockShake = 0 } = this
    if (blockLift > 0) {
      // 格擋：劍斜斜橫在面前；擋下攻擊時震一下
      offset.lerp(this._box.set(...BLOCK_POSE.move), blockLift)
      const shake = Math.sin(blockShake * 30) * blockShake
      offset.z += blockShake * 0.07
      offset.y += shake * 0.012
      euler.set(lerp(euler.x, BLOCK_POSE.turn[0], blockLift), lerp(euler.y, BLOCK_POSE.turn[1], blockLift), lerp(euler.z, BLOCK_POSE.turn[2] + shake * 0.08, blockLift))
    }
    if (swing?.kind === 'slash') {
      // X 形連砍：右上 → 左下，再左上 → 右下
      const t = swing.time / swing.length
      const { half, back: end } = BLADE.slash
      const [s, k] = t < half ? [1, t / half] : [-1, (t - half) / half]
      const cut = smoothstep(k, 0.05, 0.95)
      const back = smoothstep(t, end, 1)
      const mix = (from, to) => lerp(lerp(from, to, cut), 0, back)
      offset.x += s > 0 ? mix(0.08, -0.5) : mix(-0.56, 0.06)
      offset.y += mix(0.3, -0.06)
      offset.z += mix(0.04, -0.14)
      euler.x += mix(0.7, -0.75)
      euler.y += s * mix(-0.2, 0.3)
      euler.z += s > 0 ? mix(-0.7, 1.45) : mix(0.9, -1.35)
    } else if (swing?.kind === 'chop' || (holding?.isChop && !holding.isToss)) {
      // 下劈：劍舉到正中間，蓄力越久舉得越高、越往後仰；放開從那裡直直劈下來
      const t = swing ? swing.time / swing.length : 0
      const power = swing ? swing.charge ?? 1 : Math.min(1, holding.time / THROW.max)
      const up = swing ? 1 : smoothstep(holding.time, 0, 0.3)
      const cut = smoothstep(t, 0, 0.43)
      const back = smoothstep(t, BLADE.chop.back, 1)
      const shake = !swing && holding.time > THROW.max ? Math.sin(holding.time * 45) * 0.0025 : 0
      const pose = (from, to, rest) => lerp(rest, lerp(from, to, cut), up * (1 - back))
      const [x, y, z] = this._box.set(...CHOP_POSE.high).sub(this._box2.set(...CHOP_POSE.low)).multiplyScalar(power).add(this._box2).toArray()
      offset.set(pose(x, CHOP_POSE.end[0], offset.x) + shake, pose(y, CHOP_POSE.end[1], offset.y), pose(z, CHOP_POSE.end[2], offset.z))
      euler.set(pose(lerp(...CHOP_POSE.tilt, power), CHOP_POSE.down, euler.x), pose(CHOP_POSE.roll, CHOP_POSE.roll, euler.y), pose(0, 0, euler.z))
      this.throwLift = 0
    } else if (swing) {
      const t = swing.time / swing.length
      const cut = smoothstep(t, 0.05, swing.isWeapon ? 0.6 : 0.5) // 揮下去
      const back = smoothstep(t, swing.isWeapon ? 0.7 : 0.6, 1) // 收回來
      const start = swing.isWeapon ? 0.8 : 0.5 // 從多高開始揮（點一下沒有蓄力：從半空中開始）
      const size = swing.isWeapon ? 1 : 0.65
      const mix = (from, to) => lerp(lerp(from * start, to, cut), 0, back) * size
      offset.x += mix(0.1, -0.5)
      offset.y += mix(0.28, -0.02)
      offset.z += mix(0.08, -0.16)
      euler.x += mix(0.75, -0.75)
      euler.y += mix(-0.2, 0.3)
      euler.z += mix(-0.7, 1.45)
    } else if (holding && !holding.run && !holding.isToss) {
      const up = smoothstep(holding.time, 0, WINDUP.up) // 先舉高
      const back = smoothstep(holding.time, 0, THROW.max) // 再越來越往後
      const shake = holding.time > THROW.max ? Math.sin(holding.time * 45) * 0.0025 : 0 // 蓄滿了：微微顫抖
      if (this.avatar?.isShown) offset.add(this._box.set(WINDUP.third[0] * up, WINDUP.third[1] * up, WINDUP.third[2] * back))
      else offset.set(lerp(offset.x, WINDUP.first[0], up), lerp(offset.y, WINDUP.first[1], up), lerp(Math.min(offset.z, lerp(offset.z, -0.5, up)), WINDUP.first[2], back))
      offset.x += shake
      euler.x = lerp(euler.x, WINDUP.tilt, up * 0.4 + back * 0.6)
      euler.y *= 1 - up
      this.throwLift = up
    }
  }

  /** 動作接動作（開始揮、連砍的第二下、接下一次攻擊、接格擋）：從上一個姿勢平順地移過去，不會突然跳過去；別的玩家的也是。只有劍 */
  _blendPose(offset, euler, delta) {
    const { swing, held } = this
    const stage = swing ? `${swing.kind}${swing.kind === 'slash' && swing.time >= swing.length * BLADE.slash.half ? 2 : 1}` : ''
    const pose = (this.pose ??= { at: new THREE.Vector3(), turn: new THREE.Quaternion(), from: new THREE.Vector3(), fromTurn: new THREE.Quaternion(), left: 0 })
    const turn = new THREE.Quaternion().setFromEuler(euler)
    if (pose.item !== held || !ITEM_TYPES[held?.type]?.isSword) pose.left = 0
    else if (stage !== pose.stage || (swing && swing.time < pose.time - 0.15)) {
      pose.from.copy(pose.at)
      pose.fromTurn.copy(pose.turn)
      pose.left = BLEND
    }
    Object.assign(pose, { item: held, stage, time: swing?.time ?? 0, left: Math.max(0, pose.left - delta) })
    if (pose.left) {
      const weight = THREE.MathUtils.smoothstep(pose.left / BLEND, 0, 1)
      offset.lerp(pose.from, weight)
      euler.setFromQuaternion(turn.slerp(pose.fromTurn, weight))
    }
    pose.at.copy(offset)
    pose.turn.copy(turn)
  }

  /** 格擋的動作：劍舉到面前、收回來 */
  _updateBlock(delta) {
    this.blockLift = THREE.MathUtils.damp(this.blockLift ?? 0, this.isBlocking ? 1 : 0, 22, delta)
    if (!this.isBlocking && this.blockLift < 0.002) this.blockLift = 0
    this.blockShake = Math.max(0, (this.blockShake ?? 0) - delta * 4)
  }

  /** 有沒有擋下來：正在格擋，而且攻擊從自己前方 180 度來；(x, z) = 被往哪個方向打退 */
  block({ x, z }) {
    if (!this.isBlocking || x * Math.sin(this.player.yaw) + z * Math.cos(this.player.yaw) < 0) return false
    this.blockShake = 1
    this.sounds?.block()
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion)
    this.onSpark?.(this.camera.position.clone().addScaledVector(forward, 0.75).add(new THREE.Vector3(0, -0.12, 0)), forward, 'weapon', 'metal')
    return true
  }

  /** 讀書台桌上的書：書留在原地，鏡頭靠過去（deskView） */
  _readDesk(book) {
    const { position, yaw, pitch } = this.player
    Object.assign(this, { reading: book, deskBook: book, deskAt: { x: position.x, z: position.z, yaw, pitch } })
  }

  /** 正在讀的是書台桌上的那一本 */
  get isDeskReading() {
    return !!this.reading && this.reading === this.deskBook
  }

  /** 書舉到面前多少（0 ~ 1），書台桌上的 = 鏡頭靠過去多少 */
  get readAmount() {
    return this.isDeskReading ? this.deskLift : this.readLift
  }

  /** 讀書台桌上的書：鏡頭從 view（平常看的位置）靠到書的正上方，跟拿在手上讀的時候看起來一樣大；沒有在讀 = 照原本的 */
  deskView(view) {
    if (!this.deskLift || !this.deskBook) return view
    const from = view ?? this.camera
    const t = THREE.MathUtils.smoothstep(this.deskLift, 0, 1)
    const far = Math.max(1, READ.wide / this.camera.aspect)
    const { object } = this.deskBook
    object.updateWorldMatrix(true, false)
    const pose = new THREE.Matrix4().makeRotationX(READ.tilt).setPosition(new THREE.Vector3(...READ.first).multiplyScalar(far * READ.desk)).invert()
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    pose.premultiply(new THREE.Matrix4().compose(object.getWorldPosition(position), object.getWorldQuaternion(quaternion), new THREE.Vector3(1, 1, 1))).decompose(position, quaternion, new THREE.Vector3())
    return { position: position.lerp(from.position, 1 - t), quaternion: quaternion.slerp(from.quaternion, 1 - t) }
  }

  /** 走動、書被拿走、倒地 = 不讀了；讀的時候視角不動 */
  _updateDesk(delta) {
    if (this.isDeskReading) {
      const { deskAt, deskBook, player } = this
      if (!deskBook.slot || this.isHandsFull || Math.hypot(player.position.x - deskAt.x, player.position.z - deskAt.z) > 0.15) this.reading = null
      else Object.assign(player, { yaw: deskAt.yaw, pitch: deskAt.pitch })
    }
    this.deskLift = THREE.MathUtils.damp(this.deskLift, this.isDeskReading ? 1 : 0, READ.speed, delta)
    if (!this.isDeskReading && this.deskLift < 0.002) Object.assign(this, { deskLift: 0, deskBook: null })
  }

  /** 閱讀：書慢慢舉到面前、放下；換了手上的東西、兩手沒空 = 直接闔上 */
  _updateReading(delta) {
    if (this.player) this._updateDesk(delta)
    if (!this.isDeskReading && (this.reading !== this.held || this.isHandsFull)) this.reading = null
    if (!ITEM_TYPES[this.held?.type]?.isReadable) this.readLift = 0
    else this.readLift = THREE.MathUtils.damp(this.readLift, this.reading === this.held ? 1 : 0, READ.speed, delta)
    if (this.reading !== this.held && this.readLift < 0.002) this.readLift = 0
    // 翻頁：書稍微闔起來，中間換成那一頁（readPage = 現在第幾頁、pageTo = 要翻到第幾頁；別的玩家的書也是）
    const book = this.isDeskReading ? this.reading : this.held
    if (!book || (!book.turnTime && (book.pageTo ?? 0) === (book.readPage ?? 0))) return
    book.turnTime = (book.turnTime ?? 0) + delta
    if (book.turnTime >= READ.turn / 2) book.readPage = book.pageTo
    if (book.turnTime >= READ.turn) book.turnTime = 0
  }

  /** 書現在的樣子：書台桌上 = 打開（getLook：可以學技能時發光）、正在讀 = 打開、其他 = 闔上；讀過的內容不再發光 */
  _updateBook(item) {
    if (!ITEM_TYPES[item.type].isReadable) return
    const lift = item === this.held ? this.readLift : 0
    const state = item.slot ? item.slot.getLook?.() ?? 'open' : lift > READ.open ? 'read' : 'closed'
    const pages = state === 'closed' ? [] : pagesOf(this.quests.contentOf(item))
    const content = pages[item.readPage ?? 0] ?? pages[0]
    const turn = item.turnTime ? 1 - 0.3 * Math.sin((item.turnTime / READ.turn) * Math.PI) : 1
    setBook(item.object, state, {
      pages: content && pageMaterials(content, this._lightPage),
      spread: item.slot ? turn : THREE.MathUtils.smoothstep(lift, READ.open, 0.95) * turn,
      isDull: !!this.quests?.isKnown(item),
      kind: this.quests?.bookKind(item),
    })
  }

  /** 倒聖水、土壤：按住右鍵時瓶子慢慢往前倒，倒出去後停一下再收回來；放開（取消）就直接收回來 */
  _updatePour(delta) {
    const { held, pourItem } = this
    if (pourItem !== held) {
      // 途中換手、放下：瓶塞塞回去
      if (pourItem && ITEM_TYPES[pourItem.type].pour) openBottle(pourItem.object, false)
      this.pourItem = held
      this.pourTilt = 0
      this.pourStay = 0
    }
    const isPouring = !!held && !!ITEM_TYPES[held.type].pour && !!this.holding?.isPress
    if (isPouring) this.pourTilt = Math.min(1, this.pourTilt + delta / POUR_TIME)
    else if (this.pourStay > 0) {
      this.pourStay -= delta
      this.pourTilt = 1
    } else this.pourTilt = Math.max(0, this.pourTilt - delta / POUR_POSE.back)
  }

  /** 喝藥水：液體越來越少，喝完變成空瓶 */
  _drink(delta) {
    const { drinking, held } = this
    drinking.time += delta
    const ratio = THREE.MathUtils.clamp((drinking.time - 0.45) / (DRINK_TIME - 0.85), 0, 1)
    pourLiquid(held.object, 1 - ratio)
    if (ratio > drinking.gulps / 4 && drinking.gulps < 4) {
      drinking.gulps++
      this.sounds?.gulp()
    }
    if (drinking.time < DRINK_TIME) return
    this.drinking = null
    held.type = ITEM_TYPES[held.type].drink
    this.onChange?.()
    this.onAction?.('drink')
  }

  /** 燒著的火把：看得到時有火焰與燈光（收在背包裡沒有），位置跟著物件；剛熄滅的火把：火還跟著，慢慢縮到 0 才拿掉 */
  _updateFire(item) {
    const isDousing = !ITEM_TYPES[item.type].flame && !!item.fire
    const flame = ITEM_TYPES[item.type].flame ?? (isDousing ? ITEM_TYPES.torch.flame : null)
    if (!flame) return
    const { object } = item
    if (!object.parent || (isDousing && item.fire.grow <= 0)) {
      if (item.fire) this.torchLights.remove(item.fire)
      item.fire = null
      return
    }
    if (isDousing) item.fire.goal = 0
    const cell = this.dungeon.getCell(object.position.x, object.position.z)
    item.fire ??= this.torchLights.addMoving(cell ?? this.dungeon.layout.cells[0], item.isIgniting)
    item.isIgniting = false
    const { fire } = item
    const isHeld = this.isInHand(item)
    if (cell) fire.cell = cell
    fire.isHeld = isHeld // 低、中畫質：拿在手上的即時算光，掉在地上停住的存進 3D 貼圖（torchLighting.js）
    object.updateMatrixWorld()
    fire.position.copy(flame).applyMatrix4(object.matrixWorld)
    fire.size = isHeld ? object.scale.x * 0.75 : object.scale.x
    fire.power = 1 // 手上、地上、插在牆上的都跟牆上原本的火把一樣亮
    // 光的位置：拿著時靠近自己（貼著牆走、火把本身才不會一片死白），在地上時高一點（照得遠）
    if (isHeld && this.avatar?.isShown) fire.light.copy(fire.position).y += 0.2 // 第三人稱：火把在人物手上
    else if (isHeld) fire.light.set(item === this.held ? 0.1 : -0.1, 0.3, 0.2).applyQuaternion(this.camera.quaternion).add(this.camera.position)
    else if (item.bracket) fire.light.copy(fire.position).addScaledVector(item.bracket.normal, 0.15).y += 0.08
    else fire.light.copy(fire.position).y += 0.25
  }

  /** 準心附近、拿得到、沒被擋住的東西（list 的其中一個，預設 = 可以互動的） */
  _findTarget(list = this._nearby()) {
    const { camera } = this
    const forward = this._forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    let best = null
    let bestOff = Infinity
    const check = (target, position, aim = this.aim, cover = 0.15, reach = this.reach) => {
      const to = this._v.subVectors(position, camera.position)
      const dist = to.length()
      const along = to.dot(forward)
      if (dist > reach || along <= 0) return
      const off = Math.sqrt(Math.max(0, dist * dist - along * along))
      if (off > aim || off > bestOff) return
      if (this.physics.distance(camera.position, to.divideScalar(dist), dist) < dist - cover) return // 隔著牆、石頭
      best = target
      bestOff = off
    }
    list.forEach(target => {
      if (target.object) {
        const { aim, span } = ITEM_TYPES[target.type]
        if (!span) check(target, target.object.position, aim, target.slot?.cover)
        else for (let k = 0; k <= 8; k++) check(target, this._box.set(0, THREE.MathUtils.lerp(...span, k / 8), 0).applyMatrix4(target.object.matrixWorld), aim, target.slot?.cover) // 長的東西（劍）：整條都對得到
      }
      else if (!target.prop) check(target, target.position, target.aim ?? 0.45, target.cover ?? FIRE_RADIUS, target.range)
      else {
        const { bottom, aim } = ITEM_TYPES[torchType(target)]
        check(target, this._box.set(0, bottom, 0).applyMatrix4(target.matrix), aim)
      }
    })
    return best
  }

  /**
   * 附近可以互動的東西：地上、火把台上、雕像手上的物件，牆上的火把，任務的東西；拿著火把時有空的火把台，拿著熄滅的火把時有篝火、火盆
   * isAll = 現在不能互動的也算（只看名字用）：全部的篝火、火盆、牆上的火把
   */
  _nearby(isAll = false) {
    const { x, z } = this.camera.position
    const isClose = p => Math.hypot(p.x - x, p.z - z) < this.nearRange
    const items = this.items.filter(item => (item.body || item.bracket || item.slot || item.isSwallowed) && isClose(item.object.position)) // isSwallowed = 在史萊姆肚子裡（拿得回來）
    const held = this.held?.type
    const isHoldingTorch = !!held && ITEM_TYPES[held].isTorch
    const isUsable = torch => {
      if (!torch.prop) return torch.sit || torch.isLit !== false || held === 'torch' // 篝火、火盆：燒著的 = 借火或熄滅、沒火的 = 拿燒著的火把點燃
      if (torch.isFixed) return held === 'deadTorch' // 出口的藍火：拿不下來，只能借火
      return !torch.isTaken || (isHoldingTorch && !this.items.some(item => item.bracket === torch))
    }
    const quests = this.quests?.getTargets(held).filter(target => isClose(target.position) && (isAll || !target.isPassive)) ?? [] // isPassive = 只顯示名字（史萊姆：沒拿聖水瓶）
    return [...items, ...this.dungeon.torches.filter(torch => isClose(torch.position) && (isAll ? !torch.isTaken : isUsable(torch))), ...quests]
  }

  /** 準心的提示：'' = 附近沒有東西、'near' = 附近有、'seen' = 在畫面裡看得到；同一個圖塊裡的才算，牆另一邊的不算 */
  _updateNear() {
    const { camera } = this
    const cell = this.dungeon.getCell(camera.position.x, camera.position.z)
    const room = cell ? roomOf(cell) : [] // 同一間房間裡的才算
    const places = this.isHandsFull ? [] : this._nearby().map(({ object, position }) => object?.position ?? position).filter(p => room.includes(this.dungeon.getCell(p.x, p.z)))
    camera.updateMatrixWorld()
    const isSeen = p => {
      const { x, y, z } = this._v.copy(p).project(camera)
      if (Math.abs(x) > 1 || Math.abs(y) > 1 || z > 1) return false
      const to = this._v.subVectors(p, camera.position)
      const dist = to.length()
      return this.physics.distance(camera.position, to.divideScalar(dist), dist) > dist - FIRE_RADIUS
    }
    const near = !places.length ? '' : places.some(isSeen) ? 'seen' : 'near'
    if (near === this.near) return
    this.near = near
    this.onNear?.(near)
  }

  /** target = 可以互動的（外框發亮）；seen = 不能互動、只是看著的（只顯示名字） */
  _setTarget(target, seen = null) {
    const shown = target ?? seen
    const name = !shown ? '' : shown.label ?? (shown.isTaken ? '火把台' : shown.name ? shown.name + (shown.isLit === false ? '（沒有火）' : '') : shown.object ? this.nameOf(shown) : ITEM_TYPES[torchType(shown)].name)
    const actions = this._actions(target)
    const state = [name, ...actions.map(action => action.key + action.name)].join()
    if (state !== this.targetState) this.onTarget?.(name, actions) // 同一個東西，手上的物件換了提示也可能不同
    this.targetState = state
    this.target = target
    this._updateOutline()
  }

  /** 對準的東西的外框；正在讀條、蓄力投擲時不顯示，停下來才再出現 */
  _updateOutline() {
    const { holding } = this
    const target = (holding && !holding.isToss) || this.target === this.carrying ? null : this.target
    if (target === this.outlined) return
    const show = (item, isVisible) => {
      const mesh = item?.ghost ?? item?.object?.getObjectByName('outline')
      if (mesh) mesh.visible = isVisible
    }
    show(this.outlined, false)
    show(target, true)
    // 其他的（篝火、寶箱、柵欄、水池…）：對準時才做外框，移開就拿掉（幾何有快取）；anchor = 掛在會動的東西上
    this.bigOutline?.removeFromParent()
    this.bigOutline = target?.shape ? fireOutline(target) : (target?.getOutline ?? target?.slot?.getOutline)?.()
    if (this.bigOutline) (target.anchor ?? this.scene).add(this.bigOutline)
    this.outlined = target
    const isTorch = !!target?.prop
    this.torchOutline.visible = isTorch
    if (!isTorch) return
    this.torchOutline.material.opacity = target.isTaken ? 0.3 : 1 // 空的火把台：半透明的火把形狀，表示可以放這裡
    this.torchOutline.matrix.copy(target.matrix)
    this.torchOutline.matrixWorldNeedsUpdate = true
  }

  /** 走路碰到地上的物件：往前輕輕踢一下 */
  _kick(delta) {
    const { position, velocity } = this.player
    const speed = Math.hypot(velocity.x, velocity.z)
    this.items.forEach(item => {
      item.kickTime -= delta
      if (!item.body || item.kickTime > 0 || speed < 0.5) return
      const to = this._v.subVectors(item.object.position, position)
      if (Math.abs(to.y) > 0.4) return
      to.y = 0
      const dist = to.length()
      if (dist > 0.34 || to.x * velocity.x + to.z * velocity.z <= 0) return
      const push = Math.min(1.3, speed * 0.45)
      const direction = dist > 0.01 ? to.divideScalar(dist) : to.copy(velocity).setY(0).normalize()
      this.physics.push(item.body, { x: direction.x * push, y: 0.35, z: direction.z * push })
      item.kickTime = 0.5
    })
  }

  /** 找放置的位置（世界座標，底部）；找不到 = null */
  _findPlace({ type, near = 'center', isSpotOnly = false }, tile, rng) {
    const { layout } = this.dungeon
    const kinds = SPOT_KINDS[near]
    const fits = s => kinds?.includes(s.kind)
    const { cell, colliders, spots } = tile
    const { radius } = ITEM_TYPES[type]
    const inner = layout.tileSize / 2 - 1.8 // 離牆一點距離
    const isFarFromItems = (x, z) => this.items.every(item => !item.body || Math.hypot(item.object.position.x - x, item.object.position.z - z) > 0.35) && this.keepOut.every(k => Math.hypot(k.x - x, k.z - z) > k.r)

    if (kinds) {
      const spot = rng.shuffle(spots.filter(fits)).find(({ position: p }) => isFarFromItems(p.x, p.z))
      if (spot) return Object.assign(spot.position.clone().setY(spot.position.y + 0.01), { yaw: spot.yaw }) // yaw = 要轉到哪個方向（沒有 = 隨便）
      if (isSpotOnly) return null
    }

    // 目標位置（圖塊座標；東 = -x、北 = +z）
    const target = new THREE.Vector3()
    // 只靠真的有牆的那幾面（整面打通的那一邊是房間的中間）
    const isWall = d => !cell.openings?.[d.key]?.isGone
    if (near === 'wall' || kinds) {
      const u = rng.range(-inner, inner)
      const d = rng.pick(DIRS.filter(isWall).length ? DIRS.filter(isWall) : DIRS)
      target.set(d.x * inner + d.z * u, 0, d.z * inner - d.x * u)
    } else if (near === 'corner') {
      const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].filter(([sx, sz]) => DIRS.filter(d => d.x === sx || d.z === sz).every(isWall))
      const [sx, sz] = rng.pick(corners.length ? corners : [[1, 1], [1, -1], [-1, 1], [-1, -1]])
      target.set(inner * sx, 0, inner * sz)
    }
    else if (near !== 'center') target.set(-(near.east ?? 0), 0, near.north ?? 0)

    // 從目標一圈一圈往外找，第一個空位就是最近的
    for (let ring = 0; ring * 0.25 < layout.tileSize; ring++) {
      const start = rng.range(0, Math.PI * 2)
      const count = ring ? ring * 6 : 1
      for (let k = 0; k < count; k++) {
        const a = start + (k / count) * Math.PI * 2
        const x = target.x + Math.cos(a) * ring * 0.25
        const z = target.z + Math.sin(a) * ring * 0.25
        if (Math.max(Math.abs(x), Math.abs(z)) > inner + 0.2) continue
        const [wx, wz] = [x + cell.x, z + cell.z]
        const isFree = colliders.every(c => c.type === 'slope' ? Math.hypot(c.x - wx, c.z - wz) > c.half + c.side : c.type === 'rect' ? Math.hypot(c.x - wx, c.z - wz) > Math.hypot(c.hw, c.hd) + radius : c.type !== 'circle' || Math.hypot(c.x - wx, c.z - wz) > Math.max(c.r, c.dome?.r ?? 0) + radius)
        if (isFree && isFarFromItems(wx, wz)) return new THREE.Vector3(wx, 0.02, wz)
      }
    }
    return null
  }
}

/** 物件現在的位置、轉向、大小（移到手上、背包的動畫從這裡開始）；沒有物件 = null */
function poseOf(item) {
  return item && { position: item.object.position.clone(), quaternion: item.object.quaternion.clone(), scale: item.object.scale.x }
}

/** 牆上的火把拿下來是哪一種物件 */
function torchType(torch) {
  return torch.isLit ? 'torch' : 'deadTorch'
}

