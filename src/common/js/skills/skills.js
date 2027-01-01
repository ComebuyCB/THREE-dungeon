/**
 * 技能：每一種有一本自己的華麗書本（quests/knowledge.js 同一個編號），放到書台桌中間、兩側放對的兩瓶（不分左右）就能學
 * 快捷列左邊由下往上照這個順序排
 *   bottle = 配方固定的那一瓶；另一瓶每座地下城不一樣（questManager.js 的 recipes），要讀那一本書才知道
 *   key = 按哪個鍵用（沒有 = 學會就一直有效）；cooldown = 用過之後幾秒才能再用
 */
export const SKILLS = {
  light: { name: '點亮', key: 'X', cooldown: 10, bottle: 'holyWater' },
  rewind: { name: '時間回溯', key: 'Z', cooldown: 10, bottle: 'holyWater' },
  tireless: { name: '無限精力', bottle: 'lifeSoil' },
  sense: { name: '感知', bottle: 'redPotion' },
  swordsman: { name: '劍聖', bottle: 'lifeSoil' }, // 拿著劍時的動作、傷害：items/itemManager.js 的 BLADE
}

/** 放著的兩瓶（種類的清單）是不是這個配方 */
export function isRecipe(recipe, types) {
  return [...types].sort().join() === [...recipe].sort().join()
}
