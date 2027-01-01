import * as THREE from 'three'
import { getCaveReverb } from '../audio/caveReverb.js'

const SYNTH = ['done', 'pop', 'gulp', 'swing', 'knock', 'put', 'mark', 'block', 'squish', 'chime', 'escape', 'rewind', 'backstab', 'page'] // 只有合成的聲音：方法的名字 = 音量表（soundLevels.js）的名字
const CREATURES = ['person', 'slime'] // 生物：劍刃砍到有砍到肉的聲音
/** 兩個聲音的比例 [打人的, 被打到的]：一主一從，一樣大聲會搶在一起、聽起來像兩件事 */
const MIX = {
  hit: [0.5, 1], // 一般：被打到的是主角
  edge: [0.75, 0.8], // 鐵劍砍物體
  bottle: [0.9, 0.85], // 瓶子：清脆的玻璃聲要聽得清楚
  bottleFull: [0.9, 0.85],
  cut: [1, 0.5], // 鐵劍砍到生物：砍肉聲是主角
  drop: [1, 0.5], // 掉到地上：自己是主角
}
const MUFFLE = { soil: 0.5, person: 0.7, slime: 0.7 } // 硬的東西打在軟的上面：自己的聲音剩多少，而且悶一點
const SOFT = ['fist', 'slime', 'slimeCore', 'edge'] // 不受上面影響的：本來就是軟的；劍刃砍到生物有自己的聲音

/**
 * ItemSounds：遊戲物件的聲音，大多用 Web Audio 即時合成：喝藥水、裝瓶、點火、揮劍、完成任務
 * 有音檔的用音檔（files：名字 → 網址）：鐵柵欄打開（gate）、陷阱（trap）、寶箱開鎖與打開（unlock、chest）、裝水與裝土（fillWater、fillSoil）、灑出去（pourWater、pourSoil）、點火與熄滅（ignite、extinguish）、
 *   打擊、掉落（見 hit，每次音高微微不同）；還沒載入好就用合成的
 */
export class ItemSounds {
  constructor({ files = {} } = {}) {
    this.ctx = THREE.AudioContext.getContext() // 跟腳步聲、火聲共用
    this.master = this.ctx.createGain()
    this.master.connect(getCaveReverb().input) // 經過洞穴的回音
    this.levels = {} // 名字 → 這個聲音自己的音量（GainNode）；名字 = 音檔的名字、或 SYNTH
    this.out = this.master // 合成的聲音現在接到哪裡
    SYNTH.forEach(name => {
      const play = this[name]
      this[name] = (...args) => {
        const before = this.out
        this.out = this._level(name)
        play.apply(this, args)
        this.out = before
      }
    })
    this.buffers = {}
    this.placed = [] // 有位置的聲音（柵欄）：{ panner, position, cell, end }，每個畫面依聽者更新（牆會擋住，沿著能走的路傳過來）
    this.files = files
  }

  // public

  /** 下載聲音檔（按下開始才做，標題畫面用不到）；還沒下載好的用合成的 */
  load() {
    const loader = new THREE.AudioLoader()
    Object.entries(this.files).forEach(([name, url]) => url && loader.load(url, buffer => (this.buffers[name] = buffer)))
  }

  setVolume(volume) {
    this.master.gain.value = volume
  }

  /** 一個聲音自己的音量倍率（設定面板） */
  setLevel(level, name) {
    this._level(name).gain.value = level
  }

  /** 拔開軟木塞：「啵」 */
  pop() {
    this._tone({ from: 260, to: 720, length: 0.07, gain: 0.3 })
  }

  /** 做完一個動作的提示：軟木塞「啵」一聲（目前是瓶子裝好了；之後其他沒有自己聲音的互動也用這個） */
  done() {
    this._tone({ from: 300, to: 980, length: 0.055, gain: 0.55, attack: 0.12 }) // 啵：音高很快往上滑
    this._tone({ from: 190, to: 120, length: 0.07, gain: 0.3, attack: 0.05 }) // 瓶身的共鳴
    this._noise({ type: 'bandpass', from: 1500, to: 900, q: 1.2, length: 0.03, gain: 0.3, attack: 0.05 }) // 塞子擦過瓶口
  }

  /** 吞一口：「咕嚕」 */
  gulp() {
    const tone = 0.9 + Math.random() * 0.2
    this._tone({ from: 210 * tone, to: 95 * tone, length: 0.11, gain: 0.4 })
    this._tone({ from: 130 * tone, to: 250 * tone, length: 0.09, gain: 0.22, delay: 0.1 })
  }

  /**
   * 點著火：「呼」的一聲燒起來，從那個火的位置發出來；音檔還沒載入好就用合成的（呼 + 劈啪幾下）
   * places = [{ position, cell }]：哪些火（施法一次點亮好幾個：離聽者最近的 3 個各響一聲，越多個每聲越小）
   */
  ignite(places = []) {
    if (this._placed('ignite', 0.7, places)) return
    this._noise({ type: 'bandpass', from: 300, to: 1500, q: 0.7, length: 0.55, gain: 0.75, attack: 0.3 })
    this._noise({ type: 'lowpass', from: 420, to: 130, q: 0.5, length: 0.9, gain: 0.8, attack: 0.12, delay: 0.12 })
    for (let k = 0; k < 7; k++) this.crackle(0.25 + Math.random() * 0.9)
  }

  /** 火熄滅：「呼」一聲，接著嘶嘶的餘音，從那個火的位置發出來（places 同 ignite）；音檔還沒載入好就用合成的 */
  extinguish(places = []) {
    if (this._placed('extinguish', 0.6, places)) return
    this._noise({ type: 'lowpass', from: 700, to: 150, q: 0.6, length: 0.25, gain: 0.6 })
    this._noise({ type: 'highpass', from: 3000, q: 0.7, length: 0.7, gain: 0.12, attack: 0.1, delay: 0.1 })
  }

  /** 火星劈啪一下 */
  crackle(delay = 0) {
    this._noise({ type: 'highpass', from: 1800 + Math.random() * 2600, q: 2, length: 0.02 + Math.random() * 0.025, gain: 0.15 + Math.random() * 0.2, delay })
  }

  /** 裝進瓶子裡：水聲、挖土聲（每次一小聲）；音檔還沒載入好時用 */
  scoop(isWater) {
    if (isWater) {
      const tone = 0.8 + Math.random() * 0.7
      this._tone({ from: 380 * tone, to: 760 * tone, length: 0.07, gain: 0.12 })
      this._noise({ type: 'bandpass', from: 1100, to: 700, q: 1.5, length: 0.16, gain: 0.12 })
    } else this.rustle?.() // 土：走在土上的沙沙聲（main.js 接上 footsteps.rustle）
  }

  /** 裝瓶（整段）：瓶子壓進水池咕嚕咕嚕、挖土；回傳 { stop }（取消讀條時停掉），還沒載入好 = null（改用 scoop） */
  fill(isWater) {
    return (isWater ? this._file('fillWater', 0.5) : this._file('fillSoil', 0.6)) || null
  }

  /** 灑出去：聖水像一陣雨灑過來、土壤沙沙地撒落；還沒載入好就用 scoop */
  pour(isWater) {
    if (!(isWater ? this._file('pourWater', 0.45) : this._file('pourSoil', 0.25))) this.scoop(isWater)
  }

  /** 揮劍劃過空氣；power 0 ~ 1 = 蓄力多少 */
  swing(power) {
    this._noise({ type: 'bandpass', from: 500, to: 1900 - power * 500, q: 1.6, length: 0.2 + power * 0.08, gain: 0.4 + power * 0.5, attack: 0.45 })
  }

  /**
   * 一下打擊 = 兩個聲音同時：打人的東西（from）+ 被打到的東西（to），各自用自己的聲音
   * 每樣東西只有一個聲音，打別人、被打到、掉到地上都是它：
   *   材質 stone、wood、metal、soil；物品 bottle、bottleFull、sword（劍身）、slimeCore；拳頭 fist；生物 person、slime
   * 例外是鐵劍用劍刃攻擊（from = edge）：砍到物體 = edge，砍到生物 = edgeFlesh
   * 誰大聲、誰小聲見 MIX；兩邊同一種（火把打木頭）只播一次
   * power 0 ~ 1 = 多用力；place = { position, cell }：從哪裡發出來（不填 = 自己打的，就在面前）
   */
  hit(from, to, power, place = null) {
    this._clash(from, to, 0.6 + power * 0.4, place)
  }

  /** 東西掉到地上、撞到牆：同 hit，但輕輕碰到就很小聲；scale = 音量再乘多少（輕輕放下的） */
  drop(from, to, power, place, scale = 1) {
    this._clash(from, to, (0.12 + power * 0.88) * scale, place, true, power < 0.4 ? { stopAt: 0.1, fade: 0.05 } : {}) // 輕輕碰到：只留第一下，音檔後面的反彈不要
  }

  /** 只有一個東西的聲音（試聽、史萊姆變成石頭落地） */
  knockOn(name, power, options = {}) {
    if (!this._varied(name, power, options)) this.knock(power)
  }

  /** 倒地爬行，往前拉一下：布料拖過地板，跟蹲著走差不多小聲；place 同 hit */
  crawl(place = null) {
    this._varied('crawl', 1, { place })
  }

  /** 施法念咒語（約 1 秒）；還沒載入好 = 沒有聲音 */
  cast() {
    this._file('cast', 1)
  }

  /** 史萊姆跳一下落地：像水滴的「啵」（往上滑的高音）；volume 0 ~ 1（離越遠越小） */
  squish(volume) {
    if (volume < 0.02) return
    const pitch = 0.85 + Math.random() * 0.3
    this._tone({ from: 520 * pitch, to: 880 * pitch, length: 0.05, gain: 0.08 * volume, attack: 0.3 })
  }

  /** 悶悶的一聲：打擊的音檔還沒載入好時用 */
  knock(power) {
    this._tone({ from: 180, to: 110, length: 0.09, gain: 0.25 + power * 0.2, attack: 0.004 })
    this._noise({ type: 'lowpass', from: 900, q: 0.7, length: 0.05, gain: 0.25 + power * 0.15 })
  }

  /** 劍、瓶子放上去：「喀」 */
  put() {
    this._tone({ from: 900, to: 480, length: 0.05, gain: 0.2, attack: 0.005 })
    this._noise({ type: 'lowpass', from: 900, to: 300, q: 0.7, length: 0.1, gain: 0.35 })
  }

  /**
   * 每個畫面：有位置的聲音照聽者（鏡頭）的位置更新；paths = dungeon.soundPath（牆會擋住聲音，從洞口繞過來 = 比較遠、比較小聲）
   * 聽者的位置由 torchSounds.js 的 hearFrom 設定；繞的路突然改變（走過門口）時慢慢移過去，不會突然變大聲、變小聲
   */
  update(cameraPos, paths) {
    this.listener = cameraPos
    const now = this.ctx.currentTime
    const ease = 1 - Math.exp(-(now - (this.heardTime ?? now)) / 0.12)
    this.heardTime = now
    this.placed = this.placed.filter(sound => now < sound.end)
    this.placed.forEach(sound => {
      const { distance, toward } = paths ? paths(cameraPos, sound.position, sound.cell) : { distance: cameraPos.distanceTo(sound.position), toward: sound.position }
      const goal = toward === sound.position ? toward : cameraPos.clone().addScaledVector(toward.clone().sub(cameraPos).normalize(), distance)
      const at = (sound.at = sound.at ? sound.at.lerp(goal, ease) : goal.clone())
      const { panner } = sound
      panner.positionX.value = at.x
      panner.positionY.value = at.y
      panner.positionZ.value = at.z
    })
  }

  /** 鐵柵欄的聲音整段幾秒（音檔還沒載入好 = length） */
  gateLength(length) {
    return this.buffers.gate?.duration ?? length
  }

  /** 鐵柵欄往上拉 length 秒：低沉的摩擦、鐵鍊一格一格，最後卡住；place = { position, cell }：聲音從那裡傳出來（柵欄上面、天花板裡） */
  gate(length, place = null) {
    if (this._file('gate', 0.9, { place })) return
    this._noise({ type: 'lowpass', from: 170, to: 240, q: 1.2, length, gain: 0.9, attack: 0.06 })
    this._noise({ type: 'bandpass', from: 520, to: 680, q: 5, length, gain: 0.35, attack: 0.1 })
    for (let t = 0.05; t < length - 0.1; t += 0.13 + Math.random() * 0.04) {
      const tone = 0.9 + Math.random() * 0.25
      this._tone({ from: 1250 * tone, to: 1050 * tone, length: 0.05, gain: 0.09, delay: t, attack: 0.003 })
      this._tone({ from: 310 * tone, to: 200 * tone, length: 0.06, gain: 0.16, delay: t, attack: 0.003 })
    }
  }

  /** 正在開寶箱的鎖：鎖扣一個一個撥開；回傳 { stop }（取消讀條時停掉），還沒載入好 = null */
  unlock() {
    return this._file('unlock', 0.9) || null
  }

  /** 打開寶箱：木箱蓋子掀開的音檔；還沒載入好就用合成的（鉸鏈嘎吱一聲，最後「咚」地靠到後面） */
  chest() {
    if (this._file('chest', 1.1)) return
    this._noise({ type: 'bandpass', from: 420, to: 760, q: 6, length: 0.45, gain: 0.35, attack: 0.2 })
    for (let t = 0; t < 0.4; t += 0.045 + Math.random() * 0.02) this._tone({ from: 900 + Math.random() * 300, to: 700, length: 0.03, gain: 0.05, delay: t, attack: 0.003 })
    this._tone({ from: 140, to: 90, length: 0.25, gain: 0.35, delay: 0.62, attack: 0.004 })
    this._noise({ type: 'lowpass', from: 700, to: 150, q: 0.7, length: 0.18, gain: 0.6, delay: 0.62 })
  }

  /** 放標記：往上的兩個音；isRemoved = 拿掉：往下 */
  mark(isRemoved = false) {
    const notes = isRemoved ? [880, 587] : [587, 880]
    notes.forEach((hz, n) => this._tone({ from: hz, to: hz, length: 0.16, gain: 0.16, delay: n * 0.08, attack: 0.02 }))
  }

  /** 踩到陷阱石塊：完整播放陷阱的音檔（trap.mp3）；音檔還沒載入就用合成的摩擦聲 */
  /** 陷阱：回傳聲音有幾秒（火等聲音結束才開始變暗） */
  trap(length = 1.6) {
    if (this._file('trap', 0.4)) return this.buffers.trap.duration
    this._noise({ type: 'lowpass', from: 380, to: 160, q: 1.2, length, gain: 0.45, attack: 0.35 })
    this._noise({ type: 'bandpass', from: 260, to: 120, q: 3, length: length * 0.9, gain: 0.25, attack: 0.3 })
    this._tone({ from: 95, to: 60, length: 0.3, gain: 0.4, delay: length - 0.05, attack: 0.005 })
    this._noise({ type: 'lowpass', from: 500, to: 120, q: 0.7, length: 0.2, gain: 0.5, delay: length - 0.05 })
    return length + 0.15
  }

  /** 完成一項任務（拿到聖水、土壤，放上書台桌…）：兩個上升的鐘聲，小小聲 */
  chime() {
    ;[523, 784].forEach((hz, n) => [1, 2, 3.01].forEach((k, m) => this._tone({ from: hz * k, to: hz * k, length: 0.9 / (m + 1), gain: 0.075 / (m + 1), delay: 0.15 + n * 0.16, attack: 0.01 })))
  }

  /** 時間回溯：倒著吸回來的風聲、往上滑的高音，最後一聲鐘 */
  rewind() {
    this._noise({ type: 'bandpass', from: 300, to: 2600, q: 1.1, length: 0.5, gain: 0.5, attack: 0.9 })
    ;[1, 1.5, 2].forEach((k, n) => this._tone({ from: 180 * k, to: 720 * k, length: 0.36, gain: 0.12 / (n + 1), attack: 0.85 }))
    ;[988, 1976].forEach((hz, n) => this._tone({ from: hz, to: hz * 0.995, length: 0.8, gain: 0.09 / (n + 1), delay: 0.48, attack: 0.01 }))
  }

  /** 背刺：又重又悶的一下 */
  backstab() {
    this._tone({ from: 150, to: 48, length: 0.22, gain: 0.7, attack: 0.01 })
    this._noise({ type: 'bandpass', from: 2400, to: 500, q: 0.8, length: 0.14, gain: 0.5, attack: 0.02 })
  }

  /** 用劍擋下攻擊：「鏘」，鐵器聲加上高高的餘音 */
  block() {
    this._varied('sword', 0.45, { level: 'block' })
    ;[2093, 3136, 4410].forEach((hz, n) => this._tone({ from: hz, to: hz * 0.985, length: 0.3 / (n + 1), gain: 0.14 / (n + 1), attack: 0.005 }))
    this._noise({ type: 'bandpass', from: 4200, to: 1800, q: 1.2, length: 0.08, gain: 0.5, attack: 0.02 })
  }

  /** 翻書頁：紙沙沙地滑過去 */
  page() {
    this._noise({ type: 'bandpass', from: 1800, to: 5200, q: 0.7, length: 0.2, gain: 0.3, attack: 0.5 })
    this._noise({ type: 'bandpass', from: 3200, to: 1400, q: 0.9, length: 0.09, gain: 0.22, delay: 0.17, attack: 0.1 })
  }

  /** 逃生成功 */
  escape() {
    ;[392, 494, 587, 784].forEach((hz, n) => [1, 2].forEach((k, m) => this._tone({ from: hz * k, to: hz * k, length: 1.8, gain: 0.13 / (m * 2 + 1), delay: n * 0.2, attack: 0.04 })))
  }

  /** 試聽有位置的聲音用：聽者旁邊（跟在遊戲裡走到旁邊聽到的一樣大） */
  nearby() {
    return this.listener ? { position: this.listener.clone().add(new THREE.Vector3(0, 1, -1)) } : null
  }

  // internal

  _level(name) {
    if (!this.levels[name]) {
      this.levels[name] = this.ctx.createGain()
      this.levels[name].connect(this.master)
    }
    return this.levels[name]
  }

  /** 同一個音檔從好幾個地方發出來（最近的 3 個，音量 ÷ √個數）；沒有地方 = 直接播；還沒載入好 = false */
  _placed(name, gain, places) {
    if (!this.buffers[name]) return false
    if (!places.length) return this._file(name, gain)
    const near = this.listener ? places.slice().sort((a, b) => a.position.distanceTo(this.listener) - b.position.distanceTo(this.listener)) : places
    const chosen = near.slice(0, 3)
    chosen.forEach(place => this._file(name, gain / Math.sqrt(chosen.length), { place, rate: 0.96 + Math.random() * 0.08 }))
    return true
  }

  /** 打人的 + 被打到的，同時播放；isDrop = 掉落、撞到（自己是主角）；options = 打人的那一聲怎麼播（_file） */
  _clash(from, to, gain, place, isDrop = false, options = {}) {
    if (from === to) return this.knockOn(to, gain * 1.2, { place, ...options })
    const isCut = from === 'edge' && CREATURES.includes(to)
    const [own, struck] = MIX[isCut ? 'cut' : isDrop && from !== 'edge' ? 'drop' : from] ?? MIX.hit
    const muffle = SOFT.includes(from) ? 1 : MUFFLE[to] ?? 1
    this.knockOn(isCut ? 'edgeFlesh' : from, gain * muffle * own, { place, pitch: muffle < 1 ? 0.9 : 1, ...options })
    this.knockOn(to, gain * struck, { place })
  }

  /** 播一個音檔，每次音高微微不同（打擊聲）；pitch = 音高再乘多少；還沒載入好 = false */
  _varied(name, gain, { pitch = 1, ...options } = {}) {
    return this._file(name, gain, { rate: (0.94 + Math.random() * 0.12) * pitch, ...options })
  }

  /** 播一個音檔：回傳 { stop }（stop = 很快漸出、停止）；還沒載入好 = false，改用合成的。stopAt = 幾秒後開始漸出（fade 秒）然後停止（不填 = 整段播完）；place = { position, cell }：有位置（越遠越小聲、牆會擋住）；level = 用哪個聲音的音量倍率（不填 = 音檔的名字） */
  _file(name, gain = 1, { stopAt = null, fade = 0.4, place = null, rate = 1, level = name } = {}) {
    const buffer = this.buffers[name]
    if (!buffer) return false
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate // 音高微微不同：每次聽起來不一樣
    const volume = this.ctx.createGain()
    const t = this.ctx.currentTime
    volume.gain.setValueAtTime(gain, t)
    if (place) {
      const panner = this.ctx.createPanner()
      Object.assign(panner, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 4, rolloffFactor: 1.2, maxDistance: 200 })
      ;['X', 'Y', 'Z'].forEach(k => (panner[`position${k}`].value = place.position[k.toLowerCase()]))
      source.connect(volume).connect(panner).connect(this._level(level))
      this.placed.push({ panner, position: place.position, cell: place.cell, end: t + buffer.duration + 0.1 })
    } else source.connect(volume).connect(this._level(level))
    source.start(t)
    if (stopAt !== null) {
      volume.gain.setValueAtTime(gain, t + stopAt)
      volume.gain.linearRampToValueAtTime(0, t + stopAt + fade)
      source.stop(t + stopAt + fade + 0.05)
    }
    return {
      stop: () => {
        volume.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04)
        source.stop(this.ctx.currentTime + 0.25)
      },
    }
  }

  /** 一段雜訊（風聲、火、摩擦）：經過濾波器，頻率從 from 滑到 to；attack = 前面多少比例是漸強 */
  _noise({ type, from, to = from, q = 1, length, gain, delay = 0, attack = 0.05 }) {
    if (this.ctx.state !== 'running') return
    this.noise ??= makeNoise(this.ctx)
    const t = this.ctx.currentTime + 0.005 + delay
    const source = this.ctx.createBufferSource()
    const filter = this.ctx.createBiquadFilter()
    const env = this.ctx.createGain()
    source.buffer = this.noise
    source.loop = true
    filter.type = type
    filter.Q.value = q
    filter.frequency.setValueAtTime(from, t)
    filter.frequency.exponentialRampToValueAtTime(to, t + length)
    env.gain.setValueAtTime(0.0001, t)
    env.gain.exponentialRampToValueAtTime(gain, t + Math.max(0.003, length * attack))
    env.gain.exponentialRampToValueAtTime(0.0001, t + length)
    source.connect(filter).connect(env).connect(this.out)
    source.start(t, Math.random() * 1.5)
    source.stop(t + length + 0.02)
  }

  _tone({ from, to, length, gain, delay = 0, attack = 0.25 }) {
    if (this.ctx.state !== 'running') return
    const t = this.ctx.currentTime + 0.005 + delay
    const osc = this.ctx.createOscillator()
    const env = this.ctx.createGain()
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + length)
    env.gain.setValueAtTime(0.0001, t)
    env.gain.exponentialRampToValueAtTime(gain, t + Math.max(0.003, length * attack))
    env.gain.exponentialRampToValueAtTime(0.0001, t + length * 1.4)
    osc.connect(env).connect(this.out)
    osc.start(t)
    osc.stop(t + length * 1.5)
  }
}

/** 兩秒的白雜訊 */
function makeNoise(ctx) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let k = 0; k < data.length; k++) data[k] = Math.random() * 2 - 1
  return buffer
}
