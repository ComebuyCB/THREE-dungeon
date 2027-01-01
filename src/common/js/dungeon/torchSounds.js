import * as THREE from 'three'
import { getCaveReverb } from '../audio/caveReverb.js'

/**
 * TorchSounds：火發出的燃燒聲（3D 音效，越近越大聲）；點燃的火把、篝火各用一組（main.js）
 * 整個地下城有幾百個火源，只讓離玩家 range 公尺內最近的 maxCount 個發聲
 * 距離衰減用線性模式：到 range 剛好變成 0，所以開始 / 停止播放時聽不出來
 * 每個火源可以有自己的音量（沒給 = volume）、倍率 soundScale（沒給 = 1，播放中可以改），master = 整體倍率（設定面板）
 *
 * 瀏覽器要使用者操作後才能播放聲音：在點「繼續」時呼叫 resume()
 */
export class TorchSounds {
  constructor(options) {
    const def = {
      scene: null,
      camera: null, // 玩家的眼睛
      listener: null, // 共用的 AudioListener（沒給 = 自己建一個；共用的話整體音量一起調）
      url: null, // 聲音檔（null = 沒有聲音）
      range: 4.5, // 多遠以內聽得到（公尺）
      refDistance: 0.6, // 這個距離以內是原本的音量
      maxCount: 8, // 同時播放的上限
      volume: 0.25, // 一個火源的音量
      paths: null, // (聽者位置, 聲源位置, 聲源的圖塊) → { distance, toward }：牆會擋住聲音，聲音沿著能走的路、從洞口傳過來（dungeon.soundPath）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. internal state
    if (!this.listener) {
      this.listener = new THREE.AudioListener()
      this.listener.gain.disconnect() // 接到洞穴的回音
      this.listener.gain.connect(getCaveReverb().input)
    }
    this.group = new THREE.Group()
    this.group.name = 'torchSounds'
    this.scene.add(this.group)
    this.buffer = null
    this.level = 1 // 這一組的音量倍率（設定面板）
    this.sources = [] // { position: THREE.Vector3, volume: number }
    this.playing = new Map() // source → PositionalAudio
    this.pool = []
  }

  // public

  /** 下載聲音檔（按下開始才做，標題畫面用不到） */
  load() {
    if (this.url) new THREE.AudioLoader().load(this.url, buffer => (this.buffer = buffer))
  }

  /** 換一批火源（重新生成地下城時）：{ position, volume } */
  setSources(list) {
    this.playing.forEach(audio => this._release(audio))
    this.playing.clear()
    this.sources = list
  }

  /** 拿掉一個火源（牆上的火把被拿走）；position = setSources 給的那個物件 */
  removeSource(position) {
    this.sources = this.sources.filter(source => source.position !== position)
  }

  /** 整體音量倍率（0 = 靜音） */
  setMaster(volume) {
    this.listener.setMasterVolume(volume)
  }

  /** 耳朵在哪裡（每個畫面一次）：不掛在鏡頭上，第三人稱、看柵欄打開時鏡頭一個畫面會移動兩次，聲音會抖、忽左忽右 */
  hearFrom({ position, quaternion }) {
    this.listener.position.copy(position)
    this.listener.quaternion.copy(quaternion)
    this.listener.updateMatrixWorld()
  }

  /** 這一組的音量倍率（正在播的馬上跟著變） */
  setLevel(level) {
    this.level = level
    this.playing.forEach((audio, source) => this._setVolume(audio, source))
  }

  /** 繼續播放（所有聲音共用一個 AudioContext，一起繼續）；第一次要在使用者操作後呼叫，瀏覽器才准播放 */
  resume() {
    return this.listener.context.resume().catch(() => {})
  }

  /** 暫停：所有聲音停在原地 */
  suspend() {
    this.listener.context.suspend().catch(() => {})
  }

  /** 每個畫面：留下最近的幾個、停掉離開範圍的；moving = 會動的火源（拿在手上、丟在地上、重新插回牆上的火把），位置每個畫面跟著走 */
  update(cameraPos, moving = []) {
    if (!this.buffer || this.listener.context.state !== 'running') return
    const reach = o => o.d < (this.playing.has(o.source) ? this.range + 1 : this.range) // 已在播的多留 1 m，避免在邊界反覆開關
    const wanted = [...this.sources, ...moving]
      .map(source => ({ source, d: source.position.distanceTo(cameraPos) }))
      .filter(reach) // 直線距離就太遠的不用算路
      .map(o => {
        if (!this.paths) return { ...o, at: o.source.position }
        // 隔著牆：聲音從路上的第一個洞口那個方向來，距離 = 走過去的路有多長
        const { distance, toward } = this.paths(cameraPos, o.source.position, o.source.cell)
        const at = toward === o.source.position ? toward : cameraPos.clone().addScaledVector(toward.clone().sub(cameraPos).normalize(), distance)
        return { ...o, d: distance, at }
      })
      .filter(reach)
      .sort((a, b) => a.d - b.d)
      .slice(0, this.maxCount)
    const keep = new Map(wanted.map(o => [o.source, o.at]))
    this.playing.forEach((audio, source) => {
      if (keep.has(source)) {
        audio.position.copy(keep.get(source))
        if (audio.userData.volume !== this._volumeOf(source)) this._setVolume(audio, source)
        return
      }
      this._release(audio)
      this.playing.delete(source)
    })
    wanted.forEach(({ source, at }) => {
      if (this.playing.has(source)) return
      const audio = this.pool.pop() ?? this._createAudio()
      audio.position.copy(at)
      this._setVolume(audio, source)
      audio.offset = Math.random() * this.buffer.duration // 每個從不同地方開始播，聽起來不會整齊同步
      this.group.add(audio)
      audio.play()
      this.playing.set(source, audio)
    })
  }

  // internal

  _volumeOf(source) {
    return (source.volume ?? this.volume) * (source.soundScale ?? 1) * this.level
  }

  _setVolume(audio, source) {
    audio.userData.volume = this._volumeOf(source)
    audio.setVolume(audio.userData.volume)
  }

  _createAudio() {
    const audio = new THREE.PositionalAudio(this.listener)
    audio.setBuffer(this.buffer)
    audio.setLoop(true)
    audio.setDistanceModel('linear')
    audio.setRefDistance(this.refDistance)
    audio.setMaxDistance(this.range)
    audio.setRolloffFactor(1)
    return audio
  }

  _release(audio) {
    if (audio.isPlaying) audio.stop()
    this.group.remove(audio)
    this.pool.push(audio)
  }
}
