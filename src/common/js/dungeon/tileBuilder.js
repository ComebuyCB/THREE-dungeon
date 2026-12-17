import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { DIRS } from './layout.js'
import { DecalBatch, DECAL } from './decals.js'
import { makeMatrix, finalize, roughBox, rockGeometry, tombstoneGeometry, statueGeometry, torchGeometry, brazierGeometry } from './geometry.js'

const UP = new THREE.Vector3(0, 1, 0)
const TOMB_KINDS = ['round', 'round', 'cross', 'broken']

/**
 * TileBuilder：依開口遮罩產生一個圖塊（尺寸、洞口、擺設規則見 SPEC.md）
 * 座標：圖塊原點在正中央地板上（範圍 -half ~ half），產生後由 DungeonBuilder 移到世界座標
 * 每一邊的座標框：u = 沿著牆（-half ~ half）、v = 從圖塊邊緣往內的深度（0 = 邊緣、wall = 牆內面）
 */
export class TileBuilder {
  constructor(options) {
    const def = {
      materials: null, // createDungeonMaterials() 的材質（全部圖塊共用）
      half: 8, // 圖塊半寬（圖塊大小的一半；DungeonBuilder 依 layout.tileSize 設定）
      wall: 1.125, // 牆厚
      height: 4.5, // 天花板高
      holeHalf: 1.5, // 洞口半寬（牆在這裡斷開）
      broken: 0.8, // 洞口兩側崩壞的範圍（牆從這裡開始參差不齊）
      holeHeight: 3, // 洞口高
      protrude: 0.25, // 牆面石塊最多凸出多少
      lane: 1.75, // 洞口到中央的淨空通道半寬
      center: 3, // 中央淨空區的半徑
      torchHeight: 2.1, // 火把支架離地多高
    }

    // 1. merge options
    Object.keys(def).forEach(k => {
      if (options?.[k] !== undefined) def[k] = options[k]
    })

    // 2. assign public config
    Object.assign(this, def)
  }

  // public

  /**
   * 產生一個圖塊
   * @param {{ mask: number }} cell 開口遮罩（layout.js）
   * @param {ReturnType<import('./random.js').createRandom>} rng 這個圖塊的亂數
   * @returns {{ group: THREE.Group, colliders: object[], torches: { position: THREE.Vector3, normal: THREE.Vector3, size?: number, power?: number }[] }}
   *   torches：火焰底部的位置、朝向；size / power = 火焰大小、燈光強度的倍數（火盆比較大）
   *   colliders：{ type: 'box', minX, maxX, minZ, maxZ } 或 { type: 'circle', x, z, r }（圖塊座標）
   */
  build(cell, rng) {
    const parts = {}
    const ctx = {
      rng,
      cell,
      colliders: [],
      torches: [],
      placed: [], // 已放的擺設（圓）：{ x, z, r }
      walls: [], // 室內看得到的牆面範圍（貼花用）：{ dir, from, to }
      heaps: [], // 崩塌的碎石堆（天花板上方加裂痕）：{ x, z, r }
      decals: new DecalBatch(),
      webs: new DecalBatch(),
      add: (key, geometry, matrix, isSmooth = false) => {
        if (matrix) geometry.applyMatrix4(matrix)
        ;(parts[key] ??= []).push(finalize(geometry, isSmooth))
      },
    }
    const torchPlan = this._planTorches(cell, rng)
    this._buildFloorAndCeiling(ctx)
    DIRS.forEach(dir => this._buildSide(dir, !!(cell.mask & dir.bit), torchPlan.get(dir) ?? [], ctx))
    torchPlan.forEach((list, dir) => list.forEach(u => this._buildTorch(dir, u, ctx)))
    this._buildProps(ctx)
    this._buildDecals(torchPlan, ctx)

    // 同材質合併成一個網格
    const group = new THREE.Group()
    Object.entries(parts).forEach(([key, list]) => {
      const geometry = mergeGeometries(list)
      list.forEach(g => g.dispose())
      const mesh = new THREE.Mesh(geometry, this.materials[key])
      mesh.name = key
      mesh.matrixAutoUpdate = false
      group.add(mesh)
    })
    ;[['decals', 'decal'], ['webs', 'web']].forEach(([key, material]) => {
      if (ctx[key].isEmpty) return
      const mesh = new THREE.Mesh(ctx[key].toGeometry(), this.materials[material])
      mesh.name = key
      mesh.matrixAutoUpdate = false
      mesh.renderOrder = 1 // 半透明，在不透明的東西之後畫
      group.add(mesh)
    })
    return { group, colliders: ctx.colliders, torches: ctx.torches }
  }

  // internal

  /** 每一邊的座標框：toLocal(u, v, y) → 圖塊座標；matrix(u, v, y) → 方塊擺放矩陣（方塊的 x 沿著牆） */
  _frame(dir) {
    const n = new THREE.Vector3(dir.x, 0, dir.z) // 往外
    const t = new THREE.Vector3(dir.z, 0, -dir.x) // 沿著牆
    const z = new THREE.Vector3().crossVectors(t, UP)
    const toLocal = (u, v, y) => new THREE.Vector3(n.x * (this.half - v) + t.x * u, y, n.z * (this.half - v) + t.z * u)
    return {
      n,
      t,
      toLocal,
      matrix: (u, v, y, tilt = null) => {
        const m = new THREE.Matrix4().makeBasis(t, UP, z).setPosition(toLocal(u, v, y))
        if (tilt) m.multiply(new THREE.Matrix4().makeRotationFromEuler(tilt))
        return m
      },
      /** 座標框裡的長方形 → 圖塊座標的方框碰撞 */
      rect: (u0, u1, v0, v1) => {
        const a = toLocal(u0, v0, 0)
        const b = toLocal(u1, v1, 0)
        return { type: 'box', minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) }
      },
    }
  }

  /**
   * 先決定火把在每一邊的位置（u），牆面石塊會避開它們
   * 每面牆的支數依牆長：16 m 圖塊 1 支、20 ~ 24 m 2 支、28 ~ 32 m 3 支，平均分布、稍微錯開
   * 有洞口的牆避開洞口周圍的碎石；16 m 圖塊再隨機多 0 ~ 2 支
   */
  _planTorches(cell, rng) {
    const plan = new Map()
    const inner = this.half - this.wall
    const perWall = this.half <= 8 ? 1 : this.half <= 12 ? 2 : 3
    const keepOut = this.holeHalf + this.broken + 1.4 // 有洞口的牆：離中點至少這麼遠
    const put = (dir, u) => plan.set(dir, [...(plan.get(dir) ?? []), u])
    DIRS.forEach(dir => {
      const isOpen = !!(cell.mask & dir.bit)
      if (perWall === 1) {
        put(dir, rng.sign() * (isOpen ? rng.range(keepOut, keepOut + 0.8) : rng.range(2.5, inner - 1.5)))
        return
      }
      const span = (inner - 1.5) * 2
      for (let k = 0; k < perWall; k++) {
        let u = -span / 2 + ((k + 0.5) * span) / perWall + rng.range(-0.6, 0.6)
        if (isOpen && Math.abs(u) < keepOut) u = (Math.sign(u) || rng.sign()) * rng.range(keepOut, keepOut + 0.8)
        put(dir, u)
      }
    })
    if (perWall === 1) {
      const extra = rng.int(0, 2)
      rng.shuffle([...DIRS]).slice(0, extra).forEach(dir => put(dir, -Math.sign(plan.get(dir)[0]) * rng.range(2.5, inner - 1.5)))
    }
    return plan
  }

  /** 地板、天花板（都是平面） */
  _buildFloorAndCeiling({ add }) {
    const size = this.half * 2
    add('floor', new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2))
    add('ceiling', new THREE.PlaneGeometry(size, size).rotateX(Math.PI / 2).translate(0, this.height, 0))
  }

  /**
   * 一面牆：牆體（砌石貼圖）、牆腳一排大石塊、牆面零星凸出的石塊（石頭材質，沒有灰縫）
   * 有洞口時牆斷開：洞口本身是牆崩掉的樣子（_buildBreach），沒有另外加石頭
   */
  _buildSide(dir, isOpen, torchUs, ctx) {
    const { add, rng, colliders, walls } = ctx
    const { half, wall, height, holeHalf, broken, protrude } = this
    const f = this._frame(dir)
    const span = dir.z !== 0 ? half : half - wall // 南北牆包含轉角，東西牆夾在中間
    const inner = half - wall // 裝飾只放在室內看得到的範圍
    const edge = holeHalf + broken // 完整的牆從這裡開始
    const segments = isOpen ? [[-span, -edge], [edge, span]] : [[-span, span]]

    // 1. 牆體與碰撞（碰撞含凸出的石塊；洞口兩側算到洞口邊）
    segments.forEach(([a, b]) => add('wall', new THREE.BoxGeometry(b - a, height, wall), f.matrix((a + b) / 2, wall / 2, height / 2)))
    if (isOpen) {
      colliders.push(f.rect(-span, -holeHalf, 0, wall + protrude), f.rect(holeHalf, span, 0, wall + protrude))
      this._buildBreach(f, ctx)
    } else {
      colliders.push(f.rect(-span, span, 0, wall + protrude))
    }

    // 2. 牆腳的大石塊（連續一排、偶爾斷掉）、牆面凸出的石塊（避開火把、洞口）
    const isNearTorch = (u, y, len) => torchUs.some(tu => Math.abs(tu - u) < len / 2 + 0.35) && y > 1.5 && y < 2.9
    segments.forEach(([a, b]) => {
      const from = Math.max(a, -inner)
      const to = Math.min(b, inner)
      walls.push({ dir, f, from, to })
      let cursor = from
      while (cursor < to - 0.25) {
        const len = Math.min(rng.range(0.9, 1.8), to - cursor)
        if (rng.chance(0.12)) {
          cursor += len // 這裡少一塊
          continue
        }
        const h = rng.range(0.45, 0.8)
        const depth = 0.5
        const out = rng.range(0.1, protrude - 0.03)
        const tilt = new THREE.Euler(rng.range(-0.03, 0.03), rng.range(-0.04, 0.04), rng.range(-0.03, 0.03))
        add('rock', roughBox(len - 0.05, h, depth, rng, 0.05), f.matrix(cursor + len / 2, wall + out - depth / 2, h / 2 - 0.03, tilt))
        cursor += len
      }
      const count = Math.round((to - from) * 0.9)
      for (let k = 0; k < count; k++) {
        const len = rng.range(0.7, 1.5)
        if (to - from < len + 0.2) break
        const u = rng.range(from + len / 2, to - len / 2)
        const h = rng.range(0.45, 0.8)
        const y = rng.range(0.9 + h / 2, height - 0.5 - h / 2)
        if (isNearTorch(u, y, len)) continue
        const depth = 0.4
        const out = rng.range(0.04, protrude - 0.06)
        const tilt = new THREE.Euler(rng.range(-0.04, 0.04), rng.range(-0.05, 0.05), rng.range(-0.04, 0.04))
        add('rock', roughBox(len, h, depth, rng, 0.05), f.matrix(u, wall + out - depth / 2, y, tilt))
      }
    })
  }

  /**
   * 洞口：牆本身崩掉的形狀（砌石貼圖的方塊，沒有外加的石頭）
   * 把洞口與兩側崩壞範圍切成一條條直的窄柱：
   *   洞口內（|u| < holeHalf）：只有上緣，下緣高低不平（至少 holeHeight）
   *   崩壞範圍（holeHalf ~ holeHalf + broken）：下半段是牆，上面缺一塊，越靠洞口缺得越多（像被打出的缺口往上擴大）
   * 每條柱子的室內面深淺稍微不同，斷面不會是一片平的
   */
  _buildBreach(f, { add, rng }) {
    const { wall, height, holeHalf, holeHeight, broken } = this
    const edge = holeHalf + broken
    const box = (u0, u1, y0, y1, inset) => {
      if (y1 - y0 < 0.05) return
      const depth = wall - inset
      add('wall', new THREE.BoxGeometry(u1 - u0, y1 - y0, depth), f.matrix((u0 + u1) / 2, depth / 2, (y0 + y1) / 2))
    }
    let u = -edge
    while (u < edge - 0.01) {
      const w = Math.min(rng.range(0.4, 0.7), edge - u)
      const mid = Math.abs(u + w / 2)
      const arch = 1 - (mid / edge) ** 2 // 中間高、兩側低
      const top = Math.min(height - 0.5, holeHeight + arch * 0.4 + rng.range(0, 0.12)) // 缺口上緣
      const inset = rng.range(0, 0.06)
      box(u, u + w, top, height, inset)
      if (mid > holeHalf) {
        const t = (mid - holeHalf) / broken // 0 = 洞口邊、1 = 完整的牆
        const bottom = THREE.MathUtils.lerp(1.6, top + 0.4, t ** 0.8) + rng.range(-0.15, 0.15) // 缺口下緣
        if (bottom >= top - 0.15) box(u, u + w, 0, top, inset)
        else box(u, u + w, 0, Math.max(0.8, bottom), inset)
      }
      u += w
    }
  }

  /** 牆上的火把：支架貼在牆內面，木柄斜伸向室內；記下火焰底部的位置與朝向 */
  _buildTorch(dir, u, { add, rng, torches }) {
    const isLit = rng.chance(0.75) // 有火 : 沒火 = 3 : 1
    const f = this._frame(dir)
    const origin = f.toLocal(u, this.wall + 0.12, this.torchHeight)
    const inward = f.n.clone().negate()
    const matrix = makeMatrix(origin, { y: Math.atan2(inward.x, inward.z) })
    const { iron, wood, flame } = torchGeometry(rng)
    add('iron', iron, matrix)
    add('wood', wood, matrix)
    torches.push({ position: flame.applyMatrix4(matrix), normal: inward, isLit })
  }

  /** 擺設：大石頭、墓碑、雕像（有碰撞、避開淨空區），地上的碎石（沒碰撞） */
  _buildProps(ctx) {
    const { add, rng, cell, colliders, placed, torches } = ctx
    const inner = this.half - this.wall - this.protrude // 牆面（含凸出）離中心多遠
    const lanes = DIRS.filter(d => cell.mask & d.bit)
    const isFree = (x, z, r, isTall = false) => {
      if (Math.abs(x) > inner - r || Math.abs(z) > inner - r) return false
      if (Math.hypot(x, z) < this.center + r) return false
      for (const d of lanes) {
        const along = x * d.x + z * d.z
        const side = Math.abs(x * d.z - z * d.x)
        if (along > 0 && side < this.lane + r) return false
      }
      if (isTall && torches.some(t => Math.hypot(t.position.x - x, t.position.z - z) < r + 0.8)) return false
      return placed.every(p => Math.hypot(p.x - x, p.z - z) > p.r + r + 0.25)
    }
    // 靠牆的位置：離牆 0 ~ gap 公尺
    const nearWall = (r, gap) => {
      const d = rng.pick(DIRS)
      const u = rng.range(-inner + r, inner - r)
      const dist = inner - r - rng.range(0, gap)
      return { x: d.x * dist + d.z * u, z: d.z * dist - d.x * u, dir: d }
    }
    const anywhere = r => ({ x: rng.range(-inner + r, inner - r), z: rng.range(-inner + r, inner - r) })
    const area = (this.half / 8) ** 2 // 跟 16 m 圖塊比的面積倍數：擺設數量跟著放大
    const keep = (x, z, r) => {
      placed.push({ x, z, r })
      colliders.push({ type: 'circle', x, z, r })
    }
    const tryPlace = (tries, fn) => {
      for (let k = 0; k < tries; k++) if (fn()) return true
      return false
    }

    // 1. 雕像（先放，比較挑位置）：靠牆、面向室內；大圖塊可能有 2 座
    const statues = (rng.chance(0.55) ? 1 : 0) + (area > 2 && rng.chance(0.5) ? 1 : 0)
    for (let k = 0; k < statues; k++) {
      tryPlace(40, () => {
        const { geometry, body, radius } = statueGeometry(rng)
        const p = nearWall(radius, 0.25)
        if (!isFree(p.x, p.z, radius, true)) {
          geometry.dispose()
          body.dispose()
          return false
        }
        const matrix = makeMatrix(new THREE.Vector3(p.x, 0, p.z), { y: Math.atan2(-p.dir.x, -p.dir.z) })
        add('statue', geometry, matrix)
        add('statue', body, matrix, true)
        keep(p.x, p.z, radius)
        return true
      })
    }

    // 2. 火盆（大圖塊）：牆上的火把照不到房間中間，在四個象限的中間放 1 ~ 3 個
    const braziers = area > 4.5 ? 3 : area > 3 ? 2 : area > 2 ? 1 : 0
    for (let k = 0; k < braziers; k++) {
      tryPlace(40, () => {
        const sx = rng.sign()
        const sz = rng.sign()
        const x = sx * inner * rng.range(0.35, 0.6)
        const z = sz * inner * rng.range(0.35, 0.6)
        const { iron, flame, radius } = brazierGeometry(rng)
        if (!isFree(x, z, radius)) {
          iron.dispose()
          return false
        }
        const matrix = makeMatrix(new THREE.Vector3(x, 0, z), { y: rng.range(0, Math.PI * 2) })
        add('iron', iron, matrix)
        torches.push({ position: flame.applyMatrix4(matrix), normal: new THREE.Vector3(0, 1, 0), size: 1.9, power: 1.6 })
        keep(x, z, radius)
        return true
      })
    }

    // 3. 崩塌的碎石堆：靠牆或在角落，大小石頭堆成一堆，夾著幾片掉下來的天花板石板
    const heaps = Math.round(rng.range(0.6, 2.2) * area * 0.7)
    for (let h = 0; h < heaps; h++) {
      tryPlace(30, () => {
        const R = rng.range(0.9, 1.5)
        const p = nearWall(R * 0.8, 0.3)
        if (!isFree(p.x, p.z, R)) return false
        const rocks = rng.int(9, 15)
        for (let k = 0; k < rocks; k++) {
          const d = Math.sqrt(rng.next()) * R
          const a = rng.range(0, Math.PI * 2)
          const r = rng.range(0.15, 0.5) * (1.1 - (d / R) * 0.6)
          const pile = (1 - d / R) * 0.45
          const pos = new THREE.Vector3(p.x + Math.cos(a) * d, pile + r * 0.25, p.z + Math.sin(a) * d)
          add('rock', rockGeometry(r, rng, { flat: rng.range(0.6, 0.9) }), makeMatrix(pos, { y: rng.range(0, Math.PI * 2), x: rng.range(-0.4, 0.4) }))
        }
        const slabs = rng.int(1, 3)
        for (let k = 0; k < slabs; k++) {
          const d = rng.range(0, R * 0.7)
          const a = rng.range(0, Math.PI * 2)
          const pos = new THREE.Vector3(p.x + Math.cos(a) * d, rng.range(0.15, 0.4), p.z + Math.sin(a) * d)
          add('rock', roughBox(rng.range(0.6, 1.1), rng.range(0.1, 0.18), rng.range(0.4, 0.8), rng, 0.04), makeMatrix(pos, { y: rng.range(0, Math.PI * 2), x: rng.range(-0.5, 0.5), z: rng.range(-0.5, 0.5) }))
        }
        keep(p.x, p.z, R * 0.8)
        ctx.heaps.push({ x: p.x, z: p.z, r: R })
        return true
      })
    }

    // 4. 大石頭：多半靠牆
    const boulders = Math.round(rng.int(2, 4) * area)
    for (let b = 0; b < boulders; b++) {
      tryPlace(30, () => {
        const r = rng.range(0.6, 1.1)
        const p = rng.chance(0.75) ? nearWall(r * 0.9, 0.6) : anywhere(r)
        if (!isFree(p.x, p.z, r * 0.9)) return false
        const flat = rng.range(0.6, 0.85)
        add('rock', rockGeometry(r, rng, { detail: 2, flat }), makeMatrix(new THREE.Vector3(p.x, r * flat * 0.45, p.z), { y: rng.range(0, Math.PI * 2) }), true)
        keep(p.x, p.z, r * 0.9)
        return true
      })
    }

    // 5. 墓碑：一組 2 ~ 4 個排成一排，面向圖塊中央
    const groups = Math.max(1, Math.round(rng.int(1, 2) * area * 0.8))
    for (let g = 0; g < groups; g++) {
      tryPlace(40, () => {
        const count = rng.int(2, 4)
        const anchor = anywhere(1)
        const yaw = Math.atan2(-anchor.x, -anchor.z) + rng.range(-0.3, 0.3)
        const row = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw))
        const spots = Array.from({ length: count }, (_, k) => {
          const offset = (k - (count - 1) / 2) * rng.range(0.85, 1.05)
          return { x: anchor.x + row.x * offset, z: anchor.z + row.z * offset }
        })
        if (!spots.every(s => isFree(s.x, s.z, 0.4))) return false
        spots.forEach(s => {
          const tilt = { y: yaw + rng.range(-0.15, 0.15), x: rng.range(-0.12, 0.1), z: rng.range(-0.1, 0.1) }
          add('tomb', tombstoneGeometry(rng.pick(TOMB_KINDS), rng), makeMatrix(new THREE.Vector3(s.x, -0.03, s.z), tilt))
          keep(s.x, s.z, 0.4)
        })
        return true
      })
    }

    // 6. 地上的碎石：多在牆邊、洞口附近，有些聚成一小堆；很低，沒有碰撞
    const pebble = (x, z, r) => add('rock', rockGeometry(r, rng, { detail: 0, flat: 0.55 }), makeMatrix(new THREE.Vector3(x, r * 0.2, z), { y: rng.range(0, Math.PI * 2) }))
    const count = Math.round(rng.int(80, 120) * area)
    for (let k = 0; k < count; k++) {
      const r = rng.chance(0.15) ? rng.range(0.15, 0.24) : rng.range(0.04, 0.13)
      const p = rng.chance(0.6) ? nearWall(0, 1.3) : anywhere(0.2)
      pebble(p.x, p.z, r)
    }
    const clusters = Math.round(rng.int(4, 7) * area)
    for (let c = 0; c < clusters; c++) {
      const p = rng.chance(0.5) ? nearWall(0.5, 1.5) : anywhere(0.6)
      const n = rng.int(6, 12)
      for (let k = 0; k < n; k++) {
        const a = rng.range(0, Math.PI * 2)
        const d = rng.range(0, 0.6)
        pebble(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, rng.range(0.04, 0.12))
      }
    }
    lanes.forEach(d => {
      for (let k = 0; k < 14; k++) {
        const u = rng.sign() * rng.range(0.6, 2.6)
        const dist = inner - rng.range(-0.3, 1.2)
        pebble(d.x * dist + d.z * u, d.z * dist - d.x * u, rng.range(0.04, 0.14))
      }
    })
  }

  /**
   * 貼花：牆、地板、天花板的裂痕、污漬、碎石，火把上方的煙燻，碎石堆上方天花板的裂痕，角落的蜘蛛網
   * 數量依圖塊面積放大（下面是 16 m 圖塊的數量）
   */
  _buildDecals(torchPlan, { rng, decals, webs, walls, heaps }) {
    const { half, wall, height } = this
    const inner = half - wall
    const area = (half / 8) ** 2
    const UP_N = new THREE.Vector3(0, 1, 0)
    const DOWN_N = new THREE.Vector3(0, -1, 0)
    const scaled = (min, max) => Math.round(rng.int(min, max) * area)
    const flatTangent = () => {
      const a = rng.range(0, Math.PI * 2)
      return new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
    }
    const dark = (alpha, warm = 1) => [0.05 * warm, 0.045, 0.04 / warm, alpha]
    const kinds = {
      crack: () => [DECAL.crack, rng.range(0.8, 2), dark(rng.range(0.8, 1))],
      stain: () => [DECAL.stain, rng.range(1, 2.6), rng.chance(0.4) ? [0.05, 0.07, 0.03, rng.range(0.7, 1)] : dark(rng.range(0.6, 1), 1.2)],
      gravel: () => [DECAL.gravel, rng.range(0.7, 1.6), [0.8, 0.78, 0.74, 1]],
    }

    // 1. 牆面：沿著牆的方向隨機轉一點
    walls.forEach(({ f, from, to }) => {
      const len = to - from
      const per = len / 13.75 // 跟 16 m 圖塊一整面牆比
      const list = [
        ...Array(Math.round(rng.int(2, 4) * per)).fill('crack'),
        ...Array(Math.round(rng.int(2, 3) * per)).fill('stain'),
      ]
      const normal = f.n.clone().negate()
      list.forEach(kind => {
        const [cell, size, rgba] = kinds[kind]()
        if (len < size) return
        const u = rng.range(from + size / 2, to - size / 2)
        const y = rng.range(size * 0.5, height - size * 0.5)
        const a = rng.range(-Math.PI, Math.PI)
        const tangent = f.t.clone().multiplyScalar(Math.cos(a)).addScaledVector(UP_N, Math.sin(a))
        decals.quad(f.toLocal(u, wall, y), normal, tangent, size, size, cell, rgba)
      })
    })

    // 2. 火把上方的煙燻（直的長條污漬）
    torchPlan.forEach((list, dir) => {
      const f = this._frame(dir)
      // 沒點的火把也留著煙燻（以前燒過）
      list.forEach(u => decals.quad(f.toLocal(u, wall, this.torchHeight + 1.05), f.n.clone().negate(), f.t, 0.8, 1.7, DECAL.stain, dark(0.95)))
    })

    // 3. 地板
    const onFloor = (kind, count) => {
      for (let k = 0; k < count; k++) {
        const [cell, size, rgba] = kinds[kind]()
        const x = rng.range(-inner + size / 2, inner - size / 2)
        const z = rng.range(-inner + size / 2, inner - size / 2)
        decals.quad(new THREE.Vector3(x, 0, z), UP_N, flatTangent(), size, size, cell, rgba)
      }
    }
    onFloor('crack', scaled(4, 7))
    onFloor('stain', scaled(4, 6))
    onFloor('gravel', scaled(6, 10))

    // 4. 天花板：裂痕比較多、比較大，污漬比較深
    const onCeiling = (cell, size, rgba, x, z) => decals.quad(new THREE.Vector3(x, height, z), DOWN_N, flatTangent(), size, size, cell, rgba)
    const ceilingAt = size => [rng.range(-inner + size / 2, inner - size / 2), rng.range(-inner + size / 2, inner - size / 2)]
    for (let k = 0, n = scaled(8, 12); k < n; k++) {
      const size = rng.range(1.4, 3)
      onCeiling(DECAL.crack, size, dark(1), ...ceilingAt(size))
    }
    for (let k = 0, n = scaled(5, 8); k < n; k++) {
      const size = rng.range(1.5, 3.2)
      onCeiling(DECAL.stain, size, dark(rng.range(0.7, 1)), ...ceilingAt(size))
    }
    // 碎石堆正上方：天花板崩掉的地方
    heaps.forEach(({ x, z, r }) => {
      onCeiling(DECAL.stain, r * 2.6, dark(1), x, z)
      onCeiling(DECAL.crack, r * 3, dark(1), x, z)
      onCeiling(DECAL.crack, r * 2.2, dark(1), x + rng.range(-0.4, 0.4), z + rng.range(-0.4, 0.4))
    })

    // 5. 蜘蛛網（偶爾才有）：天花板的角落（三角形斜跨兩面牆與天花板），更少在牆腳的角落
    ;[[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([sx, sz]) => {
      const c = this.protrude * 0.5 // 牆面有凸出的石塊，往內一點
      const cx = sx * (inner - c)
      const cz = sz * (inner - c)
      if (rng.chance(0.2)) {
        const a = rng.range(0.6, 1.5)
        const b = rng.range(0.6, 1.5)
        const d = rng.range(0.6, 1.4)
        webs.triangle(new THREE.Vector3(cx - sx * a, height - 0.02, cz), new THREE.Vector3(cx, height - 0.02, cz - sz * b), new THREE.Vector3(cx, height - d, cz))
      }
      if (rng.chance(0.06)) {
        const a = rng.range(0.4, 0.8)
        webs.triangle(new THREE.Vector3(cx - sx * a, 0.85, cz), new THREE.Vector3(cx, 0.85, cz - sz * a), new THREE.Vector3(cx - sx * 0.05, 0.85 + a * 0.8, cz - sz * 0.05))
      }
    })
  }
}
