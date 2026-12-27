import { tableParts, plankPileParts, leaningPlanksParts, barrelParts, crateParts } from './furniture.js'
import { skeletonParts } from './skeleton.js'
import { statueParts, tombParts, shovelParts } from './monuments.js'
import { lampPostParts, torchParts, bracketParts, sconceParts, brazierParts, campfireParts } from './fires.js'
import { boulderParts, rockParts, blockParts, gravelParts } from './rocks.js'
import { chestParts } from './chest.js'
import { bookshelfParts, bookPileParts, readingDeskParts } from './library.js'

/**
 * 每種擺設：總共幾款（count）、怎麼做出一款（make(rng, 第幾款)）；propPool.js 用
 * 款式跟地下城的種子無關，所以選單時就先全部做好（TileBuilder.prepareSteps），走到新的房間才不會頓一下
 */
export const PROP_KINDS = {
  rock: { count: 14, make: rng => rockParts(rng, 4) },
  stone: { count: 14, make: rng => rockParts(rng, 3) },
  pebble: { count: 18, make: rng => rockParts(rng, 1) },
  boulder: { count: 10, make: boulderParts },
  slab: { count: 6, make: rng => blockParts(rng, true) },
  block: { count: 6, make: rng => blockParts(rng, false) },
  gravel: { count: 6, make: gravelParts },
  bracket: { count: 4, make: bracketParts },
  torch: { count: 4, make: rng => torchParts(rng, true) },
  deadTorch: { count: 4, make: rng => torchParts(rng, false) },
  sconce: { count: 3, make: rng => sconceParts(rng, false) },
  blueSconce: { count: 3, make: rng => sconceParts(rng, true) },
  lampPost: { count: 3, make: lampPostParts },
  campfire: { count: 3, make: rng => campfireParts(rng, true) },
  coldCampfire: { count: 3, make: rng => campfireParts(rng, false) },
  brazier: { count: 2, make: brazierParts },
  chest_iron: { count: 4, make: rng => chestParts(rng, 'iron') },
  chest_ornate: { count: 4, make: rng => chestParts(rng, 'ornate') },
  chest_big: { count: 1, make: rng => chestParts(rng, 'big') },
  skeleton: {
    count: 12,
    make: rng => {
      const { parts, ...rest } = skeletonParts(rng)
      return { parts: parts.map(g => ['bone', g]), ...rest }
    },
  },
  statue_knight: { count: 3, make: (rng, variant) => statueParts('knight', rng, variant) },
  statue_monk: { count: 3, make: (rng, variant) => statueParts('monk', rng, variant) },
  // 特殊雕像（任務）：各一款
  ...Object.fromEntries(['fountain', 'swordKnight', 'ironKnight', 'scholar'].map(kind => [`statue_${kind}`, { count: 1, make: rng => statueParts(kind, rng) }])),
  tomb: { count: 18, make: tombParts },
  shovel: { count: 3, make: shovelParts },
  table: { count: 12, make: (rng, k) => tableParts(['collapsed', 'toppled', 'whole', 'broken'][k % 4], rng) },
  plankPile: { count: 6, make: plankPileParts },
  leaningPlanks: { count: 6, make: leaningPlanksParts },
  barrel: { count: 8, make: (rng, k) => barrelParts(['standing', 'toppled', 'standing', 'broken'][k % 4], rng) },
  crate: { count: 6, make: crateParts },
  bookshelf: { count: 8, make: bookshelfParts },
  readingDesk: { count: 6, make: readingDeskParts },
  bookPile: { count: 8, make: bookPileParts },
}
