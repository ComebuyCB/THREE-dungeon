import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { openBook } from '../dungeon/shrines.js'

/**
 * 華麗書本（itemTypes.js 的 magicBook）：闔上的、打開的是同一個物件，用 setBook 切換
 * - 闔上：深紫色的皮革封面、金色的包角與扣環，中間一顆發光的寶石，外圈一道發光的法陣；原點在中心，平放（封面朝 +y）
 * - 打開：原點在封面中間，書頁朝 +y，讀的人在 +z 那一側（書台桌上、拿在手上閱讀）；第一次打開才做模型
 */

const [W, T, D] = [0.24, 0.065, 0.32] // 闔上：寬（x）、厚（y）、高（z）
const OPEN = { w: 0.46, h: 0.31 } // 打開：兩頁加起來多寬（x）、多高（z）
export const BOOK_SIZE = { w: W, t: T, d: D }

/** 書裡寫的字（左頁；右頁是法陣，下面一行 foot） */
const TEXT = {
  title: '獻禮',
  lines: ['以有生命氣息的土，', '以祈禱之池的聖水，', '盛於瓶中，', '獻在書台兩側。', '', '二禮齊備，書頁自明。', '默念五息，', '便能借得火焰之名。'],
  foot: '凡火已熄，應聲復燃',
}
const PAGE = { w: 768, h: 1024 } // 一頁的貼圖（像素）
const INK = '#140a12'
const FONT = '"Noto Serif TC", serif'

/** 書頁的貼圖：paper = 紙 + 墨水；ink = 黑底、只有字與法陣（發光用） */
let textures = null
function pageTextures() {
  if (textures) return textures
  const canvases = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: PAGE.w * 2, height: PAGE.h }))
  const [paper, ink] = canvases.map(canvas => Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 }))
  textures = { paper, ink }
  const draw = () => {
    const [a, b] = canvases.map(canvas => canvas.getContext('2d'))
    drawPaper(a)
    b.fillStyle = '#000'
    b.fillRect(0, 0, PAGE.w * 2, PAGE.h)
    drawInk(a, INK)
    drawInk(b, '#fff')
    paper.needsUpdate = ink.needsUpdate = true
  }
  draw()
  // 字型還沒下載好：先用系統的字，好了再重畫
  const all = TEXT.title + TEXT.lines.join('') + TEXT.foot
  Promise.all([document.fonts.load(`600 48px ${FONT}`, all), document.fonts.load(`900 48px ${FONT}`, TEXT.title)]).then(draw, () => {})
  return textures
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

function drawInk(ctx, color) {
  const { w, h } = PAGE
  Object.assign(ctx, { fillStyle: color, strokeStyle: color, textAlign: 'center', textBaseline: 'middle', lineWidth: 5 })
  // 左頁：標題、字
  ctx.font = `900 92px ${FONT}`
  ctx.fillText(TEXT.title, w / 2, 130)
  ctx.fillRect(w / 2 - 190, 205, 380, 4)
  ctx.font = `600 54px ${FONT}`
  TEXT.lines.forEach((line, k) => ctx.fillText(line, w / 2, 290 + k * 84))
  // 右頁：法陣（圓、六芒星、外圈的刻度）
  const [x, y, r] = [w * 1.5, h * 0.44, 270]
  const ring = radius => {
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.lineWidth = 9
  ring(r)
  ctx.lineWidth = 5
  ring(r * 0.84)
  ring(r * 0.3)
  const at = (k, count, radius) => [x + Math.sin((k / count) * Math.PI * 2) * radius, y - Math.cos((k / count) * Math.PI * 2) * radius]
  ;[0, 1].forEach(turn => {
    ctx.beginPath()
    ;[0, 2, 4].forEach((k, n) => ctx[n ? 'lineTo' : 'moveTo'](...at(k + turn, 6, r * 0.84)))
    ctx.closePath()
    ctx.stroke()
  })
  for (let k = 0; k < 24; k++) {
    ctx.beginPath()
    ctx.moveTo(...at(k, 24, r * (k % 4 ? 0.91 : 0.86)))
    ctx.lineTo(...at(k, 24, r * 0.98))
    ctx.stroke()
  }
  ctx.font = `600 50px ${FONT}`
  ctx.fillText(TEXT.foot, x, h - 150)
}

export function bookMaterials() {
  const { paper, ink } = pageTextures()
  const page = options => new THREE.MeshStandardMaterial({ map: paper, roughness: 0.9, ...options })
  return {
    leather: new THREE.MeshStandardMaterial({ color: 0x3a1f4a, emissive: 0x0c0414, roughness: 0.7 }),
    pages: new THREE.MeshStandardMaterial({ color: 0xcdbf9a, roughness: 0.9 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xc9a24a, emissive: 0x1a1204, roughness: 0.35, metalness: 0.75 }),
    gem: new THREE.MeshStandardMaterial({ color: 0xb07cff, emissive: 0x7a3cff, emissiveIntensity: 1.4, roughness: 0.15 }),
    rune: new THREE.MeshBasicMaterial({ color: 0xb98cff, fog: false }),
    // 打開的書頁：open = 不發光、glow = 字與法陣發光（書台桌可以學技能時）、read = 拿在手上讀（暗處也看得清楚；受光比較少，旁邊拿著火把也不會一片白）
    open: page(),
    glow: page({ emissiveMap: ink, emissive: new THREE.Color(0.12, 0.42, 1.5), emissiveIntensity: 1.2 }),
    read: page({ color: 0x8c8c8c, emissiveMap: paper, emissive: new THREE.Color(1, 0.95, 0.85), emissiveIntensity: 0.28 }),
  }
}

const box = (w, h, d, material) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)

/** 闔上的書；打開的模型等 setBook 要用時才做 */
export function buildBook(materials) {
  const { leather, pages, gold, gem, rune } = materials
  const group = new THREE.Group()
  const closed = new THREE.Group()
  group.add(closed)
  const add = (mesh, x = 0, y = 0, z = 0) => {
    mesh.position.set(x, y, z)
    closed.add(mesh)
    return mesh
  }
  add(box(W, 0.008, D, leather), 0, T / 2 - 0.004, 0) // 封面
  add(box(W, 0.008, D, leather), 0, -T / 2 + 0.004, 0) // 封底
  add(box(0.014, T, D, leather), -W / 2 + 0.007, 0, 0) // 書背
  add(box(W - 0.02, T - 0.014, D - 0.014, pages), 0.004, 0, 0) // 書頁
  ;[-1, 1].forEach(sz => [-1, 1].forEach(sx => add(box(0.04, T + 0.004, 0.04, gold), sx * (W / 2 - 0.016), 0, sz * (D / 2 - 0.016)))) // 包角
  add(box(0.03, T * 0.6, 0.05, gold), W / 2 + 0.006, 0, 0) // 扣環
  ;[-1, 1].forEach(s => add(box(0.012, 0.004, D - 0.06, gold), s * (W / 2 - 0.04), T / 2 + 0.001, 0)) // 封面兩條金邊
  add(new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.0035, 6, 40).rotateX(Math.PI / 2), rune), 0, T / 2 + 0.002, 0) // 法陣
  add(new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.002, 6, 32).rotateX(Math.PI / 2), rune), 0, T / 2 + 0.002, 0)
  for (let k = 0; k < 6; k++) add(new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.002, 0.05).rotateY((k / 6) * Math.PI * 2).translate(Math.sin((k / 6) * Math.PI * 2) * 0.062, 0, Math.cos((k / 6) * Math.PI * 2) * 0.062), rune), 0, T / 2 + 0.002, 0)
  add(new THREE.Mesh(new THREE.OctahedronGeometry(0.022).scale(1, 0.55, 1), gem), 0, T / 2 + 0.01, 0) // 寶石
  const frame = new THREE.Mesh(new THREE.BoxGeometry(W + 0.03, T + 0.02, D + 0.02), new THREE.MeshBasicMaterial({ color: 0xffc46b, side: THREE.BackSide }))
  frame.name = 'outline'
  frame.visible = false
  closed.add(frame)
  group.userData = { closed, opened: null, state: 'closed', materials }
  return group
}

/** 換樣子：'closed'（闔上）、'open'、'glow'、'read'（打開，見 bookMaterials）；spread = 翻開多少（0 ~ 1，左右慢慢張開） */
export function setBook(object, state, spread = 1) {
  const data = object.userData
  if (state !== 'closed' && data.opened) data.opened.scale.x = 0.45 + 0.55 * spread
  if (data.state === state) return
  data.state = state
  data.closed.visible = state === 'closed'
  if (state !== 'closed' && !data.opened) object.add((data.opened = buildOpened(data.materials)))
  if (!data.opened) return
  data.opened.visible = state !== 'closed'
  if (state !== 'closed') data.opened.getObjectByName('text').material = data.materials[state]
}

/** 打開的書：皮革封面與金色包角跟闔上時一樣，左右兩疊書頁（openBook），上面蓋一層有字的頁面 */
function buildOpened({ leather, pages, gold, open }) {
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
  ;[-1, 1].forEach(sz => [-1, 1].forEach(sx => add(box(0.04, 0.018, 0.04, gold), sx * (w / 2 - 0.013), 0, sz * (h / 2 - 0.013)))) // 包角
  const stack = mergeGeometries(stacks)
  stacks.forEach(g => g.dispose())
  add(new THREE.Mesh(stack, pages))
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
  const text = new THREE.Mesh(mergeGeometries(faces), open)
  faces.forEach(g => g.dispose())
  text.name = 'text'
  add(text)
  return group
}

/** 先編譯 shader 用：打開的每一種書頁 */
export const bookSamples = materials => ['open', 'glow', 'read'].map(state => buildOpened({ ...materials, open: materials[state] }))

/** 可以放在這裡的半透明形狀：打開的書 */
export function bookGhost() {
  const list = openBook(OPEN.w, OPEN.h)
  const mesh = new THREE.Mesh(mergeGeometries(list), new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0.35, depthWrite: false }))
  list.forEach(g => g.dispose())
  mesh.name = 'outline'
  mesh.visible = false
  return mesh
}
