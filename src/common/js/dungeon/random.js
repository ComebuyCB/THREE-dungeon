/**
 * 種子亂數（mulberry32）：同一個種子一定得到同一串數字（同一個種子 = 同一個地下城）
 * @param {number} seed 整數
 */
export function createRandom(seed) {
  let s = seed >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    /** a ~ b 的小數 */
    range: (a, b) => a + (b - a) * next(),
    /** a ~ b 的整數（含 b） */
    int: (a, b) => Math.floor(a + (b - a + 1) * next()),
    /** 機率 p 為 true */
    chance: p => next() < p,
    /** 隨機挑一個 */
    pick: list => list[Math.floor(next() * list.length)],
    /** 正負號 */
    sign: () => (next() < 0.5 ? -1 : 1),
    /** 分出另一個獨立的亂數：那邊用掉多少個數，都不影響這邊（畫質不同，擺設位置還是一樣） */
    fork: () => createRandom(Math.floor(next() * 4294967296)),
    /** 用指定的種子開一個新的亂數 */
    from: seed => createRandom(Math.floor(seed)),
    /** 打亂陣列（直接改原本的陣列） */
    shuffle(list) {
      for (let i = list.length - 1; i > 0; i--) {
        const k = Math.floor(next() * (i + 1))
        ;[list[i], list[k]] = [list[k], list[i]]
      }
      return list
    },
  }
}

/** 兩個整數混成一個種子（例如地下城種子 + 圖塊編號） */
export function mixSeed(a, b) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}
