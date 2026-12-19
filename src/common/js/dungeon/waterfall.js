import * as THREE from 'three'
import { makeMatrix } from './geometry.js'
import { stone } from './rocks.js'

/**
 * 中央大廳的「瀑布」樣式（另一種樣式是 hall.js 的大水池，設定面板「地下城 → 中央大廳」切換）：
 * 天花板的破洞有水一直流下來，穿過正中間堆起來的大石頭一直落到水面；地上是一攤不規則的淺水（天然形成的），往外漫開，往四個角落流過去、在角落積成一灘
 * 水是流動的：水面的波紋往外流、瀑布的水紋往下沖、石頭頂上濺起水滴（全部是 shader，跟著 WATER_UNIFORMS.time 動）
 * 每個函式回傳 parts：[材質名稱, 幾何（圖塊座標）, 遊戲物件會不會碰到][]，原點 = 圖塊中央的地板
 */

const V = (x, y, z) => new THREE.Vector3(x, y, z)
export const FALL = { pile: 1.5, water: 0.06, fall: 0.42 } // 石頭堆半徑、水面多高、瀑布半徑

/** 全部的水共用：time 由 main.js 每個畫面加上去 */
export const WATER_UNIFORMS = { time: { value: 0 } }

/** 水的材質（不受火把光影響，自己發一點冷光；有霧）：flow = 地上的水、fall = 瀑布、splash = 水花 */
export function createWaterMaterials() {
  const fog = THREE.UniformsUtils.clone(THREE.UniformsLib.fog)
  const uniforms = { ...fog, time: WATER_UNIFORMS.time }
  const base = { uniforms, fog: true, transparent: true, depthWrite: false }
  return {
    flow: new THREE.ShaderMaterial({ ...base, vertexShader: FLOW_VERTEX, fragmentShader: NOISE + FLOW_FRAGMENT }),
    fall: new THREE.ShaderMaterial({ ...base, side: THREE.DoubleSide, vertexShader: FALL_VERTEX, fragmentShader: NOISE + FALL_FRAGMENT }),
    splash: new THREE.ShaderMaterial({ ...base, blending: THREE.AdditiveBlending, vertexShader: SPLASH_VERTEX, fragmentShader: SPLASH_FRAGMENT }),
  }
}

/**
 * 水漫開的範圍：回傳 (x, z) → 離岸邊多遠（正 = 在水裡，公尺）與是不是角落的積水
 * 中間一攤不規則的水，往四個角落各流出一條彎彎曲曲的水道（越流越寬），在角落積成一灘；邊緣用幾個 sin 疊起來，看起來是天然的
 */
export function poolShape(rng, inner) {
  const base = THREE.MathUtils.clamp(inner * 0.3, 2.8, 4)
  const waves = Array.from({ length: 5 }, (_, k) => ({ k: k + 2, a: rng.range(0, Math.PI * 2), amp: rng.range(0.05, 0.13) / (k * 0.5 + 1) }))
  const wobbles = Array.from({ length: 4 }, (_, k) => ({ fx: rng.range(0.6, 1.6) * (k + 1), fz: rng.range(0.6, 1.6) * (k + 1), p: rng.range(0, 6.3), amp: 0.32 / (k + 1) }))
  const wobble = (x, z) => wobbles.reduce((sum, w) => sum + w.amp * Math.sin(x * w.fx + w.p) * Math.sin(z * w.fz - w.p * 1.3), 0)
  const end = inner - 0.2
  const streams = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sz]) => {
    const corner = new THREE.Vector2(sx * end, sz * end)
    const side = new THREE.Vector2(-corner.y, corner.x).normalize()
    const bends = rng.int(1, 3)
    const phase = rng.range(0, Math.PI * 2)
    const amp = rng.range(0.8, 1.6)
    const points = Array.from({ length: 17 }, (_, k) => {
      const t = k / 16
      return corner.clone().multiplyScalar(t).addScaledVector(side, Math.sin(t * Math.PI * bends + phase) * Math.sin(t * Math.PI) * amp)
    })
    return { corner, points, width: rng.range(0.45, 0.7), pool: rng.range(2.2, 3.2), stretch: rng.range(0.75, 1.3) }
  })
  return (x, z) => {
    const a = Math.atan2(x, z)
    const middle = base * (1 + waves.reduce((sum, w) => sum + w.amp * Math.sin(w.k * a + w.a), 0)) - Math.hypot(x, z)
    let best = middle
    let pool = 0
    streams.forEach(({ corner, points, width, pool: R, stretch }) => {
      // 水道：到折線的距離；離中心越遠越寬
      for (let k = 1; k < points.length; k++) {
        const [p, q] = [points[k - 1], points[k]]
        const dx = q.x - p.x
        const dz = q.y - p.y
        const t = THREE.MathUtils.clamp(((x - p.x) * dx + (z - p.y) * dz) / (dx * dx + dz * dz), 0, 1)
        const d = Math.hypot(x - p.x - dx * t, z - p.y - dz * t)
        best = Math.max(best, width * (0.7 + ((k - 1 + t) / 16) * 0.9) - d)
      }
      // 角落的積水：歪一點的橢圓
      const ex = (x - corner.x) * stretch
      const ez = (z - corner.y) / stretch
      const inPool = R - Math.hypot(ex, ez)
      if (inPool > best) best = inPool
      pool = Math.max(pool, THREE.MathUtils.smoothstep(inPool, -0.5, 1.2))
    })
    return { depth: best + wobble(x, z) * 0.6, pool }
  }
}

/**
 * 地上的水：鋪滿房間的格子，只留下在水裡（或岸邊一點點）的三角形
 * 屬性 edge：0 = 岸邊（透明）~ 1 = 水裡；pool：1 = 角落的積水，比較深、比較平靜
 * 回傳 [['flow', 幾何]]
 */
export function flowParts(shape, inner) {
  const step = 0.3
  const n = Math.ceil((inner * 2) / step)
  const positions = []
  const edges = []
  const pools = []
  const indices = []
  const ids = new Map()
  const fade = 0.45 // 岸邊多寬的範圍慢慢變透明
  const vertex = (i, j) => {
    const id = i * (n + 1) + j
    if (ids.has(id)) return ids.get(id)
    const [x, z] = [-inner + i * step, -inner + j * step]
    const { depth, pool } = shape(x, z)
    positions.push(x, FALL.water, z)
    edges.push(THREE.MathUtils.clamp(depth / fade, 0, 1))
    pools.push(pool)
    ids.set(id, positions.length / 3 - 1)
    return positions.length / 3 - 1
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const corners = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]
      if (!corners.some(([a, b]) => shape(-inner + a * step, -inner + b * step).depth > 0)) continue
      const [a, b, c, d] = corners.map(([u, v]) => vertex(u, v))
      indices.push(a, c, b, b, c, d)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('edge', new THREE.Float32BufferAttribute(edges, 1))
  g.setAttribute('pool', new THREE.Float32BufferAttribute(pools, 1))
  g.setIndex(indices)
  g.computeVertexNormals()
  return [['flow', g]]
}

/** 瀑布：從天花板的破洞（top）一直落到石頭堆頂上（bottom），越往下散得越開；兩層（外面那層透明一點） */
export function fallParts(top, bottom) {
  return [0, 1].map(layer => {
    const r = FALL.fall * (layer ? 1.25 : 0.8)
    const g = new THREE.CylinderGeometry(r * 0.75, r * 1.25, top - bottom, 24, 16, true).translate(0, (top + bottom) / 2, 0)
    const n = g.getAttribute('position').count
    g.setAttribute('layer', new THREE.Float32BufferAttribute(new Float32Array(n).fill(layer), 1))
    return ['fall', g]
  })
}

/** 水花：瀑布打到石頭頂上濺起來的水滴（每一顆的位置在 shader 裡跟著時間算） */
export function splashParts(rng, top) {
  const positions = []
  const seeds = []
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  const indices = []
  const add = (x, y, z, size, kind) => {
    const seed = rng.range(0, 100)
    const start = positions.length / 3
    corners.forEach(([u, v]) => {
      positions.push(x, y, z)
      seeds.push(seed, u, v, size + kind * 10)
    })
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3)
  }
  for (let k = 0; k < 50; k++) add(0, top, 0, rng.range(0.02, 0.045), 0) // 打在石頭頂上濺起來
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 4))
  g.setIndex(indices)
  g.boundingSphere = new THREE.Sphere(V(0, top / 2, 0), top + 2)
  return [['splash', g]]
}

/**
 * 正中間的石頭堆：天花板掉下來的大石頭堆成一座小丘，瀑布打在上面；底下一圈小石頭泡在水裡
 * 回傳 { parts, top（最高點）, circles（碰撞：爬得上去的小丘） }
 */
export function rockPileParts(rng) {
  const parts = []
  const add = g => parts.push(['rock', g, true])
  const R = FALL.pile
  let top = 0
  // 一層層往上堆：越上面越小、越靠中間
  ;[[7, 0.75, 0.55], [5, 0.45, 0.45], [3, 0.2, 0.38], [1, 0, 0.32]].forEach(([count, ring, size], layer) => {
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + rng.range(-0.3, 0.3) + layer
      const d = R * ring * rng.range(0.85, 1.1)
      const s = size * rng.range(0.85, 1.2)
      const y = layer * 0.36 + s * 0.45
      top = Math.max(top, y + s * 0.5)
      add(stone(rng, { size: [s * 1.15, s * 0.8, s], cuts: rng.int(8, 11), sharp: 40, rough: 0.035, uvScale: 0.3, matrix: makeMatrix(V(Math.sin(a) * d, y, Math.cos(a) * d), { y: rng.range(0, 6), x: rng.range(-0.3, 0.3), z: rng.range(-0.3, 0.3) }) }))
    }
  })
  // 腳下泡在水裡的小石頭
  for (let k = rng.int(14, 20); k > 0; k--) {
    const a = rng.range(0, Math.PI * 2)
    const d = R * rng.range(1, 1.6)
    const s = rng.range(0.1, 0.24)
    add(stone(rng, { size: [s, s * 0.6, s * 0.9], cuts: 8, sharp: 30, rough: 0.03, uvScale: 0.3, matrix: makeMatrix(V(Math.sin(a) * d, s * 0.2, Math.cos(a) * d), { y: rng.range(0, 6), x: rng.range(-0.3, 0.3) }) }))
  }
  const circles = [{ type: 'circle', x: 0, z: 0, r: R * 0.85, dome: { r: R * 1.05, y: 0, h: top * 0.85 } }]
  return { parts, top, circles }
}

// shader

const NOISE = `
float wHash( vec2 p ) { p = fract( p * vec2( 123.34, 345.45 ) ); p += dot( p, p + 34.345 ); return fract( p.x * p.y ); }
float wNoise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( wHash( i ), wHash( i + vec2( 1, 0 ) ), f.x ), mix( wHash( i + vec2( 0, 1 ) ), wHash( i + vec2( 1, 1 ) ), f.x ), f.y );
}
`

const FOG_COLOR = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`

const FLOW_VERTEX = `
#include <fog_pars_vertex>
attribute float edge;
attribute float pool;
varying float vEdge;
varying float vPool;
varying vec2 vLocal;
void main() {
  vEdge = edge;
  vPool = pool;
  vLocal = position.xz; // 圖塊座標：中心 = 瀑布
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vec4 view = viewMatrix * world;
  gl_Position = projectionMatrix * view;
  #ifdef USE_FOG
    vFogDepth = - view.z;
  #endif
}`

// 地上的水：波紋從中心往外流（離中心的距離 - 時間），岸邊淡出；石頭堆旁邊一圈圈往外推的漣漪；角落的積水比較深、比較平靜
const FLOW_FRAGMENT = `
#include <fog_pars_fragment>
uniform float time;
varying float vEdge;
varying float vPool;
varying vec2 vLocal;
void main() {
  vec2 local = vLocal;
  float r = length( local );
  float a = atan( local.x, local.y );
  float n = wNoise( vec2( a * 5.0, r * 2.2 - time * 1.4 ) ) * 0.6 + wNoise( vec2( a * 11.0 + 3.0, r * 4.5 - time * 2.3 ) ) * 0.4;
  float calm = 1.0 - vPool * 0.75;
  float ripple = smoothstep( 0.55, 0.85, n ) * calm;
  float rings = smoothstep( 0.6, 1.0, sin( r * 9.0 - time * 5.0 + wNoise( local * 2.0 ) * 2.0 ) ) * smoothstep( 4.0, 1.6, r ) * smoothstep( 1.0, 1.5, r );
  vec3 deep = mix( vec3( 0.004, 0.014, 0.04 ), vec3( 0.002, 0.008, 0.032 ), vPool );
  vec3 light = vec3( 0.05, 0.11, 0.2 );
  vec3 color = mix( deep, light, ripple * 0.55 + rings * 0.35 );
  float alpha = ( 0.5 + vPool * 0.15 + rings * 0.08 ) * vEdge;
  gl_FragColor = vec4( color, clamp( alpha, 0.0, 1.0 ) );
  ${FOG_COLOR}
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

const FALL_VERTEX = `
#include <fog_pars_vertex>
attribute float layer;
varying vec2 vUv;
varying float vLayer;
void main() {
  vUv = uv;
  vLayer = layer;
  vec4 view = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * view;
  #ifdef USE_FOG
    vFogDepth = - view.z;
  #endif
}`

// 瀑布：一條條往下沖的水紋（uv.y 往下捲），外層比較透明、比較碎
const FALL_FRAGMENT = `
#include <fog_pars_fragment>
uniform float time;
varying vec2 vUv;
varying float vLayer;
void main() {
  float speed = 2.6 + vLayer * 0.8;
  float streak = wNoise( vec2( vUv.x * ( 26.0 + vLayer * 14.0 ), vUv.y * 3.0 + time * speed ) );
  float fine = wNoise( vec2( vUv.x * 60.0, vUv.y * 9.0 + time * speed * 1.6 ) );
  float body = smoothstep( 0.25, 0.8, streak * 0.7 + fine * 0.3 );
  float alpha = mix( 0.55, 0.25, vLayer ) * ( 0.35 + body ) * smoothstep( 0.0, 0.01, vUv.y ) * smoothstep( 1.0, 0.92, vUv.y );
  vec3 color = mix( vec3( 0.12, 0.2, 0.26 ), vec3( 0.46, 0.54, 0.6 ), body );
  gl_FragColor = vec4( color, alpha );
  ${FOG_COLOR}
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

// 水花：seed = (亂數, 角落 u, 角落 v, 大小 + 種類 × 10)；種類 0 = 濺起來的水滴（拋物線），1 = 水沫（原地一直冒）
const SPLASH_VERTEX = `
#include <fog_pars_vertex>
uniform float time;
attribute vec4 seed;
varying vec2 vPoint;
varying float vLife;
void main() {
  float kind = floor( seed.w / 10.0 );
  float size = seed.w - kind * 10.0;
  vPoint = seed.yz;
  float rate = kind > 0.5 ? 0.45 : 1.1 + fract( seed.x * 1.37 ) * 0.6;
  float run = time * rate + seed.x;
  vLife = fract( run );
  float s = floor( run ) * 12.9 + seed.x * 78.2;
  vec3 p = position;
  if ( kind < 0.5 ) {
    float a = fract( sin( s ) * 4375.5 ) * 6.2832;
    float out_ = 0.5 + fract( sin( s + 1.7 ) * 2357.1 ) * 1.2;
    float up = 1.2 + fract( sin( s + 3.1 ) * 1234.5 ) * 1.6;
    float t = vLife * 0.9;
    p.xz += vec2( sin( a ), cos( a ) ) * out_ * t;
    p.y += up * t - 4.9 * t * t;
  } else {
    p.y += vLife * 0.05;
  }
  vec4 view = modelViewMatrix * vec4( p, 1.0 );
  view.xy += vPoint * size * ( kind > 0.5 ? 0.6 + vLife * 0.8 : 1.0 - vLife * 0.5 );
  gl_Position = projectionMatrix * view;
  #ifdef USE_FOG
    vFogDepth = - view.z;
  #endif
}`

const SPLASH_FRAGMENT = `
#include <fog_pars_fragment>
varying vec2 vPoint;
varying float vLife;
void main() {
  float alpha = smoothstep( 1.0, 0.1, length( vPoint ) ) * ( 1.0 - vLife ) * smoothstep( 0.0, 0.1, vLife ) * 0.5;
  gl_FragColor = vec4( vec3( 0.7, 0.8, 0.85 ) * alpha, 1.0 );
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      gl_FragColor.rgb *= exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    #endif
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
