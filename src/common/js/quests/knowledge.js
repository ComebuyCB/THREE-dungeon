import { drawing } from './knowledgeDrawings.js'

/**
 * 見聞：讀華麗書本得到的知識（按 Tab 的「見聞」看）
 *   category：分類；title：名稱（得到時的提示，10 個字以內）；lines：書的左頁（最多 8 行、每行最多 12 個字）；foot：右頁插圖下面一行
 *   fact：見聞頁上的白話說明，只寫習性，不寫數值（幾公尺、幾秒、幾倍）；draw：插圖（knowledgeDrawings.js）
 *   topics：一本寫好幾個主題的（史萊姆、武器、道具、地城，一類一本）：每個主題有自己的 title、lines、foot、fact、draw；打開的書左右各一個，多的翻下一頁（滾輪）
 * 分類是「技能」的 = 學技能用的書（編號 = skills/skills.js 的 SKILLS），每座地下城每一種都有一本；配方每座不一樣，寫在最前面（skillPage）
 * 「下一層入口」每座地下城不一樣（entryMethods.js），不在這裡
 */
export const CATEGORIES = ['入口', '技能', '怪物', '武器', '道具', '地城']

export const KNOWLEDGE = {
  light: {
    category: '技能', title: '點亮', draw: drawing.seal,
    lines: ['獻在書台兩側。', '', '將此書置於中央，', '書頁自明。默念五息，', '便借得火焰之名。'],
    foot: '凡火已熄，應聲復燃',
    fact: '之後按 X，點亮整個房間的火。',
  },
  tireless: {
    category: '技能', title: '無限精力', draw: drawing.tireless,
    lines: ['獻在書台兩側。', '', '將此書置於中央。', '血肉將記得大地，', '雙腿不再知道疲倦。'],
    foot: '奔跑，直到盡頭',
    fact: '之後跑步不再消耗體力。',
  },
  sense: {
    category: '技能', title: '感知', draw: drawing.sense,
    lines: ['獻在書台兩側。', '', '將此書置於中央。', '你踏進的每一間房，', '都會向你敞開。'],
    foot: '不看，也知道',
    fact: '之後走進房間，地圖就顯示整間與裡面所有的東西，還有相通的地方。',
  },
  rewind: {
    category: '技能', title: '時間回溯', draw: drawing.rewind,
    lines: ['獻在書台兩側。', '', '將此書置於中央。', '走過的路，', '便能再走回去。'],
    foot: '片刻之前的自己',
    fact: '之後按 Z，沿著走過的路退回一小段。',
  },
  swordsman: {
    category: '技能', title: '劍聖', draw: drawing.swordsman,
    lines: ['獻在書台兩側。', '', '將此書置於中央。', '手中有劍時，', '一息之間，可斬兩次。'],
    foot: '舉得越高，落得越重',
    fact: '之後右手拿著劍：點左鍵連砍兩下；按住左鍵把劍舉高，放開往下重劈，按越久越痛；按住右鍵格擋前方的攻擊。按住中鍵投擲時劍尖朝前，會刺傷打到的對象。',
  },
  slime: {
    category: '怪物', title: '史萊姆',
    topics: [
      {
        title: '基礎習性', draw: drawing.eye,
        lines: ['靠光看人，只看前方。', '暗處與不動的，看不見。', '', '聽得見腳步與響動，', '蹲著走，便是無聲。', '', '地上的瓶子與書，', '它吞下，便會長大。'],
        foot: '有積水的地方，就有它',
        fact: '只看得到正前方，你站的地方越暗，牠越難看到你；離遠一點站著不動，也不會被發現。走路、跑步、敲到東西牠都聽得到，蹲著走沒有聲音。會吞掉地上的瓶子與書，消化後變大、變強。中央大廳潮濕的地方會不時冒出新的。',
      },
      {
        title: '對抗方法', draw: drawing.counter,
        lines: ['灑上聖水，', '它便消滅，只留一顆核。', '', '撒上生命之土，', '它便化為石頭。', '', '往遠處丟一樣東西，', '它會離開去看。'],
        foot: '不必硬碰硬',
        fact: '聖水：灑在牠身上會馬上消滅，留下史萊姆核心。生命土壤：撒在牠身上會變成石頭。丟東西到遠處可以把牠引開。被追的時候，牠會跑到最後看到你的地方：先離開牠的視線，再蹲著走開，就能甩掉。',
      },
    ],
  },
  tools: {
    category: '道具', title: '道具手札',
    topics: [
      {
        title: '聖水', draw: drawing.pool,
        lines: ['修士祈禱之處，', '池水終年不涸。', '', '以空瓶取之，', '灑向無形之物，', '頃刻消融，', '只留下一顆核。'],
        foot: '取之不盡',
        fact: '拿空瓶對著祈禱雕像的水池按 E，可以一直裝。對著史萊姆按住右鍵灑出去，它會馬上融化，留下史萊姆核心。',
      },
      {
        title: '生命土壤', draw: drawing.grave,
        lines: ['墓前發光的土，', '記得活著的感覺。', '', '撒在會動的東西上，', '它便化為石頭，', '再也不會醒來。', '', '石頭，是可以搬的。'],
        foot: '土會慢慢長回來',
        fact: '拿空瓶對著墓地發光的土按 E 裝起來，過一陣子會再長出來。撒在史萊姆身上，牠會變成石頭：按 E 可以搬走，也能踩上去。',
      },
    ],
  },
  weapons: {
    category: '武器', title: '武器手札',
    topics: [
      {
        title: '騎士的劍', draw: drawing.sword,
        lines: ['石像握著真正的鐵劍。', '它不會介意你借走。', '', '赤手空拳，', '要打上許久的東西，', '有了劍，便快得多。', '', '大寶箱裡，也有一把。'],
        foot: '借劍，要還',
        fact: '雕像房有一座石像握著真的鐵劍，寶藏房的大寶箱裡也有一把。拿在右手揮擊，比空手痛得多。',
      },
    ],
  },
  dungeon: {
    category: '地城', title: '地城手札',
    topics: [
      {
        title: '會沉的石板', draw: drawing.trap,
        lines: ['地上有塊石板，', '比旁邊的略高一些。', '', '踩下去，它便沉了。', '不多時，', '滿室燈火盡滅。', '', '唯手中之火不滅。'],
        foot: '黑暗也可以是助力',
        fact: '房間裡稍微凸起的石板是陷阱，踩到之後不久，整個房間的火都會熄滅。拿在手上的火把不受影響。',
      },
      {
        title: '火種', draw: drawing.flame,
        lines: ['熄滅的火把並未死去，', '只是睡著了。', '', '靠近另一團火，', '它就會醒來。', '', '火把可以取下，', '也可以放回任何空座。'],
        foot: '火，從不嫌多',
        fact: '拿著熄滅的火把，對著燒著的火把、篝火或火盆按右鍵就能點燃；反過來，拿著燒著的火把也能點燃牆上的。對著火按右鍵也可以把它熄滅。',
      },
    ],
  },
}

/** 一般見聞（技能以外）的編號 */
export const COMMON = Object.keys(KNOWLEDGE).filter(id => KNOWLEDGE[id].category !== '技能')

/** 配方寫在書裡的樣子：name = 白話、line = 書的左頁 */
const BOTTLES = {
  holyWater: { name: '聖水', line: '以祈禱之池的聖水' },
  lifeSoil: { name: '生命土壤', line: '以有生命氣息的土' },
  redPotion: { name: '紅色藥水', line: '以紅色的藥' },
}

const skillPages = new Map() // 一樣的配方 = 同一個物件（書頁的貼圖認物件，magicBook.js 的 pageMaterials）
/** 技能的書：加上這座地下城的配方（兩瓶的種類） */
export function skillPage(id, recipe) {
  const key = [id, ...recipe].join()
  if (!skillPages.has(key)) {
    const { lines, fact, ...rest } = KNOWLEDGE[id]
    const [a, b] = recipe.map(type => BOTTLES[type])
    skillPages.set(key, {
      ...rest,
      lines: [...(a === b ? [`${a.line}兩瓶，`] : [`${a.line}，`, `${b.line}，`]), ...lines],
      fact: `配方：${a.name}＋${b.name}。把這本書放到書台桌中間、兩側放上兩瓶，書會發光，對著書按 E 學會（書會燒掉）。${fact}`,
    })
  }
  return skillPages.get(key)
}

/** 一篇見聞的每一頁（打開的書 = 左右兩面）；只有一頁的 = 它自己 */
export function pagesOf(entry) {
  return entry.pages ?? [entry]
}
// 好幾個主題的：兩個一組排成左右兩面；不只一頁的多寫第幾頁
Object.values(KNOWLEDGE).filter(entry => entry.topics).forEach(entry => {
  const count = Math.ceil(entry.topics.length / 2)
  entry.pages = Array.from({ length: count }, (_, k) => ({ title: entry.title, topics: entry.topics.slice(k * 2, k * 2 + 2), number: count > 1 ? `${k + 1}／${count}` : '' }))
})
