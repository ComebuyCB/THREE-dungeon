const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ' // 沒有容易看錯的 0 O 1 I L
const PREFIX = 'r8k2-' // 公用的配對伺服器上，跟別人的代碼分開
const CODE_SIZE = 4 // 房號幾個字
const WAIT = 15 // 幾秒連不上就放棄

const NAME_MAX = 10 // 名字最多幾個字

/**
 * Room：多人連線（PeerJS，瀏覽器直接互連；配對伺服器只用來找到對方，遊戲內容不經過它）
 * - 開房間的人（index 0）是中心：其他人只跟他連線，訊息由他轉給大家
 * - 每個人有兩個數字：index = 連線的編號（0 = 房主）、seat = 選的位置（0 ~ 3）；開始前可以換到空的位置、改名字（name，沒取 = 「玩家 1 ~ 4」）
 * - 訊息 = 一般物件，收到時多了 from（誰送的，index）；t 以 _ 開頭的是連線自己用的
 */
export class Room {
  constructor(options) {
    const def = {
      size: 4, // 最多幾個人
      onPlayers: null, // (list) → 房間裡有誰 [{ index, seat, name }]
      onMessage: null, // (message) → 遊戲的訊息
      onLeave: null, // (index) → 有人離開
      onClose: null, // (reason) → 連線斷了（房主離開）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.peer = null
    this.code = ''
    this.index = -1 // 自己的編號（0 = 房主）；-1 = 沒有連線
    this.name = '' // 自己的名字（離開房間也留著）
    this.players = []
    this.links = new Map() // 編號 → DataConnection（房主 = 每個人、其他人 = 只有房主 0）
    this.isLocked = false // 已經開始玩：不能再加入

    // 5. init
    window.addEventListener('pagehide', () => this.close())
  }

  // public

  get isOn() {
    return this.index >= 0
  }

  get isHost() {
    return this.index === 0
  }

  /** 開房間；回傳房號 */
  async host() {
    this.close()
    let code, peer
    for (let tries = 3; !peer; ) {
      code = Array.from({ length: CODE_SIZE }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('')
      try {
        peer = await this._open(PREFIX + code)
      } catch (err) {
        if (!err.isTaken || --tries <= 0) throw err // 房號剛好有人在用：換一個
      }
    }
    Object.assign(this, { code, index: 0, players: [{ index: 0, seat: 0, name: this.name }] })
    peer.on('connection', link => link.on('open', () => this._accept(link)))
    this.onPlayers?.(this.players)
    return code
  }

  /** 用房號加入 */
  async join(code) {
    this.close()
    const peer = await this._open()
    const link = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' })
    await new Promise((resolve, reject) => {
      let isDone = false
      const fail = text => {
        if (isDone) return // 進房間之後，跟配對伺服器斷線沒有關係
        isDone = true
        clearTimeout(timer)
        if (this.peer === peer) this.close()
        reject(new Error(text))
      }
      const timer = setTimeout(() => fail('連不上這個房間'), WAIT * 1000)
      peer.on('error', err => fail(err.type === 'peer-unavailable' ? '找不到這個房間' : '連不上這個房間'))
      link.on('data', message => {
        if (message.t === '_full') fail(message.text)
        if (message.t !== '_hello') return
        isDone = true
        clearTimeout(timer)
        Object.assign(this, { code, index: message.index })
        this.links.set(0, link)
        resolve()
      })
    })
    link.on('data', message => this._receive(message, message.from ?? 0))
    link.on('close', () => this.peer === peer && this._lost())
    link.send({ t: '_ready', name: this.name }) // 上面都接好了，房主才送名單來
  }

  /** 送給所有人 */
  send(message) {
    this.links.forEach(link => link.open && link.send(message))
  }

  /** index 坐在哪個位置（沒有 = 自己） */
  seatOf(index = this.index) {
    return this.players.find(player => player.index === index)?.seat ?? 0
  }

  /** 換到空的位置（房主決定，兩個人同時搶同一個 = 先到的） */
  sit(seat) {
    if (this.isHost) this._sit(0, seat)
    else this.send({ t: '_seat', seat })
  }

  /** 改自己的名字；連線中就告訴大家 */
  rename(name) {
    this.name = cleanName(name)
    if (this.isHost) this._change(0, { name: this.name })
    else if (this.isOn) this.send({ t: '_name', name: this.name })
  }

  /** 畫面上的名字 */
  nameOf({ seat, name }) {
    return name || `玩家 ${seat + 1}`
  }

  close() {
    const { peer } = this
    Object.assign(this, { peer: null, code: '', index: -1, players: [], links: new Map(), isLocked: false })
    peer?.destroy()
  }

  // internal

  async _open(id) {
    const { Peer } = await import('peerjs')
    const peer = (this.peer = id ? new Peer(id) : new Peer())
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('連不上配對伺服器')), WAIT * 1000)
      peer.on('open', () => {
        clearTimeout(timer)
        resolve()
      })
      peer.on('error', err => {
        console.warn('[Room]', err.type)
        clearTimeout(timer)
        const isTaken = err.type === 'unavailable-id' && this.peer === peer // 等的時候按了返回：不再試
        reject(Object.assign(new Error('連不上配對伺服器'), { isTaken }))
      })
    })
    if (this.peer !== peer) throw new Error('取消了')
    return peer
  }

  /** 房主：有人連進來 */
  _accept(link) {
    const free = key => Array.from({ length: this.size }, (_, k) => k).find(k => !this.players.some(player => player[key] === k))
    const index = free('index')
    if (this.isLocked || index === undefined) {
      link.send({ t: '_full', text: this.isLocked ? '這個房間已經開始了' : '這個房間滿了' })
      setTimeout(() => link.close(), 500)
      return
    }
    this.links.set(index, link)
    this.players = [...this.players, { index, seat: free('seat'), name: '' }]
    link.on('data', message => {
      if (message.t === '_ready' || message.t === '_name') return this._change(index, { name: cleanName(message.name) })
      if (message.t === '_seat') return this._sit(index, message.seat)
      const signed = { ...message, from: index }
      this.links.forEach((other, k) => k !== index && other.open && other.send(signed))
      this._receive(signed, index)
    })
    link.on('close', () => {
      if (this.links.get(index) !== link) return
      this.links.delete(index)
      this.players = this.players.filter(player => player.index !== index)
      this._share()
      this.send({ t: '_leave', index })
      this.onLeave?.(index)
    })
    link.send({ t: '_hello', index })
  }

  _sit(index, seat) {
    if (this.isLocked || !Number.isInteger(seat) || seat < 0 || seat >= this.size || this.players.some(player => player.seat === seat)) return
    this._change(index, { seat })
  }

  _change(index, values) {
    this.players = this.players.map(player => (player.index === index ? { ...player, ...values } : player))
    this._share()
  }

  _share() {
    this.send({ t: '_players', list: this.players })
    this.onPlayers?.(this.players)
  }

  _receive(message, from) {
    if (message.t === '_players') {
      this.players = message.list
      this.onPlayers?.(message.list)
    } else if (message.t === '_leave') this.onLeave?.(message.index)
    else if (!message.t.startsWith('_')) this.onMessage?.({ ...message, from })
  }

  _lost() {
    this.close()
    this.onClose?.('房主離開了')
  }
}

/** 別人傳來的也要檢查：只留文字，太長就截掉 */
export function cleanName(name) {
  return [...String(name ?? '').replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('')
}
