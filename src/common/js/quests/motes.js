import * as THREE from 'three'

/**
 * 微微發光、慢慢往上飄的光點（有聖水的水池、有生命氣息的土、魔法書）
 * 位置完全由時間算出來（shader），不用每個畫面更新頂點
 * @param {{ color: THREE.ColorRepresentation, radius: number, height: number, count: number, uniforms: { time, scale } }} options radius = 從多大的範圍飄出來、height = 飄多高（公尺）
 */
export function createMotes({ color, radius, height, count, uniforms }) {
  const positions = new Float32Array(count * 3) // 出發的位置
  const seeds = new Float32Array(count)
  for (let k = 0; k < count; k++) {
    const a = k * 2.39996 // 平均撒在圓裡面
    const d = Math.sqrt((k + 0.5) / count) * radius
    positions.set([Math.cos(a) * d, 0, Math.sin(a) * d], k * 3)
    seeds[k] = (k * 0.618034 + Math.random() * 0.2) % 1
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 1))
  const material = new THREE.ShaderMaterial({
    uniforms: { time: uniforms.time, scale: uniforms.scale, color: { value: new THREE.Color(color) }, rise: { value: height } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false // 位置在 shader 裡算
  points.renderOrder = 1
  return points
}

const VERTEX = `
uniform float time;
uniform float rise;
uniform float scale; // 畫面高度的一半（像素）
attribute float seed;
varying float vAlpha;
void main() {
  float life = fract( time * ( 0.1 + 0.07 * fract( seed * 7.3 ) ) + seed );
  vec3 p = position * ( 1.0 - 0.35 * life );
  p.x += 0.05 * sin( life * 7.0 + seed * 40.0 );
  p.z += 0.05 * cos( life * 6.0 + seed * 57.0 );
  p.y += life * rise * ( 0.6 + 0.4 * fract( seed * 3.7 ) );
  vAlpha = smoothstep( 0.0, 0.15, life ) * ( 1.0 - smoothstep( 0.55, 1.0, life ) ) * ( 0.75 + 0.25 * sin( time * 2.0 + seed * 30.0 ) );
  vec4 view = modelViewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * view;
  gl_PointSize = projectionMatrix[1][1] * scale * ( 0.045 + 0.04 * fract( seed * 5.1 ) ) / max( 0.2, - view.z );
}`

const FRAGMENT = `
uniform vec3 color;
varying float vAlpha;
void main() {
  float d = length( gl_PointCoord - 0.5 ) * 2.0;
  float glow = pow( max( 0.0, 1.0 - d ), 2.0 ) + smoothstep( 0.35, 0.0, d ) * 0.8;
  gl_FragColor = vec4( mix( color, vec3( 1.0 ), smoothstep( 0.3, 0.0, d ) * 0.3 ) * 1.5, glow * vAlpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
