import * as THREE from 'three'

/**
 * 中央大廳（大樹）的水：
 * - 水窪：角落附近幾塊天花板的石頭會滴水，正下方的地上積一攤水（不會流動，很透明、很光滑，反射火光）
 * - 水滴：從天花板滴下來，打到水窪濺起很小的水花（一直重複，每一滴的時間在 shader 裡算）
 * （雨在 rain.js：要碰到東西才濺起水花，在 JS 裡算）
 * 原點 = 圖塊中央的地板
 */

export const PUDDLE_Y = 0.03 // 水面比石板高多少
export const GRAVITY = 9.8

/** 全部的水共用：time 由 main.js 每個畫面加上去；rain = 1 下雨、0 沒下雨（設定面板「天氣」） */
export const WATER_UNIFORMS = { time: { value: 0 }, rain: { value: 1 } }

/** puddle = 水窪（MeshStandardMaterial，要再用 torchLights.applyTo 接上火把光）；drops = 水滴、雨、水花（自己的 shader） */
export function createWaterMaterials() {
  const fog = THREE.UniformsUtils.clone(THREE.UniformsLib.fog)
  return {
    puddle: createPuddleMaterial(),
    drops: new THREE.ShaderMaterial({
      uniforms: { ...fog, time: WATER_UNIFORMS.time, rain: WATER_UNIFORMS.rain },
      fog: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: DROPS_VERTEX,
      fragmentShader: DROPS_FRAGMENT,
    }),
  }
}

/**
 * 水窪：每一灘是不規則的圓（邊緣幾個 sin 疊起來），用小格子鋪，邊緣漸漸透明（edge 屬性）
 * @param {{ x: number, z: number, r: number }[]} spots
 * @returns {[string, THREE.BufferGeometry][]}
 */
export function puddleParts(rng, spots) {
  const step = 0.12
  const positions = []
  const edges = []
  const indices = []
  spots.forEach(({ x: cx, z: cz, r }) => {
    const waves = Array.from({ length: 4 }, (_, k) => ({ k: k + 2, a: rng.range(0, 6.3), amp: rng.range(0.06, 0.16) / (k * 0.4 + 1) }))
    const stretch = rng.range(0.75, 1.3)
    const depth = (x, z) => {
      const [dx, dz] = [(x - cx) * stretch, (z - cz) / stretch]
      const a = Math.atan2(dx, dz)
      return r * (1 + waves.reduce((sum, w) => sum + w.amp * Math.sin(w.k * a + w.a), 0)) - Math.hypot(dx, dz)
    }
    const reach = r * 1.6
    const n = Math.ceil((reach * 2) / step)
    const start = positions.length / 3
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const [x, z] = [cx - reach + i * step, cz - reach + j * step]
        positions.push(x, PUDDLE_Y, z)
        edges.push(THREE.MathUtils.clamp(depth(x, z) / 0.3, 0, 1))
      }
    }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = start + j * (n + 1) + i
        const [b, c, d] = [a + 1, a + n + 1, a + n + 2]
        if (Math.max(edges[a], edges[b], edges[c], edges[d]) === 0) continue
        indices.push(a, c, b, b, c, d)
      }
    }
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('edge', new THREE.Float32BufferAttribute(edges, 1))
  g.setIndex(indices)
  g.computeVertexNormals()
  return [['puddle', g]]
}

/**
 * 水滴與雨：每一滴一直重複（period 秒一次）：落下 height 公尺，打到地上濺起幾顆小水花
 * @param {{ top: THREE.Vector3, height: number, period: number, radius?: number, isRain?: boolean, splash?: number }[]} list
 *   top = 從哪裡落下；radius > 0 = 每次落在這個半徑裡隨機的地方（雨）；splash = 濺起幾顆
 * @returns {[string, THREE.BufferGeometry][]}
 */
export function dropParts(rng, list) {
  const positions = []
  const corners = []
  const drops = []
  const indices = []
  const quad = (top, kind, size, drop, id) => {
    const start = positions.length / 3
    ;[[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([u, v]) => {
      positions.push(top.x, top.y, top.z)
      corners.push(u, v, size, kind + id)
    })
    drops.push(...drop, ...drop, ...drop, ...drop)
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3)
  }
  list.forEach(({ top, height, period, offset = rng.range(0, period * 10), radius = 0, isRain = false, splash = 4 }) => {
    const drop = [height, period, offset, radius]
    const base = isRain ? 2 : 0
    quad(top, base, isRain ? 0.012 : 0.016, drop, 0)
    for (let k = 0; k < splash; k++) quad(top, base + 1, rng.range(0.008, 0.016), drop, rng.range(0.01, 0.99))
  })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('corner', new THREE.Float32BufferAttribute(corners, 4))
  g.setAttribute('drop', new THREE.Float32BufferAttribute(drops, 4))
  g.setIndex(indices)
  const bottom = Math.min(...list.map(d => d.top.y - d.height))
  const topY = Math.max(...list.map(d => d.top.y))
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (topY + bottom) / 2, 0), 30)
  return [['drops', g]]
}

/** 水窪的材質：不會流動；法線只有很淡的起伏，反光才不會像鏡子一樣死板；岸邊漸漸透明 */
function createPuddleMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: 0x182024, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.78, depthWrite: false }) // 比石板暗（濕的），火光的反光很亮
  material.customProgramCacheKey = () => 'water-puddle'
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float edge;
varying float vEdge;
varying vec2 vLocal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vEdge = edge;
vLocal = ( modelMatrix * vec4( position, 1.0 ) ).xz;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vEdge;
varying vec2 vLocal;
${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.a *= vEdge;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float e = 0.05;
  vec2 q = vLocal * 1.3;
  float h0 = wNoise( q );
  vec2 slope = vec2( wNoise( q + vec2( e, 0.0 ) ) - h0, wNoise( q + vec2( 0.0, e ) ) - h0 ) / e;
  normal = normalize( ( viewMatrix * vec4( normalize( vec3( - slope.x * 0.015, 1.0, - slope.y * 0.015 ) ), 0.0 ) ).xyz );
}`)
      .replace('#include <opaque_fragment>', `{
  float fresnel = pow( 1.0 - max( dot( normal, normalize( vViewPosition ) ), 0.0 ), 3.0 ); // 斜著看：比較不透明、反光比較多
  outgoingLight += vec3( 0.035, 0.045, 0.05 ) * fresnel;
  diffuseColor.a = clamp( diffuseColor.a + fresnel * 0.4 * vEdge, 0.0, 1.0 );
}
#include <opaque_fragment>`)
  }
  return material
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

// corner = (角落 u, 角落 v, 大小, 種類 + 亂數)：種類 0 = 水滴、1 = 水滴的水花、2 = 雨、3 = 雨的水花；drop = (落下多高, 幾秒一次, 時間偏移, 雨落下的半徑)
const DROPS_VERTEX = `
#include <fog_pars_vertex>
uniform float time;
uniform float rain;
attribute vec4 corner;
attribute vec4 drop;
varying vec2 vPoint;
varying float vAlpha;
float dHash( float n ) { return fract( sin( n ) * 43758.5453 ); }
void main() {
  float kind = floor( corner.w );
  float id = corner.w - kind;
  float height = drop.x;
  float period = drop.y;
  float run = time + drop.z;
  float cycle = floor( run / period );
  float t = run - cycle * period;
  float fall = sqrt( 2.0 * height / ${GRAVITY.toFixed(1)} );
  vec3 p = position;
  if ( drop.w > 0.0 ) { // 雨：每一次落在半徑裡隨機的地方
    float a = dHash( cycle * 3.7 + drop.z ) * 6.2832;
    float r = drop.w * sqrt( dHash( cycle * 5.3 + drop.z * 1.7 ) );
    p.xz += vec2( sin( a ), cos( a ) ) * r;
  }
  float isSplash = mod( kind, 2.0 );
  vec2 stretch = vec2( 1.0 );
  vAlpha = 0.0;
  if ( isSplash < 0.5 ) {
    if ( t < fall ) {
      p.y -= 0.5 * ${GRAVITY.toFixed(1)} * t * t;
      stretch.y = 1.0 + min( ${GRAVITY.toFixed(1)} * t, 8.0 ) * 0.9; // 落得越快拉得越長
      vAlpha = 1.0;
    }
  } else {
    float s = t - fall;
    if ( s > 0.0 && s < 0.32 ) {
      float a = dHash( id * 91.7 + cycle ) * 6.2832;
      float out_ = 0.25 + dHash( id * 37.1 + cycle * 1.3 ) * 0.4;
      float up = 0.6 + dHash( id * 13.3 + cycle * 2.1 ) * 0.7;
      p.y -= height;
      p.xz += vec2( sin( a ), cos( a ) ) * out_ * s;
      p.y += up * s - 4.9 * s * s;
      vAlpha = 1.0 - s / 0.32;
    }
  }
  if ( kind > 1.5 ) vAlpha *= rain;
  vPoint = corner.xy;
  vec4 view = modelViewMatrix * vec4( p, 1.0 );
  view.xy += corner.xy * corner.z * stretch * step( 0.001, vAlpha );
  gl_Position = projectionMatrix * view;
  #ifdef USE_FOG
    vFogDepth = - view.z;
  #endif
}`

const DROPS_FRAGMENT = `
#include <fog_pars_fragment>
varying vec2 vPoint;
varying float vAlpha;
void main() {
  float alpha = smoothstep( 1.0, 0.2, length( vPoint ) ) * vAlpha * 0.55;
  gl_FragColor = vec4( vec3( 0.62, 0.7, 0.76 ) * alpha, 1.0 );
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      gl_FragColor.rgb *= exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    #endif
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
