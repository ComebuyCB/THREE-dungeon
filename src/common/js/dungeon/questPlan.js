import { createRandom, mixSeed } from './random.js'
import { countOpenings, DIRS } from './layout.js'

/** 每種特殊雕像各幾處（整張地圖）；kind 見 monuments.js 的 statueParts */
const SHRINES = { swordKnight: 1, ironKnight: 1, fountain: 2, scholar: 2 }
const GRAVES = 2 // 有生命土壤的墓地
const REST = 2 // 一定要有破木桶、骷髏的圖塊各幾塊（藥水放在那裡）
/** 主題房間（各一塊，讓房間有記憶點）：墓碑群、木製品、石堆、寶藏、雕像群（tileBuilder.js 的 _buildProps） */
export const THEMES = ['graveyard', 'wood', 'rubble', 'treasure', 'statues', 'library']
const FIRE_ROOMS = 10 // 普通房最多幾塊有火堆（每塊最多 1 個，點燃 : 熄滅 = 1 : 1）
const OPEN_WALLS = 2 // 整面牆都沒有的門（兩間房間連在一起）最多幾處

/**
 * 任務的東西放在哪些圖塊（種子決定，換畫質也一樣），寫進 cell：
 *   isExit：出口；shrine：特殊雕像是哪一種；hasLife：墓地的土有生命氣息；needsBarrel / needsSkeleton：一定要有破木桶、骷髏；theme：特殊房（THEMES）
 *   fire：火堆 { isLit, kind: 'campfire' | 'brazier' } 或 null（沒有任務的小地圖 = undefined，照舊隨機）；gone：整面牆都沒有的那幾邊（方向的 key）
 * 出發的圖塊、中央大廳都不放；每塊最多一座特殊雕像，放在沒有洞口的牆前面。太小的地圖（教學）沒有任務
 */
export function planQuests({ seed, exit, cells, isTutorial }) {
  cells.forEach(cell => Object.assign(cell, { isExit: cell === exit, isLibrary: false, shrine: null, shrine2: null, hasLife: false, needsBarrel: false, needsSkeleton: false, theme: null, fire: undefined, gone: new Set() }))
  if (!exit) return
  if (isTutorial) return planTutorial(cells)
  const rng = createRandom(mixSeed(seed, 4111))
  const free = cells.filter(cell => cell !== exit && !cell.isCenter && !cell.isStart && !cell.isVoid) // 空地（layout.js）不算
  const walls = rng.shuffle(free.filter(cell => countOpenings(cell.mask) < 4))
  const far = (a, b) => Math.abs(a.i - b.i) + Math.abs(a.j - b.j)

  // 鐵劍與要放劍的雕像離遠一點，其他的隨機；拿劍的雕像一定在雕像房（出口接著的那一塊不能是特殊房）
  const exitDir = DIRS.find(d => exit.mask & d.bit)
  const byExit = cells.find(cell => cell.i === exit.i + exitDir.di && cell.j === exit.j + exitDir.dj)
  // 圖書館：書本雕像（2 座）一定在這裡，所以要有兩面沒有洞口的牆（最多 2 個開口）；不是接著出口的那一塊
  const library = walls.find(cell => cell !== byExit && countOpenings(cell.mask) <= 2)
  if (library) {
    walls.splice(walls.indexOf(library), 1)
    Object.assign(library, { shrine: 'scholar', shrine2: 'scholar', theme: 'library', isLibrary: true })
  }
  const sword = walls.find(cell => cell !== byExit) ?? walls[0]
  walls.splice(walls.indexOf(sword), 1)
  const iron = walls.find(cell => far(cell, sword) >= 3) ?? walls[0]
  walls.splice(walls.indexOf(iron), 1)
  sword.shrine = 'swordKnight'
  iron.shrine = 'ironKnight'
  ;(library ? ['fountain'] : ['fountain', 'scholar']).forEach(kind => walls.splice(0, SHRINES[kind]).forEach(cell => (cell.shrine = kind)))

  // 墓地先挑沒有特殊雕像的圖塊，比較放得下
  const open = rng.shuffle(free.filter(cell => !cell.shrine))
  open.slice(0, GRAVES).forEach(cell => (cell.hasLife = true))
  const rest = rng.shuffle([...open.slice(GRAVES), ...walls.filter(cell => !open.includes(cell))])
  rest.slice(0, REST).forEach(cell => (cell.needsBarrel = true))
  rng.shuffle(rest).slice(0, REST).forEach(cell => (cell.needsSkeleton = true))

  // 主題房間：沒有特殊雕像、墓地的圖塊，先挑沒有標記藥水的（另外用一支 rng，不影響上面的結果）
  const pick = createRandom(mixSeed(seed, 6007))
  // 墓碑房：一定是其中一塊有生命土壤的墓地（整間都是土，比較好找）
  // 出口房接著的那一塊不能是特殊房（看起來很怪）
  const graveyard = open.slice(0, GRAVES).find(cell => cell !== byExit && !cell.needsBarrel && !cell.needsSkeleton) ?? open.slice(0, GRAVES).find(cell => cell !== byExit)
  if (graveyard) graveyard.theme = 'graveyard'
  const plain = pick.shuffle(free.filter(cell => !cell.shrine && !cell.hasLife && cell !== byExit))
  plain.sort((a, b) => Number(a.needsBarrel || a.needsSkeleton) - Number(b.needsBarrel || b.needsSkeleton))
  sword.theme = 'statues' // 雕像房 = 拿劍的雕像那一塊
  THEMES.filter(theme => theme !== 'graveyard' && theme !== 'statues' && theme !== 'library').forEach((theme, k) => plain[k] && (plain[k].theme = theme))

  // 火堆（篝火、火盆）：起點一定有一個點燃的；木頭房、寶藏房一定有點燃的火盆；中央水池、出口、其他特殊房沒有
  // 普通房（不含起點）最多 FIRE_ROOMS 塊各一個，點燃 : 熄滅 = 1 : 1（熄滅的是篝火，火盆一定燒著）
  const fires = createRandom(mixSeed(seed, 7001))
  const lit = () => ({ isLit: true, kind: fires.chance(0.5) ? 'campfire' : 'brazier' })
  cells.forEach(cell => (cell.fire = null))
  cells.find(cell => cell.isStart).fire = lit()
  cells.filter(cell => cell.theme === 'wood' || cell.theme === 'treasure').forEach(cell => (cell.fire = { isLit: true, kind: 'brazier' }))
  const ordinary = fires.shuffle(free.filter(cell => !cell.theme))
  ordinary.slice(0, Math.min(FIRE_ROOMS, Math.round(ordinary.length * 0.6))).forEach((cell, k) => (cell.fire = k % 2 ? { isLit: false, kind: 'campfire' } : lit()))

  // 沒有牆的門：兩塊相鄰的普通房（含起點，不含特殊房、中央水池、出口）之間，整面牆拿掉
  const isPlain = cell => cell && !cell.theme && !cell.isExit && !cell.isCenter
  const at = (i, j) => cells.find(cell => cell.i === i && cell.j === j)
  const pairs = cells.flatMap(cell => DIRS.filter(d => d.bit <= 2 && cell.mask & d.bit).map(d => [cell, at(cell.i + d.di, cell.j + d.dj), d])).filter(([a, b]) => isPlain(a) && isPlain(b))
  const back = d => DIRS.find(o => o.x === -d.x && o.z === -d.z)
  fires.shuffle(pairs).slice(0, fires.int(1, OPEN_WALLS)).forEach(([a, b, d]) => {
    a.gone.add(d.key)
    b.gone.add(back(d).key)
  })
}

/**
 * 教學的固定地圖（layout.js 的 generateTutorialLayout）：每種東西都有、位置固定（shrines = 一塊放兩座雕像時的第二座）
 *   起點：聖水池雕像（祈禱雕像，水池有水）、點燃的篝火；前方的門兩側的火把一定點亮
 *   北邊：拿劍的雕像 + 書本雕像 + 有生命土壤的墓地；對角（接出口）：鐵甲騎士 + 有生命土壤的墓地
 *   牆上的火把（其他的）：每塊一半點亮、一半熄滅（torchPattern = 'half'）
 */
function planTutorial(cells) {
  const at = (i, j) => cells.find(cell => cell.i === i && cell.j === j)
  const start = at(0, 0)
  start.shrine = 'fountain'
  start.fire = { isLit: true, kind: 'campfire' }
  start.litDoor = 'N' // 前方的門：兩側的火把點亮
  Object.assign(at(0, 1), { shrine: 'swordKnight', shrine2: 'scholar', hasLife: true })
  Object.assign(at(1, 1), { shrine: 'ironKnight', hasLife: true })
  cells.filter(cell => !cell.isExit).forEach(cell => {
    cell.fire ??= null
    cell.torchPattern = 'half'
  })
}
