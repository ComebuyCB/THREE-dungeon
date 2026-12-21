import * as THREE from 'three'
import { DIRS, DOOR_HEIGHT, PARTITION_WALL } from './layout.js'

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
 */
export class TorchLighting {
  constructor() {
    this.rows = [] // 每個圖塊：{ lights（自己的火把）, neighbors（相通的鄰居是哪幾塊）, holes }
    this.moving = [] // 會動的火把（拿在手上、掉在地上的）
    this.see = null // (x, z, fogDensity) → 從那裡看得到的圖塊 Set（dungeonBuilder.visibleCells）
    this.uniforms = {
      torchMap: { value: createMap(1, 1) }, // 每列：第 0 格 = (總數, 自己的數量)，第 1 格 = 四面牆洞口中心的位置，接著 8 格破洞，之後每格 = (x, y, z, 強度；強度負的 = 營火、火盆，y 加了 100 = 會動的火把)
      torchGrid: { value: new THREE.Vector2(1, 16) }, // 一邊幾塊、圖塊大小（公尺）
      torchInset: { value: 0.925 }, // 牆擋光的平面離圖塊邊緣多遠（牆厚 1.125 - 石縫深度，石縫裡才照得到光）
      torchThin: { value: 0.925 - 1.125 * (1 - PARTITION_WALL) }, // 隔牆（一面 1.125 × PARTITION_WALL）擋光的平面離圖塊邊緣多遠
      torchColor: { value: new THREE.Color() },
      torchBlue: { value: new THREE.Color(0.17, 0.4, 0.82) }, // 出口的藍火（銅鹽燒出來的天藍色）
      torchTime: { value: 0 }, // 秒，閃動用
      torchRange: { value: new THREE.Vector2(16, 1.4) }, // 照多遠（公尺）、衰減
    }
  }

  /** 材質接上火把的燈光（要在第一次畫之前呼叫；會接在材質原本的 onBeforeCompile 後面） */
  applyTo(material) {
    const before = material.onBeforeCompile
    const key = material.customProgramCacheKey.call(material)
    material.customProgramCacheKey = () => `${key}-torch`
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer)
      Object.assign(shader.uniforms, this.uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTorchWorld;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTorchWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${PARS}`)
        .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>\n${LIGHTS}`)
    }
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
    }))
    this.uniforms.torchGrid.value.set(size, tileSize)
    this.layout = layout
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
    const range = this.uniforms.torchRange.value.x
    if (!this.isDirty && intensity === this.intensity && range === this.range && !moving.length && !this.moving.length) return
    this.isDirty = false
    this.intensity = intensity
    this.range = range
    this.moving = moving
    const own = this.rows.map(row => row.lights)
    const far = this.rows.map(() => []) // 別的圖塊照過來的火
    this.rows.forEach((row, k) => row.lights.forEach(light => this._reachOf(light, k).forEach(n => far[n].push(light))))
    moving.forEach(torch => {
      if (!torch.cell) return
      const k = torch.cell.n - 1
      torch.lightEntry ??= { torch }
      const light = Object.assign(torch.lightEntry, { x: torch.light.x, y: torch.light.y + 100, z: torch.light.z })
      own[k] = [...own[k], light]
      this._reachOf(light, k).forEach(n => far[n].push(light))
    })
    const lists = this.rows.map((row, k) => {
      const room = [own[k], ...row.room.map(n => own[n])].flat()
      return { own: own[k].length, room: room.length, lights: [...room, ...far[k]], holes: row.holes }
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
      data.set(holes, o + 4)
      o += (FIRST_LIGHT - 1) * 4
      lights.forEach(({ torch, x, y, z }) => {
        o += 4
        data[o] = x
        data[o + 1] = y
        data[o + 2] = z
        data[o + 3] = intensity * torch.power * (torch.level ?? 1) * 0.85 * (torch.size > 1 ? -1 : 1) * (torch.isMoving ? 0.6 + 0.4 * torch.flicker : 1) + (torch.isBlue ? 1000 : 0) // 負的 = 營火、火盆（閃動比較大）；加 1000 = 藍火
      })
    })
    map.needsUpdate = true
  }

  // internal

  /** 這支火（在第 k 塊）還照得到哪幾塊（不含自己、同一間房間的）；位置、範圍沒變就用上次算的 */
  _reachOf(light, k) {
    const range = this.range
    const at = light.reachAt
    if (at && at.k === k && at.range === range && Math.abs(at.x - light.x) < 0.05 && Math.abs(at.z - light.z) < 0.05) return light.reach
    const row = this.rows[k]
    const out = new Set(row.neighbors) // 隔壁有洞口相通的：一定算（貼著洞口旁邊的火，從火的位置看不太到洞口）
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
 * 某一點有多亮（火光）：跟 shader 一樣，所在圖塊與相通鄰居的火，強度 × 距離衰減（three.js 的 getDistanceAttenuation）
 * isBlocked(from, to) = 中間被牆、石頭擋住（用物理的射線；不算洞口的形狀、閃動、影子）
 * @returns {{ total: number, count: number, nearest: number }} total = 加起來的亮度、count = 照得到的火有幾支、nearest = 最近那支的距離
 */
export function lightLevelAt(lighting, point, isBlocked = null) {
  const map = lighting.uniforms.torchMap.value
  const { data, width } = map.image
  const [size, tileSize] = [lighting.uniforms.torchGrid.value.x, lighting.uniforms.torchGrid.value.y]
  const [range, decay] = [lighting.uniforms.torchRange.value.x, lighting.uniforms.torchRange.value.y]
  const i = Math.round(-point.x / tileSize)
  const j = Math.round(point.z / tileSize)
  const result = { total: 0, count: 0, nearest: Infinity }
  if (i < 0 || j < 0 || i >= size || j >= size || !data) return result
  const row = (j * size + i) * width * 4
  const total = data[row]
  const light = new THREE.Vector3()
  for (let k = 0; k < total; k++) {
    const o = row + (FIRST_LIGHT + k) * 4
    let [x, y, z, w] = [data[o], data[o + 1], data[o + 2], data[o + 3]]
    if (y > 50) y -= 100 // 會動的火
    if (w > 500) w -= 1000 // 藍火
    const dist = light.set(x, y, z).distanceTo(point)
    if (dist >= range) continue
    const falloff = (1 / Math.max(dist ** decay, 0.01)) * Math.max(0, 1 - (dist / range) ** 4) ** 2
    const strength = Math.abs(w) * falloff
    if (strength <= 0 || isBlocked?.(point, light)) continue
    result.total += strength
    result.count++
    result.nearest = Math.min(result.nearest, dist)
  }
  return result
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
float torchThroughDoors( int row, int wall, float lAlong, float pAlong, float lSide, float pSide, float lY, float pY, vec2 insets ) {
  float torchHalf = torchGrid.y * 0.5;
  vec4 walls = vec4( -torchHalf - insets.x, -torchHalf + insets.x, torchHalf - insets.y, torchHalf + insets.y ); // 鄰居的牆面、自己的牆面

  float span = pAlong - lAlong;
  if ( abs( span ) < 1e-4 ) return 1.0;
  vec4 t = ( walls - lAlong ) / span;
  vec4 isCrossed = step( vec4( 0.0 ), t ) * step( t, vec4( 1.0 ) );
  vec4 side = lSide + ( pSide - lSide ) * t;
  // 牆只有這一塊的長度（加上轉角的牆厚）：穿過的地方在圖塊外面（牆面往外延伸的平面）不算
  //（不然火在隔壁、剛好落在這面牆的厚度範圍裡時，光會被一面不存在的牆整片擋掉，動一點又突然全亮）
  isCrossed *= step( abs( side ), vec4( torchHalf + torchInset ) );
  vec4 y = lY + ( pY - lY ) * t;
  vec4 doors = texelFetch( torchMap, ivec2( 1, row ), 0 );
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
`

const LIGHTS = `
{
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
    if ( i >= room ) { // 同一間房間的火（含自己這一塊）：牆、隔牆都不切（硬切的平面會在石頭上留下一條條直線的影子；背對火的那一面靠光照的方向自然變暗）；別的房間、走廊：要從洞口穿過來
      vec3 l = torch.xyz - center;
      strength *= torchThroughDoors( row, 0, l.x, p.x, l.z, p.z, l.y, p.y, insets.xy ) * torchThroughDoors( row, 2, l.z, p.z, l.x, p.x, l.y, p.y, insets.zw );
      if ( strength <= 0.0 ) continue;
    }
    directLight.color = ( isBlue ? torchBlue : torchColor ) * strength;
    directLight.visible = true;
    RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
}
`
