import * as THREE from 'three'
import { torchParts } from '../dungeon/fires.js'
import { PropPool } from '../dungeon/propPool.js'
import { createRandom } from '../dungeon/random.js'

const TORCH_CENTER = 0.33 // 火把的原點離木柄底部多遠

/**
 * 遊戲物件的種類。要新增一種，在 ITEM_TYPES 加一筆：
 *   name：顯示的名字；note：背包裡的敘述；radius：放置時要留的空間（公尺）；bottom：原點到底部的距離（公尺）
 *   aim：準心離多近算對準（公尺，不填 = ItemManager 的 aim）
 *   materials()：自己的材質（同一種共用，會接上火把的燈光）；沒有這個 = 用地下城的材質
 *   iconMaterials()：畫背包圖示用的材質（不填 = materials()）
 *   build(materials, prop)：回傳 THREE.Object3D，原點在重心附近，對準時的外框叫 'outline'；prop = 從牆上拿下來的那一支（propPool 的樣板）
 *   shapes(RAPIER)：物理形狀 ColliderDesc[]
 *   hold：拿在手上時在鏡頭前的位置與轉向（畫面右下）
 *   drink：按住右鍵可以喝；喝完變成哪一種
 *   flame：有火，火焰底部的位置（物件座標）
 *   isTorch：可以插回牆上的火把台
 */
export const ITEM_TYPES = {
  redPotion: { name: '紅色藥水', note: '拿在手上，按住右鍵喝掉。', drink: 'emptyBottle', ...bottle(true) },
  emptyBottle: { name: '空瓶', note: '喝完剩下的瓶子，不能再喝。', ...bottle(false) },
  torch: { name: '火把', note: '照亮四周。對著空的火把台按右鍵可以插上去，按住右鍵可以熄滅。', flame: new THREE.Vector3(0, 0.23, 0), ...torch(true) },
  deadTorch: { name: '火把（熄滅）', note: '對著篝火或火盆按住右鍵可以復燃。', ...torch(false) },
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

function bottle(isFull) {
  return {
    radius: 0.12,
    bottom: 0.077,
    materials: () => ({
      glass: new THREE.MeshStandardMaterial({ color: 0xbfd2c8, roughness: 0.12, transparent: true, opacity: 0.28, depthWrite: false }),
      liquid: new THREE.MeshStandardMaterial(LIQUID),
      pour: pourMaterial(),
      cork: new THREE.MeshStandardMaterial({ color: 0x7a5636, roughness: 0.95 }),
      cord: new THREE.MeshStandardMaterial({ color: 0x4a3a26, roughness: 1 }),
    }),
    build({ glass, liquid, pour, cork, cord }) {
      const group = new THREE.Group()
      const add = (geometry, material, name = '') => {
        const mesh = new THREE.Mesh(geometry, material)
        mesh.name = name
        group.add(mesh)
        return mesh
      }
      if (isFull) {
        add(lathe([[0, -0.071], [0.047, -0.071], [0.056, -0.061], [0.056, 0.006], [0, 0.006]]), liquid, 'liquid')
        add(lathe(INSIDE), pour, 'pour').visible = false // 喝的時候才換成這個
        add(new THREE.CylinderGeometry(0.021, 0.018, 0.034, 12).translate(0, 0.11, 0), cork, 'cork')
      }
      add(new THREE.TorusGeometry(0.0255, 0.0035, 6, 18).rotateX(Math.PI / 2).translate(0, 0.064, 0), cord)
      add(new THREE.TorusGeometry(0.0255, 0.0035, 6, 18).rotateX(Math.PI / 2 + 0.08).translate(0, 0.07, 0), cord)
      add(lathe(BOTTLE), glass).renderOrder = 2 // 透明，最後畫
      group.add(outline(BOTTLE))
      return group
    },
    shapes: RAPIER => [
      // 瓶身：圓角圓柱，重心低，站得住、倒了會滾
      RAPIER.ColliderDesc.roundCylinder(0.045, 0.05, 0.012).setTranslation(0, -0.02, 0).setDensity(900),
      RAPIER.ColliderDesc.cylinder(0.042, 0.026).setTranslation(0, 0.083, 0).setDensity(250),
    ],
    hold: { position: [0.15, -0.115, -0.3], rotation: [0.15, 0, -0.12], scale: 0.62 },
  }
}

/** 牆上拿下來的火把；模型跟牆上的同一支（fires.js 的 torchParts，原點移到中間） */
function torch(isLit) {
  return {
    isTorch: true,
    radius: 0.2,
    bottom: TORCH_CENTER,
    aim: 0.3,
    iconMaterials: () => ({
      timber: new THREE.MeshStandardMaterial({ color: 0x8a6a48, vertexColors: true }),
      iron: new THREE.MeshStandardMaterial({ color: 0x8a8078, vertexColors: true }),
      dirt: new THREE.MeshStandardMaterial({ color: isLit ? 0xff8a30 : 0x7d6650, emissive: isLit ? 0xc04808 : 0, vertexColors: true }),
      ember: new THREE.MeshBasicMaterial({ vertexColors: true }),
    }),
    build(materials, prop = torchPool.pick(isLit ? 'torch' : 'deadTorch', 1, createRandom(1), rng => torchParts(rng, isLit))) {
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

const torchPool = new PropPool()
const LIQUID = { color: 0xb00d12, roughness: 0.25, emissive: 0x5a0204, emissiveIntensity: 0.9 } // 微微發光，暗處也找得到

/** 喝的時候的液體：裝滿整個瓶子的形狀，只畫水面（世界座標的高度 level）以下的部分 */
function pourMaterial() {
  const material = new THREE.MeshStandardMaterial({ ...LIQUID, side: THREE.DoubleSide })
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

const BOTTLE = [[0, -0.077], [0.05, -0.077], [0.062, -0.065], [0.062, 0.018], [0.052, 0.04], [0.027, 0.056], [0.0235, 0.066], [0.0235, 0.1], [0.03, 0.103], [0.03, 0.112], [0.0225, 0.113]]
const INSIDE = [[0, -0.071], [0.047, -0.071], [0.056, -0.061], [0.056, 0.016], [0.047, 0.036], [0.023, 0.052], [0.019, 0.066], [0.019, 0.1], [0, 0.1]] // 瓶子裡面

function lathe(profile) {
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 28)
}
