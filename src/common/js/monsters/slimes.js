import * as THREE from 'three'
import { DIRS } from '../dungeon/layout.js'
import { onSlope, onRect } from '../player/firstPersonController.js'
import { slimeOutline } from '../items/targetOutline.js'
import { SoilSpill } from '../items/soilSpill.js'
import { ITEM_TYPES, SLIME_CORE } from '../items/itemTypes.js'
import { damageOf } from '../player/vitals.js'

/**
 * 生怪的規則（main.js 的倒數計時剩 startAt 秒以下才開始）
 * - 找位置：亮度 < dark、離玩家 minDistance 公尺以外、有一塊完整的 floor × floor 公尺地板（沒有牆、擺設、石堆；石堆裡面的亮度不準）
 * - 聖水（按住右鍵灑出去，不用對準）：水滴噴到史萊姆附近就有效，史萊姆慢慢融化沉進地板（melt 秒）
 * - 從地板慢慢竄出來（rise 秒）；途中那裡變亮（> dark，例如有人拿火把過來）就縮回地板消失（sink 秒），改成冷卻 failCooldown 秒
 * - 每 cooldown 秒生一隻（從開始竄出算）
 */
export const SPAWN = { startAt: 7 * 60, dark: 0.05, minDistance: 20, floor: 2, cooldown: 60, failCooldown: 30, rise: 6, sink: 1, melt: 4, tries: 14, every: 0.5 }
export const STATS = { health: 500, attack: 10, defense: 10, hops: 2 } // hops = 每跳幾下（落地的「啵」）攻擊一次
const TOUCH = 0.08 // 追到離玩家身體多近就停下來（公尺）；這個距離內就會攻擊
const HURT_TIME = 0.25 // 被打到：縮一下幾秒
const KNOCK = { speed: 3.2, decay: 8 } // 被打到往後退：一開始多快（公尺 / 秒）、每秒慢下來的快慢；總共退 speed ÷ decay = 0.4 m（一直揮擊就碰不到玩家：可以無傷打怪）
const STONE = { hit: 0.3, reach: 2.4, front: 0.7, up: 0.5, gap: 0.12 } // 土壤碰到身體外多近就變成石頭；多近搬得起來；搬著時在玩家前面多遠、眼睛高度的幾成；放下時跟玩家隔多遠（公尺）
const STRIKE = { angle: 0.9, up: 0.5 } // 揮擊打得到：左右偏多少以內（弧度）、不能抬頭看太高
const SLOPE_STEP = 0.4 // 斜坡邊緣比腳下高出這麼多就爬不上去（公尺，跟玩家一樣）
const SIZE = { r: 0.48, h: 0.62 } // 史萊姆：跟寶箱差不多大（寬約 1 m、高約 0.6 m）
// 灑出去（聖水、土壤）：從手上往前拋，掉到地上停住、淡掉；聖水的水滴碰到史萊姆附近（hit 公尺內）就有效
const SPLASH = { speed: 7.5, pass: 4, spread: 1, gravity: 9.8, fade: 0.8, hit: 0.5 } // speed = 跟丟瓶子（最小力道）一樣；pass = 水經過準心線上多遠的那一點；spread = 散開的倍數
const POUR = {
  holyWater: { count: 230, color: 0x9fd8ff, size: 0.055, isHoly: true },
  lifeSoil: { count: 110, isSoil: true, time: 0.5, spread: 1.7 }, // 一粒一粒的土（soilSpill.js，每一條拋物線好幾粒），比水散、倒得久一點
}
const HOP = 0.62 // 跳一下幾秒（壓扁 → 彈起來）
const NEAR = 1.6 // 離玩家這麼近，不用看就知道玩家在旁邊（公尺）
const DIRS_OF = cell => DIRS.filter(d => cell.mask & d.bit) // 這個圖塊有洞口的那幾邊
const DIR_VEC = new THREE.Vector3()
const HEAR = 16 // 跳的聲音最遠聽得到幾公尺（沿著能走的路）
// 追擊：玩家進到視野（前方 fov 度、sight 公尺內、沒被牆擋住）才開始追；看不到 forget 秒後放棄，回去附近亂逛
const SIGHT = { fov: 120, range: 20, forget: 5, every: 0.2 }
const WANDER = { range: 4, wait: [1.5, 4] } // 沒在追：在附近 range 公尺內亂跳，到了停一下（wait 秒）再換地方
const DIGEST = 10 // 吞進去的瓶子幾秒後消化掉（聖水瓶：消化的那一刻自己也融化）
const GROW = 0.1 // 每消化一個瓶子變大多少（1 → 1.1 → 1.2 …，沒有上限）
const STEER = { step: 0.6, most: 3 } // 繞過擋路的東西：每次多偏幾度（弧度，約 35°）、最多偏多少（約 170°：卡在凹進去的角落要先往回走）
const LURE = { range: 10, soft: 5, wait: 3, near: 0.25, stuck: 1.5 } // 東西掉在附近的聲音：投擲 range、輕輕丟出 soft 公尺內（沿著能走的路）會過去看，到了停 wait 秒；near = 離多近算踩到；stuck 秒沒有更靠近（在桌上、縫裡）= 停在它前面
const SENSE = { walk: 10, run: 20 } // 聽得到腳步：走路 10 m、跑步 20 m 內（沿著能走的路）；蹲著走聽不到

/**
 * Slimes：可愛的史萊姆（綠色半透明、大眼睛），會慢慢跳向玩家（速度 = 蹲走）
 * 走法：導航網格（navigation.js，Recast）的最短路徑，會繞開牆角、擺設；還沒生成好時用 dungeon.soundPath 沿路的洞口
 * 戰鬥：碰到玩家就攻擊（onBite）；被揮擊打到扣生命，歸零就融化。會擋路，玩家走過來會被慢慢推開（bodies）
 * 被土壤撒到：整隻變成石頭（stone），永遠不能動，當成擋路的石頭（stones，站得上去）；還是可以攻擊、灑聖水，也可以搬到別的地方（target.carry）
 * 被聖水融化、打死：裡面的核掉出來，變成物件「史萊姆核心」；變亮縮回地板的不算
 * 碰到別的東西（別隻史萊姆、地上的物件）就推開、斜著繞過去
 */
export class Slimes {
  constructor(options) {
    const def = {
      scene: null,
      dungeon: null, // DungeonBuilder：getCell、getColliders、soundPath
      navigation: null, // DungeonNavigation：findPath（導航網格的最短路徑；還沒生成好 = 用 soundPath 的洞口）
      player: null, // FirstPersonController：position、walkSpeed、crouchSpeedScale
      lightAt: null, // (point) → 那裡的亮度（main.js：跟左下角除錯的算法一樣）
      camera: null, // 聖水從手上（鏡頭右下前方）灑出去
      rayDistance: null, // (from, direction, max) → 往那個方向多遠會碰到牆（灑出去的水碰到牆就順著牆流下來）
      applyLight: null, // (materials) → 接上火把的燈光
      sounds: null, // ItemSounds：squish（跳一下落地的聲音）
      items: null, // ItemManager：bottlesNear、swallow、spitOut、destroy（吞地上的瓶子）
      canSee: null, // (from, to) → 中間沒有牆擋住
      onCleanse: null, // () → 有一隻被消滅（教學用）
      onBite: null, // (attack) → 碰到玩家、攻擊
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

    // 4. runtime state
    this.isShownOnMap = true // 測試：小地圖顯示史萊姆
    this._squash = new THREE.Vector3()
    this.list = [] // { mesh, body, x, z, state: 'rise' | 'sink' | 'live' | 'splashed' | 'melt' | 'stone' | 'carried', health, time, check, yaw, hop, path, pathTime }
    this.reset()
  }

  // public

  /** 新的地下城：清掉全部、冷卻歸零（倒數到 startAt 那一刻馬上生第一隻） */
  reset() {
    this.list.forEach(slime => {
      this.group.remove(slime.mesh)
      slime.body.geometry.dispose()
    })
    this.list = []
    this.splashes?.forEach(s => {
      this.group.remove(s.points)
      s.dispose?.()
    })
    this.splashes = []
    this.cooldown = 0
    this.searchTime = 0
    this.status = '還沒開始'
  }

  /**
   * 每個畫面
   * @param {number} delta
   * @param {{ isActive: boolean, timeLeft: number, canSpawn: boolean, isVisible: (cell) => boolean }} state
   *   isActive = 遊戲進行中（暫停、逃生後不動）；isIgnored = 玩家倒地了：不追、不攻擊；canSpawn = 這張地圖會生怪（教學沒有）
   */
  update(delta, { isActive, isIgnored = false, timeLeft, canSpawn, isVisible }) {
    this.isIgnored = isIgnored
    this.list.forEach(slime => {
      const cell = this.dungeon.getCell(slime.x, slime.z)
      slime.mesh.visible = !cell || isVisible(cell)
    })
    if (!isActive) return
    this.list = this.list.filter(slime => {
      const isAlive = this._updateSlime(slime, delta)
      slime.mesh.scale.multiplyScalar(slime.size) // 動畫的伸縮 × 消化後變大的倍數
      this._flinch(slime, delta)
      return isAlive
    })
    this.splashes = this.splashes.filter(splash => splash instanceof SoilSpill ? this._updateSoil(splash, delta) : this._updateSplash(splash, delta))
    if (!canSpawn) {
      this.status = '這張地圖不生怪'
      return
    }
    if (timeLeft >= SPAWN.startAt) {
      this.status = `剩 ${clock(SPAWN.startAt)} 以下開始`
      return
    }
    if (!this.dungeon.isComplete) return // 遠處的房間還在產生
    const { size, tileSize } = this.dungeon.layout
    const most = Math.round((size * tileSize) / 10) // 整張地圖最多幾隻：地圖一邊每 10 m 一隻（120 m = 12 隻）
    if (this.list.filter(slime => !isStone(slime)).length >= most) {
      this.status = `已達上限 ${most} 隻`
      return
    }
    if (this.list.some(slime => slime.state === 'rise')) {
      this.status = '正在竄出來'
      return
    }
    this.cooldown = Math.max(0, this.cooldown - delta)
    if (this.cooldown > 0) {
      this.status = `冷卻 ${Math.ceil(this.cooldown)} 秒`
      return
    }
    this.searchTime -= delta
    if (this.searchTime > 0) return
    this.searchTime = SPAWN.every
    const spot = this._findSpot()
    this.status = spot ? '正在竄出來' : '找不到夠暗的地方'
    if (!spot) return
    this._spawn(spot.x, spot.z)
    this.cooldown = SPAWN.cooldown
  }

  /** 在 (x, z) 生一隻（教學用：不管亮度、距離、冷卻，竄出來途中變亮也不縮回去） */
  spawnAt(x, z) {
    const slime = this._spawn(x, z)
    slime.isForced = true
    return slime
  }

  /** 載入時先編譯 shader 用（main.js 的 _warmUp）：史萊姆、灑出去的水滴與土 */
  createSamples() {
    const at = new THREE.Vector3()
    const soil = new SoilSpill(this.soilMaterial, [{ at, vel: new THREE.Vector3(1, 0, 0), time: 0, start: at, wall: 1 }], null)
    const drops = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)), this.dropMaterial)
    return [createSlime(this.geometries, this.materials), new THREE.Mesh(this.geometries.body, this.materials.stone), soil.points, drops]
  }

  /** 一隻只拿來看的（標題畫面 ui/titleScene.js）：不會動、不算在 list 裡 */
  createModel() {
    return createSlime(this.geometries, this.materials)
  }

  /** 測試用：在玩家前方 distance 公尺（找不到空的地板就近一點、偏一點）生一隻，不管亮度、距離、冷卻；回傳有沒有生出來 */
  spawnInFront(distance = 5) {
    const p = this.player.position
    const yaw = this.player.yaw
    for (const d of [distance, distance - 1.5, distance + 1.5, 3]) {
      for (const side of [0, -1.5, 1.5, -3, 3]) {
        const x = p.x - Math.sin(yaw) * d - Math.cos(yaw) * side
        const z = p.z - Math.cos(yaw) * d + Math.sin(yaw) * side
        if (!this._isFree(x, z, SPAWN.floor / 2)) continue
        this._spawn(x, z).isForced = true // 測試的：竄出來途中變亮也不縮回去
        return true
      }
    }
    return false
  }

  /** 有東西掉在地上、撞到牆：附近沒在追玩家的史萊姆過去看（追玩家優先）；同一個東西彈跳好幾下只算一次 */
  hear(item, isLoud) {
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
      slime.target.name = `${slime.state === 'stone' ? '石頭史萊姆' : '史萊姆'}（${slime.health} / ${STATS.health}）`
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

  /** 玩家揮擊：打前面最近的一隻；回傳 { distance, surface }，沒打到 = null */
  strike(origin, forward, reach, attack) {
    const facing = Math.atan2(forward.x, forward.z)
    const near = this.list.filter(canHit).map(slime => {
      const [dx, dz] = [slime.x - origin.x, slime.z - origin.z]
      const off = Math.atan2(dx, dz) - facing
      return { slime, distance: Math.max(0, Math.hypot(dx, dz) - SIZE.r * slime.size), off: Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) }
    }).filter(({ slime, distance, off }) => distance < reach && off < STRIKE.angle && forward.y < STRIKE.up && Math.abs(slime.mesh.position.y + SIZE.h * 0.5 - origin.y) < reach + 0.5 && (!this.canSee || this.canSee(origin, new THREE.Vector3(slime.x, 0.4, slime.z))))
    const [hit] = near.sort((a, b) => a.distance - b.distance)
    if (!hit) return null
    const { slime, distance } = hit
    const surface = slime.state === 'stone' ? 'stone' : 'soft'
    this._hurt(slime, attack)
    if (slime.state === 'live') {
      slime.hops = 0 // 攻擊被打斷，重新數：背後有牆退不了也咬不到
      const d = Math.hypot(slime.x - origin.x, slime.z - origin.z) || 1
      slime.knock = { x: (slime.x - origin.x) / d, z: (slime.z - origin.z) / d, speed: KNOCK.speed }
    }
    return { distance, surface }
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

  /** 被打到：扣生命，歸零就融化；活的會開始追玩家 */
  _hurt(slime, attack) {
    slime.health = Math.max(0, slime.health - damageOf(attack, STATS.defense))
    slime.hurtTime = HURT_TIME
    if (!slime.health) return this._cleanse(slime)
    if (slime.state !== 'live') return
    slime.isChasing = true
    slime.lost = 0
    slime.path = null
  }

  /** 被打到的那一下：壓扁再彈回來 */
  _flinch(slime, delta) {
    if (!(slime.hurtTime > 0)) return
    slime.hurtTime -= delta
    const t = Math.sin(Math.max(0, slime.hurtTime / HURT_TIME) * Math.PI) * (slime.state === 'stone' ? 0.05 : 0.25)
    slime.mesh.scale.multiply(this._squash.set(1 + t, 1 - t, 1 + t))
  }

  /** 落地時碰到玩家、離上次攻擊跳滿 STATS.hops 下：攻擊（玩家受傷後短暫無敵：player/vitals.js） */
  _bite(slime) {
    if (this.isIgnored || !this.player || slime.hops < STATS.hops) return
    const { position: p } = this.player
    if (Math.hypot(p.x - slime.x, p.z - slime.z) > this._touchAt(slime) + 0.1) return
    if (p.y > slime.mesh.position.y + SIZE.h * slime.size || p.y + 1 < slime.mesh.position.y) return // 跳過去、站在高的地方：碰不到
    slime.hops = 0
    this.onBite?.(STATS.attack)
  }

  /** 被打到往後退，越來越慢；撞到牆就停在牆邊 */
  _knockBack(slime, delta) {
    const { knock } = slime
    if (!knock) return
    this._shove(slime, knock.x, knock.z, knock.speed * delta)
    knock.speed *= Math.exp(-KNOCK.decay * delta)
    if (knock.speed < 0.3) slime.knock = null
  }

  /** 中心離玩家多遠就停下來 */
  _touchAt(slime) {
    return this.player.radius + SIZE.r * slime.size + TOUCH
  }

  /** 被玩家推：回傳真的移動了多遠（後面有牆就推不動） */
  _shove(slime, nx, nz, distance) {
    if (distance <= 0) return 0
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
    slime.body.material = this.materials.stone
    Object.assign(slime, { isChasing: false, lure: null, path: null })
    this._settle(slime)
    this.sounds?.hit('stone', 0.4)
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
      start: () => (slime.state = 'carried'),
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
    Object.assign(slime, spot)
    this._settle(slime)
    this.sounds?.hit('stone', 0.5)
    return true
  }

  /** 搬著走：在玩家胸口前面，跟玩家面向同一邊 */
  _follow(slime) {
    const { position: p, yaw, eye } = this.player
    slime.yaw = yaw + Math.PI
    slime.x = p.x - Math.sin(yaw) * STONE.front
    slime.z = p.z - Math.cos(yaw) * STONE.front
    slime.mesh.position.set(slime.x, p.y + eye * STONE.up, slime.z)
    slime.mesh.rotation.y = slime.yaw
  }

  /** 被聖水噴到、生命歸零：縮一下，然後慢慢融化沉下去 */
  _cleanse(slime) {
    if (!canHit(slime)) return
    slime.state = 'splashed'
    slime.time = 0
    this.onCleanse?.()
  }

  // internal

  /** 隨機找幾個點：夠暗、夠遠、沒有擋到東西 */
  _findSpot() {
    const { cells, tileSize } = this.dungeon.layout
    const rooms = cells.filter(c => !c.isVoid && !c.isExit && !c.isStairsPart && !c.isCenter) // 出口、中央大廳（看得到天空）不生
    const inner = tileSize / 2 - 1.125 - 1.2
    const p = this.player.position
    for (let k = 0; k < SPAWN.tries; k++) {
      const cell = rooms[Math.floor(Math.random() * rooms.length)]
      const x = cell.x + (Math.random() * 2 - 1) * inner
      const z = cell.z + (Math.random() * 2 - 1) * inner
      if (Math.hypot(x - p.x, z - p.z) < SPAWN.minDistance || !this._isFree(x, z, SPAWN.floor / 2)) continue // 一整塊 2 × 2 m 的地板（碰撞形狀：牆、擺設、石堆、土丘）
      if (this.lightAt(new THREE.Vector3(x, 0.5, z)) >= SPAWN.dark) continue
      return { x, z }
    }
    return null
  }

  /** 以 (x, z) 為中心、半邊 half 的正方形放得下（沒有牆、擺設、土丘；也不跟別隻史萊姆重疊，self 自己不算） */
  _isFree(x, z, half, self = null) {
    if (this.list.some(slime => slime !== self && Math.hypot(slime.x - x, slime.z - z) < half + SIZE.r * 2)) return false
    const clamp = THREE.MathUtils.clamp
    return this.dungeon.getColliders(x, z).every(c => {
      if (c.type === 'slope') return !isOnSlope(c, x, z, half)
      if (c.type === 'circle') return Math.hypot(c.x - clamp(c.x, x - half, x + half), c.z - clamp(c.z, z - half, z + half)) > Math.max(c.r, c.dome?.r ?? 0)
      if (c.type === 'rect') return onRect(c, x, z).distance > half * Math.SQRT2
      return c.maxX < x - half || c.minX > x + half || c.maxZ < z - half || c.minZ > z + half
    })
  }

  _spawn(x, z) {
    const mesh = createSlime(this.geometries, this.materials)
    mesh.position.set(x, -SIZE.h, z)
    const yaw = Math.random() * Math.PI * 2
    mesh.rotation.y = yaw
    this.group.add(mesh)
    const slime = { mesh, body: mesh.getObjectByName('body'), x, z, state: 'rise', time: 0, check: 0, yaw, hop: Math.random(), hops: 0, knock: null, path: null, pathTime: 0, size: 1, stomach: [], health: STATS.health }
    slime.target = { name: '史萊姆', position: new THREE.Vector3(x, SIZE.h * 0.5, z), aim: 0.75, cover: 0.8, range: 6, isPassive: true, isCreature: true, anchor: slime.body, getOutline: () => slimeOutline(slime.body) }
    this.list.push(slime)
    return slime
  }

  /** 一隻史萊姆：竄出來、縮回去、跳向玩家；回傳 false = 拿掉 */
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
      this._spitAll(slime)
      this.group.remove(mesh)
      slime.body.geometry.dispose()
      return false
    }
    if (slime.state === 'rise') {
      // 從地板慢慢竄出來：一邊左右扭、一邊長高；途中那裡變亮就縮回去
      slime.check -= delta
      if (slime.check <= 0 && !slime.isForced) {
        slime.check = 0.25
        if (this.lightAt(new THREE.Vector3(slime.x, 0.5, slime.z)) > SPAWN.dark) {
          slime.state = 'sink'
          slime.from = mesh.position.y
          slime.time = 0
          this.cooldown = SPAWN.failCooldown // 被打斷：改成冷卻 30 秒
          return true
        }
      }
      const t = Math.min(1, slime.time / SPAWN.rise)
      const ease = t * t * (3 - 2 * t)
      mesh.position.y = -SIZE.h * (1 - ease)
      const wiggle = Math.sin(slime.time * 9) * 0.08 * (1 - t)
      mesh.scale.set(1 + wiggle, 1 - wiggle * 0.5, 1 - wiggle)
      if (t >= 1) {
        slime.state = 'live'
        mesh.scale.set(1, 1, 1)
      }
      return true
    }
    if (slime.state === 'sink') {
      const t = Math.min(1, slime.time / SPAWN.sink)
      mesh.position.y = THREE.MathUtils.lerp(slime.from, -SIZE.h * slime.size - 0.05, t * t)
      mesh.scale.set(1 + t * 0.25, 1 - t * 0.3, 1 + t * 0.25) // 攤平、縮下去
      if (t < 1) return true
      this._spitAll(slime)
      this.group.remove(mesh)
      slime.body.geometry.dispose()
      return false
    }
    this._digest(slime, delta)
    if (slime.state !== 'live') return true // 消化了聖水瓶：開始融化
    if (slime.lure) this._updateLure(slime, delta)
    this._look(slime, delta)
    if (slime.isChasing) slime.lure = null // 去看東西的途中發現玩家：改追玩家
    this._knockBack(slime, delta)
    this._hopToward(slime, delta)
    this._swallow(slime)
    return true
  }

  /** 看得到玩家嗎：前方 fov 度、range 公尺內、中間沒有牆；看到 → 追，看不到 forget 秒 → 放棄 */
  _look(slime, delta) {
    if (this.isIgnored) {
      if (slime.isChasing) Object.assign(slime, { isChasing: false, wander: null, home: { x: slime.x, z: slime.z } })
      return
    }
    slime.lookTime = (slime.lookTime ?? 0) - delta
    if (slime.lookTime > 0) return
    slime.lookTime = SIGHT.every
    const p = this.player.position
    const [dx, dz] = [p.x - slime.x, p.z - slime.z]
    const dist = Math.hypot(dx, dz)
    const angle = Math.abs(Math.atan2(Math.sin(Math.atan2(dx, dz) - slime.yaw), Math.cos(Math.atan2(dx, dz) - slime.yaw)))
    const isSeen = (dist < SIGHT.range && (dist < NEAR + 0.5 || angle < THREE.MathUtils.degToRad(SIGHT.fov / 2)) && (!this.canSee || this.canSee(new THREE.Vector3(slime.x, 0.4, slime.z), p))) || this._hears(slime, dist)
    if (isSeen) slime.lost = 0
    else if (slime.isChasing) slime.lost = (slime.lost ?? 0) + SIGHT.every
    if (isSeen && !slime.isChasing) {
      slime.isChasing = true
      slime.path = null // 馬上轉向玩家
    }
    if (slime.isChasing && slime.lost >= SIGHT.forget) {
      slime.isChasing = false
      slime.wander = null
      slime.home = { x: slime.x, z: slime.z } // 在這裡附近亂逛
    }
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
    if (lure.item.body) Object.assign(lure, { x: lure.item.object.position.x, z: lure.item.object.position.z }) // 被撿走、吞進去：留在最後的位置
    const dist = Math.hypot(lure.x - slime.x, lure.z - slime.z)
    lure.stuck = dist < lure.best - 0.1 ? 0 : lure.stuck + delta
    lure.best = Math.min(lure.best, lure.stuck ? lure.best : dist)
    lure.isThere = dist < LURE.near || lure.stuck > (dist < 2 ? LURE.stuck : LURE.stuck * 3) // 還遠：可能正在繞路，多等一下
  }

  /** 感應到腳步：走路 10 m、跑步 20 m 內（沿著能走的路，隔著牆要繞過去）；蹲著走、站著不動感應不到 */
  _hears(slime, dist) {
    const { player, dungeon } = this
    const v = player.velocity
    const speed = Math.hypot(v.x, v.z)
    if (player.isCrouch || speed < 0.5) return false
    const range = speed > (player.walkSpeed + player.runSpeed) / 2 ? SENSE.run : SENSE.walk // 跟腳步聲一樣分走路、跑步（沒體力跑不動 = 走路）
    if (dist >= range) return false
    const cell = dungeon.getCell(player.position.x, player.position.z)
    return !!cell && dungeon.soundPath(new THREE.Vector3(slime.x, 0, slime.z), player.position, cell).distance < range
  }

  /** 經過地上的瓶子：吞進身體裡（看得到在裡面） */
  _swallow(slime) {
    if (!this.items || (slime.stomach?.length ?? 0) >= 3) return
    this.items.bottlesNear(slime.x, slime.z, SIZE.r * slime.size + 0.05, SIZE.h * slime.size + 0.3).forEach(item => {
      if ((slime.stomach ??= []).length >= 3) return
      this.items.swallow(item)
      const k = slime.stomach.length
      const local = new THREE.Vector3(Math.sin(k * 2.4) * 0.14, 0.12 + k * 0.05, Math.cos(k * 2.4) * 0.14) // 在身體裡的位置（史萊姆自己的座標）
      const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5 + Math.random() * 0.6, Math.random() * Math.PI * 2, 0, 'YXZ'))
      slime.stomach.push({ item, time: 0, local, turn })
      this.sounds?.squish(Math.max(0, 1 - (slime.heard ?? Infinity) / HEAR) ** 2)
    })
  }

  /** 肚子裡的瓶子：DIGEST 秒後消化掉（最後 2 秒慢慢縮小）；消化的是聖水瓶 → 跟灑到聖水一樣融化 */
  _digest(slime, delta) {
    if (!slime.stomach?.length) return
    slime.mesh.updateMatrixWorld()
    slime.stomach = slime.stomach.filter(entry => {
      if (!entry.item.isSwallowed) return false // 被玩家拿回去了
      entry.time += delta
      const left = DIGEST - entry.time
      if (left > 0) {
        // 跟著身體走（位置、轉向；瓶子本身不會跟著史萊姆變大）
        const { object } = entry.item
        object.position.copy(entry.local).applyMatrix4(slime.mesh.matrixWorld)
        object.quaternion.copy(slime.mesh.quaternion).multiply(entry.turn)
        object.scale.setScalar(0.85 * Math.min(1, 0.15 + (left / 2) * 0.85)) // 最後 2 秒慢慢縮小
        return true
      }
      const isHoly = entry.item.type === 'holyWater'
      this.items.destroy(entry.item)
      if (isHoly) this._cleanse(slime) // 消化聖水瓶：自己也融化
      else this._grow(slime)
      return false
    })
  }

  /** 消化掉一個瓶子：變大（1 → 1.1 → 1.2 …，沒有上限；太大可能過不了門） */
  _grow(slime) {
    slime.digested = (slime.digested ?? 0) + 1
    slime.size = 1 + slime.digested * GROW
  }

  /** 死掉（融化、縮回去）：肚子裡還沒消化完的瓶子掉出來 */
  _spitAll(slime) {
    slime.stomach?.forEach(({ item }) => item.isSwallowed && this.items.spitOut(item, item.object.position.clone()))
    slime.stomach = []
  }

  /** 開始融化：模型裡的核換成掉在原地的物件（身體在它周圍慢慢攤平），撿得起來 */
  _dropCore(slime) {
    const core = slime.mesh.getObjectByName('core')
    core.visible = false
    if (!this.items) return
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
    const { lure } = slime
    if (!slime.isChasing && !lure) {
      // 沒在追：在附近亂逛（到了停一下再換地方）
      slime.waitTime = (slime.waitTime ?? 0) - delta
      const isThere = slime.wander && Math.hypot(slime.wander.x - slime.x, slime.wander.z - slime.z) < 0.3
      if (!slime.wander || (slime.isWaiting && slime.waitTime <= 0)) {
        // 換一個地方（家 = 生出來的地方附近）
        const a = Math.random() * Math.PI * 2
        const r = 1.5 + Math.random() * (WANDER.range - 1.5)
        const home = (slime.home ??= { x: slime.x, z: slime.z })
        slime.wander = { x: home.x + Math.sin(a) * r, z: home.z + Math.cos(a) * r }
        slime.isWaiting = false
        slime.path = null
        slime.waitTime = 6 // 走太久還沒到（被擋住）：先停下來，再換地方
      } else if (!slime.isWaiting && (isThere || slime.waitTime <= 0)) {
        slime.isWaiting = true
        slime.waitTime = THREE.MathUtils.randFloat(...WANDER.wait)
      }
    }
    const target = lure ?? (slime.isChasing ? player.position : slime.wander)
    slime.pathTime -= delta
    if (slime.pathTime <= 0 || !slime.path) {
      slime.pathTime = 0.3
      const cell = dungeon.getCell(target.x, target.z)
      const from = new THREE.Vector3(slime.x, 0, slime.z)
      const goal = new THREE.Vector3(target.x, 0, target.z)
      const { points, distance } = cell ? dungeon.soundPath(from, goal, cell) : { points: null, distance: Infinity }
      slime.path = this._navPoint(slime, goal) ?? this._nextPoint(slime, points) ?? goal
      if (slime.isChasing) slime.heard = distance // 沿著路離玩家多遠（跳的聲音大小）
    }
    const dx = slime.path.x - slime.x
    const dz = slime.path.z - slime.z
    const dist = Math.hypot(dx, dz)
    const toTarget = Math.hypot(target.x - slime.x, target.z - slime.z)
    const isMoving = (lure ? !lure.isThere : slime.isChasing ? toTarget > this._touchAt(slime) : !slime.isWaiting && toTarget > 0.25) && dist > 0.05 && !slime.knock
    const before = slime.hop
    slime.hop = (slime.hop + delta / HOP) % 1
    const h = slime.hop
    if (before < 0.5 && h >= 0.5) {
      // 落地：「啵」（停著也一直在彈）
      if (!slime.isChasing && (slime.hearTime = (slime.hearTime ?? 0) - HOP) <= 0) {
        slime.hearTime = 1.5 // 沒在追：沿著路的距離不用每次算
        const cell = dungeon.getCell(player.position.x, player.position.z)
        slime.heard = cell ? dungeon.soundPath(new THREE.Vector3(slime.x, 0, slime.z), player.position, cell).distance : Infinity
      }
      this.sounds?.squish(Math.max(0, 1 - (slime.heard ?? Infinity) / HEAR) ** 2)
      slime.hops++
      this._bite(slime)
    }
    const air = Math.max(0, Math.sin(h * Math.PI * 2)) // 0 ~ 1：彈起來
    const squash = Math.max(0, -Math.sin(h * Math.PI * 2)) // 壓扁
    const amount = 1 // 停下來也照樣彈
    const { mesh } = slime
    slime.ground = this._groundAt(slime, delta)
    mesh.position.y = slime.ground + air * 0.22 * amount
    mesh.scale.set(1 + squash * 0.18 * amount, 1 - squash * 0.22 * amount + air * 0.08 * amount, 1 + squash * 0.18 * amount)
    if (!isMoving) {
      if (lure && toTarget > 0.3) this._turnTo(slime, Math.atan2(lure.x - slime.x, lure.z - slime.z), delta) // 踩不到：面向它
      if (slime.isChasing) this._turnTo(slime, Math.atan2(player.position.x - slime.x, player.position.z - slime.z), delta) // 停在玩家面前：面向玩家
      return
    }
    const speed = player.walkSpeed * player.crouchSpeedScale * (0.4 + air * 1.6) // 平均 = 蹲走的速度，跳在空中時走得比較快
    const step = Math.min(dist, speed * delta)
    this._turnTo(slime, this._steer(slime, Math.atan2(dx, dz), step), delta)
    mesh.position.x = slime.x
    mesh.position.z = slime.z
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

  _turnTo(slime, yaw, delta) {
    slime.yaw += Math.atan2(Math.sin(yaw - slime.yaw), Math.cos(yaw - slime.yaw)) * Math.min(1, delta * 6)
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
      const [dx, dz] = [slime.x - player.position.x, slime.z - player.position.z]
      const d = Math.hypot(dx, dz)
      const min = r + player.radius
      if (d >= min || d < 1e-6 || player.position.y > slime.mesh.position.y + SIZE.h * slime.size) continue
      slime.x = player.position.x + (dx / d) * min
      slime.z = player.position.z + (dz / d) * min
    }
  }
}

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
    core: new THREE.SphereGeometry(SIZE.r * 0.38, 20, 14),
    eye: new THREE.SphereGeometry(0.075, 16, 12),
    shine: new THREE.SphereGeometry(0.024, 10, 8),
    blush: new THREE.CircleGeometry(0.06, 16),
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
    eye.position.set(side * 0.15, SIZE.h * 0.58, SIZE.r * 0.86)
    eye.scale.set(1, 1.25, 0.6)
    const shine = new THREE.Mesh(g.shine, m.shine)
    shine.position.set(side * 0.15 + 0.025, SIZE.h * 0.58 + 0.035, SIZE.r * 0.86 + 0.045)
    const blush = new THREE.Mesh(g.blush, m.blush)
    blush.position.set(side * 0.26, SIZE.h * 0.44, SIZE.r * 0.88)
    blush.rotation.y = side * 0.45
    blush.scale.set(1, 0.6, 1)
    mesh.add(eye, shine, blush)
  })
  return mesh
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

function clock(s) {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}
