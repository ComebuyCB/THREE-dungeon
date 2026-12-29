/**
 * 標題畫面的樣子：地下城的每一層一組（titleScene.js 用；key = main.js 的 floor）
 * 加一層：多寫一組（沒有寫的那一層用第 1 層的）；石牆、青苔、火光的樣子來自遊戲的材質與設定，這裡只管擺設
 *   x = 左右（畫面右邊 = +）、z = 離後面那道牆多遠（往鏡頭 = +），單位公尺；中間（|x| < 2）留給標題與按鈕
 *   seed：石牆、藤蔓、青苔的排法（跟玩家的種子碼無關）
 *   torches：後面的牆（S）、鏡頭後面的牆（N，照亮前面的擺設）火把的 x
 *   gateUp：拉起來的鐵柵欄，尖刺離地多高（null = 沒有）；門後面是往下的樓梯（entryStairs.js），全黑
 *   slime：史萊姆在哪、多大（null = 沒有）；vines：後面的牆垂下來的藤蔓 [x, 多長]
 *   props：propKinds.js 的種類、第幾款（variant）；修士像（statue_monk）前面連著水池，很佔位置
 */
export const TITLE_THEMES = {
  1: {
    seed: 4,
    torches: { S: [-3.2, 3.2], N: [0] },
    gateUp: 3.1,
    slime: { x: 2.55, z: 3.3, size: 0.72 },
    vines: [[-5.3, 2.4], [-4.2, 1.3], [-2.2, 1.2], [2.3, 1], [4.4, 1.5], [5.4, 2.6]],
    props: [
      { name: 'statue_knight', x: -4.7, z: 1.2, yaw: 0.22 },
      { name: 'statue_knight', variant: 1, x: 4.7, z: 1.2, yaw: -0.22 },
      { name: 'barrel', x: -4.2, z: 2.95, yaw: 0.4 },
      { name: 'barrel', variant: 1, x: -3.05, z: 3.05, yaw: 0.5 },
      { name: 'skeleton', variant: 1, x: -3.1, z: 0.75, yaw: 0.25 },
      { name: 'chest_ornate', x: 3.95, z: 2.9, yaw: -0.45 },
      { name: 'bookPile', x: 3.2, z: 1.1, yaw: 0.3 },
      { name: 'rock', variant: 2, x: -2.35, z: 2.1, yaw: 1, scale: 0.22 },
      { name: 'rock', variant: 5, x: 2.6, z: 0.75, yaw: 2, scale: 0.28 },
      { name: 'gravel', x: -3.7, z: 2.2, yaw: 0 },
      { name: 'gravel', variant: 1, x: -2.6, z: 1, yaw: 1 },
      { name: 'gravel', variant: 2, x: 2.6, z: 2.2, yaw: 2 },
      { name: 'gravel', variant: 3, x: 3.4, z: 0.9, yaw: 3 },
    ],
  },
}
