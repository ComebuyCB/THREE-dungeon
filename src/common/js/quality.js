/**
 * 畫質（選單裡切換）：只影響細緻程度與解析度，地下城的格局、擺設、碰撞都一樣
 *   pixelRatio：最多用螢幕的幾倍像素；scale：再縮小多少（0.7 = 長寬各 70%，再放大到全螢幕）
 *   tile：TileBuilder 的選項（石塊格子大小、藤蔓密度、碎石密度）
 * 低畫質另外會關掉反鋸齒（重新整理後生效）
 */
export const QUALITY = {
  low: { pixelRatio: 1, scale: 0.7, tile: { stoneDetail: 2.6, vineDensity: 0.35, pebbleDensity: 0.35 } },
  mid: { pixelRatio: 1, scale: 1, tile: { stoneDetail: 1.5, vineDensity: 0.65, pebbleDensity: 0.7 } },
  high: { pixelRatio: 2, scale: 1, tile: { stoneDetail: 1, vineDensity: 1, pebbleDensity: 1 } },
}
