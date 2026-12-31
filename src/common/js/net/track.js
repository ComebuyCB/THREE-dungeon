/**
 * Track：別人傳來的一連串數值（位置、方向…），一秒只有幾十筆；晚一點點播放，在兩筆之間平順地補
 * push(時間, 數值[])、sample(時間) → 數值[]；時間都用送出的那一台的時鐘（秒）
 */
export class Track {
  constructor() {
    this.list = []
  }

  push(time, values) {
    this.list.push({ time, values })
  }

  get last() {
    return this.list.at(-1)
  }

  /** 還沒收到 = null；比最後一筆晚 = 停在最後一筆 */
  sample(time) {
    const { list } = this
    while (list.length > 2 && list[1].time <= time) list.shift()
    const [a, b] = list
    if (!a) return null
    if (!b || time <= a.time) return a.values
    const t = Math.min(1, (time - a.time) / Math.max(1e-3, b.time - a.time))
    return a.values.map((v, k) => v + (b.values[k] - v) * t)
  }
}

const WINDOW = 3 // 看最近幾秒
const CATCH_UP = 0.002 // 網路變慢了：每收到一筆，最多往後延幾秒（慢慢調，不會突然頓住）

/** 別人的時鐘比這裡慢多少（秒，包含傳送的時間）：取最近幾秒裡最小的（網路最順的那一次） */
export class Clock {
  constructor(delay) {
    this.delay = delay // 晚多久播放（秒）
    this.offset = null
    this.recent = [] // { now, gap }
  }

  receive(sent, now) {
    this.recent.push({ now, gap: now - sent })
    while (this.recent[0].now < now - WINDOW) this.recent.shift()
    const best = Math.min(...this.recent.map(r => r.gap))
    this.offset = this.offset === null || best < this.offset ? best : Math.min(best, this.offset + CATCH_UP)
  }

  /** 現在該播放到對方的什麼時間 */
  at(now) {
    return now - this.offset - this.delay
  }
}
