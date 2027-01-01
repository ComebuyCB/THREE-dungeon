/** 玩家的數值（體力 = 畫面上顯示的最大值，消耗的快慢在 firstPersonController.js 的 stamina） */
export const PLAYER = { health: 1000, stamina: 1000, attack: 100, defense: 100, knock: 0.4 } // knock = 打到對方時，對方往後退幾公尺（看攻擊的人，跟對方是誰無關）
export const KNOCK_DECAY = 8 // 擊退：每秒慢下來的快慢（一開始的速度 = 退的距離 × 這個）
export const BLOCK = { big: 50, rest: 0.75 } // 格擋：一下的傷害在 big 以上擋不完全，還是扣幾成；比較小的完全擋下
const SAFE_TIME = 0.5 // 受傷後幾秒內不會再受傷（好幾隻同時攻擊也只算一次）；玩家揮一下的時間（itemManager.js 的 SWING）比這個長一點，連續打隊友每一下都算
export const DOWN = { time: 120, rises: 1, health: 0.3, safe: 5, lives: 3 } // 倒地：幾秒後死亡、每一層可以自己爬起來幾次、爬起來有幾成生命、幾秒內不會受傷；lives = 虛血幾格（倒地時每受傷一次少一格，不管多痛）
/** 站著不動慢慢回血：still = 不動幾秒後開始，rate = 每秒回復多少；蹲著 = crouchRate，等待的時間也快 crouchWait 倍（中途蹲下就從那時開始算快的） */
export const REGEN = { still: 3, crouchWait: 2, rate: 2, crouchRate: 5 }
const REST = { healed: 0.5, down: 0.1 } // 到下一層時：在安全房裡的回復幾成（倒地的也算）；沒跟到的只剩幾成

/**
 * 傷害 = 攻擊力 × 100 ÷（100 + 防禦力），最少 1
 * 防禦 0 = 全額、100 = 一半、300 = 四分之一：防禦再高也不會變成完全打不動，每多一點都有用
 */
export function damageOf(attack, defense) {
  return Math.max(1, Math.round((attack * 100) / (100 + defense)))
}

/**
 * Vitals：玩家的生命：站著（up）→ 生命歸零倒地（down，只能爬行）→ 自己念咒語爬起來，或時間到、3 格虛血用完就死亡（dead）
 */
export class Vitals {
  constructor(options) {
    const def = {
      onHurt: null, // (damage) → 受傷
      onDown: null, // () → 倒地
      onRise: null, // () → 爬起來
      onDie: null, // () → 死亡
      canRise: () => true, // 可不可以自己念咒語爬起來（多人 = 不行，只能等隊友來扶）
      canBeHelped: () => false, // 多人：有沒有站著的隊友可以來扶（沒有的話，自己爬起來的次數用完就直接死亡）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.reset()
  }

  // public

  /** 新的一層：health = 帶過來的生命（沒有 = 全滿）；isUndying = 教學：最少剩 1，不會倒地 */
  reset(health = null, isUndying = false) {
    this.health = Math.min(PLAYER.health, health ?? PLAYER.health)
    this.isUndying = isUndying
    this.state = 'up'
    this.safeTime = 0 // 還有幾秒不會受傷
    this.stillTime = 0 // 站著不動多久了（REGEN.still 秒開始回血；蹲著算得比較快）
    this.regen = 0 // 還沒滿 1 點的回血
    this.downTime = 0 // 倒地：還有幾秒死亡
    this.lives = DOWN.lives // 倒地：虛血剩幾格
    this.risesLeft = DOWN.rises // 還可以自己爬起來幾次
    this.riseHealth = null // 爬起來有多少生命；null = DOWN.health 成
  }

  /** 現在還可以自己爬起來幾次 */
  get rises() {
    return this.canRise() ? this.risesLeft : 0
  }

  get isDown() {
    return this.state === 'down'
  }

  /** 在安全房裡出發，到下一層時有多少生命（倒地、爬進來的從 0 開始加，到下一層就站起來） */
  get nextHealth() {
    return Math.min(PLAYER.health, this.health + PLAYER.health * REST.healed)
  }

  /** 沒到安全房就被帶到下一層：只剩這些生命，而且是倒地的（arriveDown） */
  get leftHealth() {
    return Math.round(PLAYER.health * REST.down)
  }

  /** 一到這一層就是倒地的；被扶起來 = 帶過來的生命 */
  arriveDown() {
    this.riseHealth = this.health
    this.health = 0
    this.state = 'down'
    this.downTime = DOWN.time
  }

  /**
   * 被攻擊；scale = 傷害再乘多少（隊友打到的比較輕）；isCombo = 連續攻擊的第二下（劍聖的連砍）：不受前一下的無敵影響；回傳扣了多少（0 = 沒有受傷）
   * 倒地時（隊友、地形；怪物不理倒地的人）：扣一格虛血，連砍也只算一次
   */
  hurt(attack, scale = 1, isCombo = false) {
    if (this.isDown) return this._hurtDown()
    if (this.state !== 'up' || this.safeTime > (isCombo ? SAFE_TIME : 0)) return 0
    const damage = Math.max(1, Math.round(damageOf(attack, PLAYER.defense) * scale))
    this.health = Math.max(this.isUndying ? 1 : 0, this.health - damage)
    this.stillTime = 0 // 受傷：重新等
    if (!isCombo) this.safeTime = SAFE_TIME // 連砍的第二下不重新計算，不然下一次連砍的第一下會打不到
    this.onHurt?.(damage)
    if (!this.health) this._fall()
    return damage
  }

  heal(amount) {
    if (this.state === 'up') this.health = Math.min(PLAYER.health, this.health + amount)
  }

  /** 測試用（設定面板）：直接改生命；0 = 倒地，倒地時改成大於 0 = 站起來（不算爬起來的次數） */
  setHealth(health) {
    if (this.state === 'dead') return
    this.health = Math.max(this.isUndying ? 1 : 0, health)
    if (this.isDown && this.health) {
      this.state = 'up'
      this.onRise?.()
    } else if (!this.isDown && !this.health) this._fall()
  }

  /** 倒地時爬起來：自己念咒語（用掉一次）、isHelped = 隊友扶起來的（不用掉） */
  rise(isHelped = false) {
    if (!this.isDown || (!isHelped && !this.rises)) return
    if (!isHelped) this.risesLeft--
    this.state = 'up'
    this.health = this.riseHealth ?? PLAYER.health * DOWN.health
    this.riseHealth = null
    this.safeTime = DOWN.safe
    this.onRise?.()
  }

  /** isStill = 站在原地不動、isCrouch = 蹲著（慢慢回血用） */
  update(delta, { isStill = false, isCrouch = false } = {}) {
    this.safeTime = Math.max(0, this.safeTime - delta)
    if (!this.isDown) return this._rest(delta, isStill, isCrouch)
    this.downTime = Math.max(0, this.downTime - delta)
    if (!this.downTime || (!this.rises && !this.canBeHelped())) this._die() // 隊友也都倒下了：不用等
  }

  // internal

  /** 不動一陣子之後慢慢回血 */
  _rest(delta, isStill, isCrouch) {
    if (this.state !== 'up' || !isStill) {
      this.stillTime = this.regen = 0
      return
    }
    const isReady = this.stillTime >= REGEN.still
    this.stillTime += delta * (isCrouch ? REGEN.crouchWait : 1)
    if (!isReady) return
    this.regen += delta * (isCrouch ? REGEN.crouchRate : REGEN.rate)
    const whole = Math.floor(this.regen)
    this.regen -= whole
    if (whole) this.heal(whole)
  }

  /** 生命歸零：還能自己爬起來、隊友能來扶 = 倒地；都不行 = 結束 */
  _fall() {
    if (!this.rises && !this.canBeHelped()) return this._die()
    this.state = 'down'
    this.downTime = DOWN.time
    this.lives = DOWN.lives
    this.onDown?.()
  }

  _hurtDown() {
    if (this.safeTime > 0) return 0
    this.lives--
    this.safeTime = SAFE_TIME
    this.onHurt?.(0)
    if (!this.lives) this._die()
    return 1
  }

  _die() {
    this.state = 'dead'
    this.onDie?.()
  }
}
