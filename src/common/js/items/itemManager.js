import * as THREE from 'three'
import { createRandom, mixSeed } from '../dungeon/random.js'
import { ITEM_TYPES, outline, pourLiquid } from './itemTypes.js'
import { Physics, RAPIER } from './physics.js'

const DRINK_TIME = 2 // 喝一瓶藥水幾秒
const SPOT_KINDS = { table: ['table', 'top'], wholeTable: ['table'], brokenBarrel: ['barrel'], tomb: ['tomb'] } // near → 圖塊的 spots 是哪幾種

/**
 * ItemManager：可以互動的遊戲物件（跟地下城的擺設分開，地下城只負責場景）
 * - 放置（placements，main.js 設定）：指定圖塊與大概的位置，自動找最近的空位，不會跟擺設、牆、其他物件重疊
 * - 拿起（E）：空手就拿在手上，手上有東西就放進背包（inventory.js）。牆上的火把也可以拿下來，拿著火把對準空的火把台可以放回去
 * - 快捷鍵 1 ~ 5（背包第一排）：拿到手上（還是佔著背包那一格），再按一次收起來
 * - 換成別的物件時，手上原本不在背包裡的會收進背包，背包滿了就掉在地上
 * - 滑鼠左鍵：丟出手上的物件；右鍵：使用（喝藥水）；走路碰到地上的物件會輕輕踢動
 *
 * placement = {
 *   type：ITEM_TYPES 的名字
 *   tile：圖塊編號（1 = 出發的圖塊）、'random' 或 'nearest'（離出發點最近、有 near 那種地方的圖塊）
 *   near：'center'（中央）、'wall'（牆邊）、'corner'（角落）、'table'（桌面、木桶或木箱上）、'wholeTable'（完整的桌子上）、
 *         'brokenBarrel'（破木桶裡面）、'tomb'（墓碑前面），或 { east, north }（離圖塊中央幾公尺）；那塊沒有桌子、木桶、墓碑就放地上
 *   count：幾個（預設 1）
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
      onTarget: null, // (name) → 對準的東西的名字；空字串 = 沒有對準
      onNear: null, // (isNear) → 附近有沒有可以互動的東西（不用對準）
      onAction: null, // (name) → 做了什麼（教學用）：pick、stow、takeTorch、putTorch、toss、drink、hotkey
      onTorchTaken: null, // (torch) → 牆上的火把被拿走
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
    this.physics = new Physics({ dungeon: this.dungeon })
    this.materials = {} // 種類 → 材質
    this.items = [] // 全部物件（包含背包裡的）：{ type, object, body（在地上時才有）, bracket（插在哪個火把台）, fire（燒著的火把）, kickTime }
    this.held = null // 手上的物件；可能是背包裡的，也可能不在背包裡（isLoose）
    this.target = null // 對準的：物件，或牆上的火把、空的火把台（dungeon.torches 的一筆）
    this.isNear = false // 附近有可以互動的東西
    this.stowing = [] // 正在收進背包的：{ item, from, t }
    this.drinking = null // 正在喝：{ time, gulps }
    this._forward = new THREE.Vector3()
    this._v = new THREE.Vector3()
    this._q = new THREE.Quaternion()
    this._box = new THREE.Vector3()

    // 牆上的火把跟牆合併在一起，對準時另外顯示外框
    this.torchOutline = outline([[0, 0], [0.028, 0], [0.028, 0.35], [0.075, 0.41], [0.098, 0.615]])
    this.torchOutline.matrixAutoUpdate = false
    this.torchOutline.material.transparent = true
    this.scene.add(this.torchOutline)
  }

  /** 手上的物件不在背包裡（從地上、牆上直接拿的） */
  get isLoose() {
    return !!this.held && !this.inventory.has(this.held)
  }

  // public

  /** 依 placements 放置全部物件（會先清掉舊的，背包也清空）；同一個地下城種子 = 同樣的位置；bag = 一開始背包裡的 [{ type, count }] */
  spawn(placements, bag = []) {
    this.items.forEach(item => {
      if (item.body) this.physics.removeBody(item.body)
      if (item.fire) this.torchLights.remove(item.fire)
      this.scene.remove(item.object)
      item.object.traverse(obj => obj.geometry?.dispose())
    })
    this.items = []
    this.stowing = []
    this.held = null
    this.drinking = null
    this._setTarget(null)
    this.inventory.clear()
    this.physics.clearStatics()
    const rng = createRandom(mixSeed(this.dungeon.layout.seed, 7919))
    placements.forEach(placement => {
      for (let k = placement.count ?? 1; k > 0; k--) {
        const position = this._findPlace(placement, rng)
        if (position) this.add(placement.type, position, rng.range(0, Math.PI * 2))
        else console.warn('[ItemManager] 找不到空位', placement)
      }
    })
    bag.forEach(({ type, count = 1 }) => {
      for (let k = 0; k < count; k++) this.inventory.add(this._create(type))
    })
    this.onChange?.()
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

  /** 地下城用別的畫質重建（位置都一樣）：固定形狀要重新建立 */
  refreshStatics() {
    this.physics.clearStatics()
    this._setTarget(null)
  }

  /** E：拿起對準的物件（或牆上的火把） */
  interact() {
    if (!this.target || this.drinking) return
    const { target } = this
    this._setTarget(null)
    if (target.isTaken) this._putTorch(target)
    else {
      const isFromWall = !target.object || !!target.bracket
      this.pickUp(target.object ? target : this._takeTorch(target))
      if (isFromWall) this.onAction?.('takeTorch')
    }
  }

  /** 拿起：空手就拿在手上；手上有東西就放進背包，背包也滿了就換成拿這個 */
  pickUp(item) {
    if (item.body) this.physics.removeBody(item.body)
    item.body = null
    const isFromWall = !!item.bracket
    item.bracket = null
    const from = { position: item.object.position.clone(), quaternion: item.object.quaternion.clone() }
    if (this.held && this.inventory.add(item)) {
      this.stowing.push({ item, from, t: 0 })
      this.onAction?.('stow')
      return
    }
    this._emptyHand()
    this._hold(item, from)
    if (!isFromWall) this.onAction?.('pick')
  }

  /** 快捷鍵（0 ~ 4 = 背包第一排）：拿到手上；已經在手上就收起來；那格是空的就把手上的放進去 */
  useHotkey(k) {
    if (this.drinking) return
    const item = this.inventory.slots[k]
    if (item && item === this.held) this._putAway()
    else if (item) {
      this.takeOut(item)
      this.onAction?.('hotkey')
    } else if (this.isLoose) {
      this.inventory.swap(k, this.held)
      this._putAway()
    }
  }

  /** 把背包裡的物件拿到手上（還是佔著背包那一格） */
  takeOut(item) {
    if (this.drinking || item === this.held) return
    this._emptyHand()
    this._hold(item)
  }

  /** 右鍵：使用手上的物件 */
  use() {
    if (!this.held || this.drinking || !ITEM_TYPES[this.held.type].drink) return
    this.drinking = { time: 0, gulps: 0 }
    this.held.pick = 1
    this.sounds?.pop()
  }

  /** 放開手上的物件：在面前落下；isToss = 往前丟 */
  release(isToss = false) {
    if (!this.held || this.drinking) return
    this.discard(this.held, isToss)
    if (isToss) this.onAction?.('toss')
  }

  /** 丟掉一個物件（手上的、背包裡的、背包視窗游標上的） */
  discard(item, isToss = false) {
    if (item === this.held) this.held = null
    this.stowing = this.stowing.filter(s => s.item !== item)
    this.inventory.remove(item)
    const { camera } = this
    const { object, type } = item
    const forward = this._forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    // 面前 0.6 m；前面有牆或擺設就放近一點，不會塞進去
    const reach = Math.max(0.05, Math.min(0.6, this.physics.distance(camera.position, forward, 0.8) - 0.16))
    object.position.copy(camera.position).addScaledVector(forward, reach)
    object.position.y -= 0.12
    object.quaternion.setFromEuler(new THREE.Euler(0.15 + Math.random() * 0.25, this.player.yaw, Math.random() * 0.4 - 0.2, 'YXZ'))
    object.scale.setScalar(1)
    this._addToWorld(item)
    const v = this._v.copy(forward).multiplyScalar(isToss ? 2.6 : 0.35).add(this.player.velocity)
    v.y += isToss ? 1 : 0
    item.body.setLinvel(v, true)
    if (isToss) item.body.setAngvel({ x: Math.random() * 4 - 2, y: 0, z: Math.random() * 4 - 2 }, true)
    this.onChange?.()
  }

  /** 背包視窗的「手上」那一格：換成 item（null = 空手），回傳原本拿著的 */
  swapHeld(item) {
    const before = this.held
    if (before) this._hide(before)
    this.held = null
    if (item) {
      this._hold(item)
    }
    this.onChange?.()
    return before
  }

  /** 每個畫面：物理、手上的物件跟著鏡頭、找出對準的物件；isActive = 可以互動（不是選單、沒有打開背包） */
  update(delta, isActive) {
    this._kick(delta)
    this.physics.update(delta, this.items.filter(item => item.body).map(item => item.body))
    this.items.forEach(item => {
      if (!item.body || item.body.isSleeping()) return
      item.object.position.copy(item.body.translation())
      item.object.quaternion.copy(item.body.rotation())
    })
    this._updateStowing(delta)
    if (this.held) {
      this._followCamera(this.held, delta)
      if (this.drinking && isActive) this._drink(delta)
    }
    this.items.forEach(item => this._updateFire(item))
    this._setTarget(isActive && !this.drinking ? this._findTarget() : null)
    this._updateNear()
  }

  // internal

  /** 做出一個物件（還沒放進場景）；prop = 從牆上拿下來的那一支火把的樣板 */
  _create(type, prop) {
    const def = ITEM_TYPES[type]
    if (!this.materials[type]) {
      this.materials[type] = def.materials?.() ?? this.dungeon.materials
      if (def.materials) this.torchLights.applyTo(this.materials[type])
    }
    const item = { type, object: def.build(this.materials[type], prop), body: null, bracket: null, fire: null, kickTime: 0, pick: 0, from: null }
    this.items.push(item)
    return item
  }

  _addToWorld(item) {
    this.scene.add(item.object)
    item.body = this.physics.addBody(ITEM_TYPES[item.type].shapes(RAPIER), item.object.position, item.object.quaternion)
  }

  /** 牆上的火把 → 物件（位置、樣子都一樣） */
  _takeTorch(torch) {
    const type = torchType(torch)
    const item = this._create(type, torch.prop)
    item.bracket = torch
    torch.matrix.decompose(item.object.position, item.object.quaternion, item.object.scale)
    item.object.position.copy(this._v.set(0, ITEM_TYPES[type].bottom, 0).applyMatrix4(torch.matrix))
    this.scene.add(item.object)
    this.dungeon.takeTorch(torch)
    this.onTorchTaken?.(torch)
    return item
  }

  /** 手上的火把插回空的火把台（哪一支都可以） */
  _putTorch(torch) {
    const item = this.held
    this.held = null
    this.inventory.remove(item)
    item.bracket = torch
    item.object.scale.setScalar(1)
    item.object.quaternion.setFromRotationMatrix(torch.matrix)
    item.object.position.set(0, ITEM_TYPES[item.type].bottom, 0).applyMatrix4(torch.matrix)
    this.onChange?.()
    this.onAction?.('putTorch')
  }

  /** 拿到手上；from = 原本在世界的位置（沒有 = 從背包拿出來，由下往上） */
  _hold(item, from = null) {
    if (this.held && this.held !== item) this._hide(this.held)
    this.stowing = this.stowing.filter(s => s.item !== item)
    item.pick = 0 // 0 → 1：移到手上
    item.from = from
    this.held = item
    this.scene.add(item.object)
    this.onChange?.()
  }

  /** 空出手：不在背包裡的收進背包，滿了就丟在地上 */
  _emptyHand() {
    if (!this.isLoose || this.inventory.add(this.held)) return
    this.release()
  }

  /** 手上的收起來（已經在背包裡的） */
  _putAway() {
    this._hide(this.held)
    this.held = null
    this.onChange?.()
  }

  /** 從畫面上拿掉（在背包裡） */
  _hide(item) {
    this.scene.remove(item.object)
    item.object.scale.setScalar(1)
  }

  /** 手上的物件：固定在鏡頭右下方（縮小放近一點，靠牆時不會插進牆裡） */
  _followCamera(item, delta) {
    const { hold } = ITEM_TYPES[item.type]
    const { camera } = this
    const { object } = item
    item.pick = Math.min(1, item.pick + delta / 0.22)
    const t = 1 - (1 - item.pick) ** 3
    const offset = this._v.set(...hold.position)
    const euler = new THREE.Euler(...hold.rotation)
    if (!item.from) offset.y -= 0.3 * (1 - t)
    if (this.drinking) {
      // 舉到嘴邊、瓶口朝自己，越喝瓶底抬得越高，最後放回來
      const { time } = this.drinking
      const up = THREE.MathUtils.smoothstep(time, 0, 0.45) * (1 - THREE.MathUtils.smoothstep(time, DRINK_TIME - 0.3, DRINK_TIME))
      const swallow = Math.sin(time * 14) * 0.003 * up
      offset.lerp(this._box.set(0.01, -0.05 + swallow, -0.21), up)
      euler.x += up * (1.3 + 0.75 * THREE.MathUtils.smoothstep(time, 0.4, DRINK_TIME - 0.35))
      euler.z *= 1 - up
    }
    const position = offset.applyQuaternion(camera.quaternion).add(camera.position)
    const quaternion = this._q.setFromEuler(euler).premultiply(camera.quaternion)
    if (item.from) {
      object.position.lerpVectors(item.from.position, position, t)
      object.quaternion.slerpQuaternions(item.from.quaternion, quaternion, t)
      object.scale.setScalar(1 + (hold.scale - 1) * t)
    } else {
      object.position.copy(position)
      object.quaternion.copy(quaternion)
      object.scale.setScalar(hold.scale)
    }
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

  /** 剛拿起的物件：飛向自己、縮小，進了背包就看不到 */
  _updateStowing(delta) {
    if (!this.stowing.length) return
    const bag = new THREE.Vector3(0.12, -0.4, -0.25).applyQuaternion(this.camera.quaternion).add(this.camera.position)
    this.stowing = this.stowing.filter(s => {
      s.t = Math.min(1, s.t + delta / 0.25)
      s.item.object.position.lerpVectors(s.from.position, bag, s.t * s.t)
      s.item.object.scale.setScalar(1 - 0.7 * s.t)
      if (s.t < 1) return true
      this._hide(s.item)
      return false
    })
  }

  /** 燒著的火把：看得到時有火焰與燈光（收在背包裡沒有），位置跟著物件 */
  _updateFire(item) {
    const { flame } = ITEM_TYPES[item.type]
    if (!flame) return
    const { object } = item
    if (!object.parent) {
      if (item.fire) this.torchLights.remove(item.fire)
      item.fire = null
      return
    }
    const cell = this.dungeon.getCell(object.position.x, object.position.z)
    item.fire ??= this.torchLights.addMoving(cell ?? this.dungeon.layout.cells[0])
    const { fire } = item
    if (cell) fire.cell = cell
    object.updateMatrixWorld()
    fire.position.copy(flame).applyMatrix4(object.matrixWorld)
    fire.size = item === this.held ? object.scale.x * 0.75 : object.scale.x
    fire.power = item.bracket ? 1 : 0.8 // 插在牆上的跟原本的火把一樣亮
    // 光的位置：拿著時靠近自己（貼著牆走、火把本身才不會一片死白），在地上時高一點（照得遠）
    if (item === this.held) fire.light.set(0.1, 0.3, 0.2).applyQuaternion(this.camera.quaternion).add(this.camera.position)
    else if (item.bracket) fire.light.copy(fire.position).addScaledVector(item.bracket.normal, 0.15).y += 0.08
    else fire.light.copy(fire.position).y += 0.25
  }

  /** 準心附近、拿得到、沒被擋住的：物件、牆上的火把；手上拿著火把時，還有空的火把台 */
  _findTarget() {
    const { camera } = this
    const forward = this._forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    let best = null
    let bestOff = Infinity
    const check = (target, position, aim = this.aim) => {
      const to = this._v.subVectors(position, camera.position)
      const dist = to.length()
      const along = to.dot(forward)
      if (dist > this.reach || along <= 0) return
      const off = Math.sqrt(Math.max(0, dist * dist - along * along))
      if (off > aim || off > bestOff) return
      if (this.physics.distance(camera.position, to.divideScalar(dist), dist) < dist - 0.15) return // 隔著牆、石頭
      best = target
      bestOff = off
    }
    this._nearby().forEach(target => {
      if (target.object) check(target, target.object.position, ITEM_TYPES[target.type].aim)
      else {
        const { bottom, aim } = ITEM_TYPES[torchType(target)]
        check(target, this._box.set(0, bottom, 0).applyMatrix4(target.matrix), aim)
      }
    })
    return best
  }

  /** 附近可以互動的東西：地上、火把台上的物件，牆上的火把；手上拿著火把時，還有空的火把台 */
  _nearby() {
    const { x, z } = this.camera.position
    const isClose = p => Math.hypot(p.x - x, p.z - z) < this.nearRange
    const items = this.items.filter(item => (item.body || item.bracket) && isClose(item.object.position))
    const isHoldingTorch = !!this.held && ITEM_TYPES[this.held.type].isTorch
    const torches = this.dungeon.torches.filter(torch => torch.prop && isClose(torch.position) && (!torch.isTaken || (isHoldingTorch && !this.items.some(item => item.bracket === torch))))
    return [...items, ...torches]
  }

  /** 附近有沒有東西（同一個圖塊裡的才算，牆另一邊的不算） */
  _updateNear() {
    const { x, z } = this.camera.position
    const cell = this.dungeon.getCell(x, z)
    const isNear = this._nearby().some(({ object, position }) => {
      const p = object?.position ?? position
      return this.dungeon.getCell(p.x, p.z) === cell
    })
    if (isNear === this.isNear) return
    this.isNear = isNear
    this.onNear?.(isNear)
  }

  _setTarget(target) {
    if (target === this.target) return
    const show = (item, isVisible) => {
      const mesh = item?.object?.getObjectByName('outline')
      if (mesh) mesh.visible = isVisible
    }
    show(this.target, false)
    show(target, true)
    this.target = target
    const isTorch = !!target && !target.object
    this.torchOutline.visible = isTorch
    this.onTarget?.(!target ? '' : target.isTaken ? '火把台' : ITEM_TYPES[target.object ? target.type : torchType(target)].name)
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
      item.body.setLinvel({ x: direction.x * push, y: 0.35, z: direction.z * push }, true)
      item.kickTime = 0.5
    })
  }

  /** 找放置的位置（世界座標，底部）；找不到 = null */
  _findPlace({ type, tile = 1, near = 'center' }, rng) {
    const { layout, tiles } = this.dungeon
    const kinds = SPOT_KINDS[near]
    const fits = s => kinds?.includes(s.kind)
    const { cell, colliders, spots } = tile === 'random' ? rng.pick(tiles) : tile === 'nearest' ? nearestTile(tiles, t => t.spots.some(fits)) : tiles[tile - 1]
    const { radius } = ITEM_TYPES[type]
    const inner = layout.tileSize / 2 - 1.8 // 離牆一點距離
    const isFarFromItems = (x, z) => this.items.every(item => !item.body || Math.hypot(item.object.position.x - x, item.object.position.z - z) > 0.35)

    if (kinds) {
      const spot = rng.shuffle(spots.filter(fits)).find(({ position: p }) => isFarFromItems(p.x, p.z))
      if (spot) return spot.position.clone().setY(spot.position.y + 0.01)
    }

    // 目標位置（圖塊座標；東 = -x、北 = +z）
    const target = new THREE.Vector3()
    if (near === 'wall' || kinds) {
      const u = rng.range(-inner, inner)
      const side = inner * rng.sign()
      rng.chance(0.5) ? target.set(side, 0, u) : target.set(u, 0, side)
    } else if (near === 'corner') target.set(inner * rng.sign(), 0, inner * rng.sign())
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
        const isFree = colliders.every(c => c.type === 'slope' ? Math.hypot(c.x - wx, c.z - wz) > c.half + c.side : c.type !== 'circle' || Math.hypot(c.x - wx, c.z - wz) > Math.max(c.r, c.dome?.r ?? 0) + radius)
        if (isFree && isFarFromItems(wx, wz)) return new THREE.Vector3(wx, 0.02, wz)
      }
    }
    return null
  }
}

/** 牆上的火把拿下來是哪一種物件 */
function torchType(torch) {
  return torch.isLit ? 'torch' : 'deadTorch'
}

/** 離 1 號圖塊（出發點）最近、符合條件的圖塊；都沒有 = 1 號圖塊 */
function nearestTile(tiles, test) {
  const { cell: start } = tiles[0]
  const far = ({ cell }) => Math.hypot(cell.x - start.x, cell.z - start.z)
  return tiles.filter(test).sort((a, b) => far(a) - far(b))[0] ?? tiles[0]
}
