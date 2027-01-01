import { createRandom, mixSeed } from './random.js'
import { DIRS } from './layout.js'

/** 每種特殊雕像各幾處（整張地圖）；kind 見 monuments.js 的 statueParts */
const SHRINES = { swordKnight: 1, ironKnight: 1, fountain: 3, scholar: 2 }
const IRON_FAR = 10 // 鐵甲騎士離拿劍的雕像至少幾格（左右差 + 上下差）
const GRAVES = 2 // 有生命土壤的墓地
const REST = 2 // 一定要有破木桶、骷髏的圖塊各幾塊（藥水放在那裡）
/** 特殊房（各一間，整間房間都是同一個主題；layout.js 照大小放好，tileBuilder.js 的 _buildProps 擺） */
export const THEMES = ['library', 'statues', 'graveyard', 'rubble', 'wood', 'treasure']
const STATUES_PER_CELL = 3 // 雕像房：每塊幾座雕像（10 m 圖塊；圖塊大小不同照邊長換算）
const TRAP_AREA = 4 // 陷阱：房間每幾塊一個（無條件捨去：2 × 2 = 1、2 × 4 = 2、3 × 3 = 2）
const FIRE_ROOMS = 0.6 // 普通房幾成有火堆（一間一個，點燃 : 熄滅 = 1 : 1）
const CORNER_FIRES = 0.35 // 轉角的走廊（兩個門在相鄰的兩邊）幾成有篝火（放在轉角）

/**
 * 任務的東西放在哪些圖塊（種子決定，換畫質也一樣），寫進 cell：
 *   isExit：出口（樓梯的入口；安全房不算）；shrine：特殊雕像是哪一種；hasLife：墓地的土有生命氣息；needsBarrel / needsSkeleton：一定要有破木桶、骷髏；theme：特殊房（THEMES，整間房間）
 *   hasTrap：陷阱石塊；statues：雕像房這一塊放幾座雕像
 *   fire：火堆 { isLit, kind: 'campfire' | 'brazier', corner? }（corner = 走廊轉角的方向 [x, z]）或 null（沒有任務的小地圖 = undefined，照舊隨機）
 * 房間（layout.js 的 room）：起點、樓梯、中央大廳不放特殊雕像、不當特殊房；出口房（樓梯前面那 1 ~ 2 排）當普通房
 *   書本雕像 ×2 在圖書館、拿劍的在雕像房、鐵甲騎士在石堆房（離拿劍的至少 IRON_FAR 格）、祈禱雕像 ×3（至少一座在走廊）
 *   每塊最多一座特殊雕像，放在沒有洞口的牆前面（走廊：牆的正中間）
 */
export function planQuests({ seed, exit, cells, rooms, isTutorial, tileSize = 10 }) {
  cells.forEach(cell => Object.assign(cell, { isExit: cell === exit && !cell.isCamp, isLibrary: false, shrine: null, shrine2: null, hasLife: false, needsBarrel: false, needsSkeleton: false, hasTrap: false, statues: 0, theme: null, fire: undefined }))
  if (!exit) return
  if (isTutorial) return planTutorial(cells)
  const rng = createRandom(mixSeed(seed, 4111))
  // 有真的牆（不是隔牆：隔牆比較薄，不放特殊雕像）
  const at = (i, j) => cells.find(c => c.i === i && c.j === j)
  const hasWall = cell => DIRS.some(d => !(cell.mask & d.bit) && at(cell.i + d.di, cell.j + d.dj)?.room !== cell.room)
  const far = (a, b) => Math.abs(a.i - b.i) + Math.abs(a.j - b.j)
  const isPlain = room => ['room', 'exit'].includes(room.kind) // 普通房（出口房也算）

  // 1. 特殊房：layout.js 已經照大小放好（room.theme）
  const themed = new Map(rooms.filter(room => room.theme).map(room => [room, room.theme]))
  const walled = room => room.cells.filter(hasWall)
  themed.forEach((theme, room) => room.cells.forEach(cell => (cell.theme = theme)))
  const roomOfTheme = theme => [...themed].find(([, t]) => t === theme)?.[0]

  // 2. 特殊雕像
  const library = roomOfTheme('library')
  if (library) {
    const walls = rng.shuffle(walled(library))
    walls[0].shrine = 'scholar'
    walls[1].shrine = 'scholar'
    library.cells.forEach(cell => (cell.isLibrary = true))
  }
  const open = rng.shuffle(cells.filter(cell => !cell.isVoid && !cell.theme && cell.room && (isPlain(cell.room) || cell.room.kind === 'corridor')))
  const walls = open.filter(hasWall)
  const take = test => {
    const cell = walls.find(c => !c.shrine && test(c))
    if (cell) walls.splice(walls.indexOf(cell), 1)
    return cell
  }
  const statues = roomOfTheme('statues')
  const sword = (statues && rng.pick(walled(statues))) ?? take(() => true)
  sword.shrine = 'swordKnight'
  const rubble = roomOfTheme('rubble')
  const ironAt = rubble ? rng.shuffle(walled(rubble)).sort((a, b) => (far(b, sword) >= IRON_FAR) - (far(a, sword) >= IRON_FAR))[0] : null
  const iron = ironAt ?? take(c => far(c, sword) >= IRON_FAR) ?? take(() => true)
  if (iron) iron.shrine = 'ironKnight'
  // 祈禱雕像：第一座在走廊，其他的盡量在不同間
  for (let k = 0; k < SHRINES.fountain; k++) {
    const cell = (k === 0 && take(c => c.room.kind === 'corridor')) || take(c => !c.room.cells.some(o => o.shrine)) || take(() => true)
    if (cell) cell.shrine = 'fountain'
  }
  if (!library) for (let k = 0; k < SHRINES.scholar; k++) {
    const cell = take(c => c.room.kind !== 'corridor')
    if (cell) cell.shrine = 'scholar'
  }
  // 雕像房：每塊 STATUES_PER_CELL 座（照圖塊邊長換算），含拿劍的那一座
  if (statues) {
    const total = Math.round(statues.cells.length * STATUES_PER_CELL * (tileSize / 10))
    statues.cells.forEach((cell, k) => (cell.statues = Math.floor(total / statues.cells.length) + (k < total % statues.cells.length ? 1 : 0)))
  }

  // 3. 墓地（有生命的土）：墓碑房一處，其他的放普通房（沒有特殊雕像的圖塊，比較放得下；走廊不放墓碑）
  const graveyard = roomOfTheme('graveyard')
  const soil = open.filter(cell => !cell.shrine && isPlain(cell.room))
  const lives = [...(graveyard ? [rng.pick(graveyard.cells)] : []), ...soil].slice(0, GRAVES)
  lives.forEach(cell => (cell.hasLife = true))
  const rest = rng.shuffle(open.filter(cell => !cell.hasLife))
  rest.slice(0, REST).forEach(cell => (cell.needsBarrel = true))
  rng.shuffle(rest).slice(0, REST).forEach(cell => (cell.needsSkeleton = true))

  // 4. 陷阱：房間每 TRAP_AREA 塊一個（起點、中央大廳、樓梯、走廊沒有）
  rooms.filter(room => isPlain(room)).forEach(room => {
    rng.shuffle([...room.cells]).slice(0, Math.floor(room.cells.length / TRAP_AREA)).forEach(cell => (cell.hasTrap = true))
  })

  // 5. 火堆（篝火、火盆）：起點一定有一個點燃的；木頭房、寶藏房一定有點燃的火盆；普通房一間一個（幾成有）；轉角的走廊放在轉角
  //    中央大廳、其他特殊房沒有；點燃 : 熄滅 = 1 : 1（熄滅的是篝火，火盆一定燒著）
  const fires = createRandom(mixSeed(seed, 7001))
  const lit = () => ({ isLit: true, kind: fires.chance(0.5) ? 'campfire' : 'brazier' })
  cells.forEach(cell => (cell.fire = null))
  cells.find(cell => cell.isStart).fire = lit()
  ;['wood', 'treasure'].forEach(theme => {
    const room = roomOfTheme(theme)
    if (room) fires.pick(room.cells).fire = { isLit: true, kind: 'brazier' }
  })
  let k = 0
  fires.shuffle(rooms.filter(room => isPlain(room) && !themed.has(room))).forEach(room => {
    if (fires.chance(FIRE_ROOMS)) fires.pick(room.cells).fire = k++ % 2 ? { isLit: false, kind: 'campfire' } : lit()
  })
  cells.filter(cell => cell.room?.kind === 'corridor' && !cell.shrine).forEach(cell => {
    const open = DIRS.filter(d => cell.mask & d.bit)
    if (open.length !== 2 || open[0].x === -open[1].x || !fires.chance(CORNER_FIRES)) return
    const walls = DIRS.filter(d => !(cell.mask & d.bit)) // 轉角 = 兩面牆接起來的那個角
    cell.fire = { ...(k++ % 2 ? { isLit: false, kind: 'campfire' } : { isLit: true, kind: 'campfire' }), corner: [walls[0].x + walls[1].x, walls[0].z + walls[1].z] }
  })
}

/**
 * 教學的固定地圖（layout.js 的 generateTutorialLayout）：每種東西都有、位置固定
 *   起點房（3 × 2）：出發點 (1, 0)；(0, 0) 祈禱雕像（水池有水）；(1, 1) 點燃的篝火；(0, 1) 拿劍的雕像；(2, 0) 有生命土壤的墓地；通往走廊的門 (2, 1) 東邊兩側的火把一定點亮
 *   走廊轉角 (4, 1)：鐵甲騎士（牆的正中間）
 *   出口房（3 × 2）：(1, 2) 書本雕像；(3, 3) 有生命土壤的墓地；(3, 2) 陷阱；北牆正中間 (2, 3) 接著樓梯
 *   牆上的火把（其他的）：每塊一半點亮、一半熄滅（torchPattern = 'half'）
 */
function planTutorial(cells) {
  const at = (i, j) => cells.find(cell => cell.i === i && cell.j === j)
  at(0, 0).shrine = 'fountain'
  at(1, 1).fire = { isLit: true, kind: 'campfire' }
  at(0, 1).shrine = 'swordKnight'
  at(2, 0).hasLife = true
  at(2, 1).litDoor = 'E' // 通往走廊的門：兩側的火把點亮
  at(4, 1).shrine = 'ironKnight'
  at(1, 2).shrine = 'scholar'
  at(3, 3).hasLife = true
  at(3, 2).hasTrap = true // 陷阱：出口房一塊
  cells.filter(cell => !cell.isExit && !cell.isVoid).forEach(cell => {
    cell.fire ??= null
    cell.torchPattern = 'half'
  })
}
