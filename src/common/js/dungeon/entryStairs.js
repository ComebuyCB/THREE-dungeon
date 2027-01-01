import * as THREE from 'three'
import { TileBuilder } from './tileBuilder.js'
import { generateStairsLayout } from './layout.js'
import { createRandom, mixSeed } from './random.js'
import { packFog } from './darkFog.js'
import { nextFrame } from '../ui/loadingScreen.js'

const TILE = 7 // 出口樓梯的做法一共兩塊長：這裡的一塊比遊戲的小，樓梯才不會太長
const SEED = 11 // 石塊的排法（跟玩家的種子碼無關）
const GLOW = { from: 4.7, to: 1.5, power: 2.1, intensity: [13, 75], distance: 30 } // 起點房的火光：起跑（門前，離樓梯頂端 from 公尺）時全黑，一路慢慢變亮，快到樓梯底（離下面那道門 to 公尺）才全亮；intensity = 照上樓梯的光 [門口附近, 樓梯頂端以外]
const DARK = 0.1 // 門後面黑暗的霧多濃（加在平常的霧上面）
const LOOK = -0.32 // 走在樓梯上往下看多少（弧度）

/** 跟出口的樓梯同一種做法，只有火把都是熄滅的、頂端沒有洞口的石堆與藤蔓（上面接著標題的房間） */
class StairsBuilder extends TileBuilder {
  _buildTorch(f, u, ctx, state, y) {
    return super._buildTorch(f, u, ctx, 'dead', y)
  }

  _buildExitTop() {}

  *_buildProps() {}
}

/**
 * EntryStairs：標題的門 → 往下的樓梯 → 起點房的門。只是過場動畫的佈景，不在地圖裡（沒有圖塊、碰撞，小地圖不畫、不生怪）
 * 標題（titleScene.js）與遊戲（main.js）用同一份：鏡頭在標題那邊走進門、剛踏上樓梯（cut），四周暗下來就搬到遊戲裡，從同一個位置繼續走
 * group 的座標：原點 = 下面那道門（圖塊的邊）、地板；+z = 往上走。d = 離下面那道門多遠
 */
export class EntryStairs {
  constructor(options) {
    const def = {
      tileBuilder: null, // 遊戲的 TileBuilder（材質、擺設的樣板、畫質）
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 4. setup runtime state
    this.group = new THREE.Group()
    this.group.name = 'entryStairs'
    this.length = TILE * 2
    this.flat = TILE / 3 // 門口的平地多長（tileBuilder.js 的 _exitStairs）
    this.start = this.length + GLOW.from // 門前：標題走到這裡停下來等載入，從這裡起跑
    this.cut = this.length - 2 // 從標題換到遊戲的地方：剛踏上樓梯，這樣一路往下都看得到起點房的光
    this.cap = new THREE.Mesh(new THREE.PlaneGeometry(9, 12), new THREE.MeshBasicMaterial({ color: 0x000000, fog: false, side: THREE.DoubleSide })) // 黑色的擋板：擋住沒有接東西的那一頭（背景比暗處的牆亮，會看到一塊灰色）
    this.group.add(this.cap)
    this.building = null
    this.isDisposed = false
  }

  // public

  /** 產生樓梯（只做一次；每隔一小段時間讓瀏覽器更新畫面） */
  build() {
    return (this.building ??= this._build())
  }

  /** 在遊戲裡：上面那一頭用黑色的擋板擋住；在標題：下面那一頭消失在黑暗的霧裡，不用擋 */
  close(isTop) {
    this.cap.position.set(0, this.heightAt(this.length) + 3, this.length)
    this.cap.visible = isTop
  }

  /** 同樣的樓梯再放一份（安全房的門後面，往下一層）：幾何、材質共用；下面那一頭用黑色的擋板擋住 */
  copyDown() {
    const copy = this.group.clone()
    const cap = copy.children[this.group.children.indexOf(this.cap)]
    cap.position.set(0, 3, 0)
    cap.visible = true
    return copy
  }

  /** d 那裡的地板多高 */
  heightAt(d) {
    return THREE.MathUtils.clamp(d - this.flat, 0, this.length - this.flat) * TileBuilder.STAIR_SLOPE
  }

  /** 走到 d 時往下看多少：走近樓梯就低頭，快到底抬起來 */
  pitchAt(d) {
    const { smoothstep } = THREE.MathUtils
    return LOOK * smoothstep(d, 0.5, 5) * (1 - smoothstep(d, this.length - 0.5, this.length + 3))
  }

  /** 跑到 d 時起點房的火光多亮（0 ~ 1）：標題與遊戲用同一條線，換場景時才不會突然變亮 */
  glowAt(d) {
    const { from, to, power } = GLOW
    return THREE.MathUtils.clamp((this.length + from - d) / (this.length + from - to), 0, 1) ** power
  }

  /** 跑到 d 時門後面黑暗的霧（全黑，背景也是）：從樓梯頂端那道門開始算，標題的房間沒有霧；一開始就有，跟著火光變亮慢慢退掉；density、color = 平常的霧 */
  darken({ fog, background }, { density, color }, d) {
    const glow = this.glowAt(d)
    fog.density = packFog(density + DARK * (1 - glow), Math.max(0, d - this.length))
    fog.color.set(color).multiplyScalar(glow)
    background.copy(fog.color)
  }

  /** 從下面那道門照上樓梯的火光；light = 場景裡那一盞 PointLight（標題、遊戲各一盞，種類一樣，shader 才能共用） */
  shine(light, color, d) {
    const { smoothstep, lerp } = THREE.MathUtils
    this.group.updateWorldMatrix(true, false)
    light.position.set(0, 2.1, -0.6).applyMatrix4(this.group.matrixWorld)
    light.color.set(color)
    light.distance = GLOW.distance
    light.intensity = lerp(...GLOW.intensity, smoothstep(d, 4, this.length)) * this.glowAt(d) * smoothstep(d, -0.5, 5.5) // 快到門口時收掉：接下來是房間裡真的火把
  }

  dispose() {
    this.isDisposed = true
    this.group.removeFromParent()
    this.group.traverse(mesh => mesh.geometry?.dispose()) // 材質是遊戲的，不能丟
    this.cap.material.dispose()
  }

  // internal

  async _build() {
    const { materials, props, stoneDetail, vineDensity, pebbleDensity, isSimple } = this.tileBuilder
    const builder = new StairsBuilder({ materials, stoneDetail, vineDensity, pebbleDensity, isSimple, half: TILE / 2 })
    builder.props = props
    const layout = generateStairsLayout({ tileSize: TILE, seed: SEED })
    builder.planOpenings(layout)
    const { exit } = layout
    const steps = builder.roomSteps([exit], cell => createRandom(mixSeed(SEED, cell.n)), createRandom(mixSeed(SEED, 70000)))
    let last = performance.now()
    for (;;) {
      const { done, value } = steps.next()
      if (done) {
        const [{ group }] = value
        group.position.z = TILE / 2
        this.group.add(group)
        return
      }
      if (performance.now() - last < 12) continue
      await nextFrame()
      if (this.isDisposed) return steps.return()
      last = performance.now()
    }
  }
}
