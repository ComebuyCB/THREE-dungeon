import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { PropPool } from '../dungeon/propPool.js'
import { PROP_KINDS } from '../dungeon/propKinds.js'
import { StoneBatch } from '../dungeon/stoneBlocks.js'
import { VineBatch } from '../dungeon/vines.js'
import { soilSteps } from '../dungeon/soil.js'
import { treeSteps } from '../dungeon/tree.js'
import { gateParts, stairParts } from '../dungeon/shrines.js'
import { poolParts, pillarParts } from '../dungeon/hall.js'
import { puddleParts } from '../dungeon/water.js'
import { chestLid } from '../dungeon/chest.js'
import { ROOM_HEIGHT } from '../dungeon/layout.js'
import { createRandom } from '../dungeon/random.js'
import { ITEM_TYPES } from '../items/itemTypes.js'
import { createExplorer } from '../character/explorer.js'
import { EYE } from '../character/avatar.js'
import { Slimes } from '../monsters/slimes.js'
import { QUALITY } from '../quality.js'

/**
 * 物件檢視（viewer.html）的清單：每一種物件怎麼做出來、畫質怎麼影響它
 * 用的是遊戲自己的程式（propKinds.js、tileBuilder.js 用到的那些），所以看到的跟遊戲裡一樣；新增的擺設會自動出現
 *
 * 一筆 = {
 *   id、name、group（分類）、count（幾款）
 *   note：補充說明
 *   sizes：遊戲裡放的時候縮放幾倍 [最小, 一般, 最大]（沒有 = 都是原本的大小）
 *   lift：原點在中心的石頭往上抬多少（一半高度的幾倍；1 = 整顆在地上，遊戲裡會埋一點在地下）
 *   tunes：畫質會變、可以試調的值 { key, name, min, max, step, hint? }（min 沒有 = 開關）
 *   base(quality)：遊戲現在的值 { key: 值 }
 *   build(variant, 值)：做出 [材質名稱, 幾何, 擺放矩陣?][] 或 Object3D
 *   usage：整張地圖的用量怎麼算（prop = 擺設放了幾次、材質名稱 = 那種材質全部的面）
 * }
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const FLAT = new THREE.Matrix4().makeBasis(V(1, 0, 0), V(0, 0, -1), V(0, 1, 0)) // 石塊的正面朝上
const LIMIT = 28 // simplify.js 沒指定時的格數

/** 做完一個分段做的函式，拿最後的結果 */
const drain = steps => {
  for (;;) {
    const { done, value } = steps.next()
    if (done) return value
  }
}

/** 同材質的合併成一個（跟遊戲一樣，一種材質 = 畫一次） */
const mergeParts = parts => {
  const groups = {}
  parts.forEach(([key, geometry]) => (groups[key] ??= []).push(geometry))
  return Object.entries(groups).map(([key, list]) => [key, mergeGeometries(list)])
}

const PROPS = {
  石頭: { boulder: '大石頭', rock: '石頭（大）', stone: '石頭（中）', pebble: '小石子', slab: '掉下來的石板', block: '掉下來的方石塊', gravel: '碎屑' },
  '火把、燈': { bracket: '火把架', torch: '火把', deadTorch: '火把（熄滅）', sconce: '固定的火把', blueSconce: '固定的火把（藍火）', lampPost: '燈座', campfire: '篝火', coldCampfire: '篝火（熄滅）', brazier: '火盆' },
  家具: { table: '桌子', barrel: '木桶', crate: '木箱', plankPile: '木板堆', leaningPlanks: '靠牆的木板', bookshelf: '書架', readingDesk: '閱讀桌', bookPile: '書堆', chest_iron: '鐵寶箱', chest_ornate: '華麗寶箱', chest_big: '大寶箱' },
  '雕像、墓地': { statue_knight: '騎士像', statue_monk: '修士像', statue_fountain: '祈禱雕像（有水）', statue_swordKnight: '拄劍騎士（任務）', statue_ironKnight: '鐵甲騎士', statue_scholar: '拿書的修士', tomb: '墓碑', shovel: '鏟子', skeleton: '骷髏' },
}
const PROP_NOTES = {
  pebble: '低畫質另外會少放一些（60%）。',
  gravel: '低畫質另外會少放一些（60%）。',
}

/**
 * 石頭的樣板半徑約 1 公尺，遊戲放的時候才縮放（tileBuilder.js 的 makeMatrix 最後一個值），其他擺設都是 1 倍
 * 值是產生一張地圖量出來的（最小、中位數、最大）；改了 tileBuilder.js 的大小，這裡也要改
 */
const PROP_SIZES = {
  boulder: [0.56, 0.8, 1.1],
  rock: [0.07, 0.21, 0.76],
  stone: [0.12, 0.18, 0.24],
  pebble: [0.04, 0.08, 0.12],
  gravel: [0.81, 1.08, 1.58],
}
const PROP_LIFTS = { boulder: 0.5, rock: 0.3, stone: 0.3, pebble: 0.3, slab: 0.8, block: 0.8 }

const SIMPLE_TUNES = [
  { key: 'isOn', name: '減面' },
  { key: 'limit', name: '格數上限', min: 3, max: 60, step: 1, hint: '物件每個方向最多切幾格，同一格的點合併：小 = 面少。' },
  { key: 'every', name: '每幾個零件留一個', min: 1, max: 6, step: 1, hint: '1 = 全留；只適合碎屑這種零散的東西。' },
]
const LITE_TUNES = [{ key: 'isOn', name: '面少的版本', hint: '同一顆石頭，細分比較少（propKinds.js 的 lite）。' }]

/** 遊戲的減面設定（propKinds.js 的 simple）→ 面板的值；中、高畫質不減面 */
const simpleOf = (simple, quality) => ({ isOn: QUALITY[quality].tile.isSimple && simple !== null, limit: simple?.limit ?? LIMIT, every: simple?.every ?? 1 })

const pool = new PropPool()

function propEntry(kind, name, group) {
  const { count, simple, lite } = PROP_KINDS[kind]
  return {
    id: kind,
    name,
    group,
    count,
    note: PROP_NOTES[kind],
    sizes: PROP_SIZES[kind],
    lift: PROP_LIFTS[kind],
    tunes: lite ? LITE_TUNES : SIMPLE_TUNES,
    base: quality => (lite ? { isOn: QUALITY[quality].tile.isSimple } : simpleOf(simple, quality)),
    usage: { prop: kind },
    build(variant, { isOn, limit, every }) {
      // 跟遊戲走同一條路（propPool.js），只是暫時換掉減面的設定
      const config = PROP_KINDS[kind]
      const before = config.simple
      config.simple = isOn ? { limit, every } : null
      pool.isSimple = isOn
      pool.templates.clear()
      const prop = pool.get(kind, variant)
      config.simple = before
      const parts = [...prop.geometries]
      if (prop.lid) {
        const matrix = chestLid(kind.replace('chest_', ''))
        parts.push(...mergeParts(prop.lid).map(([key, geometry]) => [key, geometry, matrix]))
      }
      return parts
    },
  }
}

const STONE_TUNE = [{ key: 'stoneDetail', name: '石塊格子倍率', min: 0.5, max: 6, step: 0.1, hint: '大 = 面少。遊戲裡牆、地板、天花板共用這個值。' }]
const stoneBase = quality => ({ stoneDetail: QUALITY[quality].tile.stoneDetail })
const seeded = variant => createRandom(1000 + variant)

const SCENE = [
  {
    id: 'wall',
    name: '牆的石塊',
    count: 3,
    note: '3 × 2.4 公尺的一片。',
    tunes: STONE_TUNE,
    base: stoneBase,
    usage: { material: 'wall' },
    build(variant, { stoneDetail }) {
      const rng = seeded(variant)
      const batch = new StoneBatch(stoneDetail)
      for (let row = 0; row < 4; row++) {
        for (let x = -1.5; x < 1.45; ) {
          let w = rng.range(0.6, 1.3)
          if (1.5 - x - w < 0.5) w = 1.5 - x
          const depth = 0.42 + rng.range(0, 0.15)
          batch.block(new THREE.Matrix4().makeTranslation(x + w / 2, 0.3 + row * 0.6, depth / 2), w - 0.03, 0.57, depth, rng)
          x += w
        }
      }
      return [['wall', batch.toGeometry()]]
    },
  },
  {
    id: 'floor',
    name: '地板的石塊',
    count: 3,
    note: '3 × 3 公尺的一片；天花板用同一種做法。',
    tunes: STONE_TUNE,
    base: stoneBase,
    usage: { material: 'floor' },
    build(variant, { stoneDetail }) {
      const rng = seeded(variant)
      const batch = new StoneBatch(stoneDetail)
      ;[-1, 0, 1].forEach(row => {
        const cut = rng.range(-0.5, 0.5)
        ;[[-1.5, cut], [cut, 1.5]].forEach(([x0, x1]) => batch.block(new THREE.Matrix4().makeTranslation((x0 + x1) / 2, -0.07, row).multiply(FLAT), x1 - x0 - 0.03, 0.97, 0.14, rng, { relief: 0.3, grid: 0.6, jointDark: 0.045 }))
      })
      return [['floor', batch.toGeometry()]]
    },
  },
  {
    id: 'trap',
    name: '陷阱石塊',
    count: 1,
    tunes: STONE_TUNE,
    base: stoneBase,
    build(variant, { stoneDetail }) {
      const batch = new StoneBatch(stoneDetail)
      batch.block(new THREE.Matrix4().makeTranslation(0, -0.03, 0).multiply(FLAT), 1.3, 1.3, 0.16, seeded(variant), { relief: 0.12, grid: 0.6, jointDark: 0.045, wear: 0 })
      return [['trap', batch.toGeometry()]]
    },
  },
  {
    id: 'vine',
    name: '藤蔓',
    count: 4,
    note: '一叢，從 3 公尺高垂下來。',
    tunes: [{ key: 'vineDensity', name: '藤蔓密度', min: 0.1, max: 2, step: 0.05, hint: '小 = 條數少、面少。' }],
    base: quality => ({ vineDensity: QUALITY[quality].tile.vineDensity }),
    usage: { material: 'vine' },
    build(variant, { vineDensity }) {
      // 做法跟 tileBuilder.js 的 _buildVines 一樣，只是牆是平的
      const rng = seeded(variant)
      const batch = new VineBatch()
      const width = 0.7
      const count = Math.max(2, Math.round(width * 14.5 * vineDensity))
      for (let k = 0; k < count; k++) {
        const own = rng.fork()
        const side = own.range(-1, 1)
        let u = side * width
        let drift = own.range(-0.15, 0.15)
        const steps = Math.max(4, Math.round((3 * (1 - Math.abs(side) * 0.5) * own.range(0.6, 1)) / 0.1))
        const path = Array.from({ length: steps + 1 }, (_, n) => {
          drift = THREE.MathUtils.clamp(drift + own.range(-0.14, 0.14), -0.28, 0.28)
          return V((u += drift * 0.1), 3.1 - n * 0.1, 0.05)
        })
        batch.strand(path, V(0, 0, 1), own, own.range(0.1, 0.16))
      }
      return [['vine', batch.toGeometry()]]
    },
  },
  {
    id: 'soil',
    name: '墓地的土',
    count: 2,
    note: '3 × 3 公尺、一座墳。勾「簡化」：格子從 8.5 公分改成 13 公分、土塊少一半（soil.js）。',
    tunes: [{ key: 'isSimple', name: '簡化' }],
    base: quality => ({ isSimple: QUALITY[quality].tile.isSimple }),
    usage: { material: 'dirt', label: '全部的土（含墓碑、火把等用到的）' },
    build: (variant, { isSimple }) => mergeParts(drain(soilSteps([[-1.5, 1.5, -1.5, 1.5]], [{ x: 0, z: -0.9, yaw: 0 }], seeded(variant), null, isSimple)).geometries.map(g => ['dirt', g])),
  },
  {
    id: 'tree',
    name: '中央大廳的大樹',
    count: 1,
    note: '整張地圖只有一棵。上面的樹冠在天花板上方，只有站在大廳往上看才看得到。',
    build() {
      const leaves = new VineBatch()
      const { parts } = drain(treeSteps(seeded(0), ROOM_HEIGHT * 1.5, leaves))
      return [...mergeParts(parts), ['canopy', leaves.toGeometry()]]
    },
  },
  { id: 'gate', name: '出口的鐵柵欄', count: 1, build: () => mergeParts(gateParts({ width: 4.9, height: 4.4 }).map(g => ['iron', g])) },
  { id: 'stairs', name: '出口的樓梯', count: 1, note: '10 公尺長的一段。', build: () => mergeParts(stairParts(seeded(0), { width: 4.3, length: 10, rise: 4.4, landing: 0, step: 0.3 })) },
  { id: 'puddle', name: '水窪', count: 3, note: '半徑 1 公尺。', build: variant => puddleParts(seeded(variant), [{ x: 0, z: 0, r: 1 }]) },
  { id: 'hallPool', name: '大水池與石柱', count: 1, note: '設定面板的「中央大廳」選「大水池」才會用到。', build: () => mergeParts([...poolParts(seeded(0), 3.4).parts, ...pillarParts(seeded(1), ROOM_HEIGHT * 2).parts]) },
]

const itemMaterials = new Map()

/** 遊戲物件（itemTypes.js）；materials = 地下城的材質 */
function itemEntry(type, materials, look) {
  const { name, materials: own, build, looks, setLook } = ITEM_TYPES[type]
  return {
    id: look ? `item_${type}_${look}` : `item_${type}`,
    name: look ? `${name}・${looks[look]}` : PROP_KINDS[type] ? `${name}・手上` : name, // 火把：牆上也有一種
    group: '可以拿的東西',
    count: 1,
    lift: 1, // 原點在重心：擺到地上
    build() {
      if (!itemMaterials.has(type)) itemMaterials.set(type, own ? own(materials) : materials)
      const object = build(itemMaterials.get(type))
      if (look) setLook(object, look)
      object.userData.materials = itemMaterials.get(type)
      return object
    },
  }
}

const EYE_HEIGHT = 1.65 // 玩家眼睛的高度（firstPersonController.js 的 eyeHeight）

/** 主角：跟遊戲一樣等比放大到眼睛剛好在 EYE_HEIGHT（avatar.js 的 update） */
export function createPerson() {
  const { root, joints, materials } = createExplorer()
  root.updateMatrixWorld(true)
  root.scale.setScalar(EYE_HEIGHT / (joints.head.getWorldPosition(V(0, 0, 0)).y + EYE))
  root.userData.materials = materials
  return root
}

/** @param {Record<string, THREE.Material>} materials 地下城的材質（textures.js、water.js） */
export function createModelList(materials) {
  const named = new Set(Object.values(PROPS).flatMap(Object.keys))
  const rest = Object.fromEntries(Object.keys(PROP_KINDS).filter(kind => !named.has(kind)).map(kind => [kind, kind])) // 新加的、還沒取中文名字的
  let slimes = null
  return [
    ...Object.entries({ ...PROPS, ...(Object.keys(rest).length ? { 其他擺設: rest } : {}) }).flatMap(([group, kinds]) => Object.entries(kinds).filter(([kind]) => PROP_KINDS[kind]).map(([kind, name]) => propEntry(kind, name, group))),
    ...SCENE.map(entry => ({ group: '房間', ...entry })),
    ...Object.keys(ITEM_TYPES).flatMap(type => [undefined, ...Object.keys(ITEM_TYPES[type].looks ?? {})].map(look => itemEntry(type, materials, look))),
    {
      id: 'explorer',
      name: '主角（探險修士）',
      group: '角色',
      count: 1,
      note: '第一人稱只看得到手與身體；多人遊戲時每個玩家一個。',
      build: createPerson,
    },
    {
      id: 'slime',
      name: '史萊姆',
      group: '角色',
      count: 1,
      note: '整張地圖最多 12 隻。',
      build() {
        slimes ??= new Slimes({ scene: new THREE.Scene() })
        const model = slimes.createModel()
        model.userData.materials = slimes.materials
        return model
      },
    },
  ].map(entry => ({ tunes: [], base: () => ({}), ...entry }))
}
