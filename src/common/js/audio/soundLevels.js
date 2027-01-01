/**
 * 每個聲音各自的音量倍率（1 = 原本的大小）：設定面板「聲音 → 各個聲音的音量」可以邊聽邊調
 * 分組；組、組裡的聲音都照實際聽到的大小由大到小排（用預設值量的，改了倍率順序不會自己變）
 * play = 試聽（拿到 ItemSounds）；沒有 = 一直在播的環境音，直接聽就好
 * 每個聲音單獨播放時不超過 -15 dB；腳步聲另外在「玩家」裡調（總音量、走路 / 跑步 / 蹲走）
 */
export const SOUND_GROUPS = {
  '機關、寶箱': {
    gate: { name: '出口鐵柵欄', level: 1.4, play: s => s.gate(3.6, s.nearby()) },
    trap: { name: '陷阱', level: 1.7, play: s => s.trap() },
    unlock: { name: '開寶箱的鎖', level: 0.35, play: s => s.unlock() },
    chest: { name: '打開寶箱', level: 1, play: s => s.chest() },
  },
  '打擊、掉落（遊戲裡兩個一起響，配角會小一半；這裡一個一個聽）': {
    wood: { name: '木頭（火把、書）', level: 0.85, play: s => s.knockOn('wood', 1) },
    metal: { name: '鐵', level: 0.8, play: s => s.knockOn('metal', 1) },
    stone: { name: '石頭', level: 1, play: s => s.knockOn('stone', 1) },
    soil: { name: '泥土', level: 0.6, play: s => s.knockOn('soil', 1) },
    bottle: { name: '空瓶', level: 1.8, play: s => s.knockOn('bottle', 1) },
    bottleFull: { name: '裝滿的瓶子', level: 1.08, play: s => s.knockOn('bottleFull', 1) },
    sword: { name: '鐵劍：劍身（被打到、掉落）', level: 0.24, play: s => s.knockOn('sword', 1) },
    edge: { name: '鐵劍：劍刃砍到物體', level: 0.19, play: s => s.knockOn('edge', 1) },
    edgeFlesh: { name: '鐵劍：劍刃砍到生物', level: 0.34, play: s => s.knockOn('edgeFlesh', 1) },
    fist: { name: '拳頭', level: 0.6, play: s => s.knockOn('fist', 1) },
    person: { name: '人', level: 1, play: s => s.knockOn('person', 1) },
    slime: { name: '史萊姆', level: 0.6, play: s => s.knockOn('slime', 1) },
    slimeCore: { name: '史萊姆核心', level: 0.45, play: s => s.knockOn('slimeCore', 1) },
    crawl: { name: '倒地爬行', level: 0.2, play: s => s.crawl() },
    swing: { name: '揮劍', level: 1.1, play: s => s.swing(1) },
  },
  '技能、任務、怪物': {
    escape: { name: '逃生成功', level: 0.65, play: s => s.escape() },
    chime: { name: '完成任務', level: 0.85, play: s => s.chime() },
    squish: { name: '史萊姆跳', level: 3, play: s => s.squish(1) },
    cast: { name: '念咒語（點亮）', level: 0.2, play: s => s.cast() },
    rewind: { name: '時間回溯', level: 0.8, play: s => s.rewind() },
    block: { name: '格擋', level: 0.6, play: s => s.block() },
    backstab: { name: '背刺', level: 0.8, play: s => s.backstab() },
    page: { name: '翻書頁', level: 0.7, play: s => s.page() },
    mark: { name: '放標記', level: 0.8, play: s => s.mark() },
  },
  '瓶子、道具': {
    gulp: { name: '喝藥水', level: 0.6, play: s => s.gulp() },
    fillWater: { name: '裝聖水', level: 0.45, play: s => s.fill(true) },
    done: { name: '動作完成（啵）', level: 0.45, play: s => s.done() },
    pourSoil: { name: '倒土壤', level: 0.9, play: s => s.pour(false) },
    fillSoil: { name: '裝土壤', level: 0.4, play: s => s.fill(false) },
    pop: { name: '拔開瓶塞', level: 0.7, play: s => s.pop() },
    put: { name: '放下物品', level: 1.1, play: s => s.put() },
    pourWater: { name: '灑聖水', level: 0.42, play: s => s.pour(true) },
  },
  '火': {
    ignite: { name: '點火', level: 0.14, play: s => s.ignite() },
    extinguish: { name: '熄滅', level: 0.2, play: s => s.extinguish() },
    campfire: { name: '篝火、火盆（燃燒）', level: 1.6 },
    torch: { name: '火把（燃燒）', level: 1 },
    torchHeld: { name: '手上的火把（火把的幾倍）', level: 0.9 },
  },
  '環境': {
    outside: { name: '出口外面', level: 1 },
    rain: { name: '雨聲', level: 1 },
  },
}

/** 全部的聲音（不分組）：名字 → { name, level, play } */
export const SOUND_LEVELS = Object.assign({}, ...Object.values(SOUND_GROUPS))

/** 設定裡的欄位名稱（main.js 的 settings） */
export const levelKey = name => `sound_${name}`

/** 全部聲音的預設設定：{ sound_torch: 1, ... } */
export const levelDefaults = () => Object.fromEntries(Object.entries(SOUND_LEVELS).map(([name, { level }]) => [levelKey(name), level]))
