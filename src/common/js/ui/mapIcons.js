/**
 * 大地圖的圖示：深色的底，物品 = 圓形外框、可以互動但搬不動的 = 方形外框、不能互動的擺設 = 沒有外框；中間畫簡單的圖案（藥水、瓶子用背包的圖示照片），遠看也認得出來
 * 圖案都畫在 -1 ~ 1 的範圍裡，由 drawMapIcon 放到指定的位置與大小
 */
const BONE = '#d9d4c6'
const WOOD = '#c98f42'
const FLAME = '#ff9a3a'
const ASH = '#9a928a'

/** 名稱 → { color: 外框, draw(ctx) } */
const SHAPES = {
  statue: {
    color: BONE,
    draw(ctx) {
      ctx.fillStyle = BONE
      ctx.beginPath()
      ctx.arc(0, -0.5, 0.27, 0, Math.PI * 2)
      ctx.fill()
      polygon(ctx, [[-0.42, -0.12], [0.42, -0.12], [0.26, 0.42], [-0.26, 0.42]])
      ctx.fillRect(-0.5, 0.5, 1, 0.22)
    },
  },
  chest: {
    color: WOOD,
    draw(ctx) {
      ctx.fillStyle = WOOD
      ctx.fillRect(-0.62, -0.02, 1.24, 0.52)
      ctx.beginPath()
      ctx.ellipse(0, -0.1, 0.62, 0.4, 0, Math.PI, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#ffe2ae'
      ctx.fillRect(-0.11, -0.18, 0.22, 0.32)
    },
  },
  tree: {
    color: '#7fb85c',
    draw(ctx) {
      ctx.fillStyle = '#8a5f38'
      ctx.fillRect(-0.12, 0.1, 0.24, 0.62)
      ctx.fillStyle = '#7fb85c'
      ;[[0, -0.38, 0.36], [-0.32, -0.02, 0.32], [0.32, -0.02, 0.32]].forEach(([x, y, r]) => {
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fill()
      })
    },
  },
  fire: { color: FLAME, draw: ctx => flame(ctx, FLAME, '#ffe08a') },
  deadFire: { color: ASH, draw: ctx => flame(ctx, ASH, '#3a3632') },
  gate: {
    color: '#9cc8ff',
    draw(ctx) {
      ctx.fillStyle = '#c4dcf5'
      ;[-0.5, -0.19, 0.12, 0.43].forEach(x => ctx.fillRect(x - 0.03, -0.62, 0.13, 1.24))
      ;[-0.36, 0.24].forEach(y => ctx.fillRect(-0.62, y, 1.24, 0.13))
    },
  },
  book: {
    color: '#c9a2ff',
    draw(ctx) {
      ctx.fillStyle = '#e6d6ff'
      polygon(ctx, [[-0.06, -0.3], [-0.66, -0.46], [-0.66, 0.38], [-0.06, 0.54]])
      polygon(ctx, [[0.06, -0.3], [0.66, -0.46], [0.66, 0.38], [0.06, 0.54]])
    },
  },
  // 鐵劍、土壤的照片太暗，縮小看不出來：改用畫的
  ironSword: {
    color: '#ffd84a',
    draw(ctx) {
      ctx.rotate(Math.PI / 4)
      ctx.fillStyle = '#e4ebf2'
      polygon(ctx, [[0, -0.92], [0.13, -0.7], [0.13, 0.34], [-0.13, 0.34], [-0.13, -0.7]])
      ctx.fillStyle = '#d9a648'
      ctx.fillRect(-0.36, 0.34, 0.72, 0.14)
      ctx.fillRect(-0.08, 0.48, 0.16, 0.36)
    },
  },
  lifeSoil: {
    color: '#ffd84a',
    draw(ctx) {
      ctx.fillStyle = '#a5683a'
      ctx.beginPath()
      ctx.ellipse(0, 0.55, 0.7, 0.55, 0, Math.PI, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#7ddc6a'
      ctx.fillRect(-0.05, -0.36, 0.1, 0.4)
      ;[-1, 1].forEach(side => {
        ctx.beginPath()
        ctx.ellipse(side * 0.25, -0.44, 0.27, 0.14, side * -0.5, 0, Math.PI * 2)
        ctx.fill()
      })
    },
  },
  slime: {
    color: '#5fe36e',
    draw(ctx) {
      ctx.fillStyle = '#5fe36e'
      ctx.beginPath()
      ctx.ellipse(0, 0.45, 0.62, 0.95, 0, Math.PI, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#123016'
      ;[-0.22, 0.22].forEach(x => {
        ctx.beginPath()
        ctx.arc(x, 0.08, 0.11, 0, Math.PI * 2)
        ctx.fill()
      })
    },
  },
}

/** 物件的外框顏色：藥水紅色，任務的道具金色 */
const ITEM_COLORS = { redPotion: '#e0403a' }

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} name SHAPES 的名稱，或物件的種類（images 裡有圖）
 * @param {number} r 圓底的半徑（像素）
 * @param {{ [type: string]: HTMLImageElement }} images 物件的圖示
 * @param {{ color?: string, frame?: 'circle' | 'square' | 'none' }} [style] color = 換一種外框顏色（任務的地點）
 */
export function drawMapIcon(ctx, name, x, y, r, images, { color, frame = 'circle' } = {}) {
  const shape = SHAPES[name]
  const image = images[name]
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  if (frame === 'square') ctx.roundRect(-r * 0.94, -r * 0.94, r * 1.88, r * 1.88, r * 0.18)
  else ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(16, 12, 9, .92)'
  ctx.fill()
  ctx.lineWidth = Math.max(1.5, r * 0.13)
  ctx.strokeStyle = color ?? shape?.color ?? ITEM_COLORS[name] ?? '#ffd84a'
  if (frame !== 'none') ctx.stroke()
  if (shape) {
    ctx.scale(r * 0.82, r * 0.82)
    shape.draw(ctx)
  } else if (image?.complete) ctx.drawImage(image, -r * 0.88, -r * 0.88, r * 1.76, r * 1.76)
  ctx.restore()
}

function polygon(ctx, points) {
  ctx.beginPath()
  points.forEach(([x, y]) => ctx.lineTo(x, y))
  ctx.fill()
}

function flame(ctx, outer, inner) {
  ;[[outer, 1, 0], [inner, 0.5, 0.3]].forEach(([color, size, down]) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0.05 * size, -0.78 * size + down)
    ctx.bezierCurveTo(0.2 * size, -0.3 * size + down, 0.58 * size, -0.1 * size + down, 0.5 * size, 0.3 * size + down)
    ctx.bezierCurveTo(0.42 * size, 0.76 * size + down, -0.42 * size, 0.76 * size + down, -0.5 * size, 0.3 * size + down)
    ctx.bezierCurveTo(-0.56 * size, 0, -0.18 * size, -0.2 * size + down, 0.05 * size, -0.78 * size + down)
    ctx.fill()
  })
}
