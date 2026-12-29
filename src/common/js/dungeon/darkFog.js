import * as THREE from 'three'

/**
 * 霧可以從鏡頭前面一段距離之後才開始算（skip 公尺）：標題的房間沒有霧，門後面的樓梯才是濃濃的黑霧
 * three.js 的 FogExp2 只有濃度，全部的材質（包含內建的）要多一個數字很麻煩，所以放在同一個數字裡：
 * fogDensity 的整數 = skip（公分）、小數 = 濃度（一定小於 1）；整數是 0 就跟原本的霧完全一樣
 * 自己寫的 shader 用 fogLight()：霧後面還剩多少光 0 ~ 1（要先 include fog_pars_fragment）
 */
THREE.ShaderChunk.fog_pars_fragment += `
#if defined( USE_FOG ) && defined( FOG_EXP2 )
  float fogLight() {
    float fogDepth = fract( fogDensity ) * max( vFogDepth - floor( fogDensity ) * 0.01, 0.0 );
    return exp( - fogDepth * fogDepth );
  }
#endif`
THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace('1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth )', '1.0 - fogLight()')

export const packFog = (density, skip = 0) => Math.round(skip * 100) + Math.min(density, 0.99)
