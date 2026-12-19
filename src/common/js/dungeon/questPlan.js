import { createRandom, mixSeed } from './random.js'
import { countOpenings } from './layout.js'

/** 每種特殊雕像各幾處（整張地圖）；kind 見 monuments.js 的 statueParts */
const SHRINES = { swordKnight: 1, ironKnight: 1, fountain: 2, scholar: 2 }
const GRAVES = 2 // 有生命土壤的墓地
const REST = 2 // 一定要有破木桶、骷髏的圖塊各幾塊（藥水放在那裡）
/** 主題房間（各一塊，讓房間有記憶點）：墓碑群、木製品、石堆、寶藏、雕像群（tileBuilder.js 的 _buildProps） */
export const THEMES = ['graveyard', 'wood', 'rubble', 'treasure', 'statues']

/**
 * 任務的東西放在哪些圖塊（種子決定，換畫質也一樣），寫進 cell：
 *   isExit：出口；shrine：特殊雕像是哪一種；hasLife：墓地的土有生命氣息；needsBarrel / needsSkeleton：一定要有破木桶、骷髏；theme：主題房間（THEMES）
 * 出發的圖塊、中央大廳都不放；每塊最多一座特殊雕像，放在沒有洞口的牆前面。太小的地圖（教學）沒有任務
 */
export function planQuests({ seed, exit, cells }) {
  cells.forEach(cell => Object.assign(cell, { isExit: cell === exit, shrine: null, hasLife: false, needsBarrel: false, needsSkeleton: false, theme: null }))
  if (!exit) return
  const rng = createRandom(mixSeed(seed, 4111))
  const free = cells.filter(cell => cell !== exit && !cell.isCenter && !cell.isStart)
  const walls = rng.shuffle(free.filter(cell => countOpenings(cell.mask) < 4))
  const far = (a, b) => Math.abs(a.i - b.i) + Math.abs(a.j - b.j)

  // 鐵劍與要放劍的雕像離遠一點，其他的隨機
  const sword = walls.shift()
  const iron = walls.find(cell => far(cell, sword) >= 3) ?? walls[0]
  walls.splice(walls.indexOf(iron), 1)
  sword.shrine = 'swordKnight'
  iron.shrine = 'ironKnight'
  ;['fountain', 'scholar'].forEach(kind => walls.splice(0, SHRINES[kind]).forEach(cell => (cell.shrine = kind)))

  // 墓地先挑沒有特殊雕像的圖塊，比較放得下
  const open = rng.shuffle(free.filter(cell => !cell.shrine))
  open.slice(0, GRAVES).forEach(cell => (cell.hasLife = true))
  const rest = rng.shuffle([...open.slice(GRAVES), ...walls.filter(cell => !open.includes(cell))])
  rest.slice(0, REST).forEach(cell => (cell.needsBarrel = true))
  rng.shuffle(rest).slice(0, REST).forEach(cell => (cell.needsSkeleton = true))

  // 主題房間：沒有特殊雕像、墓地的圖塊，先挑沒有標記藥水的（另外用一支 rng，不影響上面的結果）
  const pick = createRandom(mixSeed(seed, 6007))
  const plain = pick.shuffle(free.filter(cell => !cell.shrine && !cell.hasLife))
  plain.sort((a, b) => Number(a.needsBarrel || a.needsSkeleton) - Number(b.needsBarrel || b.needsSkeleton))
  THEMES.forEach((theme, k) => plain[k] && (plain[k].theme = theme))
}
