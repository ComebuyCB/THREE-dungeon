import { drawing } from './knowledgeDrawings.js'

/**
 * 打開下一層入口（出口的鐵柵欄）的方法：每座地下城用其中一種（questManager.js 依種子、第幾層挑，第 1、2 層不會一樣）
 *   goal：右邊「目標」的一行；total：要完成幾個；count(quests) = 現在完成幾個（東西拿走就變少，打開之後就不看了）
 *   isLeft：數量寫「剩 N」
 *   isPossible(quests)：這張地圖做不做得到；needsSlimes：多人沒有史萊姆，不會挑到
 *   pad：柵欄兩側的石座：'stone' = 放石化的史萊姆、'core' = 放史萊姆核心
 *   trace：對著柵欄按 E 查看，看到的痕跡；lines、foot、fact、draw：書裡寫的（格式同 knowledge.js）
 */
export const ENTRY_METHODS = {
  stones: {
    name: '石化史萊姆放到柵欄兩側',
    goal: '石化史萊姆搬上兩側石座', total: 2, pad: 'stone', needsSlimes: true, draw: drawing.stones,
    lines: ['鐵柵之前，左右有石座。', '尋常的石頭推不動它，', '唯有曾經活過的可以。', '', '以生命之土，', '覆於史萊姆之身。', '待其化石，', '一左一右，置於座上。'],
    foot: '兩尊守衛，一扇門',
    fact: '拿生命土壤（墓地發光的土）撒在史萊姆身上，牠會變成石頭。按 E 搬起來，把兩隻放到鐵柵欄兩側的圓形石座上。',
    trace: '柵欄兩側各有一塊圓形石座，上面留著又圓又重的壓痕，邊緣沾著乾掉的土。',
    isPossible: q => q.sources.some(s => s.type === 'lifeSoil'),
    count: q => q.pads.filter(pad => pad.isOn).length,
  },
  cores: {
    name: '史萊姆核心放到柵欄兩側',
    goal: '史萊姆核心放上兩側石座', total: 2, pad: 'core', needsSlimes: true, draw: drawing.cores,
    lines: ['鐵柵之前，左右有石座，', '座心各有一凹。', '', '凡無形之物死去，', '必留一核。', '', '取其二，填其凹，', '門自會認得。'],
    foot: '兩顆心，一扇門',
    fact: '打倒史萊姆（或用聖水融化）會留下史萊姆核心。撿兩顆，放到鐵柵欄兩側石座中間的凹洞。',
    trace: '柵欄兩側各有一塊石座，中間有個拳頭大的凹洞，摸起來黏黏的。',
    isPossible: () => true,
    count: q => q.pads.filter(pad => pad.isOn).length,
  },
  knight: {
    name: '鐵劍放到鐵甲騎士手上',
    goal: '把鐵劍交給鐵甲騎士', total: 1, draw: drawing.knight,
    lines: ['守門的騎士，', '至死未曾離開崗位。', '', '可惜他的劍，', '被人借去，不曾歸還。', '', '將鐵劍交回他的手中，', '他便會下令開門。'],
    foot: '身披鐵甲，雙手空空',
    fact: '找到全身鐵甲、手上沒有劍的騎士雕像，把鐵劍放到他手上。雕像房的石像手裡、寶藏房的大寶箱裡都有鐵劍。',
    trace: '鎖上刻著一名披著鐵甲的騎士，他的雙手空空的，像在等什麼。',
    isPossible: q => q.slots.some(s => s.kind === 'ironKnight'),
    count: q => q.slots.filter(s => s.kind === 'ironKnight' && s.item).length,
  },
  dark: {
    name: '熄滅出口房與走廊的火',
    goal: '熄滅出口房與走廊的火', isLeft: true, draw: drawing.dark,
    lines: ['此門畏光。', '', '門前一室，', '與相鄰的那一段走廊，', '凡牆上、地上之火，', '盡數熄滅。', '', '待黑暗完整，門自開。'],
    foot: '黑暗，才看得見出口',
    fact: '把鐵柵欄前面整個房間、還有緊鄰的那一格走廊，所有燒著的火把與火堆都熄滅（對著火按右鍵）。拿在手上的火把不算。',
    trace: '柵欄被火光照到的地方微微發燙，照不到光的地方，鎖似乎鬆了一些。',
    isPossible: q => q.exitFires.filter(fire => fire.isLit).length >= 2,
    total: q => q.exitFires.length,
    count: q => q.exitFires.filter(fire => !fire.isLit).length,
  },
  gifts: {
    name: '聖水、土壤放到書台桌',
    goal: '聖水、土壤放上同一張書台桌', total: 2, draw: drawing.gifts,
    lines: ['水，來自祈禱之池。', '土，來自無名之墓。', '', '兩者同置於一張書台，', '一左一右，', '門便聽得見。', '', '左右無妨，缺一不可。'],
    foot: '一水一土，同在一台',
    fact: '用空瓶裝一瓶聖水、一瓶生命土壤，放到圖書館同一張書台桌的左右兩側。',
    trace: '鎖上刻著一張書台，一邊刻著一滴水，另一邊刻著一抔土。',
    isPossible: q => q.lecterns.length > 0 && ['holyWater', 'lifeSoil'].every(type => q.sources.some(s => s.type === type)),
    count: q => Math.max(...q.lecterns.map(({ slots }) => ['holyWater', 'lifeSoil'].filter(type => slots.some(s => s.item?.type === type)).length)),
  },
  potions: {
    name: '兩張書台桌各放一瓶紅藥水',
    goal: '兩張書台桌各放一瓶紅藥水', total: 2, draw: drawing.potions,
    lines: ['兩名修士，各守一書。', '他們讀了一輩子，', '也渴了一輩子。', '', '為每人的書台，', '斟上一瓶紅藥水。', '', '他們會為你指路。'],
    foot: '兩張書台，兩瓶紅藥水',
    fact: '圖書館有兩張書台桌，每一張都放上一瓶紅色藥水。',
    trace: '鎖上刻著兩張書台，台上各有一只瓶子，凹槽裡殘留著紅色的藥漬。',
    isPossible: q => q.lecterns.length > 1,
    count: q => Math.min(2, q.lecterns.filter(({ slots }) => slots.some(s => s.item?.type === 'redPotion')).length),
    needs: 'redPotion', // 喝光了會在書台桌旁邊再出現（questManager.js 的 _supply）
  },
}
