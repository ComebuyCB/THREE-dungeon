import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { openBook } from '../dungeon/shrines.js'
import { KNOWLEDGE } from '../quests/knowledge.js'
import { drawKnowledge } from '../quests/knowledgeDrawings.js'

/**
 * 華麗書本（itemTypes.js 的 magicBook）：闔上的、打開的是同一個物件，用 setBook 切換
 * - 闔上：深紫色的皮革封面、金色的包角與扣環，中間一顆發光的寶石，外圈一道發光的法陣；原點在中心，平放（封面朝 +y）
 * - 打開：原點在封面中間，書頁朝 +y，讀的人在 +z 那一側（書台桌上、拿在手上閱讀）；第一次打開才做模型
 * - 每一本寫的不一樣（content = quests/knowledge.js 的一頁，pagesOf）：書頁的貼圖、材質打開時才做，一樣的內容共用（pageMaterials）
 * - 讀過的內容：寶石、法陣不再發光（setBook 的 isDull）
 * - 三種外觀（setBook 的 kind，questManager.js 的 bookKind）：common = 紫色、金色包角、法陣；skill = 技能的書：深藍色、銀框、八芒星；entry = 寫著下一層入口的書：暗紅色、鐵條、柵欄門
 */

const [W, T, D] = [0.24, 0.065, 0.32] // 闔上：寬（x）、厚（y）、高（z）
const OPEN = { w: 0.46, h: 0.31 } // 打開：兩頁加起來多寬（x）、多高（z）
export const BOOK_SIZE = { w: W, t: T, d: D }

/** 每一種外觀用哪些材質（bookMaterials 的名稱）、封面的圖案 */
const KINDS = {
  common: { leather: 'leather', metal: 'gold', gem: 'gem', rune: 'rune', emblem: circleEmblem },
  skill: { leather: 'leatherSkill', metal: 'silver', gem: 'gemSkill', rune: 'runeSkill', emblem: starEmblem },
  entry: { leather: 'leatherEntry', metal: 'iron', gem: 'gemEntry', rune: 'runeEntry', emblem: gateEmblem },
}
/** common 以外的外觀（背包圖示、viewer 用） */
export const BOOK_LOOKS = { skill: '技能', entry: '下一層入口' }

const PAGE = { w: 768, h: 1024 } // 一頁的貼圖（像素）
const INK = '#140a12'
const FONT = '"Noto Serif TC", serif'

/** 書頁的貼圖：isInk = 黑底、只有字與插圖（發光用），不然 = 紙 + 墨水 */
function pageTexture(content, isInk) {
  const canvas = Object.assign(document.createElement('canvas'), { width: PAGE.w * 2, height: PAGE.h })
  const texture = Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 })
  const draw = () => {
    const ctx = canvas.getContext('2d')
    if (isInk) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, PAGE.w * 2, PAGE.h)
    } else drawPaper(ctx)
    drawInk(ctx, content, isInk ? '#fff' : INK)
    texture.needsUpdate = true
  }
  draw()
  // 字型還沒下載好：先用系統的字，好了再重畫
  const topics = content.topics ?? [content]
  const titles = topics.map(topic => topic.title).join('')
  const all = [content.title, titles, ...topics.flatMap(topic => [...topic.lines, topic.foot]), content.number].join('')
  Promise.all([document.fonts.load(`600 48px ${FONT}`, all), document.fonts.load(`900 48px ${FONT}`, titles)]).then(draw, () => {})
  return texture
}

const pages = new Map() // content → 書頁的材質
/**
 * 打開的書頁的材質（用到才做）：open = 不發光、glow = 字與插圖發光（書台桌可以學技能時）、
 * read = 拿在手上讀（暗處也看得清楚；受光比較少，旁邊拿著火把也不會一片白）
 * onCreate(material) = 剛做好（接上火把的燈光）
 */
export function pageMaterials(content, onCreate) {
  if (pages.has(content)) return pages.get(content)
  const made = {}
  const use = (name, make) => (made[name] ??= make())
  const paper = () => use('paper', () => pageTexture(content, false))
  const page = (name, options) => use(name, () => {
    const material = new THREE.MeshStandardMaterial({ map: paper(), roughness: 0.9, ...options() })
    onCreate?.(material)
    return material
  })
  const result = {
    get open() {
      return page('open', () => ({}))
    },
    get glow() {
      return page('glow', () => ({ emissiveMap: pageTexture(content, true), emissive: new THREE.Color(0.12, 0.42, 1.5), emissiveIntensity: 1.2 }))
    },
    get read() {
      return page('read', () => ({ color: 0x8c8c8c, emissiveMap: paper(), emissive: new THREE.Color(1, 0.95, 0.85), emissiveIntensity: 0.28 }))
    },
  }
  pages.set(content, result)
  return result
}

/** 舊紙：邊緣、書縫比較暗 */
function drawPaper(ctx) {
  const { w, h } = PAGE
  ctx.fillStyle = '#cdbf9a'
  ctx.fillRect(0, 0, w * 2, h)
  ;[0, w].forEach(x => {
    const edge = ctx.createRadialGradient(x + w / 2, h / 2, h * 0.25, x + w / 2, h / 2, h * 0.72)
    edge.addColorStop(0, 'rgba(90, 58, 24, 0)')
    edge.addColorStop(1, 'rgba(90, 58, 24, .5)')
    ctx.fillStyle = edge
    ctx.fillRect(x, 0, w, h)
  })
}

/** 空白的那一面中間的花紋：菱形、兩邊的捲線 */
const ornament = ctx => {
  ctx.fill(new Path2D('M0 -.14 L.1 0 L0 .14 L-.1 0 Z'))
  ;[-1, 1].forEach(s => ctx.stroke(new Path2D(`M${s * 0.2} 0 C${s * 0.45} -.22 ${s * 0.7} .22 ${s} 0 M${s * 0.28} .12 Q${s * 0.5} .2 ${s * 0.62} .06`)))
}

/** 一個主題一面（上面小圖、下面字），右邊沒有主題 = 一個小花紋；只有技能的書橫跨兩面：左邊字、右邊大圖 */
function drawInk(ctx, content, color) {
  const { w, h } = PAGE
  const { topics = [content], number } = content
  Object.assign(ctx, { fillStyle: color, strokeStyle: color, textAlign: 'center', textBaseline: 'middle' })
  const write = (text, size, x, y, weight = 600) => {
    ctx.font = `${weight} ${size}px ${FONT}`
    ctx.fillText(text, x, y)
  }
  const isWide = content.category === '技能'
  topics.forEach(({ title, lines, foot, draw }, side) => {
    const x = w * (side + 0.5)
    write(title, isWide ? 92 : 74, x, isWide ? 130 : 112, 900)
    ctx.fillRect(x - 190, isWide ? 205 : 170, 380, 4)
    if (!isWide) {
      drawKnowledge(ctx, draw, x, 325, 125, color)
      lines.forEach((line, k) => write(line, 48, x, 505 + k * 58))
    } else {
      lines.forEach((line, k) => write(line, 54, x, 290 + k * 84))
      drawKnowledge(ctx, draw, w * 1.5, h * 0.44, 275, color)
      write(foot, 50, w * 1.5, h - 150)
    }
  })
  if (!isWide && topics.length < 2) {
    ctx.globalAlpha = 0.4
    drawKnowledge(ctx, ornament, w * 1.5, h / 2, 150, color)
    ctx.globalAlpha = 1
  }
  if (content.topics) write(content.title, 34, w / 2, 46) // 整本的名稱
  if (number) write(number, 36, w * 1.5, h - 60)
}

export function bookMaterials() {
  return {
    leather: new THREE.MeshStandardMaterial({ color: 0x3a1f4a, emissive: 0x0c0414, roughness: 0.7 }),
    pages: new THREE.MeshStandardMaterial({ color: 0xcdbf9a, roughness: 0.9 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xc9a24a, emissive: 0x1a1204, roughness: 0.35, metalness: 0.75 }),
    gem: new THREE.MeshStandardMaterial({ color: 0xb07cff, emissive: 0x7a3cff, emissiveIntensity: 1.4, roughness: 0.15 }),
    rune: new THREE.MeshBasicMaterial({ color: 0xb98cff, fog: false }),
    // 技能的書
    leatherSkill: new THREE.MeshStandardMaterial({ color: 0x1a4a9c, emissive: 0x051840, /* 火把的光沒有藍色：自己亮一點才看得出是藍的 */ roughness: 0.6 }),
    silver: new THREE.MeshStandardMaterial({ color: 0xb4c6e4, emissive: 0x1c2c48, roughness: 0.3, metalness: 0.7 }),
    gemSkill: new THREE.MeshStandardMaterial({ color: 0x4ab4ff, emissive: 0x1c84ff, emissiveIntensity: 1.5, roughness: 0.15 }),
    runeSkill: new THREE.MeshBasicMaterial({ color: 0x3aa8ff, fog: false }),
    // 寫著下一層入口的書
    leatherEntry: new THREE.MeshStandardMaterial({ color: 0x4a120e, emissive: 0x0c0202, roughness: 0.8 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x4c4744, emissive: 0x060505, roughness: 0.5, metalness: 0.6 }),
    gemEntry: new THREE.MeshStandardMaterial({ color: 0xff9430, emissive: 0xff5a08, emissiveIntensity: 1.4, roughness: 0.15 }),
    runeEntry: new THREE.MeshBasicMaterial({ color: 0xff8418, fog: false }),
    // 讀過了：不再發光
    gemDull: new THREE.MeshStandardMaterial({ color: 0x4a3a60, roughness: 0.25 }),
    runeDull: new THREE.MeshStandardMaterial({ color: 0x6a5a3a, roughness: 0.5, metalness: 0.6 }),
  }
}

const box = (w, h, d, material) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)

/** 闔上的書；打開的模型等 setBook 要用時才做 */
export function buildBook(materials) {
  const group = new THREE.Group()
  const closed = new THREE.Group()
  group.add(closed)
  const frame = new THREE.Mesh(new THREE.BoxGeometry(W + 0.03, T + 0.02, D + 0.02), new THREE.MeshBasicMaterial({ color: 0xffc46b, side: THREE.BackSide }))
  frame.name = 'outline'
  frame.visible = false
  closed.add(frame)
  group.userData = { closed, cover: null, opened: null, state: 'closed', kind: null, materials, shines: [], isDull: false, pages: null }
  setLook(group, 'common')
  return group
}

/** 換成哪一種外觀（KINDS） */
export function setLook(object, kind) {
  const data = object.userData
  if (data.kind === kind) return
  ;[data.cover, data.opened].forEach(old => {
    old?.removeFromParent()
    old?.traverse(({ geometry }) => geometry?.dispose())
  })
  const { materials } = data
  const { gem, rune } = KINDS[kind]
  const cover = buildCover(materials, kind)
  data.closed.add(cover)
  const shines = cover.children.filter(({ material }) => [materials[gem], materials[rune]].includes(material)).map(mesh => ({ mesh, on: mesh.material, off: mesh.material === materials[gem] ? materials.gemDull : materials.runeDull }))
  Object.assign(data, { kind, cover, shines, opened: null, state: 'closed', isDull: false, pages: null })
  data.closed.visible = true
}

/** 闔上的樣子：封面、書背、書頁、包角、扣環，加上封面的圖案 */
function buildCover(materials, kind) {
  const [leather, metal, gem, rune] = ['leather', 'metal', 'gem', 'rune'].map(key => materials[KINDS[kind][key]])
  const group = new THREE.Group()
  const add = (mesh, x = 0, y = 0, z = 0) => {
    mesh.position.set(x, y, z)
    group.add(mesh)
  }
  add(box(W, 0.008, D, leather), 0, T / 2 - 0.004, 0) // 封面
  add(box(W, 0.008, D, leather), 0, -T / 2 + 0.004, 0) // 封底
  add(box(0.014, T, D, leather), -W / 2 + 0.007, 0, 0) // 書背
  add(box(W - 0.02, T - 0.014, D - 0.014, materials.pages), 0.004, 0, 0) // 書頁
  KINDS[kind].emblem({ add, metal, gem, rune })
  return group
}

/** 四個角包住；size = 多大 */
const corners = (add, metal, size) => [-1, 1].forEach(sz => [-1, 1].forEach(sx => add(box(size, T + 0.004, size, metal), sx * (W / 2 + 0.004 - size / 2), 0, sz * (D / 2 + 0.004 - size / 2))))
const ring = (r, tube, material, sides = 40) => new THREE.Mesh(new THREE.TorusGeometry(r, tube, 6, sides).rotateX(Math.PI / 2), material)

/** 一般的書：兩條金邊，中間法陣與寶石 */
function circleEmblem({ add, metal, gem, rune }) {
  const y = T / 2 + 0.002
  corners(add, metal, 0.04)
  add(box(0.03, T * 0.6, 0.05, metal), W / 2 + 0.006, 0, 0) // 扣環
  ;[-1, 1].forEach(s => add(box(0.012, 0.004, D - 0.06, metal), s * (W / 2 - 0.04), T / 2 + 0.001, 0))
  add(ring(0.07, 0.0035, rune), 0, y, 0)
  add(ring(0.052, 0.002, rune, 32), 0, y, 0)
  for (let k = 0; k < 6; k++) add(new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.002, 0.05).rotateY((k / 6) * Math.PI * 2).translate(Math.sin((k / 6) * Math.PI * 2) * 0.062, 0, Math.cos((k / 6) * Math.PI * 2) * 0.062), rune), 0, y, 0)
  add(new THREE.Mesh(new THREE.OctahedronGeometry(0.022).scale(1, 0.55, 1), gem), 0, T / 2 + 0.01, 0)
}

/** 技能的書：一圈銀框，中間八芒星（兩個轉 45 度的方形）與圓寶石，上下各一顆小星；兩個扣環 */
function starEmblem({ add, metal, gem, rune }) {
  const y = T / 2 + 0.002
  const [x, z] = [W / 2 - 0.016, D / 2 - 0.016]
  corners(add, metal, 0.03)
  ;[-1, 1].forEach(s => {
    add(box(0.01, 0.006, D - 0.03, metal), s * x, y, 0)
    add(box(W - 0.03, 0.006, 0.01, metal), 0, y, s * z)
    add(box(0.03, T * 0.5, 0.026, metal), W / 2 + 0.006, 0, s * 0.075) // 扣環
    add(new THREE.Mesh(new THREE.OctahedronGeometry(0.013).scale(0.6, 0.3, 1.3), rune), 0, y, s * 0.115)
  })
  ;[0, Math.PI / 4].forEach(a => {
    const square = ring(0.076, 0.003, rune, 4)
    square.geometry.rotateY(a)
    add(square, 0, y, 0)
  })
  add(ring(0.034, 0.004, metal, 28), 0, y, 0)
  add(new THREE.Mesh(new THREE.SphereGeometry(0.027, 20, 12).scale(1, 0.5, 1), gem), 0, y, 0)
}

/** 寫著下一層入口的書：上下兩條鐵箍（繞到書背、釘著鉚釘），中間一座拱門，裡面是鐵柵欄，門頂一顆寶石 */
function gateEmblem({ add, metal, gem, rune }) {
  const y = T / 2 + 0.002
  corners(add, metal, 0.026)
  ;[-1, 1].forEach(s => {
    add(box(W + 0.006, T + 0.006, 0.024, metal), 0, 0, s * 0.112)
    ;[-0.085, 0, 0.085].forEach(x => add(new THREE.Mesh(new THREE.SphereGeometry(0.0065, 10, 6), metal), x, T / 2 + 0.004, s * 0.112))
  })
  add(box(0.03, T * 0.7, 0.036, metal), W / 2 + 0.006, 0, 0) // 扣環
  const [r, top, bottom] = [0.062, -0.02, 0.085] // 拱門：半圓的半徑、圓心、門檻（z，書的上面是 -z）
  add(new THREE.Mesh(new THREE.TorusGeometry(r, 0.0045, 6, 24, Math.PI).rotateX(-Math.PI / 2), rune), 0, y, top)
  ;[-1, 1].forEach(s => add(box(0.009, 0.006, bottom - top, rune), s * r, y, (top + bottom) / 2))
  ;[-0.031, 0, 0.031].forEach(x => {
    const from = top - Math.sqrt(r * r - x * x)
    add(box(0.0055, 0.004, bottom - 0.012 - from, rune), x, y, (from + bottom - 0.012) / 2)
    add(new THREE.Mesh(new THREE.ConeGeometry(0.006, 0.014, 6).rotateX(Math.PI / 2), rune), x, y, bottom - 0.005) // 尖刺
  })
  ;[0, 0.045].forEach(z => add(box(r * 2, 0.004, 0.005, rune), 0, y, z))
  add(new THREE.Mesh(new THREE.OctahedronGeometry(0.014).scale(1, 0.6, 1), gem), 0, y + 0.004, top - r)
}

/**
 * 換樣子：'closed'（闔上）、'open'、'glow'、'read'（打開，書頁的材質 = pages，見 pageMaterials）
 * kind = 外觀（KINDS）；spread = 翻開多少（0 ~ 1，左右慢慢張開）；isDull = 讀過了：寶石、法陣不再發光
 */
export function setBook(object, state, { pages = null, spread = 1, isDull = false, kind = 'common' } = {}) {
  const data = object.userData
  setLook(object, kind)
  if (data.isDull !== isDull) {
    data.isDull = isDull
    data.shines.forEach(({ mesh, on, off }) => (mesh.material = isDull ? off : on))
  }
  if (state !== 'closed' && data.opened) data.opened.scale.x = 0.45 + 0.55 * spread
  if (data.state === state && data.pages === pages) return
  Object.assign(data, { state, pages })
  data.closed.visible = state === 'closed'
  if (state === 'closed') {
    if (data.opened) data.opened.visible = false
    return
  }
  if (!data.opened) object.add((data.opened = buildOpened(data.materials, pages[state], data.kind)))
  data.opened.visible = true
  data.opened.getObjectByName('text').material = pages[state]
}

/** 打開的書：封面與包角跟闔上時一樣，左右兩疊書頁（openBook），上面蓋一層有字的頁面 */
function buildOpened(materials, page, kind = 'common') {
  const [leather, metal] = [materials[KINDS[kind].leather], materials[KINDS[kind].metal]]
  const group = new THREE.Group()
  const { w, h } = OPEN
  const add = (mesh, x = 0, y = 0, z = 0) => {
    mesh.position.set(x, y, z)
    group.add(mesh)
  }
  const [cover, ...stacks] = openBook(w, h)
  cover.dispose()
  add(box(w + 0.01, 0.012, h + 0.01, leather))
  add(box(0.05, 0.018, h + 0.012, leather), 0, -0.002, 0) // 書背
  ;[-1, 1].forEach(sz => [-1, 1].forEach(sx => add(box(0.04, 0.018, 0.04, metal), sx * (w / 2 - 0.013), 0, sz * (h / 2 - 0.013)))) // 包角
  const stack = mergeGeometries(stacks)
  stacks.forEach(g => g.dispose())
  add(new THREE.Mesh(stack, materials.pages))
  const faces = [-1, 1].map(s => {
    const g = new THREE.PlaneGeometry(w * 0.47, h * 0.93, 12, 1).rotateX(-Math.PI / 2)
    const [pos, uv] = [g.getAttribute('position'), g.getAttribute('uv')]
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getX(i) * s) / (w * 0.47) + 0.5 // 跟 openBook 的書頁一樣拱起來（0 = 書背、1 = 外側）
      pos.setY(i, 0.016 + Math.sin(Math.min(1, t * 1.3) * Math.PI) * 0.016 - t * 0.012)
      uv.setX(i, uv.getX(i) / 2 + (s > 0 ? 0.5 : 0))
    }
    g.computeVertexNormals()
    return g.translate(s * w * 0.24, 0.02, 0)
  })
  const text = new THREE.Mesh(mergeGeometries(faces), page)
  faces.forEach(g => g.dispose())
  text.name = 'text'
  add(text)
  return group
}

/** 先編譯 shader 用：打開的每一種書頁；onCreate 同 pageMaterials */
export function bookSamples(materials, onCreate) {
  const pages = pageMaterials(KNOWLEDGE.light, onCreate)
  const dull = new THREE.BoxGeometry(0.01, 0.01, 0.01)
  return [...['open', 'glow', 'read'].map(state => buildOpened(materials, pages[state])), ...['gemDull', 'runeDull'].map(key => new THREE.Mesh(dull, materials[key]))]
}

/** 可以放在這裡的半透明形狀：打開的書 */
export function bookGhost() {
  const list = openBook(OPEN.w, OPEN.h)
  const mesh = new THREE.Mesh(mergeGeometries(list), new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.35, depthWrite: false }))
  list.forEach(g => g.dispose())
  mesh.name = 'outline'
  mesh.visible = false
  return mesh
}
