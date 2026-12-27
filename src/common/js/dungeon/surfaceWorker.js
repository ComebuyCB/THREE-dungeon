import { SURFACES } from './surfaces.js'

/** 在另一個執行緒畫表面（surfaces.js）：畫貼圖的時候標題畫面的按鈕、動畫才不會卡住。收到名稱 → 回傳三張圖 */
self.addEventListener('message', ({ data: name }) => {
  const maps = SURFACES[name]()
  self.postMessage({ name, maps }, Object.values(maps).map(map => map.buffer))
})
