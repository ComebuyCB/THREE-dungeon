/**
 * 見聞的插圖：書的右頁、按 Tab 的見聞頁共用。單色線條，畫在 -1 ~ 1 的範圍（y 往下）；
 * 外面 drawKnowledge 已經設好顏色與線寬
 */
const line = (ctx, points, isClosed = false) => {
  ctx.beginPath()
  points.forEach(([x, y], k) => ctx[k ? 'lineTo' : 'moveTo'](x, y))
  if (isClosed) ctx.closePath()
  ctx.stroke()
}
const circle = (ctx, x, y, r, isFilled = false, from = 0, to = Math.PI * 2) => {
  ctx.beginPath()
  ctx.arc(x, y, r, from, to)
  ctx[isFilled ? 'fill' : 'stroke']()
}
const curve = (ctx, d, isFilled = false) => ctx[isFilled ? 'fill' : 'stroke'](new Path2D(d))
/** 在 (x, y) 放大 k 倍畫 run（線條粗細不變） */
const at = (ctx, x, y, k, run) => {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(k, k)
  ctx.lineWidth /= k
  run(ctx)
  ctx.restore()
}

const slime = (ctx, isStone = false) => {
  curve(ctx, 'M-.9 .6 C-1 -.2 -.55 -.7 0 -.7 C.55 -.7 1 -.2 .9 .6 Q.45 .72 0 .68 Q-.45 .72 -.9 .6 Z')
  if (isStone) {
    line(ctx, [[-0.5, -0.45], [-0.25, -0.1], [-0.42, 0.2]])
    line(ctx, [[0.3, -0.6], [0.45, -0.2], [0.2, 0.1], [0.4, 0.5]])
    ;[-0.3, 0.3].forEach(x => line(ctx, [[x - 0.12, 0.02], [x + 0.12, 0.02]]))
    return
  }
  ;[-0.3, 0.3].forEach(x => circle(ctx, x, 0, 0.13, true))
  circle(ctx, 0, 0.18, 0.13, false, 0.3, Math.PI - 0.3)
}
/** level = 裝到多高（0 ~ 1），kind = 裡面畫什麼 */
const bottle = (ctx, kind = null) => {
  curve(ctx, 'M-.2 -.9 L.2 -.9 M-.15 -.9 L-.15 -.45 Q-.6 -.2 -.6 .3 Q-.6 .85 0 .85 Q.6 .85 .6 .3 Q.6 -.2 .15 -.45 L.15 -.9')
  if (!kind) return
  if (kind === 'soil') {
    line(ctx, [[-0.57, 0.25], [-0.25, 0.1], [0.1, 0.2], [0.57, 0.15]])
    ;[[-0.25, 0.45], [0.1, 0.5], [0.3, 0.35], [-0.05, 0.3], [0, 0.68]].forEach(([x, y]) => circle(ctx, x, y, 0.06, true))
  } else {
    curve(ctx, 'M-.57 .15 Q-.3 .02 0 .15 T.57 .15')
    if (kind === 'holy') {
      line(ctx, [[0, 0.3], [0, 0.72]])
      line(ctx, [[-0.16, 0.44], [0.16, 0.44]])
    } else curve(ctx, 'M0 .74 C-.4 .46 -.2 .24 0 .42 C.2 .24 .4 .46 0 .74 Z', true)
  }
}
const sword = ctx => {
  line(ctx, [[-0.09, -0.35], [-0.09, 0.75], [0, 0.95], [0.09, 0.75], [0.09, -0.35]])
  line(ctx, [[0, -0.3], [0, 0.7]])
  line(ctx, [[-0.35, -0.38], [0.35, -0.38]])
  line(ctx, [[0, -0.4], [0, -0.78]])
  circle(ctx, 0, -0.86, 0.08)
}
const knight = (ctx, hasSword) => {
  curve(ctx, 'M-.2 -.55 L-.2 -.85 Q0 -1.02 .2 -.85 L.2 -.55 Z M-.2 -.74 L.2 -.74') // 頭盔
  curve(ctx, 'M-.45 -.42 Q0 -.58 .45 -.42 L.32 .2 L.38 .8 L.06 .8 L0 .3 L-.06 .8 L-.38 .8 L-.32 .2 Z')
  line(ctx, [[-0.45, -0.38], [-0.5, 0.02], [-0.08, 0.02]])
  line(ctx, [[0.45, -0.38], [0.5, 0.02], [0.08, 0.02]])
  line(ctx, [[-0.6, 0.95], [-0.6, 0.82], [0.6, 0.82], [0.6, 0.95]], true)
  if (hasSword) at(ctx, 0, 0.3, 0.55, sword)
}
const lectern = ctx => {
  line(ctx, [[-0.95, 0], [0.95, 0], [0.85, 0.16], [-0.85, 0.16]], true)
  line(ctx, [[-0.2, 0.16], [-0.26, 0.85]])
  line(ctx, [[0.2, 0.16], [0.26, 0.85]])
  line(ctx, [[-0.5, 0.88], [0.5, 0.88]])
  curve(ctx, 'M0 -.06 Q-.16 -.2 -.36 -.1 L-.36 -.34 Q-.16 -.44 0 -.3 Q.16 -.44 .36 -.34 L.36 -.1 Q.16 -.2 0 -.06 Z M0 -.3 L0 -.06')
}
const gate = ctx => {
  curve(ctx, 'M-.62 .9 L-.62 -.35 Q-.62 -.9 0 -.9 Q.62 -.9 .62 -.35 L.62 .9')
  ;[-0.37, -0.12, 0.12, 0.37].forEach(x => line(ctx, [[x, -0.8 + Math.abs(x) * 0.3], [x, 0.82], [x + 0.04, 0.72]]))
  ;[-0.3, 0.1, 0.5].forEach(y => line(ctx, [[-0.62, y], [0.62, y]]))
}
const flame = ctx => {
  curve(ctx, 'M0 -.95 C.1 -.5 .62 -.3 .55 .25 C.5 .68 .22 .85 0 .85 C-.22 .85 -.5 .68 -.55 .25 C-.58 0 -.35 -.15 -.3 -.4 C-.1 -.25 -.12 -.6 0 -.95 Z')
  curve(ctx, 'M.02 -.05 C.05 .15 .28 .25 .24 .5 C.2 .7 .1 .74 0 .74 C-.14 .74 -.26 .62 -.24 .45 C-.2 .28 -.02 .2 .02 -.05 Z')
}
/** 出口房兩側的石座；draw = 座上放的東西 */
const pads = (ctx, thing) => {
  at(ctx, 0, -0.18, 0.72, gate)
  ;[-0.72, 0.72].forEach(x => {
    at(ctx, x, 0.42, 0.25, thing)
    ctx.beginPath()
    ctx.ellipse(x, 0.66, 0.28, 0.08, 0, 0, Math.PI * 2)
    ctx.stroke()
  })
}
const core = ctx => {
  circle(ctx, 0, 0.1, 0.55)
  circle(ctx, -0.18, -0.1, 0.13, true)
}

export const drawing = {
  /** 法陣：圓、六芒星、外圈的刻度 */
  seal(ctx) {
    circle(ctx, 0, 0, 0.98)
    circle(ctx, 0, 0, 0.82)
    circle(ctx, 0, 0, 0.3)
    const on = (k, count, r) => [Math.sin((k / count) * Math.PI * 2) * r, -Math.cos((k / count) * Math.PI * 2) * r]
    ;[0, 1].forEach(turn => line(ctx, [0, 2, 4].map(k => on(k + turn, 6, 0.82)), true))
    for (let k = 0; k < 24; k++) line(ctx, [on(k, 24, k % 4 ? 0.89 : 0.84), on(k, 24, 0.96)])
  },
  eye(ctx) {
    at(ctx, -0.45, 0, 0.45, slime)
    line(ctx, [[-0.3, -0.05], [0.95, -0.75]])
    line(ctx, [[-0.3, 0.05], [0.95, 0.75]])
    circle(ctx, -0.3, 0, 1.3, false, -0.52, 0.52)
    circle(ctx, -0.3, 0, 0.9, false, -0.5, 0.5)
  },
  /** 史萊姆的對抗方法：聖水 → 融化、剩一顆核，土壤 → 石頭 */
  counter(ctx) {
    const row = (y, kind, result) => {
      at(ctx, -0.62, y, 0.38, c => bottle(c, kind))
      line(ctx, [[-0.22, y], [0.1, y]])
      line(ctx, [[0, y - 0.09], [0.1, y], [0, y + 0.09]])
      at(ctx, 0.6, y, 0.38, result)
    }
    row(-0.48, 'holy', c => {
      curve(c, 'M-1 .7 Q-.95 .42 -.6 .46 Q-.3 .2 0 .36 Q.35 .2 .6 .44 Q.95 .42 1 .7 Q0 .86 -1 .7 Z')
      at(c, 0, -0.1, 0.5, core)
    })
    row(0.48, 'soil', c => slime(c, true))
  },
  pool(ctx) {
    curve(ctx, 'M0 -.98 Q.2 -.98 .2 -.78 Q.2 -.62 .36 -.5 Q.5 -.1 .42 .2 L-.42 .2 Q-.5 -.1 -.36 -.5 Q-.2 -.62 -.2 -.78 Q-.2 -.98 0 -.98 Z') // 祈禱的修士
    line(ctx, [[-0.2, -0.1], [0, -0.38], [0.2, -0.1]])
    line(ctx, [[-0.9, 0.3], [0.9, 0.3], [0.75, 0.9], [-0.75, 0.9]], true)
    curve(ctx, 'M-.72 .5 Q-.54 .4 -.36 .5 T0 .5 T.36 .5 T.72 .5')
  },
  grave(ctx) {
    curve(ctx, 'M-.42 .35 L-.42 -.5 Q-.42 -.92 0 -.92 Q.42 -.92 .42 -.5 L.42 .35')
    line(ctx, [[0, -0.68], [0, -0.1]])
    line(ctx, [[-0.2, -0.46], [0.2, -0.46]])
    curve(ctx, 'M-.95 .7 Q-.6 .3 0 .36 Q.6 .3 .95 .7 Z')
    ;[[-0.5, 0.56], [-0.1, 0.52], [0.25, 0.58], [0.55, 0.57]].forEach(([x, y]) => circle(ctx, x, y, 0.035, true))
    ;[[-0.7, 0.1], [0.68, 0.02], [0.8, -0.3], [-0.78, -0.25]].forEach(([x, y]) => circle(ctx, x, y, 0.045, true))
  },
  sword: ctx => at(ctx, 0, 0, 1, sword),
  /** 劍聖：交叉的兩道斬痕，中間一把立著的劍 */
  swordsman(ctx) {
    circle(ctx, 0, 0, 0.98)
    ;[-1, 1].forEach(s => {
      curve(ctx, `M${s * 0.68} -.68 Q${s * 0.12} -.2 ${s * -0.68} .68 Q${s * 0.02} -.04 ${s * 0.68} -.68 Z`)
      line(ctx, [[s * 0.84, -0.3], [s * 0.5, 0]])
      line(ctx, [[s * 0.84, 0.3], [s * 0.62, 0.1]])
    })
    at(ctx, 0, 0.02, 0.8, c => c.rotate(Math.PI) || sword(c))
  },
  trap(ctx) {
    line(ctx, [[-0.95, 0.2], [-0.45, 0.2], [-0.45, 0.45], [0.45, 0.45], [0.45, 0.2], [0.95, 0.2]])
    line(ctx, [[-0.38, 0.45], [-0.38, 0.3], [0.38, 0.3], [0.38, 0.45]])
    line(ctx, [[0, -0.05], [0, 0.2]])
    line(ctx, [[-0.08, 0.1], [0, 0.2], [0.08, 0.1]])
    ;[-0.65, 0.65].forEach(x => {
      at(ctx, x, -0.5, 0.26, flame)
      line(ctx, [[x - 0.28, -0.2], [x + 0.28, -0.78]])
    })
    line(ctx, [[-0.95, 0.75], [0.95, 0.75]])
  },
  flame,
  // 技能的書
  tireless(ctx) {
    curve(ctx, 'M0 0 C-.25 -.45 -.9 -.45 -.9 0 C-.9 .45 -.25 .45 0 0 C.25 -.45 .9 -.45 .9 0 C.9 .45 .25 .45 0 0')
    curve(ctx, 'M0 0 C-.2 -.28 -.72 -.3 -.72 0 C-.72 .3 -.2 .28 0 0 C.2 -.28 .72 -.3 .72 0 C.72 .3 .2 .28 0 0')
    ;[-0.72, 0.72].forEach(y => line(ctx, [[-0.3, y], [0.3, y]]))
    ;[[-0.3, -0.85], [0, -0.92], [0.3, -0.85], [-0.3, 0.85], [0, 0.92], [0.3, 0.85]].forEach(([x, y]) => circle(ctx, x, y, 0.03, true))
  },
  sense(ctx) {
    curve(ctx, 'M-.62 0 Q0 -.58 .62 0 Q0 .58 -.62 0 Z')
    circle(ctx, 0, 0, 0.26)
    circle(ctx, 0, 0, 0.11, true)
    line(ctx, [[-0.45, -0.9], [-0.9, -0.9], [-0.9, -0.45]]) // 外面 = 一間一間的房間
    line(ctx, [[0.45, -0.9], [0.9, -0.9], [0.9, -0.45]])
    line(ctx, [[-0.45, 0.9], [-0.9, 0.9], [-0.9, 0.45]])
    line(ctx, [[0.45, 0.9], [0.9, 0.9], [0.9, 0.45]])
    ;[[0, -0.72], [0, 0.72], [-0.8, 0], [0.8, 0]].forEach(([x, y]) => circle(ctx, x, y, 0.04, true))
  },
  rewind(ctx) {
    circle(ctx, 0, 0, 0.82, false, -Math.PI / 2 + 0.45, Math.PI * 1.5) // 往回轉的箭頭
    line(ctx, [[0.56, -0.82], [0.35, -0.74], [0.45, -0.54]])
    for (let k = 1; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 - Math.PI / 2
      line(ctx, [[Math.cos(a) * 0.62, Math.sin(a) * 0.62], [Math.cos(a) * 0.7, Math.sin(a) * 0.7]])
    }
    line(ctx, [[0, 0], [0, -0.5]])
    line(ctx, [[0, 0], [-0.3, 0.2]])
    circle(ctx, 0, 0, 0.05, true)
  },
  // 下一層的入口（entryMethods.js）；gate = 只看到痕跡、還不知道方法
  gate,
  stones: ctx => pads(ctx, c => slime(c, true)),
  cores: ctx => pads(ctx, core),
  knight: ctx => knight(ctx, true),
  dark(ctx) {
    at(ctx, 0, -0.05, 0.7, gate)
    ;[-0.75, 0.75].forEach(x => {
      at(ctx, x, 0.15, 0.24, flame)
      line(ctx, [[x - 0.24, 0.42], [x + 0.24, -0.12]])
    })
  },
  gifts(ctx) {
    at(ctx, 0, 0.1, 0.85, lectern)
    at(ctx, -0.55, -0.13, 0.25, c => bottle(c, 'holy'))
    at(ctx, 0.55, -0.13, 0.25, c => bottle(c, 'soil'))
  },
  potions(ctx) {
    ;[-0.5, 0.5].forEach(x => {
      at(ctx, x, 0.25, 0.44, lectern)
      at(ctx, x + 0.28 * Math.sign(x), 0.1, 0.17, c => bottle(c, 'red'))
    })
    at(ctx, 0, -0.62, 0.26, c => bottle(c, 'red'))
  },
}

/** 把插圖畫在 (x, y) 為中心、半徑 r 像素的地方 */
export function drawKnowledge(ctx, draw, x, y, r, color) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(r, r)
  Object.assign(ctx, { strokeStyle: color, fillStyle: color, lineWidth: 0.028, lineCap: 'round', lineJoin: 'round', textAlign: 'center', textBaseline: 'middle' })
  draw(ctx)
  ctx.restore()
}
