/**
 * 畫質（選單裡切換）：只影響細緻程度與解析度，地下城的格局、擺設、碰撞都一樣
 *   pixelRatio：最多用螢幕的幾倍像素；scale：再縮小多少（0.7 = 長寬各 70%，再放大到全螢幕）
 *   minScale：太慢時自動再降解析度，最低縮到多少（跟 scale 一樣 = 不自動降）；isBakedLight：固定的火光先算好（lightVolume.js）
 *   tile：TileBuilder 的選項（石塊格子大小、藤蔓密度、碎石密度、isSimple = 減面）
 * 低畫質另外會關掉反鋸齒（重新整理後生效）
 */

/** 低、中畫質：跑不到 25 fps 就再把解析度調低，跑得動再調回來（main.js 的 _adaptScale） */
export const ADAPT = { step: 0.05, slow: 1 / 25, fast: 1 / 38, wait: 1, waitUp: 6 } // 每次調多少、每個畫面超過／低於幾秒就調低／調高、看幾秒的平均（調高要等久一點，才不會來回跳）

export const QUALITY_NAMES = { low: '低', mid: '中', high: '高' }

export const QUALITY = {
  low: { pixelRatio: 1, scale: 0.7, minScale: 0.5, isBakedLight: true, tile: { stoneDetail: 2.6, vineDensity: 0.35, pebbleDensity: 0.35, isSimple: true } },
  mid: { pixelRatio: 1, scale: 1, minScale: 0.75, isBakedLight: true, tile: { stoneDetail: 1.5, vineDensity: 0.65, pebbleDensity: 0.7, isSimple: false } },
  high: { pixelRatio: 2, scale: 1, minScale: 1, isBakedLight: false, tile: { stoneDetail: 1, vineDensity: 1, pebbleDensity: 1, isSimple: false } },
}
