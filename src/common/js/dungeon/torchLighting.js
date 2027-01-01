import * as THREE from 'three'
import { DIRS, DOOR_HEIGHT, PARTITION_WALL } from './layout.js'
import { LightVolume, VOLUME_PARS, VOLUME_LIGHTS } from './lightVolume.js'

const HOLES_PER_SIDE = 2 // 每面牆最多幾個破洞（openings.js）
const FIRST_LIGHT = 2 + HOLES_PER_SIDE * 4 // 燈光從第幾格開始

/**
 * TorchLighting：全部火把同時照亮（不用 three.js 的 PointLight）
 * PointLight 是每個像素都要算全部的燈，火把上百支時太慢；這裡依圖塊分組：
 * - 每個圖塊有自己的燈光清單：自己的火把 + 同一間房間的 + 別的圖塊照得到這裡的火（存在一張小貼圖，一列 = 一個圖塊）
 *   照得到 = 隔壁有洞口相通，或從火的位置穿過一個個洞口看得到這一塊、又在照明範圍內（see = dungeonBuilder.visibleCells）
 *   （只算隔壁的話，隔兩塊的地方就算在範圍內也全黑，走近一點才整塊突然亮起來）
 * - shader 從世界座標算出像素在哪個圖塊，只算那一列的燈 → 火把總數增加，每個像素的計算量不變
 * - 鄰居的光、照進洞口通道的光，要真的從洞口或牆上的破洞（openings.js）穿過去才算（不會穿牆）
 * - 房間是一個整體：別的房間照進來的火，同一間的每一塊都用同一份清單
 * - 別的房間的火：沿著火 → 像素的直線，一塊一塊檢查經過的圖塊（每一塊只管自己那一側的牆面），每面牆都要從洞口、破洞穿過去
 *   （只看像素所在那一塊的牆的話，光從別的圖塊的牆穿過來也不知道，交界兩邊會差很多）
 * - 低、中畫質：固定的火把先算好存在 3D 貼圖，每個像素查一次（lightVolume.js）；這裡的燈光清單照樣更新，算貼圖、lightLevelAt 都要用
 * - 同一間房間的火：沒有隔牆的房間裡面不切，有隔牆的一樣沿著直線檢查；像素在牆的厚度裡面（門洞的通道）才看洞口，跟走廊那一側的算法接得起來
 */
export class TorchLighting {
  constructor() {
    this.rows = [] // 每個圖塊：{ lights（自己的火把）, neighbors（相通的鄰居是哪幾塊）, holes }
    this.moving = [] // 會動的火把（拿在手上、掉在地上的）
    this.see = null // (x, z, fogDensity) → 從那裡看得到的圖塊 Set（dungeonBuilder.visibleCells）
    this.uniforms = {
      torchMap: { value: createMap(1, 1) }, // 每列：第 0 格 = (總數, 自己的數量, 同一間房間的數量, 房間裡有沒有隔牆)，第 1 格 = 四面牆洞口中心的位置，接著 8 格破洞，之後每格 = (x, y, z, 強度；強度負的 = 營火、火盆，y 加了 100 = 會動的火把)
      torchGrid: { value: new THREE.Vector2(1, 16) }, // 一邊幾塊、圖塊大小（公尺）
      torchInset: { value: 0.925 }, // 牆擋光的平面離圖塊邊緣多遠（牆厚 1.125 - 石縫深度，石縫裡才照得到光）
      torchThin: { value: 0.925 - 1.125 * (1 - PARTITION_WALL) }, // 隔牆（一面 1.125 × PARTITION_WALL）擋光的平面離圖塊邊緣多遠
      torchColor: { value: new THREE.Color() },
      torchBlue: { value: new THREE.Color(0.17, 0.4, 0.82) }, // 出口的藍火（銅鹽燒出來的天藍色）
      torchTime: { value: 0 }, // 秒，閃動用
      torchRange: { value: new THREE.Vector2(16, 1.4) }, // 照多遠（公尺）、衰減
    }
    this.volume = new LightVolume({ uniforms: this.uniforms, pars: PARS, firstLight: FIRST_LIGHT })
  }

  /** 材質接上火把的燈光（要在第一次畫之前呼叫；會接在材質原本的 onBeforeCompile 後面） */
  applyTo(material) {
    const before = material.onBeforeCompile
    const key = material.customProgramCacheKey.call(material)
    material.customProgramCacheKey = () => `${key}-torch`
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer)
      Object.assign(shader.uniforms, this.uniforms, this.volume.uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTorchWorld;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vec4 torchLocal = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
torchLocal = instanceMatrix * torchLocal;
#endif
vTorchWorld = ( modelMatrix * torchLocal ).xyz;`)
        .replace('#include <skinning_vertex>', `#include <skinning_vertex>
#ifdef USE_SKINNING
vTorchWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz; // 人物：彎好之後的位置
#endif`)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${PARS}${VOLUME_PARS}`)
        .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n${LIGHTS}`)
    }
  }

  /** 低、中畫質：火光改用先算好的 3D 貼圖（lightVolume.js）；step = 每格幾公尺，0 = 不用 */
  setVolume(step) {
    if (step === this.volume.step) return
    this.volume.setStep(step)
    this.isDirty = true
  }

  /**
   * 換一組火把
   * @param {{ position: THREE.Vector3, normal: THREE.Vector3, power: number, size: number, cell: object }[]} torches
   * @param {{ size: number, tileSize: number, cells: object[] }} layout
   */
  setTorches(torches, layout) {
    const { size, tileSize, cells } = layout
    const own = cells.map(() => [])
    torches.forEach(torch => {
      const p = torch.position.clone().addScaledVector(torch.normal, 0.15)
      own[torch.cell.n - 1].push({ torch, x: p.x, y: p.y + 0.08, z: p.z })
    })
    this.rows = cells.map((cell, k) => ({
      lights: own[k],
      room: (cell.room?.cells ?? []).filter(c => c !== cell).map(c => c.n - 1), // 同一間房間的其他圖塊（不擋光）
      neighbors: DIRS.filter(d => cell.mask & d.bit || cell.wallHoles?.[d.key]).map(d => (cell.j + d.dj) * size + cell.i + d.di).filter(n => cells[n].room !== cell.room), // 別的房間、走廊（要從洞口穿過來）
      holes: holeRects(cell, layout),
      isDivided: !!cell.room?.partitions?.length, // 房間裡有隔牆：同一間的火也要看有沒有被隔牆擋住
    }))
    // 整間房間有洞口相通的鄰居（別的房間、走廊）：房間裡任何一支火都算照得到（門洞的通道、牆縫就算從火的位置斜斜地看不到洞口，也會被照到；擋多少由 shader 判斷）
    this.rows.forEach((row, k) => (row.doorNeighbors = [...new Set([k, ...row.room].flatMap(n => this.rows[n].neighbors))]))
    this.uniforms.torchGrid.value.set(size, tileSize)
    this.layout = layout
    this.volume.setLayout(layout)
    this.isDirty = true
  }

  /** 加上一支火（營火被點燃）；位置的算法跟 setTorches 一樣 */
  addTorch(torch) {
    const p = torch.position.clone().addScaledVector(torch.normal, 0.15)
    this.rows[torch.cell.n - 1].lights.push({ torch, x: p.x, y: p.y + 0.08, z: p.z })
    this.isDirty = true
  }

  /** 拿走一支火把 */
  removeTorch(torch) {
    this.rows.forEach(row => (row.lights = row.lights.filter(light => light.torch !== torch)))
    this.isDirty = true
  }

  /**
   * 每個畫面：閃動在 shader 算；燈光清單只有換火把、改亮度、有會動的火把時才重新寫入
   * @param {{ light: THREE.Vector3, cell: object, power: number, flicker: number }[]} moving 會動的火把；light = 光的位置
   */
  update(intensity, time, moving = []) {
    this.uniforms.torchTime.value = time
    if (!this.rows.length) return // 還沒有地下城（標題畫面）
    const [range, decay] = this.uniforms.torchRange.value
    if (range !== this.range || decay !== this.decay) {
      this.volume.reset()
      this.decay = decay
      this.isDirty = true
    }
    if (!this.isDirty && intensity === this.intensity && !moving.length && !this.moving.length) return
    this.isDirty = false
    this.intensity = intensity
    this.range = range
    this.moving = moving
    const own = this.rows.map(row => row.lights)
    const far = this.rows.map(() => []) // 別的圖塊照過來的火
    this.rows.forEach((row, k) => row.lights.forEach(light => this._reachOf(light, k).forEach(n => far[n].push(light))))
    moving.forEach(torch => {
      if (this.volume.isOn) this._checkRest(torch, time)
      if (!torch.cell) return
      const k = torch.cell.n - 1
      torch.lightEntry ??= { torch }
      const light = Object.assign(torch.lightEntry, { x: torch.light.x, y: torch.light.y + (this._isResting(torch) ? 0 : 100), z: torch.light.z })
      own[k] = [...own[k], light]
      this._reachOf(light, k).forEach(n => far[n].push(light))
    })
    const lists = this.rows.map((row, k) => {
      const room = [own[k], ...row.room.map(n => own[n])].flat()
      const outside = [...new Set([far[k], ...row.room.map(n => far[n])].flat())] // 別的房間照進來的：整間房間共用（不然交界兩邊的燈不一樣）
      return { own: own[k].length, room: room.length, lights: [...room, ...outside], holes: row.holes }
    })
    const need = FIRST_LIGHT + Math.max(...lists.map(list => list.lights.length))
    if (need > this.uniforms.torchMap.value.image.width || this.uniforms.torchMap.value.image.height !== lists.length) {
      this.uniforms.torchMap.value.dispose()
      this.uniforms.torchMap.value = createMap(need + 8, lists.length) // 多留幾格給拿在手上、丟在地上的
    }
    const map = this.uniforms.torchMap.value
    const { data, width } = map.image
    lists.forEach(({ own, room, lights, holes }, row) => {
      let o = row * width * 4
      data[o] = lights.length
      data[o + 1] = own
      data[o + 2] = room
      data[o + 3] = this.rows[row].isDivided ? 1 : 0
      data.set(holes, o + 4)
      o += (FIRST_LIGHT - 1) * 4
      lights.forEach(({ torch, x, y, z }) => {
        o += 4
        data[o] = x
        data[o + 1] = y
        data[o + 2] = z
        data[o + 3] = this._powerOf(torch) * (torch.size > 1 ? -1 : 1) + (torch.isBlue ? 1000 : 0) // 負的 = 營火、火盆（閃動比較大）；加 1000 = 藍火
      })
    })
    map.needsUpdate = true
    if (this.volume.isOn) this._updateVolume(own.flat(), moving)
  }

  // internal

  /** 這支火現在多亮；拿在手上、飛在空中的跟著火焰閃動 */
  _powerOf(torch) {
    return this.intensity * torch.power * (torch.level ?? 1) * 0.85 * (torch.isMoving && !this._isResting(torch) ? 0.6 + 0.4 * torch.flicker : 1)
  }

  /** 低、中畫質：掉在地上停住的火把跟固定的火一樣存進 3D 貼圖（拿在手上的不算） */
  _isResting(torch) {
    return this.volume.isOn && !!torch.isMoving && !!torch.rest?.isOn
  }

  /** 掉在地上的火把停住半秒了沒 */
  _checkRest(torch, time) {
    const { x, y, z } = torch.light
    torch.rest ??= { at: new THREE.Vector3(Infinity, 0, 0), time, isOn: false }
    if (torch.isHeld || torch.rest.at.distanceToSquared(torch.light) > 0.0025) Object.assign(torch.rest, { at: torch.rest.at.set(x, y, z), time })
    torch.rest.isOn = !torch.isHeld && time - torch.rest.time > 0.5
  }

  _updateVolume(lights, moving) {
    const fixed = []
    const live = []
    lights.forEach(light => {
      const { torch, x, y, z } = light
      if (torch.isMoving && !this._isResting(torch)) return
      const at = torch.isMoving ? torch.rest.at : { x, y, z } // 停住的火把還是會微微抖動：用停下來的位置
      fixed.push({ light: torch, x: at.x, y: at.y, z: at.z, power: this._powerOf(torch), isBlue: !!torch.isBlue })
    })
    moving.forEach(torch => {
      if (torch.cell && !this._isResting(torch)) live.push({ x: torch.light.x, y: torch.light.y, z: torch.light.z, power: this._powerOf(torch), isHeld: torch.isHeld })
    })
    live.sort((a, b) => (b.isHeld ? 1 : 0) - (a.isHeld ? 1 : 0)) // 手上的優先
    this.volume.setLights(fixed, live, this.range)
  }

  /** 這支火（在第 k 塊）還照得到哪幾塊（不含自己、同一間房間的）；位置、範圍沒變就用上次算的 */
  _reachOf(light, k) {
    const range = this.range
    const at = light.reachAt
    if (at && at.k === k && at.range === range && Math.abs(at.x - light.x) < 0.05 && Math.abs(at.z - light.z) < 0.05) return light.reach
    const row = this.rows[k]
    const out = new Set(row.neighbors) // 隔壁有洞口相通的：一定算（貼著洞口旁邊的火，從火的位置看不太到洞口）
    if (this.layout) {
      // 整間房間的洞口外面那一塊：在範圍內就算
      const half = this.layout.tileSize / 2
      const { cells } = this.layout
      row.doorNeighbors.forEach(n => {
        const cell = cells[n]
        const gap = Math.hypot(Math.max(0, Math.abs(cell.x - light.x) - half), Math.max(0, Math.abs(cell.z - light.z) - half))
        if (gap < range && !cell.isVoid) out.add(n)
      })
    }
    if (this.see && this.layout) {
      const half = this.layout.tileSize / 2
      // 霧濃度 = 2.3 / range：visibleCells 走到離火超過 range 的圖塊就停
      this.see(light.x, light.z, 2.3 / range).forEach(cell => {
        const n = cell.n - 1
        if (n === k || row.room.includes(n) || cell.isVoid) return
        const gap = Math.hypot(Math.max(0, Math.abs(cell.x - light.x) - half), Math.max(0, Math.abs(cell.z - light.z) - half))
        if (gap < range) out.add(n)
      })
    }
    light.reach = [...out]
    light.reachAt = { k, range, x: light.x, z: light.z }
    return light.reach
  }
}

/**
 * 某一點有多亮（火光）：跟 shader（LIGHTS）一樣的算法，畫面上看到的亮度與這個數字一致
 * 所在圖塊那一列的火 × 距離衰減（three.js 的 getDistanceAttenuation）× 牆、洞口擋掉多少（torchThroughDoors 的 JS 版，洞口邊緣一樣是柔和地過渡）
 * 不算閃動、表面的朝向、影子、房間裡擺設的遮擋
 * @returns {{ total: number, count: number, nearest: number }} total = 加起來的亮度、count = 照得到的火有幾支、nearest = 最近那支的距離
 */
export function lightLevelAt(lighting, point) {
  const U = lighting.uniforms
  const { data, width } = U.torchMap.value.image
  const [size, tileSize] = [U.torchGrid.value.x, U.torchGrid.value.y]
  const [range, decay] = [U.torchRange.value.x, U.torchRange.value.y]
  const result = { total: 0, count: 0, nearest: Infinity }
  const i = Math.round(-point.x / tileSize)
  const j = Math.round(point.z / tileSize)
  if (i < 0 || j < 0 || i >= size || j >= size || !data) return result
  const texel = (k, row) => data.subarray((row * width + k) * 4, (row * width + k) * 4 + 4)
  const row = j * size + i
  const head = texel(0, row)
  const light = new THREE.Vector3()
  for (let k = 0; k < head[0]; k++) {
    let [x, y, z, w] = texel(FIRST_LIGHT + k, row)
    if (y > 50) y -= 100 // 會動的火
    if (w > 500) w -= 1000 // 藍火
    const dist = light.set(x, y, z).distanceTo(point)
    if (dist >= range) continue
    let strength = Math.abs(w) * (1 / Math.max(dist ** decay, 0.01)) * Math.max(0, 1 - (dist / range) ** 4) ** 2
    strength *= k < head[2] && !head[3] ? roomInWall(U, texel, [i, j], light, point) : throughPath(U, texel, light, point) // 同一間房間的火：像素在牆的厚度裡面才看洞口；別的：沿著直線一塊一塊檢查
    if (strength <= 1e-4) continue
    result.total += strength
    result.count++
    result.nearest = Math.min(result.nearest, dist)
  }
  return result
}

// 下面是 shader 的 torchThroughPath、torchThroughCell、torchThroughDoors、torchThroughHoles 的 JS 版（改 shader 時這裡也要一起改）
const smooth = (a, b, x) => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

function throughCell(U, texel, [ci, cj], l, p) {
  const [size, tileSize] = [U.torchGrid.value.x, U.torchGrid.value.y]
  const row = cj * size + ci
  const [cx, cz] = [-ci * tileSize, cj * tileSize]
  const sides = texel(1, row)
  const insets = Array.from(sides, v => (v >= 6500 ? U.torchThin.value : U.torchInset.value))
  const [ax, az, bx, bz] = [l.x - cx, l.z - cz, p.x - cx, p.z - cz]
  let pass = throughDoors(U, texel, row, 0, ax, bx, az, bz, l.y, p.y, insets.slice(0, 2), true) * throughDoors(U, texel, row, 2, az, bz, ax, bx, l.y, p.y, insets.slice(2), true)
  // 光線進出這一塊的那兩點（在圖塊的邊上）落在旁邊那面牆的厚度裡：那面牆在那一點要是開的
  const half = tileSize / 2
  const d = [bx - ax, bz - az].map(v => (Math.abs(v) < 1e-6 ? 1e-6 : v))
  const t0 = [(-half - ax) / d[0], (-half - az) / d[1]]
  const t1 = [(half - ax) / d[0], (half - az) / d[1]]
  const tMin = [Math.min(t0[0], t1[0]), Math.min(t0[1], t1[1])]
  const tMax = [Math.max(t0[0], t1[0]), Math.max(t0[1], t1[1])]
  const tIn = Math.max(...tMin)
  const tOut = Math.min(...tMax)
  const edge = (axis, t) => {
    const [qx, qy, qz] = [ax + (bx - ax) * t, l.y + (p.y - l.y) * t, az + (bz - az) * t]
    if (axis === 0) {
      if (qz < -half + insets[2]) return openAt(U, texel, row, 2, qx, qy)
      if (qz > half - insets[3]) return openAt(U, texel, row, 3, qx, qy)
    } else {
      if (qx < -half + insets[0]) return openAt(U, texel, row, 0, qz, qy)
      if (qx > half - insets[1]) return openAt(U, texel, row, 1, qz, qy)
    }
    return 1
  }
  if (tIn < tOut) {
    if (tIn > 0 && tIn < 1) pass *= edge(tMin[0] > tMin[1] ? 0 : 1, tIn)
    if (tOut > 0 && tOut < 1) pass *= edge(tMax[0] < tMax[1] ? 0 : 1, tOut)
  }
  return pass
}

function openAt(U, texel, row, wall, side, y) {
  const half = U.torchGrid.value.y * 0.5
  const door = texel(1, row)[wall]
  const isSolid = door >= 4500
  const isGone = door >= 2500 && !isSolid
  const isWide = door >= 500 && !isGone && !isSolid
  let open = isSolid ? 0 : (1 - smooth(1.7, 2.6, Math.abs(side - door + (isWide ? 1000 : 0)) - (isWide ? 1.5 : 0))) * (1 - smooth(DOOR_HEIGHT + 0.2, DOOR_HEIGHT + 0.7, y))
  if (isGone) open = 1
  if (door >= 6500) {
    const ends = door - 7000
    open = Math.max(open, (side <= 0 ? ends % 2 : ends >= 2 ? 1 : 0) * smooth(half - 1.8, half - 0.7, Math.abs(side)))
  }
  for (let k = 0; k < HOLES_PER_SIDE; k++) {
    const r = texel(2 + wall * HOLES_PER_SIDE + k, row)
    if (r[2] > 0) open = Math.max(open, (1 - smooth(r[2] - 0.1, r[2] + 0.25, Math.abs(side - r[0]))) * (1 - smooth(r[3] - 0.1, r[3] + 0.25, Math.abs(y - r[1]))))
  }
  return open
}

function throughPath(U, texel, l, p) {
  const [size, tileSize] = [U.torchGrid.value.x, U.torchGrid.value.y]
  const a = [-l.x / tileSize, l.z / tileSize]
  const b = [-p.x / tileSize, p.z / tileSize]
  const cell = a.map(v => Math.floor(v + 0.5))
  const last = b.map(v => Math.floor(v + 0.5))
  const dir = [b[0] - a[0], b[1] - a[1]]
  const stp = dir.map(Math.sign)
  const inv = dir.map(v => 1 / Math.max(Math.abs(v), 1e-6))
  const next = [0, 1].map(q => (stp[q] * (cell[q] - a[q]) + 0.5) * inv[q])
  let pass = 1
  for (let k = 0; k < 8; k++) {
    if (cell.every(v => v >= 0 && v < size)) pass *= throughCell(U, texel, cell, l, p)
    if (pass <= 0 || (cell[0] === last[0] && cell[1] === last[1])) break
    const q = next[0] < next[1] ? 0 : 1
    cell[q] += stp[q]
    next[q] += inv[q]
  }
  return pass
}

function roomInWall(U, texel, [ci, cj], l, p) {
  const [size, tileSize] = [U.torchGrid.value.x, U.torchGrid.value.y]
  const half = tileSize / 2
  const insets = Array.from(texel(1, cj * size + ci), v => (v >= 6500 ? U.torchThin.value : U.torchInset.value))
  const [bx, bz] = [p.x + ci * tileSize, p.z - cj * tileSize]
  const isInWall = Math.abs(bx) > half - (bx < 0 ? insets[0] : insets[1]) || Math.abs(bz) > half - (bz < 0 ? insets[2] : insets[3])
  return isInWall ? throughPath(U, texel, l, p) : 1
}

function throughDoors(U, texel, row, wall, lAlong, pAlong, lSide, pSide, lY, pY, insets, isOwn) {
  const half = U.torchGrid.value.y * 0.5
  const inset = U.torchInset.value
  const walls = [-half - insets[0], -half + insets[0], half - insets[1], half + insets[1]]
  const span = pAlong - lAlong
  if (Math.abs(span) < 1e-4) return 1
  const doors = texel(1, row)
  const across = wall === 0 ? [doors[2], doors[3]] : [doors[0], doors[1]]
  const isOpenEnd = across.map(v => (v >= 2500 && v < 4500 ? 1 : 0))
  let pass = 1
  walls.forEach((plane, q) => {
    if (isOwn && (q === 0 || q === 3)) return // 隔壁那一側的牆面
    const t = (plane - lAlong) / span
    if (t < 0 || t > 1) return
    const side = lSide + (pSide - lSide) * t
    if (Math.abs(side) > half + inset * (1 - (side <= 0 ? isOpenEnd[0] : isOpenEnd[1]))) return // 圖塊外面（牆面往外延伸的平面）不算
    const y = lY + (pY - lY) * t
    const door = doors[wall === 0 ? (q < 2 ? 0 : 1) : q < 2 ? 2 : 3]
    const isSolid = door >= 4500
    const isGone = door >= 2500 && !isSolid
    const isWide = door >= 500 && !isGone && !isSolid
    let open = isSolid ? 0 : (1 - smooth(1.7, 2.6, Math.abs(side - door + (isWide ? 1000 : 0)) - (isWide ? 1.5 : 0))) * (1 - smooth(DOOR_HEIGHT + 0.2, DOOR_HEIGHT + 0.7, y))
    if (isGone) open = 1
    if (door >= 6500) {
      // 隔牆：在房間裡面斷掉的那一頭，光繞得過去
      const ends = door - 7000
      const isFreeEnd = side <= 0 ? ends % 2 : ends >= 2 ? 1 : 0
      open = Math.max(open, isFreeEnd * smooth(half - 1.8, half - 0.7, Math.abs(side)))
    }
    // 牆上的破洞
    const holeWall = wall + (q < 2 ? 0 : 1)
    for (let k = 0; k < HOLES_PER_SIDE; k++) {
      const r = texel(2 + holeWall * HOLES_PER_SIDE + k, row)
      if (r[2] <= 0) continue
      open = Math.max(open, (1 - smooth(r[2] - 0.1, r[2] + 0.25, Math.abs(side - r[0]))) * (1 - smooth(r[3] - 0.1, r[3] + 0.25, Math.abs(y - r[1]))))
    }
    pass *= open
  })
  return pass
}

/**
 * 一個圖塊的洞口中心（沿著牆，4 個數）與破洞（每個 4 個數：沿著牆的中心、高度中心、半寬、半高；半寬 0 = 沒有），依 -x、+x、-z、+z 的牆排列
 * 洞口中心另外加上：1000 = 中央大廳的門（兩倍寬）、3000 = 整面牆都沒有、5000 = 整面都是牆（沒有洞口）、7000 = 隔牆（整面都是牆，只有一般的牆一半厚）
 * 隔牆再加上哪一頭在房間裡面斷掉（沒有接到別的牆，末端參差不齊、光繞得過去）：+1 = 座標負的那一頭、+2 = 正的那一頭
 */
function holeRects(cell, { size, cells }) {
  const data = new Float32Array(4 + HOLES_PER_SIDE * 16)
  DIRS.filter(d => !(cell.mask & d.bit)).forEach(d => {
    const wall = d.x ? (d.x < 0 ? 0 : 1) : d.z < 0 ? 2 : 3
    const [i, j] = [cell.i + d.di, cell.j + d.dj]
    const next = i >= 0 && j >= 0 && i < size && j < size ? cells[j * size + i] : null
    // 沒有洞口的牆上的小破洞（tileBuilder.js 的 wallHoles）
    ;(cell.wallHoles?.[d.key]?.holes ?? []).slice(0, HOLES_PER_SIDE).forEach((h, k) => {
      const way = d.x ? -d.x : d.z
      data.set([(way * (h.u0 + h.u1)) / 2, (h.y0 + h.y1) / 2, (h.u1 - h.u0) / 2, (h.y1 - h.y0) / 2], 4 + (wall * HOLES_PER_SIDE + k) * 4)
    })
    const entry = cell.openings?.[d.key]
    if (entry?.isEntry) return (data[wall] = (d.x ? -d.x : d.z) * entry.door) // 起點背後開著的門：光照得到門洞與後面的樓梯
    const isThin = next && cell.room && next.room === cell.room && !next.isVoid
    if (!isThin) return (data[wall] = 5000)
    const at = (i, j) => (i >= 0 && j >= 0 && i < size && j < size ? cells[j * size + i] : null)
    // 兩頭：往牆的方向走一塊，交叉的三條邊都開著 = 這一頭沒有接到別的牆
    const ends = [-1, 1].map(sign => DIRS.find(o => (d.x ? o.z === sign : o.x === sign)))
    const free = ends.map(t => !!(cell.mask & t.bit) && !!(next.mask & t.bit) && !!(at(cell.i + t.di, cell.j + t.dj)?.mask & d.bit))
    data[wall] = 7000 + (free[0] ? 1 : 0) + (free[1] ? 2 : 0)
  })
  DIRS.filter(d => cell.mask & d.bit).forEach(d => {
    const wall = d.x ? (d.x < 0 ? 0 : 1) : d.z < 0 ? 2 : 3
    const way = d.x ? -d.x : d.z // 牆的 u 方向是世界座標的正或負
    const { door, extra, isGone } = cell.openings[d.key]
    data[wall] = way * door + (isGone ? 3000 : extra ? 1000 : 0) // 加了 1000 = 中央大廳的門（兩倍寬）；3000 = 整面牆都沒有
    cell.openings[d.key].holes.forEach((h, k) => {
      data.set([(way * (h.u0 + h.u1)) / 2, (h.y0 + h.y1) / 2, (h.u1 - h.u0) / 2, (h.y1 - h.y0) / 2], 4 + (wall * HOLES_PER_SIDE + k) * 4)
    })
  })
  return data
}

function createMap(width, height) {
  const map = new THREE.DataTexture(new Float32Array(width * height * 4), width, height, THREE.RGBAFormat, THREE.FloatType)
  map.needsUpdate = true
  return map
}

const PARS = `
uniform highp sampler2D torchMap;
uniform vec2 torchGrid;
uniform float torchInset;
uniform float torchThin;
uniform vec3 torchColor;
uniform vec3 torchBlue;
uniform vec2 torchRange;
uniform float torchTime;
varying vec3 vTorchWorld;

// 距離衰減（three.js 的 getDistanceAttenuation）
float torchFalloff( float dist ) {
  float edge = clamp( 1.0 - pow( dist / torchRange.x, 4.0 ), 0.0, 1.0 );
  return edge * edge / max( pow( dist, torchRange.y ), 0.01 );
}

// 牆上的破洞：wall = 哪一面牆（holeRects 的順序），side / y = 光線穿過牆的兩個面的位置
vec2 torchThroughHoles( int row, int wall, vec2 side, vec2 y ) {
  vec2 open = vec2( 0.0 );
  for ( int k = 0; k < ${HOLES_PER_SIDE}; k ++ ) {
    vec4 r = texelFetch( torchMap, ivec2( 2 + wall * ${HOLES_PER_SIDE} + k, row ), 0 );
    if ( r.z <= 0.0 ) continue;
    open = max( open, ( 1.0 - smoothstep( r.z - 0.1, r.z + 0.25, abs( side - r.x ) ) ) * ( 1.0 - smoothstep( r.w - 0.1, r.w + 0.25, abs( y - r.y ) ) ) );
  }
  return open;
}

// 光線（l → p，圖塊座標）沿著一個軸前進時，穿過牆的地方是不是在洞口、破洞裡；along = 那個軸、side = 牆的方向、y = 高度、wall = 那個軸負的那面牆
// insets = 這個軸負、正那兩面牆擋光的平面離圖塊邊緣多遠（隔牆比較薄）
// isOwn = 只看自己這一側的牆面（沿著光線一塊一塊檢查時，隔壁那一側的牆面由隔壁那一塊算）
float torchThroughDoors( int row, int wall, float lAlong, float pAlong, float lSide, float pSide, float lY, float pY, vec2 insets, bool isOwn ) {
  float torchHalf = torchGrid.y * 0.5;
  vec4 walls = vec4( -torchHalf - insets.x, -torchHalf + insets.x, torchHalf - insets.y, torchHalf + insets.y ); // 鄰居的牆面、自己的牆面

  float span = pAlong - lAlong;
  if ( abs( span ) < 1e-4 ) return 1.0;
  vec4 t = ( walls - lAlong ) / span;
  vec4 isCrossed = step( vec4( 0.0 ), t ) * step( t, vec4( 1.0 ) );
  if ( isOwn ) isCrossed.xw = vec2( 0.0 );
  vec4 side = lSide + ( pSide - lSide ) * t;
  // 牆只有這一塊的長度（加上轉角的牆厚）：穿過的地方在圖塊外面（牆面往外延伸的平面）不算
  //（不然火在隔壁、剛好落在這面牆的厚度範圍裡時，光會被一面不存在的牆整片擋掉，動一點又突然全亮）
  // 那一頭接著同一間房間（整面牆都沒有）：轉角的牆厚算隔壁那一塊的，這裡只算到圖塊邊緣
  vec4 doors = texelFetch( torchMap, ivec2( 1, row ), 0 );
  vec2 across = wall == 0 ? doors.zw : doors.xy;
  vec2 isOpenEnd = step( vec2( 2500.0 ), across ) - step( vec2( 4500.0 ), across );
  vec4 limit = torchHalf + torchInset * ( 1.0 - mix( vec4( isOpenEnd.y ), vec4( isOpenEnd.x ), step( side, vec4( 0.0 ) ) ) );
  isCrossed *= step( abs( side ), limit );
  vec4 y = lY + ( pY - lY ) * t;
  vec4 door = wall == 0 ? doors.xxyy : doors.zzww;
  vec4 isSolid = step( vec4( 4500.0 ), door ); // 整面都是牆（隔牆也是）：光過不去
  vec4 isGone = step( vec4( 2500.0 ), door ) - isSolid; // 整面牆都沒有：光全部穿過去
  vec4 isWide = step( vec4( 500.0 ), door ) - isGone - isSolid;
  vec4 open = ( 1.0 - smoothstep( 1.7, 2.6, abs( side - door + isWide * 1000.0 ) - isWide * 1.5 ) ) * ( 1.0 - smoothstep( ${(DOOR_HEIGHT + 0.2).toFixed(2)}, ${(DOOR_HEIGHT + 0.7).toFixed(2)}, y ) ) * ( 1.0 - isSolid ); // 洞口的邊緣參差不齊，所以柔和地過渡
  open = max( open, isGone );
  vec4 isThin = step( vec4( 6500.0 ), door ); // 隔牆：在房間裡面斷掉的那一頭，光繞得過去
  vec4 ends = ( door - 7000.0 ) * isThin;
  vec4 isFreeEnd = mix( step( vec4( 2.0 ), ends ), mod( ends, 2.0 ), step( side, vec4( 0.0 ) ) );
  open = max( open, isFreeEnd * smoothstep( torchHalf - 1.8, torchHalf - 0.7, abs( side ) ) );
  if ( isCrossed.x + isCrossed.y > 0.0 ) open.xy = max( open.xy, torchThroughHoles( row, wall, side.xy, y.xy ) );
  if ( isCrossed.z + isCrossed.w > 0.0 ) open.zw = max( open.zw, torchThroughHoles( row, wall + 1, side.zw, y.zw ) );
  vec4 pass = mix( vec4( 1.0 ), open, isCrossed );
  return pass.x * pass.y * pass.z * pass.w;
}

// 一面牆（0 ~ 3 = -x、+x、-z、+z）在 side（沿著牆）、y（高度）那一點開著多少：洞口、整面沒有、隔牆斷掉的那頭、破洞
float torchOpenAt( int row, int wall, float side, float y ) {
  float torchHalf = torchGrid.y * 0.5;
  vec4 doors = texelFetch( torchMap, ivec2( 1, row ), 0 );
  float door = wall == 0 ? doors.x : wall == 1 ? doors.y : wall == 2 ? doors.z : doors.w;
  float isSolid = step( 4500.0, door );
  float isGone = step( 2500.0, door ) - isSolid;
  float isWide = step( 500.0, door ) - isGone - isSolid;
  float open = ( 1.0 - smoothstep( 1.7, 2.6, abs( side - door + isWide * 1000.0 ) - isWide * 1.5 ) ) * ( 1.0 - smoothstep( ${(DOOR_HEIGHT + 0.2).toFixed(2)}, ${(DOOR_HEIGHT + 0.7).toFixed(2)}, y ) ) * ( 1.0 - isSolid );
  open = max( open, isGone );
  float ends = ( door - 7000.0 ) * step( 6500.0, door );
  float isFreeEnd = side <= 0.0 ? mod( ends, 2.0 ) : step( 2.0, ends );
  open = max( open, isFreeEnd * smoothstep( torchHalf - 1.8, torchHalf - 0.7, abs( side ) ) );
  for ( int k = 0; k < ${HOLES_PER_SIDE}; k ++ ) {
    vec4 r = texelFetch( torchMap, ivec2( 2 + wall * ${HOLES_PER_SIDE} + k, row ), 0 );
    if ( r.z <= 0.0 ) continue;
    open = max( open, ( 1.0 - smoothstep( r.z - 0.1, r.z + 0.25, abs( side - r.x ) ) ) * ( 1.0 - smoothstep( r.w - 0.1, r.w + 0.25, abs( y - r.y ) ) ) );
  }
  return open;
}

// 光線從圖塊的邊（axis = 0：x 那條邊、1：z 那條邊）進出的那一點 q（圖塊座標），落在旁邊那面牆的厚度裡 = 沿著牆裡面走：那面牆在那一點要是開的
float torchEdgeOpen( int row, int axis, vec3 q, vec4 insets ) {
  float torchHalf = torchGrid.y * 0.5;
  float open = 1.0;
  if ( axis == 0 ) {
    if ( q.z < -torchHalf + insets.z ) open = torchOpenAt( row, 2, q.x, q.y );
    else if ( q.z > torchHalf - insets.w ) open = torchOpenAt( row, 3, q.x, q.y );
  } else {
    if ( q.x < -torchHalf + insets.x ) open = torchOpenAt( row, 0, q.z, q.y );
    else if ( q.x > torchHalf - insets.y ) open = torchOpenAt( row, 1, q.z, q.y );
  }
  return open;
}

// 光（l，世界座標）照到像素（p）要穿過第 cell 塊（自己那一側）的哪些牆、洞口
float torchThroughCell( vec2 cell, vec3 l, vec3 p ) {
  int row = int( cell.y * torchGrid.x + cell.x );
  vec3 center = vec3( -cell.x, 0.0, cell.y ) * torchGrid.y;
  vec4 sides = texelFetch( torchMap, ivec2( 1, row ), 0 );
  vec4 insets = mix( vec4( torchInset ), vec4( torchThin ), step( vec4( 6500.0 ), sides ) );
  vec3 a = l - center;
  vec3 b = p - center;
  float pass = torchThroughDoors( row, 0, a.x, b.x, a.z, b.z, a.y, b.y, insets.xy, true ) * torchThroughDoors( row, 2, a.z, b.z, a.x, b.x, a.y, b.y, insets.zw, true );
  // 光線進出這一塊的那兩點（在圖塊的邊上）
  float torchHalf = torchGrid.y * 0.5;
  vec2 d = b.xz - a.xz;
  vec2 inv = 1.0 / mix( d, vec2( 1e-6 ), step( abs( d ), vec2( 1e-6 ) ) );
  vec2 t0 = ( vec2( -torchHalf ) - a.xz ) * inv;
  vec2 t1 = ( vec2( torchHalf ) - a.xz ) * inv;
  vec2 tMin = min( t0, t1 );
  vec2 tMax = max( t0, t1 );
  float tIn = max( tMin.x, tMin.y );
  float tOut = min( tMax.x, tMax.y );
  if ( tIn < tOut ) {
    if ( tIn > 0.0 && tIn < 1.0 ) pass *= torchEdgeOpen( row, tMin.x > tMin.y ? 0 : 1, mix( a, b, tIn ), insets );
    if ( tOut > 0.0 && tOut < 1.0 ) pass *= torchEdgeOpen( row, tMax.x < tMax.y ? 0 : 1, mix( a, b, tOut ), insets );
  }
  return pass;
}

// 別的房間的火：沿著火 → 像素的直線，一塊一塊檢查經過的圖塊（格子座標 = (-x, z) / 圖塊大小，圖塊中心在整數上）
float torchThroughPath( vec3 l, vec3 p ) {
  vec2 a = vec2( -l.x, l.z ) / torchGrid.y;
  vec2 b = vec2( -p.x, p.z ) / torchGrid.y;
  vec2 cell = floor( a + 0.5 );
  vec2 last = floor( b + 0.5 );
  vec2 dir = b - a;
  vec2 stp = sign( dir );
  vec2 inv = 1.0 / max( abs( dir ), vec2( 1e-6 ) );
  vec2 next = ( stp * ( cell - a ) + 0.5 ) * inv; // 下一條交界在直線上的位置（0 ~ 1）
  float pass = 1.0;
  for ( int k = 0; k < 8; k ++ ) {
    if ( all( greaterThanEqual( cell, vec2( 0.0 ) ) ) && all( lessThan( cell, vec2( torchGrid.x ) ) ) ) pass *= torchThroughCell( cell, l, p );
    if ( pass <= 0.0 || cell == last ) break;
    if ( next.x < next.y ) {
      cell.x += stp.x;
      next.x += inv.x;
    } else {
      cell.y += stp.y;
      next.y += inv.y;
    }
  }
  return pass;
}
`

const LIGHTS = `
if ( torchVolumeOn > 0.5 ) {
${VOLUME_LIGHTS}
} else {
  vec2 cell = clamp( floor( vec2( -vTorchWorld.x, vTorchWorld.z ) / torchGrid.y + 0.5 ), vec2( 0.0 ), vec2( torchGrid.x - 1.0 ) );
  int row = int( cell.y * torchGrid.x + cell.x );
  vec3 center = vec3( -cell.x, 0.0, cell.y ) * torchGrid.y;
  vec3 p = vTorchWorld - center;
  vec4 sides = texelFetch( torchMap, ivec2( 1, row ), 0 );
  vec4 insets = mix( vec4( torchInset ), vec4( torchThin ), step( vec4( 6500.0 ), sides ) ); // 每面牆擋光的平面（隔牆比較薄，牆面比較靠外）
  float torchHalf = torchGrid.y * 0.5;
  vec4 head = texelFetch( torchMap, ivec2( 0, row ), 0 );
  int total = int( head.x );
  int own = int( head.y );
  int room = int( head.z );
  for ( int i = 0; i < total; i ++ ) {
    vec4 torch = texelFetch( torchMap, ivec2( i + ${FIRST_LIGHT}, row ), 0 );
    bool isMoving = torch.y > 50.0; // 會動的火把：閃動已經算在強度裡（下面的閃動跟位置有關，邊走會閃得很快）
    if ( isMoving ) torch.y -= 100.0;
    bool isBlue = torch.w > 500.0; // 出口的藍火
    if ( isBlue ) torch.w -= 1000.0;
    vec3 toLight = torch.xyz - vTorchWorld;
    float dist = length( toLight );
    if ( dist >= torchRange.x ) continue;
    bool isBig = torch.w < 0.0; // 營火、火盆
    float strength = abs( torch.w ) * getDistanceAttenuation( dist, torchRange.x, torchRange.y );
    // 閃動：越靠近火越明顯，離遠了就穩定；營火晃得比火把大。最快每秒 1.4 次、幅度也小，才不傷眼睛
    float flicker = isBig ? 0.2 * ( 1.0 - smoothstep( 1.0, 10.0, dist ) ) : 0.1125 * ( 1.0 - smoothstep( 0.5, 6.0, dist ) );
    if ( flicker > 0.0 && ! isMoving ) {
      float phase = torch.x * 7.3 + torch.z * 4.1;
      strength *= 1.0 + flicker * ( 0.5 * sin( torchTime * 2.3 + phase ) + 0.3 * sin( torchTime * 5.1 + phase * 1.7 ) + 0.2 * sin( torchTime * 8.7 + phase * 2.3 ) );
    }
    directLight.direction = normalize( ( viewMatrix * vec4( toLight, 0.0 ) ).xyz );
    #ifdef USE_FACE_NORMAL
    vec3 facing = normalize( vFaceNormal ); // 石面原本的朝向（見 textures.js 的 useFaceNormal）
    #else
    vec3 facing = nonPerturbedNormal; // 還沒加上法線貼圖的朝向
    #endif
    strength *= smoothstep( 0.0, 0.1, dot( facing, directLight.direction ) ); // 光在表面背後：不照亮（否則裂痕的邊會變成一條條亮線）
    if ( strength <= 0.0 ) continue;
    if ( i < room ) {
      // 同一間房間的火：像素在牆的厚度裡面（門洞的通道、牆縫深處）才要看光有沒有從洞口照進來；房間裡面不切
      //（不然門洞的通道從圖塊交界切成兩半：走廊那一半要穿過洞口，房間這一半整間的火全部照得到，亮度差好幾倍）
      // 跟別的房間的火一樣沿著直線一塊一塊檢查（光可能先穿過同一間另一塊的牆）
      // 房間裡有隔牆（head.w）：整間都要檢查，光才不會穿過隔牆
      if ( head.w > 0.5 || abs( p.x ) > torchHalf - ( p.x < 0.0 ? insets.x : insets.y ) || abs( p.z ) > torchHalf - ( p.z < 0.0 ? insets.z : insets.w ) ) strength *= torchThroughPath( torch.xyz, vTorchWorld );
      if ( strength <= 0.0 ) continue;
    }
    if ( i >= room ) { // 別的房間、走廊的火：沿著直線一塊一塊檢查，每面牆都要從洞口穿過來（同一間房間的火在上面：房間裡面不切，硬切的平面會在石頭上留下一條條直線的影子）
      strength *= torchThroughPath( torch.xyz, vTorchWorld );
      if ( strength <= 0.0 ) continue;
    }
    directLight.color = ( isBlue ? torchBlue : torchColor ) * strength;
    directLight.visible = true;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
}
`
