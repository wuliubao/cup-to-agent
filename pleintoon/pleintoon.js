/* pleintoon.js v1.1 — 角色赛璐璐（硬两色）+ 山野水粉（宽过渡、大色块）的 three.js 渲染库
 * 名字取自 plein-air（外光派）+ toon（卡通）。
 * 依赖：three.js r128。颜色一律在显示空间（sRGB 数值）里混，从截图上量到的色值填进去，屏幕上就是那个色。
 *
 * 单独做一页：
 *   const S = PT.stage(canvas, { shots: [{ p: [3, 2, 6], t: [0, 1, 0], f: 38, w: 4 }] });   // 镜头、投影、画质自适应都带着
 *   S.scene.add(PT.sky());
 *   S.add(hero, 'hero'); S.add(rock, 'world');  // 'hero' 投影精细，'world' 范围大
 *   S.air('dusk');                              // 'day' | 'dusk'，会慢慢过渡
 *   S.start();
 *
 * 画在别的舞台上（比如 mvworld），自己管这几步：
 *   PT.init(renderer);                          // 画笔触贴图、建投影图，只调用一次
 *   PT.air('day');                              // 也可以只给几项：PT.air({ sun: [.5, .8, .2] })
 *   PT.restyle(model, { as: 'toon' });          // 现成模型换画法：颜色、贴图、骨骼都沿用
 *   每帧：PT.uniforms.uTime.value = 秒;  PT.shadow('A', [hero], hero.position, 3);  再 renderer.render(...)
 *
 *   PT.toon('#dc5a3c')                          // 角色、道具：硬两色（规则 1–4）
 *   PT.paint('#c9ad8a', { top: '#a9bf5c' })     // 山石、房子：水粉（规则 5），top 是朝上的面长的草
 *   PT.rule(n, 0~1)                             // 8 条规则各自的强度，名字见 PT.RULES
 *
 * 其他零件：PT.grass 草地，PT.foliage 树冠，PT.burst 逐帧爆烟（规则 8），PT.mesh + PT.sdf 用距离函数捏模型。
 * 圆滑的模型效果最好：两色交界跟着法线走，法线不平滑，交界就会碎。
 */
(function (root) {
'use strict';
const T = root.THREE;
if (!T) throw new Error('pleintoon.js 需要先加载 three.js（r128）');
const PT = { version: '1.1.0' };
PT.RULES = ['', '明暗只留两档', '暗面换颜色', '高光收窄加笔触', '细亮边', '山野用水粉', '空气透视', '天空和云', '逐帧特效'];

/* ---------- 小工具 ---------- */
PT.rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const col = c => { if (Array.isArray(c)) return new T.Vector3(c[0], c[1], c[2]); const k = new T.Color(c); return new T.Vector3(k.r, k.g, k.b); };
PT.clamp = clamp; PT.smooth = smooth; PT.col = col;
const h2 = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0; n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
PT.noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v); return (h2(i, j) * (1 - a) + h2(i + 1, j) * a) * (1 - b) + (h2(i, j + 1) * (1 - a) + h2(i + 1, j + 1) * a) * b; };
PT.fbm = (x, y, o) => { let s = 0, a = .5, n = 0; for (let i = 0; i < o; i++) { s += a * PT.noise(x, y); n += a; a *= .5; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; } return s / n; };

/* ---------- 环境参数 ----------
 * ambUp / ambDown 是暗面的乘数：朝上的面吃天空光，朝侧面和朝下的面吃地面反光。
 * day 的两组数是从原文第 1 张图量的：草地投影 #8fd14b→#528640，马 #7c745f→#34432f、#cfd99c→#63824d。 */
PT.AIR = {
  day: { sun: [-.62, .60, .50], sunCol: [1, 1, 1], ambUp: [.57, .64, .85], ambDown: [.45, .59, .49], addShade: [0, 0, 0],
    skyTop: '#62b2c0', skyMid: '#95c8cc', skyLow: '#d3e6d6', fogNear: '#b5d3bd', fogFar: '#94c3cc', fogSun: '#eef2d2', sunGlow: .35,
    cloudLit: '#fffdf2', cloudShade: '#a9c8cf', rim: '#fffbe6', fogK: .0031 },
  dusk: { sun: [.50, .25, -.83], sunCol: [1.0, .80, .56], ambUp: [.50, .55, .66], ambDown: [.46, .47, .47], addShade: [.045, .03, .04],
    skyTop: '#6f8f96', skyMid: '#a1a58d', skyLow: '#ffca82', fogNear: '#858d83', fogFar: '#6d899b', fogSun: '#ffd79a', sunGlow: 1,
    cloudLit: '#ffdcae', cloudShade: '#7d8290', rim: '#ffe9bd', fogK: .0034 }
};

/* ---------- 共享 uniform ---------- */
const U = PT.uniforms = {
  uTime: { value: 0 }, uPx: { value: 1 }, uRule: { value: new Float32Array(9).fill(1) },
  uRamp: { value: new T.Vector2(.34, .96) },          // 色阶滑杆上的两个分界：暗|亮、亮|高光
  uSun: { value: new T.Vector3(-.6, .6, .5).normalize() }, uSunCol: { value: new T.Vector3(1, 1, 1) },
  uAmbUp: { value: new T.Vector3() }, uAmbDown: { value: new T.Vector3() }, uAddShade: { value: new T.Vector3() },
  uSkyTop: { value: new T.Vector3() }, uSkyMid: { value: new T.Vector3() }, uSkyLow: { value: new T.Vector3() },
  uFogNear: { value: new T.Vector3() }, uFogFar: { value: new T.Vector3() }, uFogSun: { value: new T.Vector3() },
  uSunGlow: { value: 0 }, uFogK: { value: .004 }, uCloudLit: { value: new T.Vector3() }, uCloudShade: { value: new T.Vector3() }, uRim: { value: new T.Vector3() },
  uRimK: { value: 1 },                                 // 所有亮边的宽度倍数
  uHard: { value: 0 },                                 // 错误示范：让山野也用硬两色
  uAirK: { value: 1 },                                 // 空气厚度倍数
  uBrush: { value: null }, uShadowA: { value: null }, uShadowB: { value: null }, uMatA: { value: new T.Matrix4() }, uMatB: { value: new T.Matrix4() }
};
const pack = a => { const o = {}; for (const k in a) o[k] = typeof a[k] === 'number' ? a[k] : col(a[k]); return o; };
const mapK = { sun: 'uSun', sunCol: 'uSunCol', ambUp: 'uAmbUp', ambDown: 'uAmbDown', addShade: 'uAddShade', skyTop: 'uSkyTop', skyMid: 'uSkyMid', skyLow: 'uSkyLow', fogNear: 'uFogNear', fogFar: 'uFogFar', fogSun: 'uFogSun', sunGlow: 'uSunGlow', fogK: 'uFogK', cloudLit: 'uCloudLit', cloudShade: 'uCloudShade', rim: 'uRim' };
// 设环境；给第二个环境和 k 时，在两者之间过渡
PT.air = (a, b, k) => {
  const full = x => { if (typeof x === 'string' && !PT.AIR[x]) throw new Error('没有这个环境：' + x); return pack(typeof x === 'string' ? PT.AIR[x] : Object.assign({}, PT.AIR.day, x)); };   // 只给几项时，其余用 day 的
  const A = full(a), B = b ? full(b) : A; k = k || 0;
  for (const n in mapK) { const u = U[mapK[n]]; if (typeof A[n] === 'number') u.value = A[n] + (B[n] - A[n]) * k; else u.value.copy(A[n]).lerp(B[n], k); }
  // 太阳绕着竖轴转过去，不穿过地面
  const s = v => ({ az: Math.atan2(v.z, v.x), el: Math.asin(clamp(v.y / v.length(), -1, 1)) }), p = s(A.sun), q = s(B.sun);
  let d = q.az - p.az; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
  const az = p.az + d * k, el = p.el + (q.el - p.el) * k; U.uSun.value.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
};
PT.rule = (n, v) => { if (v !== undefined) U.uRule.value[n] = v; return U.uRule.value[n]; };

/* ---------- 着色器公共段 ---------- */
const GL = PT.glsl = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
uniform float uTime,uPx,uFogK,uSunGlow,uHard,uRimK,uAirK; uniform float uRule[9]; uniform vec2 uRamp;
uniform vec3 uSun,uSunCol,uAmbUp,uAmbDown,uAddShade,uSkyTop,uSkyMid,uSkyLow,uFogNear,uFogFar,uFogSun,uRim;
uniform sampler2D uBrush; uniform highp sampler2D uShadowA,uShadowB; uniform mat4 uMatA,uMatB;
float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
// 看向表面的方向：正交相机处处一样，透视相机按位置算
vec3 viewDir(vec3 w){return isOrthographic?vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]):normalize(cameraPosition-w);}
vec3 turn(mat3 m,vec3 n){return m*(n/vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])));}   // 带缩放的物体，法线也对
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
// 暗面的乘数：朝上偏天空，朝下偏地面
vec3 hemi(vec3 n){return mix(uAmbDown,uAmbUp,smoothstep(.05,.9,n.y));}
// 云影：大块的明暗，让草地成片地亮、成片地暗
float cloudShade(vec2 p){float n=noise(p*.017+vec2(uTime*.02,3.))*.65+noise(p*.041+vec2(uTime*.03,8.))*.35;return smoothstep(.36,.50,n);}
// 投影分两张：A 只管角色附近（精细），B 管树、房子、石头（大范围）。
// 采样写明层级 0（textureLod）：Windows 上着色器会转成 DirectX，循环和分支里不能自动求层级
float tap9(highp sampler2D m,vec3 p,float px,float b){float s=0.;for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)s+=step(p.z-b,textureLod(m,p.xy+vec2(float(i),float(j))*px,0.).r);return s/9.;}
float inBox(vec3 p){vec2 a=abs(p.xy-.5);return step(max(a.x,a.y),.492)*step(p.z,1.);}
float castShadow(vec3 w){
  vec3 a=(uMatA*vec4(w,1.)).xyz*.5+.5,b=(uMatB*vec4(w,1.)).xyz*.5+.5;float s=1.;
  if(inBox(a)>.5)s=tap9(uShadowA,a,1./1280.,.0008);
  if(inBox(b)>.5)s=min(s,mix(1.,tap9(uShadowB,b,1.2/1536.,.0014),smoothstep(.49,.44,max(abs(b.x-.5),abs(b.y-.5)))));
  return s;
}
float castShadow1(vec3 w){
  vec3 a=(uMatA*vec4(w,1.)).xyz*.5+.5,b=(uMatB*vec4(w,1.)).xyz*.5+.5;float s=1.;
  if(inBox(a)>.5)s=step(a.z-.0008,textureLod(uShadowA,a.xy,0.).r);
  if(inBox(b)>.5)s=min(s,step(b.z-.0014,textureLod(uShadowB,b.xy,0.).r));
  return s;
}
vec3 skyColor(vec3 d){
  float y=max(d.y,0.),b=texture2D(uBrush,vec2(atan(d.x,-d.z)*.9,y*2.6)).r-.5;
  vec3 plain=mix(vec3(.80,.87,.94),vec3(.28,.50,.82),pow(y,.45));
  float t=y+b*.07;
  vec3 c=mix(uSkyLow,uSkyMid,smoothstep(.0,.20,t));c=mix(c,uSkyTop,smoothstep(.16,.72,t));
  float g=max(dot(d,uSun),0.);
  c=mix(c,uFogSun,clamp(pow(g,5.)*.75*uSunGlow*(1.+b*.5),0.,1.));c=mix(c,vec3(1.,1.,.92),clamp(pow(g,60.)*uSunGlow,0.,1.));
  return mix(plain,c,uRule[7]);
}
// 规则 6：空气透视。先褪饱和度和对比度，再换成雾的颜色；近处的雾偏绿灰，远处偏蓝
vec3 airOn(vec3 c,vec3 w){
  if(isOrthographic)return c;   // 正交相机没有远近，不加雾
  vec3 v=w-cameraPosition;float d=length(v);v/=d;
  float t=exp(-pow(d*uFogK*uAirK,1.15));
  float n=noise(w.xz*.012+vec2(uTime*.05,0.))*.6+noise(w.xz*.031-vec2(uTime*.04,2.))*.4;
  float mist=smoothstep(12.,-20.,w.y-n*14.)*smoothstep(45.,190.,d)*min(.62*uAirK,.9);
  t*=1.-mist;
  vec3 f=mix(uFogNear,uFogFar,smoothstep(.45,.95,1.-t*(1.+mist*.6)));
  f=mix(f,uFogSun,pow(max(dot(v,uSun),0.),5.)*.7*uSunGlow);
  c=mix(vec3(luma(c)),c,mix(1.,pow(t,.45),.55));
  return mix(f,c,t);
}
vec3 air(vec3 c,vec3 w){return mix(c,airOn(c,w),uRule[6]);}
`;

// 规则 5：山野的上色。宽过渡，用笔触去推明暗交界，不出硬边
const PAINT = `
vec3 paintLight(vec3 base,vec3 N,vec3 w,float b,float cs){
  float ndl=dot(N,uSun);
  vec3 real=base*(vec3(.46,.50,.58)*(.76+.24*N.y)+uSunCol*.84*max(ndl,0.)*cs);
  float h=smoothstep(-.30,.62,ndl+(b-.5)*.55);
  h*=mix(.0,1.,cs);
  vec3 shade=mix(base*.52,base*hemi(N),uRule[2])+uAddShade;
  vec3 g=mix(shade,base*uSunCol,h);
  g*=1.+(b-.5)*.13;
  float k=smoothstep(.0,.03,ndl*.5+.5-uRamp.x-.16)*step(.5,cs);
  g=mix(g,mix(base*.42,base*uSunCol,k),uHard);
  return mix(real,g,uRule[5]);
}
`;
PT.glslPaint = PAINT;

const share = extra => Object.assign({}, U, extra);
PT.material = (o) => new T.ShaderMaterial({ skinning: !!o.skinning, vertexColors: !!o.vertexColors, uniforms: share(o.uniforms || {}), vertexShader: GL + (o.pre || '') + o.vs, fragmentShader: GL + PAINT + (o.pre || '') + o.fs, side: o.side === undefined ? T.FrontSide : o.side, transparent: !!o.transparent, depthWrite: o.depthWrite !== false, depthTest: o.depthTest !== false, extensions: { derivatives: true }, defines: o.defines || {} });

/* ---------- 角色和山石共用的顶点段：骨骼动画、实例、顶点色、贴图都沿用模型自己的 ---------- */
const BODY_VS = `
#include <skinning_pars_vertex>
varying vec3 vN,vW,vO,vOn,vTint;varying vec2 vT;
#ifdef FLAP
uniform vec3 uFlap;
#endif
void main(){
  vec3 transformed=position,objectNormal=normal;
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <skinning_vertex>
  #ifdef FLAP
  float k=uv.x*uv.x; transformed.y+=sin(uv.x*5.-uTime*6.)*.05*k*uFlap.x; transformed.z+=sin(uv.x*4.-uTime*4.7+1.)*.09*k*uFlap.x;
  #endif
  vO=position;vOn=normal;vT=uv;vTint=vec3(1.);   // 笔触按静止姿势贴，动起来跟着身体走
  #ifdef USE_COLOR
  vTint*=color.rgb;
  #endif
  #ifdef USE_INSTANCING_COLOR
  vTint*=instanceColor;
  #endif
  vec4 q=vec4(transformed,1.);vec3 n=objectNormal;
  #ifdef USE_INSTANCING
  q=instanceMatrix*q;n=turn(mat3(instanceMatrix),n);
  #endif
  vec4 w=modelMatrix*q;vW=w.xyz;vN=turn(mat3(modelMatrix),n);
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
const BODY_FS = `
varying vec3 vN,vW,vO,vOn,vTint;varying vec2 vT;uniform vec3 uColor;
#ifdef MAP
uniform sampler2D uMap;uniform float uCut;
#endif
vec3 bodyColor(){vec3 c=uColor*vTint;
  #ifdef MAP
  vec4 t=texture2D(uMap,vT);if(t.a<uCut)discard;c*=t.rgb;
  #endif
  return c;}
`;
// 两种材质共用的选项：map 贴图，cut 贴图透明处的裁切线，vertexColors，skinning，double 双面
const body = (color, o, uniforms) => { const def = {}; if (o.map) { def.MAP = 1; uniforms.uMap = { value: o.map }; uniforms.uCut = { value: o.cut === undefined ? .5 : o.cut }; } if (o.double || o.flap) def.DOUBLE = 1; if (o.flap) def.FLAP = 1; uniforms.uColor = { value: col(color) }; return { vs: BODY_VS, defines: def, side: o.double || o.flap ? T.DoubleSide : T.FrontSide, skinning: o.skinning, vertexColors: o.vertexColors, uniforms }; };

/* ---------- 角色材质：规则 1 到 4 ---------- */
const TOON_FS = BODY_FS + `
uniform vec3 uShadeTint; uniform float uGloss,uRimW,uStroke,uFlat;
void main(){
  vec3 V=viewDir(vW),N=normalize(vN),base=bodyColor();
  #ifdef DOUBLE
  if(!gl_FrontFacing)N=-N;
  #endif
  float ndl=dot(N,uSun),ndv=dot(N,V),ndh=max(dot(N,normalize(V+uSun)),0.);
  float cs=mix(1.,castShadow(vW+N*.03+uSun*.02),smoothstep(-.05,.22,ndl));
  // 对照：写实的平滑明暗 + 软高光
  float fr=pow(1.-max(ndv,0.),5.);
  vec3 real=base*(vec3(.44,.47,.54)*(.76+.24*N.y)+uSunCol*.80*max(ndl,0.)*cs)+uSunCol*(.10+.55*uGloss)*pow(ndh,mix(14.,70.,uGloss))*cs+vec3(.62,.70,.78)*fr*.22;

  // 规则 1：硬两色。t 就是色阶滑杆上的位置；过渡宽度跟着屏幕像素走，永远是 2 到 4 个像素
  float t=ndl*.5+.5, w=max(fwidth(t)*1.4,.002);
  float lit=smoothstep(uRamp.x-w,uRamp.x+w,t);
  float cw=max(fwidth(cs),.06);lit*=smoothstep(.5-cw,.5+cw,cs);

  // 规则 2：暗面换色。乘环境光，不乘灰
  vec3 light=base*uSunCol;
  vec3 shade=mix(base*.5,base*hemi(N)*uShadeTint+uAddShade,uRule[2]);
  vec3 c=mix(shade,light,lit);

  // 规则 3：高光只留滑杆最亮的那一小段，再用笔触咬碎。关掉时是一整块实心高光
  vec3 a=abs(vOn);vec2 q=a.x>a.y&&a.x>a.z?vO.zy:a.y>a.z?vO.xz:vO.xy;
  q=mat2(.82,-.57,.57,.82)*q*uStroke;
  float br=texture2D(uBrush,q).g;
  float wide=smoothstep(uRamp.y-w,uRamp.y+w,t)*lit;
  float thin=smoothstep(uRamp.y-.055,uRamp.y+.01,t)*smoothstep(.30,.55,br)*lit;
  float dot1=smoothstep(.0,.02,ndh-mix(1.01,.985,uGloss))*uGloss*lit;
  vec3 hiWide=mix(light,vec3(1.),.62),hiThin=mix(light,uRim,.34),hiDot=mix(light,uRim,.75);
  c=mix(c,mix(mix(c,hiWide,wide),mix(mix(c,hiThin,thin),hiDot,dot1),uRule[3]),1.);

  // 规则 4：细亮边。ndv 除以它的屏幕变化率 ≈ 离轮廓几个像素，所以宽度不随形状和远近变
  float px=ndv/max(fwidth(ndv),1e-4)*.5;
  float rim=(1.-smoothstep(uRimW*uRimK*uPx-.6,uRimW*uRimK*uPx+.8,px))*smoothstep(-.75,.25,N.y+ndl*.6)*step(.01,uRimK);
  c=mix(c,mix(c*1.35,uRim,.62),rim*uRule[4]);

  gl_FragColor=vec4(air(mix(mix(real,c,uRule[1]),base,uFlat),vW),1.);
}`;
// opts: gloss 0~1 金属或皮革的亮点；shadeTint 暗面再乘一次（皮肤用 [1.3,1.0,.75] 偏红）；stroke 笔触密度；flat 不受光（眼睛）；flap 随风飘
PT.toon = (color, o) => {
  o = o || {}; const b = body(color, o, { uShadeTint: { value: col(o.shadeTint || [1, 1, 1]) }, uGloss: { value: o.gloss || 0 }, uRimW: { value: o.rim === undefined ? 2 : o.rim }, uStroke: { value: o.stroke || 1.5 }, uFlat: { value: o.flat ? 1 : 0 }, uFlap: { value: new T.Vector3(o.flap || 0, 0, 0) } });
  b.fs = TOON_FS; const m = PT.material(b); m.userData.toon = true; return m;
};

/* ---------- 山石、木头、房子：规则 5 ---------- */
PT.paint = (color, o) => {
  o = o || {}; const b = body(color, o, { uTop: { value: col(o.top || color) }, uTopK: { value: o.top ? 1 : 0 }, uStroke: { value: o.stroke || .35 } });
  b.fs = BODY_FS + `uniform vec3 uTop;uniform float uTopK,uStroke;
      void main(){vec3 N=normalize(vN),own=bodyColor();
      #ifdef DOUBLE
      if(!gl_FrontFacing)N=-N;
      #endif
      vec3 a=abs(N);vec2 q=(a.y>.75?vW.xz:a.x>a.z?vW.zy:vW.xy)*uStroke;float b=texture2D(uBrush,q).r,f=noise(q*34.)*.5+noise(q*71.)*.5;
      vec3 base=mix(own*(.62+.75*f),own*(1.+(b-.5)*.22),uRule[5]);
      base=mix(base,uTop*(1.+(b-.5)*.15),uTopK*smoothstep(.45,.75,N.y+(b-.5)*.5));
      gl_FragColor=vec4(air(paintLight(base,N,vW,b,castShadow(vW+N*.06)*cloudShade(vW.xz)),vW),1.);}`;
  return PT.material(b);
};

/* ---------- 给现成模型换画法 ---------- */
// root 下的每个网格：沿用颜色、贴图、顶点色、骨骼、实例颜色，只换材质。返回换了几个。
// as：'toon' | 'paint' | (网格, 原材质) => 'toon' / 'paint' / null（null 是不换）
// opts：对象或 (网格, 原材质) => 对象，并进 PT.toon / PT.paint 的选项，比如给皮肤加 shadeTint
// linear：原材质的颜色是线性值时传 true（GLTFLoader 读进来的模型就是），会转成屏幕色值
PT.restyle = (root, o) => {
  o = o || {}; const done = new Map(); let n = 0;
  const conv = (mesh, m) => {
    if (!m || m.isShaderMaterial) return m; const as = typeof o.as === 'function' ? o.as(mesh, m) : o.as || 'toon'; if (!as) return m;
    const id = [m.uuid, as, !!mesh.isSkinnedMesh].join(); if (done.has(id)) return done.get(id);
    const c = m.color ? m.color.clone() : new T.Color(1, 1, 1); if (o.linear) c.convertLinearToSRGB();
    const x = Object.assign({ map: m.map || null, cut: m.alphaTest || (m.transparent ? .5 : 0), vertexColors: !!m.vertexColors, skinning: !!mesh.isSkinnedMesh, double: m.side === T.DoubleSide }, typeof o.opts === 'function' ? o.opts(mesh, m) : o.opts);
    const r = PT[as](c, x); r.name = m.name; r.userData.was = m; done.set(id, r); return r;
  };
  root.traverse(m => { if (!m.isMesh) return; const was = m.material; m.material = Array.isArray(was) ? was.map(k => conv(m, k)) : conv(m, was); if (m.material !== was) n++; });
  return n;
};

/* ---------- 天空 ---------- */
PT.sky = () => {
  const m = new T.Mesh(new T.SphereGeometry(1, 32, 20), PT.material({ side: T.BackSide, depthWrite: false, depthTest: false,
    vs: 'varying vec3 vD;void main(){vD=position;vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position*100.,1.);gl_Position=p.xyww;}',
    fs: 'varying vec3 vD;void main(){gl_FragColor=vec4(skyColor(normalize(vD)),1.);}' }));
  m.frustumCulled = false; m.renderOrder = -10; return m;
};

/* ---------- 贴图：全部现画 ---------- */
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const tex = (c, o) => { const t = new T.CanvasTexture(c); Object.assign(t, o || {}); t.needsUpdate = true; return t; };
// 笔触贴图（可平铺）。R：宽笔的色块；G：高光用的细排线
PT.brushTexture = (S, seed) => {
  const R = PT.rng(seed || 7), out = canvas(S, S), og = out.getContext('2d');
  const layer = fn => { const c = canvas(S, S), g = c.getContext('2d'); fn(g); return g.getImageData(0, 0, S, S).data; };
  const wrap = (g, x, y, r, f) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const X = x + i * S, Y = y + j * S; if (X > -r && X < S + r && Y > -r && Y < S + r) { g.save(); g.translate(X, Y); f(); g.restore(); } } };
  const wide = layer(g => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, S, S);
    for (let k = 0; k < 760; k++) {
      const L = (28 + R() * 74) * S / 512, W = (9 + R() * 20) * S / 512, a = (R() - .5) * 1.1, v = Math.round(255 * clamp(.5 + (R() - .5) * 1.05, 0, 1)), n = 7 + (R() * 5 | 0), al = .10 + R() * .22, br = [...Array(n)].map(() => [R(), R() * .22, R() * .22]);
      wrap(g, R() * S, R() * S, L, () => { g.rotate(a); g.lineCap = 'round'; for (let i = 0; i < n; i++) { g.strokeStyle = `rgba(${v},${v},${v},${al * (.55 + br[i][0] * .9)})`; g.lineWidth = W / n * 1.7; const y = (i / (n - 1) - .5) * W; g.beginPath(); g.moveTo(-L / 2 + br[i][1] * L, y); g.quadraticCurveTo(0, y + W * .12, L / 2 - br[i][2] * L, y); g.stroke(); } });
    }
  });
  const thin = layer(g => {
    g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
    for (let k = 0; k < 85; k++) {
      const n = 5 + (R() * 7 | 0), L = (34 + R() * 46) * S / 512, a = (R() - .5) * .35, rows = [...Array(n)].map(() => [R(), R(), R()]);
      wrap(g, R() * S, R() * S, L * 1.4, () => { g.rotate(a); g.fillStyle = '#fff'; rows.forEach((r, i) => { const y = (i - n / 2) * 6.2 * S / 512, l = L * (.45 + r[0] * .55) * (1 - Math.abs(i / n - .5) * .9), x = (r[1] - .5) * L * .35, h = (1.4 + r[2] * 1.7) * S / 512; g.globalAlpha = .55 + r[2] * .45; g.beginPath(); g.moveTo(x - l / 2, y); g.quadraticCurveTo(x, y - h, x + l / 2, y); g.quadraticCurveTo(x, y + h, x - l / 2, y); g.fill(); }); g.globalAlpha = 1; });
    }
  });
  const d = og.createImageData(S, S); for (let i = 0; i < d.data.length; i += 4) { d.data[i] = wide[i]; d.data[i + 1] = thin[i]; d.data[i + 2] = 0; d.data[i + 3] = 255; } og.putImageData(d, 0, 0);
  return tex(out, { wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, anisotropy: 4 });
};
// 一片叶丛：十几笔叶子形的短笔触，灰度当明暗变化用
PT.leafTexture = S => {
  const R = PT.rng(21), c = canvas(S, S), g = c.getContext('2d');
  for (let i = 0; i < 30; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * S * .33, L = S * (.13 + R() * .10), W = L * (.40 + R() * .2), v = 185 + R() * 70 | 0; g.save(); g.translate(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r); g.rotate(a + (R() - .5) * 1.3); g.fillStyle = `rgb(${v},${v},${v})`; g.beginPath(); g.moveTo(-L / 2, 0); g.quadraticCurveTo(0, -W, L / 2, 0); g.quadraticCurveTo(0, W, -L / 2, 0); g.fill(); g.restore(); }
  return tex(c, { anisotropy: 4 });
};
// 云：R 是明暗（0 暗部 1 亮部），A 是形状。先铺暗部，再往上叠亮部，最后拖几笔干笔
PT.cloudTexture = seed => {
  const W = 1024, H = 512, R = PT.rng(seed), c = canvas(W, H), g = c.getContext('2d');
  const stamp = canvas(128, 128), s = stamp.getContext('2d');
  const makeStamp = v => { s.clearRect(0, 0, 128, 128); s.save(); s.beginPath(); for (let i = 0; i <= 40; i++) { const a = i / 40 * 6.2832, r = 50 + 11 * (PT.noise(Math.cos(a) * 2.6 + 5 + v, Math.sin(a) * 2.6 + 5) - .5) * 2; s.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); } s.closePath(); s.clip(); s.fillStyle = `rgb(${v},${v},${v})`; s.fillRect(0, 0, 128, 128); for (let i = 0; i < 26; i++) { const q = clamp(v + (R() - .5) * 46, 0, 255) | 0; s.strokeStyle = `rgba(${q},${q},${q},.5)`; s.lineWidth = 2 + R() * 5; const y = R() * 128; s.beginPath(); s.moveTo(-5, y); s.quadraticCurveTo(64, y - 22 + R() * 16, 133, y + R() * 12); s.stroke(); } s.restore(); return stamp; };
  const lumps = [], n = 26, hump = [.25 + R() * .15, .55 + R() * .15, .8], hh = [.65 + R() * .35, .75 + R() * .3, .35 + R() * .3];
  for (let i = 0; i < n; i++) { const u = (i + R() * .8) / n; let e = 0; hump.forEach((m, j) => { e = Math.max(e, hh[j] * Math.exp(-(((u - m) / .15) ** 2))); }); e = Math.max(e, .12) * Math.min(1, u * 7, (1 - u) * 7); const st = 1 + Math.round(e * 4); for (let k = 0; k < st; k++) { const r = 28 + e * 62 * (1 - k / st * .45); lumps.push([90 + u * (W - 180) + (R() - .5) * 26, 392 - k / st * e * 270 - r * .35, r]); } }
  const put = (v, f) => { makeStamp(v); lumps.forEach(l => { const p = f(l); if (!p) return; g.save(); g.translate(p[0], p[1]); g.rotate(R() * 6.28); g.drawImage(stamp, -p[2] * 1.23, -p[2] * 1.23, p[2] * 2.46, p[2] * 2.46); g.restore(); }); };
  put(20, l => [l[0] + l[2] * .10, l[1] + l[2] * .16, l[2] * .97]);
  put(112, l => [l[0] + l[2] * .02, l[1] + l[2] * .02, l[2] * .95]);
  put(200, l => l[1] > 378 ? null : [l[0] - l[2] * .07, l[1] - l[2] * .10, l[2] * .86]);
  put(255, l => l[1] > 352 ? null : [l[0] - l[2] * .15, l[1] - l[2] * .20, l[2] * .70]);
  // 底边拖平
  g.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 60; i++) { const y = 405 + R() * 70, x = R() * W, L = 120 + R() * 260; g.fillStyle = `rgba(0,0,0,${.35 + R() * .5})`; g.beginPath(); g.ellipse(x, y + (y - 405) * .4, L / 2, 5 + R() * 13, 0, 0, 6.3); g.fill(); }
  g.fillRect(0, 462, W, 50);
  g.globalCompositeOperation = 'source-over'; for (let i = 0; i < 16; i++) { const y = 372 + R() * 62, x = 80 + R() * (W - 160), L = 90 + R() * 240, v = 60 + R() * 120 | 0; g.strokeStyle = `rgba(${v},${v},${v},${.18 + R() * .3})`; g.lineWidth = 2 + R() * 5; g.beginPath(); g.moveTo(x - L / 2, y); g.quadraticCurveTo(x, y - 5, x + L / 2, y + 2); g.stroke(); }
  return tex(c, { anisotropy: 4 });
};
PT.cloud = (texture, w, h) => new T.Mesh(new T.PlaneGeometry(w, h), PT.material({ transparent: true, depthWrite: false, uniforms: { uMap: { value: texture }, uCloudLit: U.uCloudLit, uCloudShade: U.uCloudShade },
  vs: 'varying vec2 vU;varying vec3 vW;void main(){vU=uv;vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}',
  fs: `varying vec2 vU;varying vec3 vW;uniform sampler2D uMap;uniform vec3 uCloudLit,uCloudShade;void main(){vec4 m=texture2D(uMap,vU);if(m.a<.01)discard;float k=m.r/max(m.a,.001)*1.;
    vec3 d=normalize(vW-cameraPosition);vec3 c=mix(uCloudShade,uCloudLit,smoothstep(.05,.95,m.r));float s=pow(max(dot(d,uSun),0.),6.)*uSunGlow;c=mix(c,uFogSun,s*.6);
    c=mix(c,skyColor(d),smoothstep(.22,.02,d.y)*.72+.08);gl_FragColor=vec4(c,m.a*uRule[7]);}` }));

/* ---------- 规则 8：逐帧爆烟。16 格现画，播放时每秒 12 格 ---------- */
PT.FLIP = { cols: 4, rows: 4, n: 16, fps: 12, size: 256 };
PT.flipFrame = (g, i, S, seed) => {
  const R = PT.rng(seed || 5), n = PT.FLIP.n, k = i / (n - 1), grow = 1 - Math.pow(1 - Math.min(1, (i + 1) / 7), 2.6), up = k * S * .10;
  const L = [...Array(17)].map((_, j) => { const a = j / 17 * 6.283 + R() * .5, q = j < 5 ? .10 + R() * .10 : .24 + R() * .10; return { x: Math.cos(a) * q, y: Math.sin(a) * q * .86, r: j < 5 ? .135 + R() * .05 : .080 + R() * .095, d: R(), a, k: j < 5 ? 1 : 0 }; });
  const cx = S / 2, cy = S * .56 - up, P = (f, q, w) => { g.beginPath(); L.forEach(l => { const s = f(l); if (s > 0) { const X = cx + l.x * S * grow + (q || 0) * s, Y = cy + l.y * S * grow + (w || 0) * s; g.moveTo(X + s, Y); g.arc(X, Y, s, 0, 6.2832); } }); };
  // 第 8 格起散开：每团按自己的快慢缩小，往外飘，右下被咬掉一口，剩下月牙
  const e = clamp((i - 7) / (n - 8), 0, 1), left = l => clamp(1.12 - e * (1.12 + l.d * .75), 0, 1);
  if (e > 0) L.forEach(l => { l.x *= 1 + e * .22; l.y = l.y * (1 + e * .16) - e * .05; });
  const life = l => l.r * S * grow * (1 + k * .22) * Math.sqrt(left(l));
  g.save();
  // 烟：三个平涂的色，不用渐变。一团一团从后往前叠，每团左上亮、右下暗
  const wob = (l, X, Y, r) => { g.beginPath(); for (let j = 0; j <= 26; j++) { const a = j / 26 * 6.2832, q = r * (1 + .13 * (PT.noise(Math.cos(a) * 1.7 + l.d * 40 + 3, Math.sin(a) * 1.7 + l.d * 17 + 3) - .5)); g.lineTo(X + Math.cos(a) * q, Y + Math.sin(a) * q); } g.closePath(); };
  { const c = S * .23 * grow * (1 + k * .22) * clamp(1 - e * 3.2, 0, 1); g.fillStyle = '#6f594e'; g.beginPath(); g.arc(cx, cy, c, 0, 6.2832); g.fill(); }
  L.slice().sort((a, b) => a.k - b.k || (a.k ? a.d - b.d : a.r - b.r)).forEach(l => { const r = life(l), X = cx + l.x * S * grow, Y = cy + l.y * S * grow; g.save(); wob(l, X, Y, r); g.fillStyle = '#6f594e'; g.fill(); g.clip(); g.fillStyle = '#957b6b'; wob(l, X - r * .13, Y - r * .17, r * .96); g.fill(); g.fillStyle = '#b8a08c'; wob(l, X - r * .40, Y - r * .46, r * .60); g.fill(); g.restore(); });
  // 火：裂缝形状，外圈橙、里圈浅黄
  const heat = clamp(1.15 - i / 9.5, 0, 1);
  if (heat > 0) {
    g.save(); P(life); g.clip();
    const F = PT.rng(31 + (i >> 1)), sh = [...Array(11)].map((_, j) => { const a = j / 11 * 6.283 + F() * .6, q = (.05 + F() * .27) * S * grow; return { x: cx + Math.cos(a) * q, y: cy + Math.sin(a) * q * .85, s: S * (.034 + F() * .080) * heat * (.6 + grow * .7), a, p: [...Array(9)].map(() => .35 + F() * .85) }; });
    if (i < 3) sh.push({ x: cx, y: cy, s: S * (.26 - i * .05) * grow * 1.3, a: 0, p: [...Array(9)].map((_, j) => j % 2 ? .62 : 1.12) });
    const star = (q, m) => { g.beginPath(); q.p.forEach((r, j) => { const e = j / q.p.length * 6.2832, X = Math.cos(e) * q.s * r * m * 1.45, Y = Math.sin(e) * q.s * r * m * .66, x = q.x + X * Math.cos(q.a) - Y * Math.sin(q.a), y = q.y + X * Math.sin(q.a) + Y * Math.cos(q.a); j ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); };
    [['#c4481a', 1.28], ['#f87d01', 1], ['#ffc86c', .68], ['#fbf8d0', .40]].forEach(([c, m], z) => { g.fillStyle = c; sh.forEach(q => { if (z === 3 && q.s < S * .035) return; star(q, m); g.fill(); }); }); g.restore();
  }
  if (e > 0) { g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000'; L.forEach(l => { const r = life(l), q = r * clamp(e * 1.9 - l.d * .35, 0, .92); if (q > 0) { g.beginPath(); g.arc(cx + l.x * S * grow + r * (.95 - e * .40), cy + l.y * S * grow + r * (.95 - e * .40), q, 0, 6.2832); g.fill(); } }); g.globalCompositeOperation = 'source-over'; }
  // 火星
  if (i > 0 && i < 9) { const F = PT.rng(77); for (let j = 0; j < 12; j++) { const a = F() * 6.283, q = S * (.30 + F() * .20) * (1 - Math.pow(1 - i / 9, 2)) + S * .10, s = S * .013 * (1 - i / 10); g.fillStyle = j % 3 ? '#f87d01' : '#ffc86c'; g.save(); g.translate(cx + Math.cos(a) * q, cy + Math.sin(a) * q * .9); g.rotate(a); g.beginPath(); g.moveTo(-s * 3, 0); g.lineTo(0, -s); g.lineTo(s * 1.6, 0); g.lineTo(0, s); g.fill(); g.restore(); } }
  g.restore();
};
PT.flipTexture = () => { const F = PT.FLIP, S = F.size, c = canvas(S * F.cols, S * F.rows), g = c.getContext('2d'); for (let i = 0; i < F.n; i++) { g.save(); g.translate(i % F.cols * S, (i / F.cols | 0) * S); g.beginPath(); g.rect(0, 0, S, S); g.clip(); PT.flipFrame(g, i, S); g.restore(); } return tex(c, { generateMipmaps: false, minFilter: T.LinearFilter }); };
// 返回一个 Group：逐帧版和普通粒子版各一份，按规则 8 切换；burst.play() 从头放
PT.burst = size => {
  const G = new T.Group(), F = PT.FLIP, map = PT.flipTexture(), uT = { value: 0 };
  const bb = 'vec3 rt=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]),up=vec3(0.,1.,0.);vec4 w=modelMatrix*vec4(0.,0.,0.,1.);';
  const flip = new T.Mesh(new T.PlaneGeometry(1, 1), PT.material({ transparent: true, depthWrite: false, uniforms: { uMap: { value: map }, uT, uSize: { value: size } },
    vs: `varying vec2 vU;varying vec3 vW;uniform float uSize;void main(){vU=uv;${bb}w.xyz+=(rt*position.x+up*(position.y+.40))*uSize;vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fs: `varying vec2 vU;varying vec3 vW;uniform sampler2D uMap;uniform float uT;void main(){float f=floor(uT*${F.fps.toFixed(1)});if(f<0.||f>${F.n - 1}.||uRule[8]<.5)discard;
      vec2 c=vec2(mod(f,${F.cols}.),floor(f/${F.cols}.)),q=(vec2(c.x,${F.rows - 1}.-c.y)+clamp(vU,.004,.996))/vec2(${F.cols}.,${F.rows}.);vec4 m=texture2D(uMap,q);if(m.a<.35)discard;
      vec3 k=m.rgb;float hot=smoothstep(.35,.62,k.r-k.b);k=mix(k*mix(vec3(1.),uSunCol*.92+.02,.8),k,hot);gl_FragColor=vec4(air(k,vW),smoothstep(.35,.6,m.a));}` }));
  const N = 90, R = PT.rng(9), g = new T.BufferGeometry(), v = new Float32Array(N * 3), s = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) { const a = R() * 6.283, e = R() * 1.3, q = .35 + R() * .65; v.set([Math.cos(a) * Math.cos(e) * q, Math.sin(e) * q, Math.sin(a) * Math.cos(e) * q], i * 3); s.set([R(), R()], i * 2); }
  g.setAttribute('position', new T.BufferAttribute(v, 3)); g.setAttribute('aS', new T.BufferAttribute(s, 2));
  const pts = new T.Points(g, PT.material({ transparent: true, depthWrite: false, uniforms: { uT, uSize: { value: size }, uH: { value: 800 } },
    vs: 'attribute vec2 aS;varying float vK,vS;varying vec3 vW;uniform float uT,uSize,uH;void main(){float k=clamp(uT/1.35,0.,1.);vK=k;vS=aS.x;vec4 w=modelMatrix*vec4(position*uSize*.52*(1.-pow(1.-k,3.))+vec3(0.,k*k*uSize*.18+uSize*.08,0.),1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;gl_PointSize=uH*uSize*(.10+.20*aS.y)*(.5+k)/gl_Position.w;}',
    fs: 'varying float vK,vS;varying vec3 vW;void main(){if(uRule[8]>=.5||vK<=0.||vK>=1.)discard;float d=length(gl_PointCoord-.5)*2.,a=pow(max(1.-d,0.),1.6);vec3 c=mix(vec3(1.,.72,.30),vec3(.42,.38,.36),smoothstep(.0,.45,vK+vS*.25));gl_FragColor=vec4(air(c,vW),a*(1.-vK)*.55);}' }));
  flip.frustumCulled = pts.frustumCulled = false; flip.renderOrder = pts.renderOrder = 5; G.add(flip, pts);
  G.play = () => { uT.value = 0; }; G.time = t => { uT.value = t; }; G.update = dt => { uT.value += dt; }; G.setHeight = h => { pts.material.uniforms.uH.value = h; }; G.t = uT; return G;
};

/* ---------- 草：一片叶子 5 个顶点，法线和根部颜色都取自地面，所以草和地融成一块 ---------- */
// spots: [{x,y,z,n:[nx,ny,nz],h}]，ground 是 GLSL 函数源码：vec3 ground(vec2 xz)
PT.grass = (spots, groundGL, o) => {
  o = o || {}; const n = spots.length, g = new T.InstancedBufferGeometry(), R = PT.rng(3);
  g.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -.72, .5, 0, .72, .5, 0, 0, 1, 0]), 3)); g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  const A = new Float32Array(n * 3), B = new Float32Array(n * 4), C = new Float32Array(n * 3);
  spots.forEach((s, i) => { A.set([s.x, s.y, s.z], i * 3); B.set([s.h, R() * 6.283, R(), s.w || .03], i * 4); C.set(s.n, i * 3); });
  g.setAttribute('aO', new T.InstancedBufferAttribute(A, 3)); g.setAttribute('aP', new T.InstancedBufferAttribute(B, 4)); g.setAttribute('aN', new T.InstancedBufferAttribute(C, 3)); g.instanceCount = n;
  const m = new T.Mesh(g, PT.material({ side: T.DoubleSide, pre: groundGL,
    vs: `attribute vec3 aO,aN;attribute vec4 aP;varying vec3 vB,vN,vW;varying float vT,vS,vG,vC,vR;
      void main(){float t=position.y;vec2 q=aO.xz;vec3 w0=aO;
      float d=distance(cameraPosition.xz,q);
      float gust=smoothstep(.45,.9,noise(q*.10+vec2(uTime*.9,-uTime*.35)));
      float fl=sin(uTime*2.3+q.x*1.7+q.y*1.3+aP.z*6.)*.10;
      vec3 side=normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0])+vec3(cos(aP.y),0.,sin(aP.y))*.55);
      vec2 b=vec2(cos(aP.y),sin(aP.y))*(.18+aP.z*.30)+vec2(-.55,.22)*(gust*.75+fl+.12);
      float wd=aP.w*(1.+d*.035);
      w0+=side*position.x*wd+vec3(0.,1.,0.)*aP.x*t*(1.-dot(b,b)*.16)+vec3(b.x,0.,b.y)*aP.x*t*t;
      vB=ground(q);vN=aN;vW=w0;vT=t;vS=aP.z;vG=gust;vR=aP.y;
      vC=castShadow1(aO+vec3(0.,.10,0.))*cloudShade(q);
      gl_Position=projectionMatrix*viewMatrix*vec4(w0,1.);}`,
    fs: `varying vec3 vB,vN,vW;varying float vT,vS,vG,vC,vR;
      void main(){vec3 N=normalize(vN);
      // 根部就是地面色，往尖上提亮偏黄；阵风吹过的地方成片变亮
      vec3 tip=mix(vB*1.10,vec3(.80,.93,.46),.34);vec3 base=mix(vB*.93,tip,vT*vT*(.55+.45*vS))*(1.+vG*.10*vT);
      vec3 on=paintLight(base,N,vW,.5+(vS-.5)*.35,vC);
      vec3 n2=normalize(vec3(cos(vR),.35,sin(vR)));
      vec3 real=vB*vec3(.86,.84,.78)*(.50+.75*vT)*(.62+.7*vS)*(vec3(.48,.52,.58)+uSunCol*.80*max(dot(n2,uSun),0.)*vC);
      gl_FragColor=vec4(air(mix(real,on,uRule[5]),vW),1.);}` }));
  m.frustumCulled = false; m.userData.full = n; return m;
};

/* ---------- 树：叶丛贴片铺在几个球面上，法线用球面的，所以整棵树是一团一团的明暗 ---------- */
// crowns: [{x,y,z,r,c}]；per 每个球铺几片
PT.foliage = (crowns, per, map, o) => {
  o = o || {}; const n = crowns.length * per, R = PT.rng(o.seed || 11), g = new T.InstancedBufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 2, 1, 3]);
  const A = new Float32Array(n * 3), N = new Float32Array(n * 3), P = new Float32Array(n * 4), C = new Float32Array(n * 3); let i = 0;
  crowns.forEach(c => { const k = col(c.c); for (let j = 0; j < per; j++, i++) { const y = 1 - (j + .5) / per * 1.72, a = j * 2.39996 + R() * .5, q = Math.sqrt(Math.max(0, 1 - y * y)), r = c.r * (.80 + R() * .22), d = [Math.cos(a) * q, y, Math.sin(a) * q]; A.set([c.x + d[0] * r, c.y + d[1] * r * .86, c.z + d[2] * r], i * 3); N.set(d, i * 3); P.set([c.r * (o.leaf || .40) * (.75 + R() * .5), R() * 6.283, R(), smooth(-1, .7, d[1])], i * 4); C.set([k.x, k.y, k.z], i * 3); } });
  g.setAttribute('aO', new T.InstancedBufferAttribute(A, 3)); g.setAttribute('aN', new T.InstancedBufferAttribute(N, 3)); g.setAttribute('aP', new T.InstancedBufferAttribute(P, 4)); g.setAttribute('aC', new T.InstancedBufferAttribute(C, 3)); g.instanceCount = n;
  const vs = `attribute vec3 aO,aN,aC;attribute vec4 aP;varying vec3 vN,vW,vC;varying vec2 vU;varying float vS,vA;
    void main(){float c=cos(aP.y),s=sin(aP.y);vec2 q=mat2(c,s,-s,c)*position.xy*aP.x;
    vec3 r=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]),u=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
    vec3 w=aO+r*q.x+u*q.y+vec3(1.,0.,.4)*sin(uTime*1.3+aO.x*.7+aO.z*.5)*.03*aP.x;
    vN=aN;vW=w;vC=aC;vU=position.xy*.5+.5;vS=aP.z;vA=aP.w;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`;
  const m = new T.Mesh(g, PT.material({ side: T.DoubleSide, uniforms: { uMap: { value: map } }, vs,
    fs: `varying vec3 vN,vW,vC;varying vec2 vU;varying float vS,vA;uniform sampler2D uMap;
      void main(){vec4 m=texture2D(uMap,vU);if(m.a<.5)discard;vec3 N=normalize(vN+vec3(0.,.25,0.));
      float cs=castShadow(vW+N*.9)*mix(1.,cloudShade(vW.xz),.8);
      vec3 base=vC*(.90+.18*m.r)*mix(vec3(.96,.97,1.02),vec3(1.05,1.03,.92),vS);
      vec3 on=paintLight(mix(base*.80,base,vA),N,vW,.5+(vS-.5)*.9,cs);
      vec3 real=vC*vec3(.80,.79,.74)*(.50+.58*m.r)*(.58+.66*vS)*(vec3(.44,.48,.54)+uSunCol*.86*max(dot(N,uSun),0.)*cs);
      gl_FragColor=vec4(air(mix(real,on,uRule[5]),vW),1.);}` }));
  m.frustumCulled = false;
  m.userData.depth = new T.ShaderMaterial({ uniforms: Object.assign({}, { uMap: { value: map } }, U), vertexShader: GL + vs, fragmentShader: 'precision highp float;uniform sampler2D uMap;varying vec2 vU;void main(){if(texture2D(uMap,vU).a<.5)discard;gl_FragColor=vec4(1.);}', side: T.DoubleSide });
  return m;
};

// 一批树：list 是 [{x, z, s 大小, c 树冠颜色}]，返回一个 Group（树干 + 树冠），整个丢进 S.add(…, 'world') 就能投影
PT.trees = (list, o) => {
  o = o || {}; const G = new T.Group(), R = o.rng || PT.rng(12), H = o.height || (() => 0), trunk = PT.paint(o.trunk || '#8a6442', { stroke: .6 }), crowns = [];
  list.forEach(({ x, z, s, c }) => {
    const y = H(x, z); G.add(new T.Mesh(PT.surf((u, v) => { const a = u * 6.2832, r = s * (.24 - .12 * v + .16 * Math.pow(1 - v, 5)) * (1 + .08 * Math.cos(a * 3)); return [x + Math.cos(a) * r + s * .22 * Math.sin(v * 2.4 + x), y - .15 + v * s * 2.5, z + Math.sin(a) * r]; }, 14, 8), trunk));
    crowns.push({ x, y: y + s * 3.25, z, r: s * 1.45, c }); for (let i = 0; i < 4; i++) { const a = i / 4 * 6.283 + R() * .9; crowns.push({ x: x + Math.cos(a) * s * 1.15, y: y + s * (2.45 + R() * .5), z: z + Math.sin(a) * s * 1.15, r: s * (.88 + R() * .22), c }); } crowns.push({ x: x + (R() - .5) * s, y: y + s * 4.25, z: z + (R() - .5) * s, r: s * .92, c });
  });
  G.add(PT.foliage(crowns, o.per || 90, o.map || PT.leafTexture(256), { leaf: .42 })); return G;
};

/* ---------- 地形 ---------- */
PT.normalAt = (H, x, z, e) => { const a = H(x - e, z) - H(x + e, z), b = H(x, z - e) - H(x, z + e), l = Math.hypot(a, 2 * e, b); return [a / l, 2 * e / l, b / l]; };
// height (x,z)=>y；ground 是 GLSL 源码，里面定义 vec3 ground(vec2 xz)，草和地面共用它取色
// 镜头朝 −z 看：ahead 往前铺多远，behind 往后，side 往两侧。近处网格密，远处疏。陡坡自动变成岩壁，snow [低, 高] 是积雪线
PT.terrain = o => {
  const H = o.height, n = o.n || 260, ah = o.ahead || 1020, bh = o.behind || 75, sd = o.side || 920, rk = (o.rock || ['#c79678', '#e7c89f']).map(col), sn = o.snow, f3 = v => `vec3(${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)})`, f1 = v => (+v).toFixed(2);
  const warp = (u, R, p) => { const a = Math.abs(u); return u * 60 + Math.sign(u) * Math.pow(a, p) * (R - 60); }; let ub = .3; for (let i = 0; i < 30; i++) ub += (bh - warp(ub, ah, 2.35)) / ah;   // 往后 bh 米对应的 u
  const wz = v => -warp(-ub + v * (1 + ub), ah, 2.35), wx = v => warp(v * 2 - 1, sd, 2.3), P = new Float32Array(n * n * 3), N = new Float32Array(n * n * 3), I = new Uint32Array((n - 1) * (n - 1) * 6); let q = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = wx(i / (n - 1)), z = wz(j / (n - 1)), k = (j * n + i) * 3; P[k] = x; P[k + 1] = H(x, z); P[k + 2] = z; N.set(PT.normalAt(H, x, z, clamp(Math.hypot(x, z) * .012, .25, 7)), k); }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; I[q++] = a; I[q++] = b; I[q++] = c; I[q++] = b; I[q++] = d; I[q++] = c; }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('normal', new T.BufferAttribute(N, 3)); g.setIndex(new T.BufferAttribute(I, 1));
  const m = new T.Mesh(g, PT.material({ pre: o.ground, side: T.DoubleSide,
    vs: 'varying vec3 vN,vW;void main(){vW=position;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}',
    fs: `varying vec3 vN,vW;void main(){vec3 N=normalize(vN);float d=distance(vW,cameraPosition),far=smoothstep(60.,260.,d);
      vec2 s=abs(N.x)>abs(N.z)?vW.zy:vW.xy;
      float b=mix(texture2D(uBrush,vW.xz*.085).r,texture2D(uBrush,vW.xz*.011).r,.35+.5*far),bs=texture2D(uBrush,s*vec2(.022,.030)*(1.+2.*(1.-far))).r;
      float rk=smoothstep(.84,.66,N.y+(b-.5)*.16);b=mix(b,bs,rk);
      float st=noise(vec2(vW.y*.21+noise(vW.xz*.02)*2.,vW.x*.012+vW.z*.012));
      vec3 rock=mix(${f3(rk[0])},${f3(rk[1])},smoothstep(.35,.62,st+(b-.5)*.35));
      vec3 g=ground(vW.xz);vec3 base=mix(g,rock,rk);
      ${sn ? `base=mix(base,vec3(.93,.95,.95),smoothstep(${f1(sn[0])},${f1(sn[1])},vW.y+(b-.5)*50.)*smoothstep(.30,.62,N.y+(b-.5)*.4));` : ''}
      float f=noise(vW.xz*7.)*.4+noise(vW.xz*19.)*.35+noise(vW.xz*1.7)*.25;
      base=mix(mix(g*vec3(.80,.80,.72),rock*.85,rk)*(.55+.85*f),base,uRule[5]);
      gl_FragColor=vec4(air(paintLight(base,N,vW,b,castShadow(vW+N*.10)*cloudShade(vW.xz)),vW),1.);}` }));
  m.frustumCulled = false; return m;
};
// 在地形上铺草：count 片，at 中心 [x,z]，radius 半径。keep(x, z, 随机数) 返回高度系数，0 是不长（路上、水里、脚下）
PT.lawn = o => {
  const R = o.rng || PT.rng(12), at = o.at || [0, 0], rad = o.radius || 50, spots = [];
  for (let k = 0; k < (o.count || 60000); k++) { const r = rad * Math.pow(R(), 1 / 1.18), a = R() * 6.2832, x = at[0] + Math.cos(a) * r, z = at[1] + Math.sin(a) * r, f = o.keep ? o.keep(x, z, R) : 1; if (!(f > 0)) continue; const n = PT.normalAt(o.height, x, z, .3); if (n[1] < .82) continue; spots.push({ x, y: o.height(x, z) - .02, z, n, h: (.20 + R() * .20 + .14 * PT.noise(x * .3, z * .3)) * f, w: .017 + R() * .014 }); }
  return PT.grass(spots, o.ground);
};

/* ---------- 投影 ---------- */
const SH = { mat: null, R: null, L: {} };
PT.init = renderer => {
  if (!renderer.capabilities.isWebGL2) throw new Error('pleintoon.js 需要 WebGL2');
  SH.R = renderer; U.uBrush.value = PT.brushTexture(512); SH.mat = new T.MeshBasicMaterial({ side: T.DoubleSide }); SH.skin = new T.MeshBasicMaterial({ side: T.DoubleSide, skinning: true }); SH.none = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  [['A', 1280, 60], ['B', 1536, 260]].forEach(([k, s, far]) => { const d = new T.DepthTexture(s, s, T.UnsignedIntType); d.minFilter = d.magFilter = T.NearestFilter; SH.L[k] = { far, tex: d, rt: new T.WebGLRenderTarget(s, s, { depthTexture: d, minFilter: T.NearestFilter, magFilter: T.NearestFilter }), cam: new T.OrthographicCamera(-1, 1, 1, -1, 1, far), scene: new T.Scene() }; SH.L[k].scene.autoUpdate = false; U['uShadow' + k].value = d;
    U['uMat' + k].value.set(0, 0, 0, 9, 0, 0, 0, 9, 0, 0, 0, 9, 0, 0, 0, 1); });   // 没画过的那张：所有点都落在范围外，等于没有投影
  PT.air('day'); return PT;
};
// which：'A' 角色附近，'B' 大范围；casters：要投影的物体；focus：中心；radius：半径（米）
PT.shadow = (which, casters, focus, radius) => {
  const L = SH.L[which], c = L.cam, R = SH.R; c.left = c.bottom = -radius; c.right = c.top = radius; c.position.copy(focus).addScaledVector(U.uSun.value, L.far * .5); c.up.set(0, 1, 0); c.lookAt(focus); c.updateMatrixWorld(); c.updateProjectionMatrix();
  casters.forEach(o => o.updateWorldMatrix(true, true));
  U['uMat' + which].value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
  const swap = [], ta = U.uShadowA.value, tb = U.uShadowB.value; U.uShadowA.value = U.uShadowB.value = null;
  // 半透明的、标了 userData.noShadow 的不投影
  casters.forEach(o => o.traverse(m => { if (!m.isMesh) return; swap.push([m, m.material]); m.material = m.userData.noShadow || m.material.transparent ? SH.none : m.userData.depth || (m.isSkinnedMesh ? SH.skin : SH.mat); }));
  const old = R.getRenderTarget(), st = R.getScissorTest(); R.setScissorTest(false); R.setRenderTarget(L.rt); L.scene.children = casters; R.render(L.scene, c); L.scene.children = []; R.setRenderTarget(old); R.setScissorTest(st);
  swap.forEach(([m, k]) => { m.material = k; }); U.uShadowA.value = ta; U.uShadowB.value = tb;
};

// 分批编译着色器，每次只编一种，页面不会一下卡住；编完调用 done
PT.warm = (scene, camera, done) => {
  const seen = {}, list = []; scene.traverse(m => { const k = m.material; if (!k || !k.isShaderMaterial) return; const id = k.vertexShader.length + '|' + k.fragmentShader.length + '|' + k.side + JSON.stringify(k.defines) + !!m.isInstancedMesh + !!k.skinning + !!k.vertexColors + !!m.instanceColor; if (!seen[id]) { seen[id] = 1; list.push(m); } });
  const step = () => { const m = list.shift(); if (!m) return done && done(); const s = new T.Scene(); s.children = [m]; SH.R.compile(s, camera); s.children = []; setTimeout(step, 0); }; step();
};

/* ---------- 舞台：镜头、投影、前后对比、画质自适应。整页只有这一个场景时用；画在别的库的舞台上就不需要它 ---------- */
// o：quality 0~1（草的密度、清晰度）、shots 镜头表、hero / world 投影范围 {at:[x,y,z], r}、ground (x,z)=>y（镜头不钻地）、still（不播动画，默认跟系统的“减少动画”）
// 镜头 {p 位置, t 看向哪, f 视角, w 目标处至少要看到多宽}：窗口变窄时按 w 自动后退，主体不会出画
PT.stage = (canvas, o) => {
  o = o || {}; const q = o.quality === undefined ? 1 : o.quality, RM = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const R = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); PT.init(R);
  const v3 = a => a.isVector3 ? a.clone() : new T.Vector3(a[0], a[1], a[2]), side = v => ({ rule: new Float32Array(9).fill(v), ramp: [.34, .96] }), rg = Object.assign({ hero: { at: [0, 0, 0], r: 3 }, world: { at: [0, 0, 0], r: 58 } }, o.hero && { hero: o.hero }, o.world && { world: o.world });
  const S = { renderer: R, scene: new T.Scene(), camera: new T.PerspectiveCamera(40, 1, .1, o.far || 2600), hero: [], world: [], frames: [], shots: o.shots || [], still: o.still === undefined ? RM : o.still, t: 0, W: 1, H: 1, yaw: 0, pitch: 0, boost: 1, need: 3, n: 0,
    split: 0, left: side(0), right: side(1) };   // split：对比线的位置 0~1，线左边用 left 的开关，右边用 right 的
  const now = { l: new Float32Array(9), r: new Float32Array(9).fill(1) }, cur = S.view = { p: new T.Vector3(3, 2, 6), t: new T.Vector3(), f: 40, w: 0 }, sky = { a: 'day', b: 'day', k: 1 }; let from = null, k = 1;
  const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2, eye = new T.Vector3(), dir = new T.Vector3(), sph = new T.Spherical();
  // where：'hero' 角色一类，投影精细；'world' 树、石头、房子；不写就不投影
  S.add = (obj, where) => { S.scene.add(obj); if (where) S[where].push(obj); return obj; };
  S.onFrame = f => { S.frames.push(f); return f; };
  S.wake = n => { S.need = Math.max(S.need, n || 3); };
  S.shot = (i, jump) => { const s = typeof i === 'number' ? S.shots[i] : i; S.shotId = i; S.to = { p: v3(s.p), t: v3(s.t), f: s.f || 40, w: s.w || 0 }; if (jump || S.still) { cur.p.copy(S.to.p); cur.t.copy(S.to.t); cur.f = S.to.f; cur.w = S.to.w; k = 1; S.yaw = S.pitch = 0; } else { from = { p: cur.p.clone(), t: cur.t.clone(), f: cur.f, w: cur.w }; k = 0; } S.wake(); };
  S.air = (name, jump) => { if (name !== sky.b) { if (name === sky.a) { sky.a = sky.b; sky.b = name; sky.k = 1 - sky.k; } else { sky.a = sky.b; sky.b = name; sky.k = 0; } } if (jump || S.still) sky.k = 1; PT.air(sky.a, sky.b, ease(sky.k)); S.n = 0; S.wake(); };
  S.snap = () => { now.l.set(S.left.rule); now.r.set(S.right.rule); S.wake(); };
  S.size = () => { const b = canvas.parentElement.getBoundingClientRect(), d = Math.min(o.dpr || root.devicePixelRatio || 1, q > .7 ? 2 : 1.5) * S.boost; S.W = Math.max(1, Math.round(b.width)); S.H = Math.max(1, Math.round(b.height)); R.setPixelRatio(d); R.setSize(S.W, S.H, false); U.uPx.value = d; S.scene.traverse(m => { if (m.setHeight) m.setHeight(S.H * d); }); S.wake(); };
  // 画质 0 最好，3 最省：先降分辨率，再减草
  S.quality = l => { S.boost = [1, .8, .65, .5][l]; S.scene.traverse(m => { if (m.userData.full) m.geometry.instanceCount = Math.round(m.userData.full * [1, .85, .6, .4][l]); }); S.size(); };
  const place = () => {
    const c = S.camera, asp = S.W / S.H, tan = Math.tan(cur.f * Math.PI / 360), pull = Math.max(1, cur.w / (2 * tan * asp) / cur.p.distanceTo(cur.t));
    dir.copy(cur.p).sub(cur.t); sph.setFromVector3(dir); sph.theta += S.yaw; sph.phi = clamp(sph.phi + S.pitch, .25, 2.6); sph.radius *= Math.min(pull, 2.6); eye.setFromSpherical(sph).add(cur.t); if (o.ground) eye.y = Math.max(eye.y, o.ground(eye.x, eye.z) + .42);
    c.position.copy(eye); c.fov = pull > 2.6 ? 2 * Math.atan(tan * pull / 2.6) * 180 / Math.PI : cur.f; c.aspect = asp; c.lookAt(cur.t); c.updateProjectionMatrix();
  };
  S.frame = dt => {
    if (!S.still) S.t += dt; U.uTime.value = S.t;
    if (k < 1) { k = Math.min(1, k + dt / 1.5); const e = ease(k), s = S.to; cur.p.copy(from.p).lerp(s.p, e); cur.t.copy(from.t).lerp(s.t, e); cur.f = from.f + (s.f - from.f) * e; cur.w = from.w + (s.w - from.w) * e; S.yaw *= 1 - e * .2; S.pitch *= 1 - e * .2; if (k === 1) S.yaw = S.pitch = 0; }
    if (sky.k < 1) { sky.k = Math.min(1, sky.k + dt / 1.8); PT.air(sky.a, sky.b, ease(sky.k)); S.n = 0; }
    const m = S.still ? 1 : 1 - Math.exp(-dt * 9); for (let i = 1; i < 9; i++) for (const [a, b] of [[now.l, S.left.rule], [now.r, S.right.rule]]) { a[i] += (b[i] - a[i]) * m; if (Math.abs(b[i] - a[i]) < .004) a[i] = b[i]; }
    place(); S.frames.forEach(f => f(S.t, dt, S)); S.scene.updateMatrixWorld();
    if (S.hero.length) PT.shadow('A', S.hero, v3(rg.hero.at), rg.hero.r); if (S.world.length && S.n++ % 3 === 0) PT.shadow('B', S.world, v3(rg.world.at), rg.world.r);
    const x = Math.round(clamp(S.split, 0, 1) * S.W), draw = (w, s, X, W) => { U.uRule.value.set(w); U.uRamp.value.fromArray(s.ramp); R.setScissor(X, 0, W, S.H + 4); R.render(S.scene, S.camera); };
    R.setScissorTest(true); if (x > 0) draw(now.l, S.left, 0, x); if (x < S.W) draw(now.r, S.right, x, S.W - x + 4); R.setScissorTest(false);
  };
  // 开始画：先分批编译着色器，第一帧画完调用 first。看不见时停，跑不动时自动降画质
  S.start = first => PT.warm(S.scene, S.camera, () => {
    let last = performance.now(), acc = [], lvl = 0, vis = true; new IntersectionObserver(e => { vis = e[0].isIntersecting; }).observe(canvas); new ResizeObserver(S.size).observe(canvas.parentElement);
    const tick = ms => {
      requestAnimationFrame(tick); const raw = (ms - last) / 1000; last = ms; if (!vis || document.hidden) { acc = []; return; } if (S.still && S.need <= 0) return; S.need--;
      S.frame(clamp(raw, .001, .05)); if (first) { const f = first; first = null; f(S); }
      if (raw < .5) acc.push(raw); if (acc.length >= 50) { const m = acc.sort((a, b) => a - b)[25]; acc = []; if (m > .026 && lvl < 3 && !S.still) S.quality(++lvl); }
    };
    requestAnimationFrame(tick);
  });
  // 拖画面转镜头；手机上竖着划仍然是滚动页面
  if (o.drag !== false) { let p = null; canvas.style.touchAction = 'pan-y'; canvas.addEventListener('pointerdown', e => { p = [e.clientX, e.clientY, S.yaw, S.pitch, e.pointerType]; canvas.setPointerCapture(e.pointerId); }); canvas.addEventListener('pointermove', e => { if (!p) return; S.yaw = clamp(p[2] - (e.clientX - p[0]) * .005, -1.3, 1.3); if (p[4] === 'mouse') S.pitch = clamp(p[3] - (e.clientY - p[1]) * .003, -.5, .22); S.wake(); }); ['pointerup', 'pointercancel'].forEach(t => canvas.addEventListener(t, () => { p = null; })); }
  S.size(); if (S.shots.length) S.shot(0, true); return S;
};

/* ---------- 建模：用距离函数捏形状，出平滑法线，两色交界才干净 ---------- */
const sdf = PT.sdf = {
  cap: (ax, ay, az, bx, by, bz, ra, rb) => { const dx = bx - ax, dy = by - ay, dz = bz - az, L = dx * dx + dy * dy + dz * dz || 1e-9; if (rb === undefined) rb = ra; return (x, y, z) => { const t = clamp(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / L, 0, 1); return Math.hypot(x - ax - dx * t, y - ay - dy * t, z - az - dz * t) - (ra + (rb - ra) * t); }; },
  ell: (cx, cy, cz, rx, ry, rz) => (x, y, z) => { const X = (x - cx) / rx, Y = (y - cy) / ry, Z = (z - cz) / rz, k = Math.hypot(X, Y, Z), q = Math.hypot(X / rx, Y / ry, Z / rz); return k < 1e-6 ? -Math.min(rx, ry, rz) : k * (k - 1) / q; },
  box: (cx, cy, cz, hx, hy, hz, r) => (x, y, z) => { const X = Math.abs(x - cx) - hx + r, Y = Math.abs(y - cy) - hy + r, Z = Math.abs(z - cz) - hz + r; return Math.hypot(Math.max(X, 0), Math.max(Y, 0), Math.max(Z, 0)) + Math.min(Math.max(X, Y, Z), 0) - r; },
  uni: (k, ...f) => (x, y, z) => { let d = f[0](x, y, z); for (let i = 1; i < f.length; i++) { const e = f[i](x, y, z), h = Math.max(k - Math.abs(d - e), 0) / k; d = Math.min(d, e) - h * h * k * .25; } return d; },
  cut: (a, b) => (x, y, z) => Math.max(a(x, y, z), -b(x, y, z)), and: (a, b, k) => (x, y, z) => { const p = a(x, y, z), q = b(x, y, z); if (!k) return Math.max(p, q); const h = Math.max(k - Math.abs(p - q), 0) / k; return Math.max(p, q) + h * h * k * .25; }, grow: (a, r) => (x, y, z) => a(x, y, z) - r,
  mir: f => (x, y, z) => Math.min(f(x, y, z), f(-x, y, z))
};
PT.mesh = (f, lo, hi, s) => {
  const nx = Math.ceil((hi[0] - lo[0]) / s) + 1, ny = Math.ceil((hi[1] - lo[1]) / s) + 1, nz = Math.ceil((hi[2] - lo[2]) / s) + 1, sx = 1, sy = nx, sz = nx * ny, G = new Float32Array(nx * ny * nz), id = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = []; let i = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) G[i++] = f(lo[0] + x * s, lo[1] + y * s, lo[2] + z * s);
  const E = [[0, 0, 0, 1, 0, 0], [0, 1, 0, 1, 1, 0], [0, 0, 1, 1, 0, 1], [0, 1, 1, 1, 1, 1], [0, 0, 0, 0, 1, 0], [1, 0, 0, 1, 1, 0], [0, 0, 1, 0, 1, 1], [1, 0, 1, 1, 1, 1], [0, 0, 0, 0, 0, 1], [1, 0, 0, 1, 0, 1], [0, 1, 0, 0, 1, 1], [1, 1, 0, 1, 1, 1]];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const c = x + y * sy + z * sz; let X = 0, Y = 0, Z = 0, n = 0;
    for (const e of E) { const a = G[c + e[0] + e[1] * sy + e[2] * sz], b = G[c + e[3] + e[4] * sy + e[5] * sz]; if (a < 0 !== b < 0) { const t = a / (a - b); X += e[0] + (e[3] - e[0]) * t; Y += e[1] + (e[4] - e[1]) * t; Z += e[2] + (e[5] - e[2]) * t; n++; } }
    if (n) { id[c] = pos.length / 3; pos.push(lo[0] + (x + X / n) * s, lo[1] + (y + Y / n) * s, lo[2] + (z + Z / n) * s); }
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const c = x + y * sy + z * sz, a = G[c] < 0;
    if (a !== G[c + sx] < 0) quad(id[c - sy - sz], id[c - sz], id[c], id[c - sy], !a);
    if (a !== G[c + sy] < 0) quad(id[c - sx - sz], id[c - sx], id[c], id[c - sz], !a);
    if (a !== G[c + sz] < 0) quad(id[c - sx - sy], id[c - sy], id[c], id[c - sx], !a);
  }
  const N = new Float32Array(pos.length), P = new Float32Array(pos), e = s * .35;
  for (let k = 0; k < P.length; k += 3) for (let it = 0; it < 2; it++) {
    const x = P[k], y = P[k + 1], z = P[k + 2]; let a = f(x + e, y, z) - f(x - e, y, z), b = f(x, y + e, z) - f(x, y - e, z), c = f(x, y, z + e) - f(x, y, z - e); const l = Math.hypot(a, b, c) || 1; a /= l; b /= l; c /= l;
    if (!it) { const d = clamp(f(x, y, z), -s, s); P[k] -= a * d; P[k + 1] -= b * d; P[k + 2] -= c * d; } N[k] = a; N[k + 1] = b; N[k + 2] = c;
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('normal', new T.BufferAttribute(N, 3)); g.setIndex(idx); return g;
};
// 曲面：给一个 (u,v)→[x,y,z] 的函数，出网格和平滑法线。斗篷、帽子、树干、帆布这类用它；v0~v1 只取一段，可以分段上不同的颜色
PT.surf = (f, nu, nv, v0, v1) => {
  const P = [], N = [], UV = [], I = [], e = .002; if (v1 === undefined) { v0 = 0; v1 = 1; }
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const u = i / nu, v = v0 + (v1 - v0) * j / nv, p = f(u, v), a = f(u + e, v), b = f(u - e, v), c = f(u, Math.min(v + e, 1)), d = f(u, Math.max(v - e, 0)), A = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], B = [c[0] - d[0], c[1] - d[1], c[2] - d[2]], n = [A[1] * B[2] - A[2] * B[1], A[2] * B[0] - A[0] * B[2], A[0] * B[1] - A[1] * B[0]], l = Math.hypot(...n) || 1; P.push(...p); N.push(-n[0] / l, -n[1] / l, -n[2] / l); UV.push(u, v); if (i < nu && j < nv) { const k = j * (nu + 1) + i; I.push(k, k + nu + 1, k + 1, k + 1, k + nu + 1, k + nu + 2); } }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(UV, 2)); g.setIndex(I); return g;
};
// 过所有点的平滑曲线：t 从 0 到 1，点是任意维的数组
PT.curve = pts => t => { const n = pts.length - 1, x = clamp(t, 0, 1) * n, i = Math.min(Math.floor(x), n - 1), f = x - i, a = pts[Math.max(i - 1, 0)], b = pts[i], c = pts[i + 1], d = pts[Math.min(i + 2, n)]; return b.map((_, k) => .5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f * f * f)); };
// 石头：圆球被几个随机平面削过，棱边磨圆。返回几何体，配 PT.paint
PT.rock = (seed, size) => {
  const [sx, sy, sz] = size || [1.2, .85, 1], f = PT.rng(seed || 1), pl = [...Array(9)].map(() => { const a = f() * 6.283, b = f() * 1.7 - .55; return [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b), .62 + f() * .30]; });
  return PT.mesh((X, Y, Z) => { X /= sx; Y /= sy; Z /= sz; let d = Math.hypot(X, Y, Z) - 1; for (const p of pl) { const e = X * p[0] + Y * p[1] + Z * p[2] - p[3], h = Math.max(.14 - Math.abs(d - e), 0) / .14; d = Math.max(d, e) + h * h * .035; } return d * Math.min(sx, sy, sz); }, [-1.08 * sx, -1.08 * sy, -1.08 * sz], [1.08 * sx, 1.08 * sy, 1.08 * sz], .085 * Math.max(sx, sy, sz));
};
root.PT = PT;
})(typeof window !== 'undefined' ? window : globalThis);
