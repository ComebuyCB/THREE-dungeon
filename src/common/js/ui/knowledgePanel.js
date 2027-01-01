import { CATEGORIES, COMMON, pagesOf } from '../quests/knowledge.js'
import { drawKnowledge } from '../quests/knowledgeDrawings.js'

const ART = { size: 560, r: 236 } // 插圖的畫布大小、插圖的半徑（像素）
const INK = '#2b1a16'
const TURN_REST = 250 // 滾輪翻一頁之後，幾毫秒內不再翻

/**
 * KnowledgePanel：Tab 畫面左邊的分頁「地圖」「見聞」，與見聞頁
 * - 左邊一排 = 得到的見聞（依分類），點了看右邊：插圖、白話說明、書裡的原文；「下一層入口」多一行進度
 * - 一本好幾個主題的（史萊姆、道具、地城）：一個主題一列，左邊小圖；不只一頁的：滾輪、左右的按鈕翻頁；內容比紙長的先捲到底才翻
 * - 新的有一個小點，看過就消失；分頁的名字旁邊也有
 */
export class KnowledgePanel {
  constructor(options) {
    const def = {
      tabEls: '.js-bag-tab', // 分頁的按鈕（data-tab = map、know）
      mapEl: '#bigMap',
      el: '.js-know',
      listEl: '.js-know-list',
      countEl: '.js-know-count',
      pageEl: '.js-know-page',
      quests: null, // QuestManager：known、entryOf
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)

    // 3. setup DOM cache
    this.tabEls = [...document.querySelectorAll(def.tabEls)]
    ;['mapEl', 'el', 'listEl', 'countEl', 'pageEl'].forEach(key => (this[key] = document.querySelector(def[key])))

    // 4. setup runtime state
    this.tab = 'map'
    this.news = new Set() // 還沒看過的（編號）
    this.shown = null // 正在看哪一篇
    this.page = 0 // 第幾頁（每一篇重新從第一頁開始）
    this.pageTime = 0 // 上次用滾輪翻頁的時間
    this.goal = null // 下一層入口的進度（QuestManager 的 onProgress）

    // 5. init
    this.bindEvents()
  }

  bindEvents() {
    this.tabEls.forEach(el => el.addEventListener('click', () => {
      el.blur() // 鍵盤留給遊戲
      this.open(el.dataset.tab)
    }))
    this.listEl.addEventListener('click', e => {
      const el = e.target.closest('button')
      if (!el) return
      el.blur()
      this.shown = el.dataset.id
      this.page = 0
      this.render()
    })
    this.pageEl.addEventListener('click', e => {
      const el = e.target.closest('button')
      if (el) this.turn(Number(el.dataset.step))
    })
    this.pageEl.addEventListener('wheel', e => {
      const { scrollTop, scrollHeight, clientHeight } = this.pageEl
      const isEnd = e.deltaY > 0 ? scrollTop + clientHeight >= scrollHeight - 2 : scrollTop <= 2
      if (!isEnd || performance.now() - this.pageTime < TURN_REST || !this.turn(Math.sign(e.deltaY))) return
      this.pageTime = performance.now()
      e.preventDefault()
    })
  }

  // public

  /** 換分頁 */
  open(tab) {
    this.tab = tab
    this.render()
  }

  /** 翻頁：step = 1 下一頁、-1 上一頁；沒有那一頁 = false */
  turn(step) {
    const entry = this.quests.entryOf(this.shown)
    if (!step || !entry || !pagesOf(entry)[this.page + step]) return false
    this.page += step
    this._showPage()
    return true
  }

  /** 新的地下城：known = 之前幾層得到的（都看過了） */
  reset() {
    this.news.clear()
    this.shown = null
    this.goal = null
    this.render()
  }

  /** 得到一篇：下次打開見聞就看到它 */
  add(id) {
    this.news.add(id)
    this.shown = id
    this.page = 0
    this.render()
  }

  setGoal(goal) {
    this.goal = goal
    if (this.shown === 'entry') this.render()
  }

  render() {
    const isKnow = this.tab === 'know'
    const isOpen = !!this.el.offsetParent || isKnow && document.body.classList.contains('is_bag')
    this.mapEl.hidden = isKnow
    this.el.hidden = !isKnow
    const ids = [...this.quests.known].filter(id => this.quests.entryOf(id))
    if (!ids.includes(this.shown)) {
      this.shown = ids.at(-1) ?? null
      this.page = 0
    }
    if (isKnow && isOpen) this.news.delete(this.shown)
    this.tabEls.forEach(el => {
      el.setAttribute('aria-selected', el.dataset.tab === this.tab)
      el.classList.toggle('is_new', el.dataset.tab === 'know' && this.news.size > 0)
    })
    if (!isKnow) return
    this.countEl.textContent = `一般見聞 ${ids.filter(id => COMMON.includes(id)).length}／${COMMON.length}`
    this.listEl.replaceChildren(...CATEGORIES.flatMap(category => {
      const list = ids.filter(id => this.quests.entryOf(id).category === category)
      return list.length ? [Object.assign(document.createElement('h3'), { textContent: category }), ...list.map(id => this._item(id))] : []
    }))
    this._showPage()
  }

  // internal

  _item(id) {
    const el = document.createElement('button')
    el.type = 'button'
    el.dataset.id = id
    el.textContent = this.quests.entryOf(id).title
    el.classList.toggle('is_selected', id === this.shown)
    el.classList.toggle('is_new', this.news.has(id))
    return el
  }

  _showPage() {
    const { pageEl, shown } = this
    pageEl.classList.toggle('is_empty', !shown)
    if (!shown) {
      pageEl.replaceChildren(Object.assign(document.createElement('p'), { textContent: '還沒有任何見聞。\n找到發光的華麗書本，拿在手上按右鍵閱讀。' }))
      return
    }
    const { title, fact, lines, draw, topics, number } = pagesOf(this.quests.entryOf(shown))[this.page]
    const artOf = draw => {
      const art = Object.assign(document.createElement('canvas'), { width: ART.size, height: ART.size })
      drawKnowledge(art.getContext('2d'), draw, ART.size / 2, ART.size / 2, ART.r, INK)
      return art
    }
    const add = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text, className })
    const list = topics ? [add('h3', title), ...topics.map(topic => this._topic(topic, artOf, add))] : [artOf(draw), add('h3', title), add('p', fact)]
    const { goal } = this
    if (shown === 'entry' && goal) list.push(add('p', goal.isDone ? '鐵柵欄已經打開了' : `目前 ${goal.progress}`, 'index_know-goal'))
    if (lines?.length) list.push(add('blockquote', lines.filter(Boolean).join('\n')))
    if (number) {
      const button = (text, step, label) => Object.assign(add('button', text), { type: 'button', ariaLabel: label, disabled: !pagesOf(this.quests.entryOf(shown))[this.page + step] })
      const nav = add('div', '', 'index_know-turn')
      nav.append(button('‹', -1, '上一頁'), add('span', number), button('›', 1, '下一頁'))
      nav.firstChild.dataset.step = -1
      nav.lastChild.dataset.step = 1
      list.push(nav)
    }
    pageEl.replaceChildren(...list)
    pageEl.scrollTop = 0
  }

  /** 一本好幾個主題的：左邊小圖，右邊名稱與白話說明（書裡的原文要打開書看） */
  _topic({ title, fact, draw }, artOf, add) {
    const el = add('section', '', 'index_know-topic')
    el.append(artOf(draw), add('h4', title), add('p', fact))
    return el
  }
}
