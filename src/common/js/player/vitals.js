/** 玩家的數值（體力 = 畫面上顯示的最大值，消耗的快慢在 firstPersonController.js 的 stamina） */
export const PLAYER = { health: 1000, stamina: 1000, attack: 100, defense: 100, knock: 0.4 } // knock = 打到對方時，對方往後退幾公尺（看攻擊的人，跟對方是誰無關）
export const KNOCK_DECAY = 8 // 擊退：每秒慢下來的快慢（一開始的速度 = 退的距離 × 這個）
const SAFE_TIME = 0.5 // 受傷後幾秒內不會再受傷（好幾隻同時攻擊也只算一次）；玩家揮一下的時間（itemManager.js 的 SWING）比這個長一點，連續打隊友每一下都算
export const DOWN = { time: 120, rises: 1, health: 0.3, safe: 5, lives: 3 } // 倒地：幾秒後死亡、每一層可以自己爬起來幾次、爬起來有幾成生命、幾秒內不會受傷；lives = 虛血幾格（倒地時每受傷一次少一格，不管多痛）
const REST = { healed: 0.5, down: 0.1 } // 到下一層時：站著的回復幾成；倒著爬過去的只有幾成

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
    this.downTime = 0 // 倒地：還有幾秒死亡
    this.lives = DOWN.lives // 倒地：虛血剩幾格
    this.rises = DOWN.rises // 還可以自己爬起來幾次
  }

  get isDown() {
    return this.state === 'down'
  }

  /** 走到下一層時有多少生命 */
  get nextHealth() {
    if (this.state !== 'up') return Math.round(PLAYER.health * REST.down)
    return Math.min(PLAYER.health, this.health + PLAYER.health * REST.healed)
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
    if (!isHelped) this.rises--
    this.state = 'up'
    this.health = PLAYER.health * DOWN.health
    this.safeTime = DOWN.safe
    this.onRise?.()
  }

  update(delta) {
    this.safeTime = Math.max(0, this.safeTime - delta)
    if (!this.isDown) return
    this.downTime = Math.max(0, this.downTime - delta)
    if (!this.downTime) this._die()
  }

  // internal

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
