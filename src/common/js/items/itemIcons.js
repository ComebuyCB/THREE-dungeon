import * as THREE from 'three'
import { ITEM_TYPES } from './itemTypes.js'

/** 每種物件畫一張背包用的圖示（直接拍 3D 模型，背景透明）：{ 種類: data URL }；有其他外觀的（looks）多畫幾張：`種類_外觀` */
export function createItemIcons(size = 128) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.setSize(size, size, false)
  const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 20)
  const icons = {}
  const list = Object.entries(ITEM_TYPES).flatMap(([type, def]) => [[type, def], ...Object.keys(def.looks ?? {}).map(look => [`${type}_${look}`, def, look])])
  list.forEach(([key, def, look]) => {
    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight(0xfff0dc, 0x50402c, 1.3))
    const light = new THREE.DirectionalLight(0xffffff, 1.6)
    light.position.set(-1, 1.5, 2)
    scene.add(light)
    const materials = (def.iconMaterials ?? def.materials)()
    if (materials.glass) materials.glass.opacity = 0.3
    const object = def.build(materials)
    if (look) def.setLook(object, look)
    object.rotation.z = def.iconWidth ? -0.75 : -0.5
    object.scale.set(def.iconWidth ?? 1, 1, def.iconWidth ?? 1)
    scene.add(object)
    // 剛好放滿畫面（外框不算）
    const outline = object.getObjectByName('outline')
    outline.removeFromParent()
    const sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere())
    camera.position.copy(sphere.center).add(new THREE.Vector3(0, 0.25, 1).setLength(sphere.radius / Math.sin(THREE.MathUtils.degToRad(10)) * 0.9))
    camera.lookAt(sphere.center)
    renderer.render(scene, camera)
    icons[key] = renderer.domElement.toDataURL()
    object.traverse(obj => obj.geometry?.dispose())
  })
  renderer.dispose()
  renderer.forceContextLoss()
  return icons
}
