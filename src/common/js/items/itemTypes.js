import * as THREE from 'three'
import { PropPool } from '../dungeon/propPool.js'

const TORCH_CENTER = 0.33 // 火把的原點離木柄底部多遠

/**
 * 遊戲物件的種類。要新增一種，在 ITEM_TYPES 加一筆：
 *   name：顯示的名字；note：背包裡的敘述；radius：放置時要留的空間（公尺）；bottom：原點到底部的距離（公尺）
 *   aim：準心離多近算對準（公尺，不填 = ItemManager 的 aim）
 *   span：長的東西沿著物件的 y 軸從哪裡到哪裡都對得到（[下, 上]，公尺；不填 = 只看中心點）
 *   materials()：自己的材質（同一種共用，會接上火把的燈光）；沒有這個 = 用地下城的材質
 *   iconWidth：畫圖示時加粗幾倍（細長的東西縮小之後才看得清楚）
 *   iconMaterials()：畫背包圖示用的材質（不填 = materials()）
 *   build(materials, prop)：回傳 THREE.Object3D，原點在重心附近，對準時的外框叫 'outline'；prop = 從牆上拿下來的那一支（propPool 的樣板）
 *   shapes(RAPIER)：物理形狀 ColliderDesc[]
 *   hold：拿在手上時在鏡頭前的位置與轉向（畫面右下）
 *   drink：按住右鍵可以喝；喝完變成哪一種
 *   flame：有火，火焰底部的位置（物件座標）
 *   isTorch：可以插回牆上的火把台
 *   isWeapon：武器（左鍵揮擊時揮得比較大、比較有力，打到東西多一聲鐵器的聲音）
 *   surface：被打到時的聲音（wood、metal）；沒有 = 悶悶的一聲
 *   drop：掉到地上的聲音（itemSounds.js 的 drop：bottle、bottleFull、sword、slime）；沒有 = 同 surface
 *   ghost()：半透明的形狀，表示可以放在這裡（questManager.js 的 slots）
 */
const LIQUID = { color: 0xb00d12, roughness: 0.25, emissive: 0x5a0204, emissiveIntensity: 0.06 } // 幾乎不發光：暗處要靠火把才看得到
const HOLY_WATER = { color: 0x4fb4e6, roughness: 0.15, emissive: 0x0c5c8c, emissiveIntensity: 0.06 }
const LIFE_SOIL = { color: 0x4a2216, roughness: 1, emissive: 0x060c02, emissiveIntensity: 0.05 } // 跟墓地的土一樣：紅黑色（有地下城材質時用墓地土的貼圖，見 bottle）
export const SLIME_CORE = { color: 0x2f9a45, emissive: 0x06200a, roughness: 0.5 } // 史萊姆裡面的核（slimes.js 也用）

export const ITEM_TYPES = {
  redPotion: { name: '紅色藥水', note: '拿在手上，按住右鍵喝掉，回復 300 生命。', drink: 'emptyBottle', ...bottle(LIQUID) },
  emptyBottle: { name: '空瓶', note: '可以裝聖水、有生命氣息的土壤：對準之後按 E。', ...bottle(null) },
  holyWater: { name: '聖水瓶', note: '從有水的祈禱雕像水池裝來的，放到書台桌上。按住右鍵灑出去：噴到史萊姆會讓牠融化。', pour: '灑聖水', ...bottle(HOLY_WATER) },
  lifeSoil: { name: '有生命氣息的土壤', note: '從發光的墓地裝來的，放到書台桌上。按住右鍵倒出去：撒到史萊姆會讓牠變成石頭。', pour: '倒出土壤', ...bottle(LIFE_SOIL, true) },
  ironSword: { name: '鐵劍', note: '左鍵揮砍；按住 Q 再按住左鍵蓄力，放開 = 投擲出去。', isWeapon: true, attack: 0, surface: 'metal', drop: 'sword', ...sword() },
  torch: { name: '火把', note: '照亮四周。對著空的火把台按 E 可以插上去，對著熄滅的火把按右鍵可以點燃它；沒對準時按住右鍵熄滅。', flame: new THREE.Vector3(0, 0.23, 0), ...torch(true) },
  deadTorch: { name: '火把（熄滅）', note: '對著燒著的火把、篝火或火盆按右鍵可以點燃。', ...torch(false) },
  magicBook: { name: '華麗書本', note: '圖書館裡找到的書，封面上的法陣微微發光，好像藏著什麼魔法。', surface: 'wood', ...magicBook() },
  slimeCore: { name: '史萊姆核心', note: '史萊姆融化之後留下來的核，圓圓的、有點彈性。', drop: 'slime', ...slimeCore() },
}

/**
 * 喝藥水：液體的水面永遠是水平的，瓶子怎麼斜都一樣
 * @param {THREE.Object3D} object 藥水的物件
 * @param {number} amount 剩多少（1 = 滿，0 = 喝完）
 */
export function pourLiquid(object, amount) {
  const pour = object.getObjectByName('pour')
  object.getObjectByName('cork').visible = false
  object.getObjectByName('liquid').visible = false
  pour.visible = amount > 0
  object.updateMatrixWorld()
  // 瓶子裡面最低、最高的地方（每一圈的半徑 r、高度 y 轉到世界座標）
  const { elements: e } = object.matrixWorld
  const [up, side] = [e[5], Math.hypot(e[1], e[9])]
  const low = Math.min(...INSIDE.map(([r, y]) => y * up - r * side))
  const high = Math.max(...INSIDE.map(([r, y]) => y * up + r * side))
  pour.material.userData.level.value = e[13] + THREE.MathUtils.lerp(low, high, amount * 0.45)
}

/** 倒出去之前拔掉瓶塞、放開就塞回去；水面保持水平（土不會流動，跟著瓶子轉）；每個畫面、瓶子的位置更新後呼叫 */
export function openBottle(object, isOpen, isLiquid) {
  const cork = object.getObjectByName('cork')
  if (!cork) return // 已經倒完，是空瓶
  if (isOpen && isLiquid) {
    pourLiquid(object, 1)
    return
  }
  cork.visible = !isOpen
  object.getObjectByName('liquid').visible = true
  object.getObjectByName('pour').visible = false
}

/** 瓶口的位置（世界座標） */
export function bottleMouth(object) {
  object.updateMatrixWorld()
  return new THREE.Vector3(0, 0.113, 0).applyMatrix4(object.matrixWorld)
}

/** 瓶子；content = 裡面裝的東西的材質（null = 空瓶）；isSoil = 裝的是土：長出小小的嫩芽 */
function bottle(content, isSoil = false) {
  return {
    isBottle: true, // 史萊姆會把地上的瓶子吞進去
    drop: content ? 'bottleFull' : 'bottle',
    radius: 0.12,
    bottom: 0.077,
    materials: dungeon => ({
      glass: new THREE.MeshStandardMaterial({ color: 0xbfd2c8, roughness: 0.12, transparent: true, opacity: 0.28, depthWrite: false }),
      // 土壤瓶：用墓地土的貼圖（dungeon.materials.dirt），顏色跟墓地一樣；背包圖示沒有地下城材質，就用 LIFE_SOIL 的顏色
      liquid: new THREE.MeshStandardMaterial(isSoil && dungeon?.dirt?.map ? { ...content, map: dungeon.dirt.map, color: 0x8c4228 } : content ?? LIQUID), // 隔著玻璃看起來會淡一點：顏色比墓地的土更紅更深
      sprout: new THREE.MeshStandardMaterial({ color: 0x5fae3a, emissive: 0x2f7a16, emissiveIntensity: 0.08, roughness: 0.7, side: THREE.DoubleSide }),
      pour: pourMaterial(content ?? LIQUID),
      cork: new THREE.MeshStandardMaterial({ color: 0x7a5636, roughness: 0.95 }),
      cord: new THREE.MeshStandardMaterial({ color: 0x4a3a26, roughness: 1 }),
    }),
    build({ glass, liquid, sprout, pour, cork, cord }) {
      const group = new THREE.Group()
      const add = (geometry, material, name = '') => {
        const mesh = new THREE.Mesh(geometry, material)
        mesh.name = name
        group.add(mesh)
        return mesh
      }
      if (content) {
        add(lathe([[0, -0.071], [0.047, -0.071], [0.056, -0.061], [0.056, 0.006], [0, 0.006]]), liquid, 'liquid')
        add(lathe(INSIDE), pour, 'pour').visible = false // 喝的時候才換成這個
        add(new THREE.CylinderGeometry(0.021, 0.018, 0.034, 12).translate(0, 0.11, 0), cork, 'cork')
      }
      if (isSoil) {
        add(new THREE.CylinderGeometry(0.0016, 0.0022, 0.036, 6).translate(0, 0.023, 0), sprout)
        ;[-1, 1].forEach(s => add(new THREE.SphereGeometry(0.011, 10, 6).scale(1, 0.22, 0.55).rotateZ(s * 0.5).translate(s * 0.0105, 0.044, 0), sprout))
        for (let k = 0; k < 7; k++) add(new THREE.SphereGeometry(0.0028, 6, 5).translate(Math.sin(k * 0.9) * 0.0555, -0.055 + k * 0.0085, Math.cos(k * 0.9) * 0.0555), sprout) // 土裡的光點
      }
      add(new THREE.TorusGeometry(0.0255, 0.0035, 6, 18).rotateX(Math.PI / 2).translate(0, 0.064, 0), cord)
      add(new THREE.TorusGeometry(0.0255, 0.0035, 6, 18).rotateX(Math.PI / 2 + 0.08).translate(0, 0.07, 0), cord)
      add(lathe(BOTTLE), glass).renderOrder = 2 // 透明，最後畫
      group.add(outline(BOTTLE))
      return group
    },
    ghost: () => ghost(outline(BOTTLE)),
    shapes: RAPIER => [
      // 瓶身：圓角圓柱，重心低，站得住、倒了會滾
      RAPIER.ColliderDesc.roundCylinder(0.045, 0.05, 0.012).setTranslation(0, -0.02, 0).setDensity(900),
      RAPIER.ColliderDesc.cylinder(0.042, 0.026).setTranslation(0, 0.083, 0).setDensity(250),
    ],
    hold: { position: [0.15, -0.115, -0.3], rotation: [0.15, 0, -0.12], scale: 0.62 },
  }
}

/** 牆上拿下來的火把；模型跟牆上的同一支（propKinds.js 的 torch，原點移到中間） */
function torch(isLit) {
  return {
    isTorch: true,
    surface: 'wood',
    radius: 0.2,
    bottom: TORCH_CENTER,
    aim: 0.3,
    iconMaterials: () => ({
      timber: new THREE.MeshStandardMaterial({ color: 0x8a6a48, vertexColors: true }),
      iron: new THREE.MeshStandardMaterial({ color: 0x8a8078, vertexColors: true }),
      dirt: new THREE.MeshStandardMaterial({ color: isLit ? 0xff8a30 : 0x7d6650, emissive: isLit ? 0xc04808 : 0, vertexColors: true }),
      ember: new THREE.MeshBasicMaterial({ vertexColors: true }),
    }),
    build(materials, prop = torchPool.get(isLit ? 'torch' : 'deadTorch', 0)) {
      const group = new THREE.Group()
      prop.geometries.forEach(([key, geometry]) => group.add(new THREE.Mesh(geometry.clone().translate(0, -TORCH_CENTER, 0), materials[key])))
      group.add(outline([[0, -0.33], [0.028, -0.33], [0.028, 0.02], [0.075, 0.08], [0.098, 0.285]]))
      return group
    },
    shapes: RAPIER => [
      RAPIER.ColliderDesc.cylinder(0.18, 0.028).setTranslation(0, -0.15, 0).setDensity(600),
      RAPIER.ColliderDesc.cylinder(0.11, 0.075).setTranslation(0, 0.15, 0).setDensity(300),
    ],
    hold: { position: [0.32, -0.3, -0.55], rotation: [-0.12, 0, -0.1], scale: 0.7 },
  }
}

/** 鐵劍：真的鐵做的，跟石像完全不搭；原點在握柄中間，劍尖朝 +y */
function sword() {
  const [GUARD, BLADE] = [0.14, 1.2] // 護手的高度、劍身多長
  const ring = () => {
    const mesh = outline([[0, -0.19], [0.024, -0.19], [0.024, GUARD - 0.02], [0.04, GUARD], [0.036, GUARD + 0.04], [0.026, GUARD + BLADE - 0.12], [0, GUARD + BLADE]])
    mesh.scale.z = 0.45
    return mesh
  }
  return {
    radius: 0.3,
    iconWidth: 2,
    bottom: 0.2,
    aim: 0.2,
    span: [-0.19, GUARD + BLADE], // 劍柄尾端到劍尖都拿得起來
    materials: () => ({
      blade: new THREE.MeshStandardMaterial({ color: 0xbfd0de, emissive: 0x10161c, roughness: 0.2, metalness: 0.55, flatShading: true }),
      guard: new THREE.MeshStandardMaterial({ color: 0x6d7884, emissive: 0x06080a, roughness: 0.35, metalness: 0.6 }),
      grip: new THREE.MeshStandardMaterial({ color: 0x5a2c17, roughness: 0.85 }),
    }),
    build({ blade, guard, grip }) {
      const group = new THREE.Group()
      const add = (geometry, material) => group.add(new THREE.Mesh(geometry, material))
      // 劍身：菱形剖面，往劍尖慢慢變窄，最後 12 cm 收尖
      const section = [[0.033, 0], [0.011, 0.0052], [0, 0.0036], [-0.011, 0.0052], [-0.033, 0], [-0.011, -0.0052], [0, -0.0036], [0.011, -0.0052]] // 中間一道血槽
      const rows = [[0, 1], [0.4, 0.92], [BLADE - 0.12, 0.72], [BLADE, 0.02]]
      const positions = []
      rows.slice(1).forEach(([y1, k1], r) => {
        const [y0, k0] = rows[r]
        section.forEach(([x, z], i) => {
          const [x2, z2] = section[(i + 1) % section.length]
          const quad = [[x * k0, y0, z], [x2 * k0, y0, z2], [x2 * k1, y1, z2], [x * k1, y1, z]].map(([a, b, c]) => [a, b + GUARD, -c * (b === BLADE ? 0.2 : 1)])
          ;[0, 1, 2, 0, 2, 3].forEach(n => positions.push(...quad[n]))
        })
      })
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      g.computeVertexNormals()
      add(g, blade)
      add(new THREE.CylinderGeometry(0.011, 0.016, 0.15, 10).rotateZ(-Math.PI / 2).translate(0.075, GUARD, 0), guard)
      add(new THREE.CylinderGeometry(0.016, 0.011, 0.15, 10).rotateZ(-Math.PI / 2).translate(-0.075, GUARD, 0), guard)
      ;[-1, 1].forEach(s => add(new THREE.SphereGeometry(0.018, 12, 8).translate(s * 0.152, GUARD, 0), guard))
      add(new THREE.BoxGeometry(0.056, 0.034, 0.03).translate(0, GUARD, 0), guard)
      add(new THREE.CylinderGeometry(0.0155, 0.0155, 0.27, 12).translate(0, -0.005, 0), grip)
      for (let k = 0; k < 9; k++) add(new THREE.TorusGeometry(0.0155, 0.0026, 5, 14).rotateX(Math.PI / 2 + 0.2).translate(0, -0.12 + k * 0.029, 0), grip) // 纏繞的皮繩
      add(new THREE.SphereGeometry(0.03, 14, 10).scale(1, 1, 0.7).translate(0, -0.165, 0), guard)
      group.add(ring())
      return group
    },
    ghost: () => ghost(ring()),
    shapes: RAPIER => [
      RAPIER.ColliderDesc.cuboid(0.03, BLADE / 2, 0.008).setTranslation(0, GUARD + BLADE / 2, 0).setDensity(2000),
      RAPIER.ColliderDesc.cuboid(0.16, 0.016, 0.016).setTranslation(0, GUARD, 0).setDensity(2500),
      RAPIER.ColliderDesc.cylinder(0.16, 0.018).setTranslation(0, -0.03, 0).setDensity(3500),
    ],
    hold: { position: [0.3, -0.3, -0.52], rotation: [-0.62, -0.25, 0.12], scale: 0.62 },
  }
}

/** 華麗書本：深紫色的皮革封面、金色的包角與扣環，中間一顆發光的寶石，外圈一道發光的法陣；原點在中心，平放（封面朝 +y） */
function magicBook() {
  const [W, T, D] = [0.24, 0.065, 0.32] // 寬（x）、厚（y）、高（z）
  const box = (w, h, d, material) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
  return {
    radius: 0.25,
    bottom: T / 2,
    aim: 0.25,
    materials: () => ({
      leather: new THREE.MeshStandardMaterial({ color: 0x3a1f4a, emissive: 0x0c0414, roughness: 0.7 }),
      pages: new THREE.MeshStandardMaterial({ color: 0xcdbf9a, roughness: 0.9 }),
      gold: new THREE.MeshStandardMaterial({ color: 0xc9a24a, emissive: 0x1a1204, roughness: 0.35, metalness: 0.75 }),
      gem: new THREE.MeshStandardMaterial({ color: 0xb07cff, emissive: 0x7a3cff, emissiveIntensity: 1.4, roughness: 0.15 }),
      rune: new THREE.MeshBasicMaterial({ color: 0xb98cff, fog: false }),
    }),
    build({ leather, pages, gold, gem, rune }) {
      const group = new THREE.Group()
      const add = (mesh, x = 0, y = 0, z = 0) => {
        mesh.position.set(x, y, z)
        group.add(mesh)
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
      group.add(frame)
      return group
    },
    shapes: RAPIER => [RAPIER.ColliderDesc.cuboid(W / 2, T / 2, D / 2).setDensity(700)],
    hold: { position: [0.24, -0.26, -0.5], rotation: [0.9, -0.3, 0.1], scale: 0.8 },
  }
}

/** 史萊姆的核：圓球，原點在中心 */
function slimeCore() {
  const R = 0.14
  return {
    radius: R + 0.05,
    bottom: R,
    aim: 0.22,
    materials: () => ({ core: new THREE.MeshStandardMaterial(SLIME_CORE) }),
    build({ core }) {
      const group = new THREE.Group()
      group.add(new THREE.Mesh(new THREE.SphereGeometry(R, 28, 20), core))
      group.add(outline(Array.from({ length: 13 }, (_, k) => [Math.sin((k / 12) * Math.PI) * R, -Math.cos((k / 12) * Math.PI) * R])))
      return group
    },
    shapes: RAPIER => [RAPIER.ColliderDesc.ball(R).setDensity(300)],
    hold: { position: [0.2, -0.17, -0.4], rotation: [0, 0, 0], scale: 0.36 },
  }
}

const torchPool = new PropPool()

/** 喝、灑出去的時候的液體：裝滿整個瓶子的形狀，只畫水面（世界座標的高度 level）以下的部分 */
function pourMaterial(content) {
  const material = new THREE.MeshStandardMaterial({ ...content, side: THREE.DoubleSide })
  const level = { value: 0 }
  material.userData.level = level
  material.customProgramCacheKey = () => 'pour'
  material.onBeforeCompile = shader => {
    shader.uniforms.pourLevel = level
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vPourY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPourY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float pourLevel;\nvarying float vPourY;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif ( vPourY > pourLevel ) discard;')
  }
  return material
}

/** 對準時的外框：比物件大一點、只畫背面 */
export function outline(profile) {
  const geometry = lathe(profile.map(([r, y]) => [r ? r + 0.005 : 0, y + (y < 0 ? -0.005 : 0.005)]))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0xffc46b, side: THREE.BackSide }))
  mesh.name = 'outline'
  mesh.visible = false
  return mesh
}

/** 外框 → 半透明的形狀 */
function ghost(mesh) {
  Object.assign(mesh.material, { transparent: true, opacity: 0.35, depthWrite: false })
  return mesh
}

const BOTTLE = [[0, -0.077], [0.05, -0.077], [0.062, -0.065], [0.062, 0.018], [0.052, 0.04], [0.027, 0.056], [0.0235, 0.066], [0.0235, 0.1], [0.03, 0.103], [0.03, 0.112], [0.0225, 0.113]]
const INSIDE = [[0, -0.071], [0.047, -0.071], [0.056, -0.061], [0.056, 0.016], [0.047, 0.036], [0.023, 0.052], [0.019, 0.066], [0.019, 0.1], [0, 0.1]] // 瓶子裡面

/** 瓶子外面在高度 y（物件座標）的半徑：握住瓶子的手指貼著表面用（avatar.js） */
export function bottleRadius(y) {
  const k = BOTTLE.findIndex(([, top], n) => n > 1 && top >= y)
  if (k < 0) return BOTTLE.at(-1)[0]
  const [[r0, y0], [r1, y1]] = [BOTTLE[k - 1], BOTTLE[k]]
  return THREE.MathUtils.lerp(r0, r1, THREE.MathUtils.clamp((y - y0) / Math.max(1e-6, y1 - y0), 0, 1))
}

function lathe(profile) {
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 28)
}
