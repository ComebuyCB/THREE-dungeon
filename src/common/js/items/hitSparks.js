import * as THREE from 'three'

/**
 * 打擊的火花：大小 = 拿什麼打（from）× 打到什麼（to）
 * from：count = 幾顆、speed = 噴多快（公尺 / 秒）、size = 一顆多粗（公尺）、life = 最久亮幾秒、flash = 打到那一瞬間的閃光多大（公尺）
 * to：倍率，同時放大上面每一項；名稱 = 打到的材質（physics.js 的 surfaceOf、itemTypes.js 的 surface）
 */
export const SPARKS = {
  from: {
    fist: { count: 10, speed: 2.4, size: 0.005, life: 0.32, flash: 0.16 }, // 拳頭：小
    item: { count: 24, speed: 3.6, size: 0.0065, life: 0.45, flash: 0.28 }, // 拿著物品：中
    weapon: { count: 52, speed: 5.2, size: 0.008, life: 0.6, flash: 0.46 }, // 武器：大
  },
  to: { wood: 1, stone: 1.2, metal: 1.5, soil: 0.8, person: 0.8, slime: 0.8, soft: 0.8 }, // soft = 瓶子、史萊姆核心
  color: { wood: 0xff7a1e, stone: 0xff8f2a, metal: 0xffa640, slime: 0xffe060 }, // 其他的 = other
  other: 0xff9a50,
}
const MAX = 400 // 同時最多幾顆（再多就蓋掉最舊的）
const GRAVITY = 9

/** HitSparks：一次畫全部的火花（shader 算每一顆飛到哪裡，拉長成一條線）；spawn 只是填資料 */
export class HitSparks {
  constructor({ scene }) {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    this.data = { from: 3, velocity: 3, color: 3, info: 3 } // info = 開始的時間、亮幾秒、多粗（閃光 = 速度 0）
    Object.entries(this.data).forEach(([name, size]) => {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(MAX * size), size)
      attribute.setUsage(THREE.DynamicDrawUsage)
      g.setAttribute(`a_${name}`, attribute)
      this.data[name] = attribute
    })
    g.instanceCount = MAX
    this.time = 10
    this.next = 0
    this.left = 0 // 還要畫幾秒
    this.mesh = new THREE.Mesh(g, createMaterial())
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
    this.mesh.visible = false
    scene.add(this.mesh)
  }

  /**
   * @param {THREE.Vector3} at 打到的地方
   * @param {THREE.Vector3} back 往哪邊噴（打的人那一側，單位向量）
   * @param {'fist' | 'item' | 'weapon'} from 拿什麼打
   * @param {string} surface 打到什麼（SPARKS.to、SPARKS.color）
   */
  spawn(at, back, from, surface) {
    const base = SPARKS.from[from] ?? SPARKS.from.item
    const scale = SPARKS.to[surface] ?? 1
    const tint = new THREE.Color(SPARKS.color[surface] ?? SPARKS.other)
    const origin = at.clone().addScaledVector(back, 0.04) // 離開表面一點，不要埋在牆裡
    const way = new THREE.Vector3()
    for (let k = 0; k < Math.round(base.count * scale); k++) {
      way.randomDirection()
      if (way.dot(back) < 0) way.negate() // 往外的半邊
      way.addScaledVector(back, 0.35)
      way.y += 0.25
      way.multiplyScalar(base.speed * scale * (0.25 + Math.random() ** 1.6))
      this._add(origin, way, tint, base.life * scale * (0.35 + Math.random() * 0.65), base.size * scale * (0.6 + Math.random() * 0.7))
    }
    this._add(origin, way.set(0, 0, 0), tint, 0.1, base.flash * scale)
    this.left = Math.max(this.left, base.life * scale)
    Object.values(this.data).forEach(attribute => (attribute.needsUpdate = true))
  }

  update(delta) {
    this.time += delta
    this.left -= delta
    this.mesh.visible = this.left > 0
    this.mesh.material.uniforms.time.value = this.time
  }

  _add(from, velocity, color, life, size) {
    const k = this.next
    this.next = (k + 1) % MAX
    this.data.from.setXYZ(k, from.x, from.y, from.z)
    this.data.velocity.setXYZ(k, velocity.x, velocity.y, velocity.z)
    this.data.color.setXYZ(k, color.r, color.g, color.b)
    this.data.info.setXYZ(k, this.time, life, size)
  }
}

function createMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexShader: `
      attribute vec3 a_from, a_velocity, a_color, a_info;
      uniform float time;
      varying vec2 vAt;
      varying vec4 vColor;
      vec3 place(float t) {
        vec3 p = a_from + a_velocity * (1.0 - exp(-2.2 * t)) / 2.2; // 空氣擋住，越飛越慢
        p.y -= ${(GRAVITY / 2).toFixed(1)} * t * t * step(0.001, dot(a_velocity, a_velocity));
        p.y = max(p.y, min(a_from.y, 0.015)); // 掉到地上
        return p;
      }
      void main() {
        float age = time - a_info.x;
        float t = age / max(a_info.y, 0.001);
        vAt = position.xy;
        if (a_info.y <= 0.0 || t < 0.0 || t > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec4(0.0); return; }
        bool isFlash = dot(a_velocity, a_velocity) < 0.001;
        vec4 head = viewMatrix * vec4(place(age), 1.0);
        vec4 tail = viewMatrix * vec4(place(max(0.0, age - 0.045)), 1.0);
        vec2 way = head.xy - tail.xy;
        float far = length(way);
        vec2 along = far > 0.0001 ? way / far : vec2(1.0, 0.0);
        vec2 side = vec2(-along.y, along.x);
        float size = a_info.z * (isFlash ? 0.6 + t * 0.4 : 1.0 - t * 0.6);
        vec4 middle = mix(tail, head, 0.5);
        middle.xy += along * position.x * (size + far * 0.5) + side * position.y * size;
        vColor = vec4(a_color, isFlash ? (1.0 - t) * 0.5 : 1.0 - t * t);
        gl_Position = projectionMatrix * middle;
      }`,
    fragmentShader: `
      varying vec2 vAt;
      varying vec4 vColor;
      void main() {
        float r = length(vAt);
        float glow = pow(max(0.0, 1.0 - r), 1.3);
        gl_FragColor = vec4(mix(vColor.rgb, vec3(1.0, 0.93, 0.75), glow * glow * 0.8), min(1.0, glow * 1.6) * vColor.a); // 中間白熱、外面有顏色
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
}
