import * as THREE from 'three'
import { Sky } from 'three/addons/objects/Sky.js'

/**
 * 外面的夜空：three.js 的 Sky（Preetham 大氣散射），月亮當作太陽放在地平線上一點，整體壓暗、偏藍 = 夜晚
 * 地下城是封閉的，只有沒有東西擋住的地方看得到（中央大廳天花板的破洞、出口樓梯的盡頭）
 * 盒子跟著鏡頭走，畫在最遠的地方（Sky 的 shader 把深度設成 far），霧不影響
 */
export function createNightSky({ elevation = 9, azimuth = 140, tint = new THREE.Color(0.026, 0.038, 0.08) } = {}) {
  const sky = new Sky()
  sky.name = 'nightSky'
  sky.scale.setScalar(50)
  sky.frustumCulled = false
  sky.renderOrder = -1
  const { uniforms } = sky.material
  uniforms.turbidity.value = 1.5
  uniforms.rayleigh.value = 0.8
  uniforms.mieCoefficient.value = 0.004
  uniforms.mieDirectionalG.value = 0.85
  uniforms.sunPosition.value.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elevation), THREE.MathUtils.degToRad(azimuth))
  uniforms.nightTint = { value: tint }
  sky.material.fragmentShader = sky.material.fragmentShader
    .replace('uniform vec3 up;', 'uniform vec3 up;\nuniform vec3 nightTint;')
    .replace('gl_FragColor = vec4( retColor, 1.0 );', 'gl_FragColor = vec4( retColor * nightTint, 1.0 );')
  // 跟著正在畫的鏡頭（遊戲、測試用的鏡頭都一樣）
  sky.onBeforeRender = (renderer, scene, camera) => {
    sky.position.copy(camera.position)
    sky.updateMatrixWorld()
    sky.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, sky.matrixWorld)
  }
  return sky
}

