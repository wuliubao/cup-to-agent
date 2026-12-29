/* matrix-code.js 1.2 —— 把任意 three.js 场景渲染成“代码世界”。它是一层渲染风格，不是组件库：场景照常搭，最后加一行
 *
 *   new MatrixCode(THREE, renderer).install();        // 接管 renderer.render，原来的动画循环不用改
 *   MatrixCode.stage(S);                              // S 是 NV.stage 或 MV.stage 返回的舞台：环境变代码，数值保持原样
 *
 * 或者自己控制：
 *   const code = new MatrixCode(THREE, renderer);     // 只建一次
 *   code.render(scene, camera);                       // 每帧调用，代替 renderer.render(scene, camera)
 *
 * 场景、模型、材质、灯光都不用改。普通 <script> 和 import 都能用（import 之后从 globalThis 取 MatrixCode）。
 * 适用 WebGLRenderer，需要 WebGL2；在 three r128、r150、r160、r180、r188 上测过。
 *
 * 原理：亮度 = 字形 ×（光照 + 雨）+ 描边，再加辉光，最后按亮度查一张绿色色带。
 *   第一遍  照常渲染到贴图，得到真实的光照和深度
 *   第二遍  同样的模型再画一次：字贴在表面上，亮度取自第一遍，轮廓取自深度
 *   后处理  辉光、上色、和原画面混合
 *   叠加层  铺不了字的东西（线、点、光晕、薄膜）和要保持原样的东西，用原来的材质画在最上面，前后遮挡照常
 * 每个物体第一次出现时，记下它当时的位置，字就钉在那套坐标上，所以走路、变形、转身时字不会在身上滑。
 *
 * 单个物体的开关，写在 userData 里；写在组上时，里面的物体都跟着：
 *   matrixCode = false      保持原样          matrixCode = 'color'   变成代码，但保留自己的颜色（颜色有含义时用）
 *   matrixCode = 'tint'     只换颜色，不铺字   matrixCode = 'hide'    不画          matrixCode = true   一定变成代码
 *   matrixSize = 0.7        这个物体上的字缩小到 0.7 倍，适合人物这类细节多的东西
 *   matrixWrap = true       字绕着竖轴一圈一圈地铺（头、柱子、花瓶）；false 不绕。不写就自动判断
 * 合并过的大网格，可以加顶点属性 mcHome（四个数）：前三个是铺字用的坐标，第四个是绕轴的半径，0 表示不绕。
 */
(() => {
'use strict';

const COLORS = {
  green: ['#040a06', '#0c280f', '#1d5823', '#3b9b4a', '#5cd573', '#7df9a0', '#e2ffee'],
  ice: ['#050912', '#0a2136', '#12466a', '#2182b8', '#38bdf8', '#8fdcff', '#f0f9ff'],
  amber: ['#0a0603', '#2b1605', '#61340b', '#ad641b', '#f09a35', '#ffc777', '#fff3df'],
  mono: ['#070808', '#1d2021', '#43494b', '#7f878a', '#b9c0c2', '#e2e7e8', '#ffffff'],
};
const DEFAULTS = {
  amount: 1,          // 0 = 原来的画面，1 = 代码世界；中间值时代码由近到远铺开
  size: 7,            // 字的大小，单位是屏幕像素，按画面中央的距离计算。越小越细腻
  even: 0,            // 0 = 近处的字大、远处的字小；1 = 整个画面的字一样大，图表、镜头会推近拉远的页面用。正交相机总是 1
  speed: 1,           // 雨的速度
  light: 1,           // 光照的作用，0 时每个字一样亮
  rain: 1,            // 雨的亮度
  outline: 1,         // 描边
  depth: 1,           // 体积感：墙角、褶皱、物体相接的地方压暗
  glow: 1,            // 辉光
  sky: 0.5,           // 没有模型的地方，背景雨有多亮。false = 保持原来的背景（透明画布仍然透明）
  lines: 1,           // 线、点、光晕这些铺不了字的东西有多亮，0 = 不画
  big: 0,             // 夹杂一些大字列，比如 0.05
  chars: 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン0123456789:=*+<>',
  mirror: true,       // 字左右翻转。换成自己的文字、公式时一般设为 false
  keepColor: 0,       // 0 = 全部用下面的色带；1 = 保留物体原来的颜色，只借用字和明暗
  colors: COLORS.green,   // 色带：'green'、'ice'、'amber'、'mono'，或者自己给 7 个颜色，从暗到亮
  rule: null,         // 函数 (物体) => 上面 matrixCode 的任意一个值，按规则给整类物体定画法；userData 里写了的优先
  auto: true,         // 自动管清晰度：普通屏幕上内部按 1.5 倍画，字更细；太卡时降低，最低到屏幕像素的 1 倍，流畅了再升回来。false = 完全按 renderer 的像素比画
};
const ROBOT = typeof navigator !== 'undefined' && navigator.webdriver;                                        // 自动化浏览器很慢，但截图要清楚，不降清晰度
const STILL = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;      // 系统设置了减少动画

/* ------------------------------------------------------------------ 着色器 */
const HASH = `float mcHash(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yzx+33.33); return fract((p.x+p.y)*p.z); }`;

// 接在原材质的顶点着色器后面：原来怎么动就怎么动，只多传出“没动之前的位置”
const VERT = `
uniform mat4 mcRest; uniform vec4 mcAxis; varying vec3 mcP, mcN, mcV; flat varying float mcId, mcR;
#ifdef MC_HOME
attribute vec4 mcHome;
#endif
void main() {
  mcMain();
  vec3 p = position, k = max(vec3(dot(mcRest[0].xyz, mcRest[0].xyz), dot(mcRest[1].xyz, mcRest[1].xyz), dot(mcRest[2].xyz, mcRest[2].xyz)), 1e-12); mcId = 0.;
  #ifdef USE_INSTANCING
    vec3 s = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); p *= s; k *= max(s, 1e-6); mcId = float(gl_InstanceID) * 3.7;
  #endif
  #ifdef MC_HOME
    mcP = mcHome.xyz * mcAxis.w; mcN = vec3(0.); mcR = mcHome.w * mcAxis.w;
  #else
    mcP = (mcRest * vec4(p, 1.)).xyz - vec3(mcAxis.x, 0., mcAxis.y); mcN = mat3(mcRest) * (normal / k); mcR = mcAxis.z;
  #endif
  vec4 c = gl_Position; float z = projectionMatrix[2][3] < -.5 ? -c.w : (c.z - projectionMatrix[3][2]) / projectionMatrix[2][2];
  mcV = vec3((c.xy - projectionMatrix[2].xy * z - projectionMatrix[3].xy) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]), z);   // 相机空间的位置
}`;

const COMMON = `
uniform sampler2D mcLit, mcLow, mcDepth, mcGlyph, mcExpo, mcAO;
uniform vec4 mcView, mcProj, mcCam, mcAmt;   // 宽高和倒数 ｜ 投影 ｜ 近、远、正交、深度类型 ｜ 光照、雨、描边、背景
uniform vec3 mcSize; uniform float mcTime, mcBig, mcDeep; uniform vec4 mcMore; uniform vec2 mcWas;   // 字的像素大小、换算到世界单位的系数、像素比 ｜ 字号统一、保留原背景、已经完全变成代码、伽马 ｜ 上一套字号的系数、换到新字号的进度
${HASH}
/* 亮度，开方后接近人眼的感觉 */
float mcLum(vec3 c) { return sqrt(min(dot(max(c, 0.), vec3(.2126, .7152, .0722)), 16.)); }
/* 画面亮度 → 字的亮度：按自动曝光拉开，再加强局部明暗，让五官、接缝看得清 */
float mcTone(vec2 u) {
  vec2 r = texelFetch(mcExpo, ivec2(0), 0).xy; float k = 1. / (r.y - r.x), l = mcLum(texture(mcLit, u).rgb), d = (l - texture(mcLow, u).r) * k * 1.9;
  return clamp(pow(clamp((l - r.x) * k, 0., 1.15), .95) * 1.1 + clamp(d, -.35, .45), 0., 1.3);
}
float mcZ(vec2 u) {                          // 深度贴图 → 相机空间的 z
  float d = texture(mcDepth, u).r, n = mcCam.x, f = mcCam.y;
  if (mcCam.w > 1.5) return 1. - exp2(d * log2(f + 1.));
  if (mcCam.w > .5) d = 1. - d;
  return mcCam.z > .5 ? d * (n - f) - n : n * f / ((f - n) * d - f);
}
/* 屏幕上一点在相机空间里的位置 */
vec3 mcAt(vec2 q) { float z = mcZ(q); return vec3(((q * 2. - 1.) * (mcCam.z > .5 ? 1. : -z) - (mcCam.z > .5 ? mcProj.zw : mcProj.zw * z)) / mcProj.xy, z); }
float mcInk(float x, float y, float t, vec2 f, vec2 dx, vec2 dy) {
  float g = floor(mcHash(vec3(x, y, mod(t, 997.) + 31.7)) * 63.999); return smoothstep(.1, .74, textureGrad(mcGlyph, (vec2(mod(g, 8.), floor(g / 8.)) + f) / 8., dx, dy).r);
}
/* 一层字。uv 以格为单位，返回 字形、雨的余辉、雨头 */
vec3 mcLayer(vec2 uv, vec2 dx, vec2 dy, float seed, float keep) {
  uv.y /= 1.15; dx.y /= 1.15; dy.y /= 1.15;
  vec2 id = floor(uv), f = uv - id; float x = id.x + seed * 17.;
  if (mcHash(vec3(x, seed, 7.3)) > keep) return vec3(0.);
  float len = 34. + 56. * mcHash(vec3(x, seed + 3.1, 1.7)), v = 9. + 15. * mcHash(vec3(x, seed + 5.7, 2.9)), s = (mcTime * v - id.y - .5) / len;
  float ph = fract(s + mcHash(vec3(x, seed + 9.2, 4.1))), tail = exp(-2.6 * ph) * (.3 + .56 * mcHash(vec3(x, seed + 11.4, 8.8)));
  float head = exp(-ph * len * .9) * step(mcHash(vec3(x, floor(s), 6.1)), .8);
  float a = mcHash(vec3(x, id.y, seed + 17.3)), b = mcHash(vec3(x, id.y, seed + 23.9)), q = mcHash(vec3(x, id.y, seed + .5)) < .6 ? 0. : (mcTime + a * 20.) * (.2 + 1.3 * b), t = floor(q);
  dx /= 8.; dy /= 8.; float m = max(length(dx), length(dy)); if (m > .045) { dx *= .045 / m; dy *= .045 / m; } dx *= .62; dy *= .62;
  float ink = mcInk(x + seed * 13., id.y, t, f, dx, dy); if (q > 0. && q - t < .22) ink = mix(mcInk(x + seed * 13., id.y, t - 1., f, dx, dy), ink, (q - t) / .22);   // 换字时淡入淡出，不闪
  return vec3(ink, tail, head);
}
/* 亮度 = 字形 ×（光照 + 雨）+ 描边。返回 亮度、这一格的随机数 */
vec4 mcCode(vec2 uv, vec2 dx, vec2 dy, float seed, float rim, float isSky, float fine) {
  float gx = length(vec2(dx.x, dy.x)), gy = length(vec2(dx.y, dy.y)), q = gx / max(gy, 1e-7) * 1.15, e = mcCam.z > .5 ? 1. : mcMore.x, one = mcSize.x * fine, j = mcCam.z > .5 ? .002 : mix(.14, .07, e), c = mcCam.z > .5 ? .56 : .5;
  float w = 1. / max(gx * sqrt(clamp(abs(dx.x * dy.y - dx.y * dy.x) / max(gx * gy, 1e-12), mix(1., .2, e), 1.)), 1e-6);              // 一格在屏幕上有多宽；字号统一时，斜着切过去的面看上去更大，也算进去
  float lo = mix(min(4.2 * mcSize.z * fine, one * .62), one, e) * mix(1., clamp(1.4 / q, .65, 1.), e), hi = one * mix(1.45, 1., e), k = w < lo ? log2(lo / w) : w > hi ? -log2(w / hi) : 0., k1 = ceil(k), s = exp2(k1);      // 太远就合并，太近就拆细，保证哪里的字都差不多细
  if (k1 > k && mcHash(vec3(floor(uv / s), k1 + 50.)) >= smoothstep(c - j, c + j, fract(k))) s *= .5;                       // 只在很窄的一段里混排
  uv /= s; dx /= s; dy /= s; seed += log2(s) * 5.;
  float flat0 = mix(.9, 1.05, e), m = q < flat0 ? min(log2(flat0 / max(q, 1e-3)), 3.) : q > 1.5 ? max(log2(1.5 / q), -3.) : 0., m1 = ceil(m), tall = exp2(m1);     // 斜着看的地面把格子拉长、侧面把格子压矮，字才不会变形
  if (m1 > m && mcHash(vec3(floor(uv / vec2(1., 1.15 * tall)), m1 + 70.)) >= smoothstep(c - j, c + j, fract(m))) tall *= .5;
  uv.y /= tall; dx.y /= tall; dy.y /= tall; seed += tall * 3.;
  vec2 here = gl_FragCoord.xy * mcView.zw, mid = (floor(uv / vec2(1., 1.15)) + .5) * vec2(1., 1.15) - uv; float det = dx.x * dy.y - dx.y * dy.x;
  vec2 o = abs(det) < 1e-9 ? vec2(0.) : vec2(mid.x * dy.y - mid.y * dy.x, mid.y * dx.x - mid.x * dx.y) / det; o *= min(1., 10. * mcSize.z / max(length(o), 1e-3));
  float l = mix(mcTone(here), mcTone(here + o * mcView.zw), .4);                                                        // 明暗以逐像素为主，形体才平滑
  if (isSky > .5) l *= mcAmt.w * .7; else l = mix(.42, l, mcAmt.x) * mix(1., texture(mcAO, here).r, .8 * mcDeep * min(mcAmt.x, 1.));
  vec3 a = mcLayer(uv, dx, dy, seed, 1.), b = mcBig > 0. ? mcLayer(uv / 2.2, dx / 2.2, dy / 2.2, seed + 8., mcBig) : vec3(0.); bool big = b.x > .25;
  float g = max(a.x * (b.y > 0. ? .5 : 1.), b.x), r = (big ? b.y : a.y) * mcAmt.y, h = (big ? b.z : a.z) * mcAmt.y;
  float v = isSky > .5 ? g * (l * 1.3 + mcAmt.w * (.05 + r * r * .7 + h * .5))
                       : g * ((.05 + l * 1.8 + l * l * l * .7) * (.7 + .62 * r) + r * r * .1 + h * (.25 + .9 * l)) + l * (.03 + .13 * l) + rim * (.1 + .9 * g);      // 后面这点底光让面连成一片
  return vec4(v, mcHash(vec3(floor(uv / vec2(1., 1.15)), seed + 77.)), 0., 1.);
}`;

// 替换原材质的片元着色器（带镂空贴图的材质会先跑原来的，拿到透明度）
const FRAG = `
uniform float mcHue, mcFine; uniform vec4 mcFlow; varying vec3 mcP, mcN, mcV; flat varying float mcId, mcR;
vec4 mcShade() {
  vec3 px = dFdx(mcP), py = dFdy(mcP), vx = dFdx(mcV), vy = dFdy(mcV);
  float cell = mcFine * mcSize.x * mcSize.y * (mcCam.z > .5 ? 1. : exp(texelFetch(mcExpo, ivec2(0), 0).z)); vec2 flow = mcFlow.xy;
  if (mcWas.y < 1.) { float old = mcFine * mcSize.x * mcWas.x * (mcCam.z > .5 ? 1. : exp(texelFetch(mcExpo, ivec2(1, 0), 0).x)); if (mcHash(floor(mcP / old * .5 + .37)) >= mcWas.y) { cell = old; flow = mcFlow.zw; } }      // 重新铺字时一小块一小块地换
  /* 朝哪边的面，用哪套坐标：圆的东西绕着轴铺，没有接缝；平的竖直面分 8 个朝向，雨总往下流；水平面朝镜头流 */
  vec3 n = dot(mcN, mcN) > 1e-20 ? normalize(mcN) : normalize(cross(px, py)), U, V; float seed;
  if (!gl_FrontFacing) n = -n;
  if (abs(n.y) > .75) { U = vec3(flow.y, 0., -flow.x); V = vec3(flow.x, 0., flow.y); seed = 11. + sign(n.y); }
  else { float a = floor(atan(n.x, n.z) / .785398 + .5); seed = mod(a, 8.); a *= .785398; U = vec3(cos(a), 0., -sin(a)); V = vec3(0., -1., 0.); }
  vec2 uv, dx, dy;
  if (mcR > 0. && abs(n.y) <= .75) {
    float r2 = max(dot(mcP.xz, mcP.xz), 1e-9), k = max(8., 8. * floor(6.2831853 * mcR / cell / 8. + .5)) / 6.2831853; seed = 3.;
    uv = vec2(atan(mcP.x, mcP.z) * k, -mcP.y / cell); dx = vec2((mcP.z * px.x - mcP.x * px.z) / r2 * k, -px.y / cell); dy = vec2((mcP.z * py.x - mcP.x * py.z) / r2 * k, -py.y / cell);
  } else { uv = vec2(dot(mcP, U), dot(mcP, V)) / cell; dx = vec2(dot(px, U), dot(px, V)) / cell; dy = vec2(dot(py, U), dot(py, V)) / cell; }
  /* 描边：旁边的像素离开了我所在的平面，就是轮廓或棱角。单独存一个通道，最后画成连续的细线 */
  vec3 g = normalize(cross(vx, vy)); if (dot(g, mcCam.z > .5 ? vec3(0., 0., -1.) : mcV) > 0.) g = -g;
  float r = max(.72 * mcSize.z, 1.), foot = (mcCam.z > .5 ? 1. : -mcV.z) * 2. * mcView.w / mcProj.y * r, edge = 0.;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * .785398; vec2 q = (gl_FragCoord.xy + r * vec2(cos(a), sin(a))) * mcView.zw; if (min(q.x, q.y) < 0. || max(q.x, q.y) > 1.) continue;
    float dev = dot(mcAt(q) - mcV, g) / foot; if (dev < 1.2) edge = max(edge, dev < -2.5 ? 1. : smoothstep(.32, .95, abs(dev)) * .62);        // 轮廓亮一些，棱角淡一些
  }
  if (mcCam.z < .5 && mcCam.w < .5) edge *= 1. - smoothstep(.1, .4, mcV.z * mcV.z / (mcCam.x * 8388608.) / foot);     // 远处深度精度不够时不描
  vec4 o = mcCode(uv, dx, dy, seed + mcId, pow(1. - abs(dot(g, normalize(mcV))), 2.6) * .3 * mcAmt.z, 0., mcFine);
  return vec4(o.r, mcMore.y * mcMore.z > .5 ? 1. : o.g, edge * mcAmt.z, mcHue);        // 亮度、随机数（保留原背景时是覆盖率）、描边、保留多少原色
}`;

const SKY = `
uniform mat4 mcWorld; uniform float mcHue; in vec2 u; out vec4 o;
void main() {                                 // 没有模型的地方：字贴在无穷远的圆柱上，转动镜头时背景雨不跟着跑
  if (mcCam.z > .5) { o = mcCode(vec2(gl_FragCoord.x, mcView.y - gl_FragCoord.y) / mcSize.x, vec2(1. / mcSize.x, 0.), vec2(0., -1. / mcSize.x), 43., 0., 1., 1.); o.a = mcHue; return; }     // 正交相机：直接按屏幕排
  vec2 a = u * 2. - 1.; vec3 d = mat3(mcWorld) * vec3((a + mcProj.zw) / mcProj.xy, -1.);
  float n = floor(6.283185 * mcProj.y / (2. * mcSize.x * mcView.w)), h = length(d.xz) + 1e-4; vec2 uv = vec2(atan(d.x, -d.z) / 6.283185 * n, -d.y / h * n / 6.283185);
  float s = 1. / n * 6.283185; vec2 dx = dFdx(uv), dy = dFdy(uv); if (abs(dx.x) > n * .5) dx.x -= sign(dx.x) * n; if (abs(dy.x) > n * .5) dy.x -= sign(dy.x) * n;
  o = mcCode(uv, dx, dy, 43., 0., 1., 1.) * vec4(vec3(1. - smoothstep(.8, .97, abs(normalize(d).y))), 1.); o.a = mcHue;
}`;

const QUAD = `in vec3 position; out vec2 u; void main() { u = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;
const HEAD = `precision highp float; precision highp int; precision highp sampler2D;\n`;

const LOW = `in vec2 u; out vec4 o; void main() { float s = 0.; for (int i = 0; i < 4; i++) s += mcLum(texture(mcLit, u + (vec2(float(i & 1), float(i >> 1)) * 2. - 1.) * mcView.zw).rgb); o = vec4(s * .25); }`;
// 体积感：看一个点周围有多少东西高出它的表面，越多越暗。半分辨率算，再按深度模糊
const AO = `in vec2 u; out vec4 o; void main() {
  vec3 p = mcAt(u); if (-p.z > mcCam.y * .999) { o = vec4(1.); return; }
  vec3 n = normalize(cross(dFdx(p), dFdy(p))); if (n.z < 0.) n = -n;
  float R = (mcCam.z > .5 ? 1. / mcProj.y * .12 : exp(texelFetch(mcExpo, ivec2(0), 0).z) * .085), px = clamp(R * mcProj.y * .5 / (mcCam.z > .5 ? 1. : -p.z), 4. * mcView.w, .12), s = 0., t = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2831853;
  for (int i = 0; i < 14; i++) { float a = float(i) * 2.399963 + t, r = sqrt((float(i) + .5) / 14.) * px; vec3 v = mcAt(clamp(u + r * vec2(cos(a) * mcView.y * mcView.z, sin(a)), 0., 1.)) - p; float l = length(v); s += max(dot(v, n) / max(l, 1e-5) - .06, 0.) * (1. - smoothstep(R * .7, R * 1.5, l)); }
  o = vec4(clamp(1. - s / 14. * 2.1, 0., 1.)); }`;
const SOFT = `in vec2 u; out vec4 o; uniform sampler2D t; void main() {
  float z = mcZ(u), s = 0., w = 0.; for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) { vec2 q = u + (vec2(float(x), float(y)) + .5) * 2. * mcView.zw; float k = exp(-abs(mcZ(q) - z) / (abs(z) * .02 + 1e-4)) + 1e-3; s += texture(t, q).r * k; w += k; } o = vec4(s / w); }`;
// 统计画面：平均亮度、离散程度、平均距离。只算有模型的地方，画面中央权重更高
const STAT = `in vec2 u; out vec4 o; void main() { vec4 s = vec4(0.);
  for (int i = 0; i < 16; i++) { vec2 q = u + (vec2(float(i & 3), float(i >> 2)) - 1.5) / 256.; float z = mcZ(q), a = -z < mcCam.y * .999 ? .15 + exp(-dot((q - .5) * vec2(mcView.x * mcView.w, 1.), (q - .5) * vec2(mcView.x * mcView.w, 1.)) * 9.) : 0., g = mcLum(texture(mcLit, q).rgb); s += vec4(g, g * g, log(max(-z, 1e-4)), 1.) * a; }
  o = s / 16.; }`;
// 自动曝光：慢慢跟上；第一次看到模型时记住距离，用来定字的大小
const EXPO = `in vec2 u; out vec4 o; uniform sampler2D old, stat; uniform vec3 k; void main() {       // 快慢、重新开始、镜头刚停下
  vec4 p = texelFetch(old, ivec2(0), 0), s = textureLod(stat, vec2(.5), 6.); if (k.y > .5) p = vec4(0.);
  if (gl_FragCoord.x > 1.) { o = vec4(k.z > .5 ? p.z : texelFetch(old, ivec2(1, 0), 0).x, 0., 0., 1.); return; }
  if (s.a < .0008) { o = p.a > 0. ? p : vec4(0., 1., 1.5, 0.); return; }
  float m = s.r / s.a, d = sqrt(max(s.g / s.a - m * m, 0.)), lo = max(m - 1.35 * d, 0.) * .85, hi = max(m + 2. * d, lo + .1);
  o = p.a > .5 ? vec4(mix(p.xy, vec2(lo, hi), k.x), k.z > .5 && abs(s.b / s.a - p.z) > .12 ? s.b / s.a : p.z, 1.) : vec4(lo, hi, s.b / s.a, 1.); }`;
const BLUR = `in vec2 u; out vec4 o; uniform sampler2D t; uniform vec2 d; uniform float k;
  void main() { float s = 0., w = 0.; for (int i = -6; i <= 6; i++) { float g = exp(-float(i * i) / 9.); s += max(texture(t, u + d * float(i)).r - k, 0.) * g; w += g; } o = vec4(s / w); }`;
// 辉光：逐级缩小，再逐级放大叠回来，过渡平滑没有块状
const DOWN = `in vec2 u; out vec4 o; uniform sampler2D t; uniform vec2 d; uniform float k; void main() { float s = 0.;
  for (int i = 0; i < 4; i++) { vec2 c = texture(t, u + d * (vec2(float(i & 1), float(i >> 1)) * 2. - 1.)).rb; s += max(c.r + (k > 0. ? c.g * .15 : 0.) - k, 0.); } o = vec4(s * .25); }`;
const UP = `in vec2 u; out vec4 o; uniform sampler2D t; uniform vec2 d; void main() { float s = 0.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(t, u + d * vec2(float(x), float(y))).r * float((2 - abs(x)) * (2 - abs(y))); o = vec4(s / 16.); }`;
const RAMP = `vec3 mcToLin(vec3 c) { c = max(c, 0.); return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }      // 画到贴图时要交出线性的颜色
vec3 mcToShow(vec3 c) { c = max(c, 0.); return mix(c * 12.92, pow(c, vec3(1. / 2.4)) * 1.055 - .055, step(.0031308, c)); }
uniform vec3 stops[7]; vec3 mcRamp(float v) {              // 亮度 → 颜色
  vec3 r = stops[0]; const float at[7] = float[7](0., .18, .375, .63, .84, 1.02, 1.5);
  for (int i = 0; i < 6; i++) r = mix(r, stops[i + 1], clamp((v - at[i]) / (at[i + 1] - at[i]), 0., 1.)); return r; }`;
// 上色，并和原画面混合
const LAST = `varying vec2 vMc; uniform sampler2D tCode, tB1; uniform vec4 mix3;   // 进度、辉光、是否输出到贴图
  ${COMMON} ${RAMP}
  void main() {
    vec4 c = texture(tCode, vMc); vec2 at = vMc; bool bare = mcMore.y > .5; float cover = 1.;
    if (bare) {                                                                       // 保留原来的背景：边缘像素按覆盖率混合，底色取旁边的背景
      cover = mcMore.z > .5 ? clamp(c.g, 0., 1.) : -mcZ(vMc) > mcCam.y * .99 ? 0. : 1.; if (mcMore.z > .5) c.rb /= max(cover, .25);
      if (cover < 1.) for (int i = 0; i < 4; i++) { vec2 q = vMc + (vec2(float(i & 1), float(i >> 1)) * 2. - 1.) * 1.5 * mcView.zw; if (-mcZ(at) <= mcCam.y * .99 && -mcZ(q) > mcCam.y * .99) at = q; }
    }
    vec4 lit = texture(mcLit, at); gl_FragColor = lit;
    #include <tonemapping_fragment>
    #include <OUTPUT_CHUNK>
    float line = 0.; for (int i = 0; i < 4; i++) line += texture(tCode, vMc + (vec2(float(i & 1), float(i >> 1)) - .5) * mcView.zw).b * .25;
    float b = texture(tB1, vMc).r * .47 * mix3.y, v = max(c.r, line * .38) + line * .24 + b * .6;                      // 描边是一条连续的细线
    vec3 r = mcRamp(v) + b * stops[3] * vec3(.2, .33, .35);
    if (c.a > 0.) { vec3 h = max(lit.rgb, 0.) + 1e-4; h = pow(h / max(h.r, max(h.g, h.b)), vec3(mcMore.w)); h = clamp(mix(vec3(dot(h, vec3(.333))), h, mcMore.w < .9 ? 1.7 : 1.15), 0., 1.); r = mix(r, h * (stops[0].g + min(v, 1.1) * .95) + max(v - .9, 0.) * .5, min(c.a, 1.)); }
    float far = -mcZ(vMc), d = far > mcCam.y * .99 ? 1. : clamp(far / (exp(texelFetch(mcExpo, ivec2(0), 0).z) * 2.6), 0., 1.);
    d = mix(d, vMc.y, mcCam.z > .5 ? 1. : smoothstep(4., 6.5, mcProj.y));                                               // 正交相机和很窄的视角，远近差不多，改成从下往上铺
    float when = d * .72 + clamp(c.g, 0., 1.) * .22, p = mix3.x * 1.06, m = smoothstep(when, when + .05, p), front = m * (1. - smoothstep(when + .05, when + .22, p)) * (1. - step(1., mix3.x));
    r += front * stops[5] * (.06 + 1.3 * c.r + .5 * line);
    r += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255.;                    // 暗部加一点抖动，避免色带
    vec3 halo = bare ? b * stops[4] * .55 * (1. - cover) * mix3.x : vec3(0.);
    if (mix3.z > .5) { r = mcToLin(r); halo = mcToLin(halo); }
    m *= cover; gl_FragColor = vec4(mix(gl_FragColor.rgb, r, m) + halo, mix(lit.a, 1., m));                            // 透明画布上，原画的部分仍然透明
  }`;
// 叠加层：线、点、光晕，和保持原样的物体。先还原成没有乘透明度的颜色，再决定要不要换成色带里的颜色
const LAY = `varying vec2 vMc; uniform sampler2D tCode; uniform vec4 mix3;            // 换色的程度、亮度、是否输出到贴图、是否压暗后面的画面
  ${RAMP}
  void main() {
    vec4 s = max(texture(tCode, vMc), 0.); float k = min(max(s.r, max(s.g, s.b)), 1.); if (mix3.x <= 0.) k = max(k, s.a); if (max(k, s.a * mix3.w) < 1e-4) discard; gl_FragColor = vec4(s.rgb / max(k, 1e-4), 1.);
    #include <tonemapping_fragment>
    #include <OUTPUT_CHUNK>
    float a = min(s.a, 1.); vec3 c = gl_FragColor.rgb; if (mix3.z > .5) c = mcToShow(c); c *= k; c = mix(c, max(mcRamp(dot(c, vec3(.2126, .7152, .0722)) * 1.08) - stops[0] * (1. - a), 0.), mix3.x) * mix3.y; if (mix3.z > .5) { k = max(k, 1e-3); c = mcToLin(c / k) * k; }
    gl_FragColor = vec4(c, a * mix3.w);
  }`;

/* ------------------------------------------------------------------ 主体 */
class MatrixCode {
  constructor(THREE, renderer, options = {}) {
    if (renderer.isWebGPURenderer || !renderer.getContext) throw new Error('MatrixCode 只支持 WebGLRenderer');
    if (!renderer.capabilities.isWebGL2 && !(renderer.getContext() instanceof WebGL2RenderingContext)) throw new Error('MatrixCode 需要 WebGL2');
    const T = this.THREE = THREE; this.renderer = renderer; Object.assign(this, DEFAULTS, STILL ? { speed: 0 } : null, options);
    const U = v => ({ value: v }), V4 = () => U(new T.Vector4()), stops = U(Array.from({ length: 7 }, () => new T.Vector3()));
    const u = this.u = { mcLit: U(null), mcLow: U(null), mcDepth: U(null), mcGlyph: U(null), mcExpo: U(null), mcView: V4(), mcProj: V4(), mcCam: V4(), mcAmt: V4(), mcMore: V4(), mcWas: U(new T.Vector2(0, 1)), mcSize: U(new T.Vector3()), mcFlow: U(new T.Vector4(0, 1, 0, 1)), mcTime: U(0), mcBig: U(0), mcDeep: U(1), mcAO: U(null) };
    const raw = (frag, more = {}) => new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: HEAD + QUAD, fragmentShader: HEAD + frag, uniforms: { ...u, ...more }, depthTest: false, depthWrite: false, blending: T.NoBlending });
    const out = (frag, more, o) => new T.ShaderMaterial({ vertexShader: 'varying vec2 vMc; void main() { vMc = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: frag.replace('OUTPUT_CHUNK', T.ShaderChunk.colorspace_fragment ? 'colorspace_fragment' : 'encodings_fragment'), uniforms: { ...u, stops, tCode: U(null), mix3: V4(), ...more }, depthTest: false, depthWrite: false, ...o });
    this.m = {
      sky: raw(COMMON + SKY, { mcWorld: U(new T.Matrix4()), mcHue: U(0) }), low: raw(COMMON + LOW), stat: raw(COMMON + STAT), ao: raw(COMMON + AO), soft: raw(COMMON + SOFT, { t: U(null) }), down: raw(DOWN, { t: U(null), d: U(new T.Vector2()), k: U(0) }), up: raw(UP, { t: U(null), d: U(new T.Vector2()) }), expo: raw(EXPO, { old: U(null), stat: U(null), k: U(new T.Vector3()) }), blur: raw(BLUR, { t: U(null), d: U(new T.Vector2()), k: U(0) }),
      last: out(LAST, { tB1: U(null) }, { blending: T.NoBlending }), lay: out(LAY, {}, { transparent: true, premultipliedAlpha: true }),
    };
    const half = { type: T.HalfFloatType, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false }, RT = (o = {}, w = 4, h = 4) => new T.WebGLRenderTarget(w, h, { ...half, ...o });
    const ms = { ...half, depthBuffer: true, stencilBuffer: true, samples: 4 };                          // 带上模板才有 24 位深度，否则贴得近的两个面会互相穿插
    this.rt = { lit: RT({ depthBuffer: true }), code: T.WebGLMultisampleRenderTarget ? new T.WebGLMultisampleRenderTarget(4, 4, ms) : RT(ms), low: RT(), tmp: RT(), ao0: RT(), ao1: RT(), g0: RT(), g1: RT(), g2: RT(), g3: RT(), g4: RT(),
      stat: RT({ generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter }, 64, 64), e0: RT({ type: T.FloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter }, 2, 1), e1: RT({ type: T.FloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter }, 2, 1) };
    this.m.up.blending = T.AdditiveBlending; this.m.up.transparent = true;
    this.rt.lit.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType);
    this.quad = new T.Mesh(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))); this.quad.frustumCulled = false;
    this.flat = new T.Scene(); this.flat.add(this.quad); this.flatCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this._mats = new WeakMap(); this._made = []; this._rest = new WeakMap(); this._fresh = true; this._up = new T.Matrix4(); this._size = new T.Vector2(); this._last = 0; this._sharp = 1; this._soft = false; this._turn = 1; this._calm = 0; this._eye = [];
  }

  /** 换了场景或模型后调用：重新估计字的大小，重新记录每个物体的初始位置 */
  refit() { this._fresh = true; this._turn = 1; this._calm = 0; this._rest = new WeakMap(); return this; }

  dispose() { this.uninstall(); for (const r of Object.values(this.rt)) { r.depthTexture?.dispose(); r.dispose(); } for (const m of Object.values(this.m)) m.dispose(); for (const r of this._made) r.deref()?.dispose(); this._made = []; for (const m of [this._hidden, this._ghost1, this._ghost2]) m?.dispose(); this._mats = new WeakMap(); this.u.mcGlyph.value?.dispose(); this.quad.geometry.dispose(); }

  /** 接管 renderer.render：画到屏幕的那次自动换成代码世界，画到贴图的照旧。
   *  一帧里叠画好几个场景时（比如另有一层界面），传入要变成代码的那个场景，其余的照旧 */
  install(only = null) {
    if (this._raw) return this; const R = this.renderer, raw = this._raw = R.render;
    R.render = (scene, camera) => this._busy || R.getRenderTarget() || only && scene !== only ? raw.call(R, scene, camera) : this.render(scene, camera);
    return this;
  }
  uninstall() { if (this._raw) this.renderer.render = this._raw; this._raw = null; return this; }

  /** 渐变：to(1) 用 1.6 秒把画面变成代码世界，to(0) 变回原来的样子。系统设置减少动画时直接到位。
   *  第三个参数是从哪里开始：换了 mode 之后 to(1, 1.2, .3) 会从近到远重新扫一遍 */
  to(amount, seconds = 1.6, from = this.amount) { if (STILL || !(seconds > 0)) { this.amount = amount; this._go = null; } else { this.amount = from; this._go = { a: from, b: amount, v: from, e: 0, d: seconds * 1000 }; } return this; }

  /** 每帧调用。time 以秒为单位，默认用真实时间；逐帧导出视频时传入每一帧的时间。
   *  target 可以传一个 WebGLRenderTarget，方便后面再接别的后处理；交出去的颜色是线性的还是直接能显示的，跟着 renderer 的输出设置走，也可以用 linear 指定 */
  render(scene, camera, options = {}) {
    const now = performance.now(), dt = Math.min(now - (this._when || now), 100), R0 = this.renderer; let g = this._go; this._when = now;
    if (g && this.amount !== g.v) g = this._go = null;                                                                    // 渐变途中有人直接改了 amount，听他的
    if (g) { const k = Math.min((g.e += dt) / g.d, 1); g.v = this.amount = k < 1 ? g.a + (g.b - g.a) * k * k * (3 - 2 * k) : g.b; if (k >= 1) this._go = null; }      // 一帧最多算 0.1 秒，卡一下也不会跳过去
    if (this.amount <= 0 && !g && (this._idle = (this._idle || 0) + 1) === 30) this._warm(scene, camera);
    if (this.auto && options.time === undefined && !options.target && !R0.getRenderTarget()) { const top = Math.max(1, 1.5 / R0.getPixelRatio()); if (ROBOT) this._sharp = top; else this._pace(now, top); } else { this._sharp = 1; this._soft = false; }
    this._busy = true; try { this._frame(scene, camera, options); } finally { this._busy = false; }
  }

  /* 一开始是原来的画面时，先悄悄画一张很小的，把着色器都编译好，第一次变成代码时才不会卡一下 */
  _warm(scene, camera) {
    const t = new this.THREE.WebGLRenderTarget(32, 32), a = this.amount; this.amount = 1; this._sharp = 1; this._busy = true;
    try { this._frame(scene, camera, { target: t }); } finally { this._busy = false; this.amount = a; t.dispose(); this.refit(); }
  }

  /* 太卡就把内部画布缩小一点，不低于屏幕像素的 1 倍，再不行就不算体积感。降到底也没变快，说明不是显卡的问题，恢复原样不再管 */
  _pace(now, top) {
    const p = this._p || (this._p = { t: now, sum: 0, n: 0, skip: 1.5, hold: 0, wait: 10, was: 0, top: 0 }), dt = (now - p.t) / 1000; p.t = now; if (p.top !== top) { p.top = top; this._sharp = top; }
    if (dt > .5 || this.amount <= 0) { p.sum = p.n = 0; return; } if (p.skip > 0) { p.skip -= dt; return; }
    p.sum += dt; if (++p.n < 40 && p.sum < 2) return; const ms = p.sum / p.n * 1000, low = Math.min(top, 1 / this.renderer.getPixelRatio()), q = this._sharp; p.hold -= p.sum; p.sum = p.n = 0;
    if (ms > 24 && q > low + .01) { p.was = p.was || ms; this._sharp = Math.max(low, q * Math.max(.7, Math.sqrt(17 / ms))); p.hold = p.wait; p.wait *= 2; p.skip = .3; }
    else if (ms > 24 && !this._soft && this.depth > 0) { p.was = p.was || ms; this._soft = true; p.skip = .3; }
    else if (ms > 24 && p.was && ms > p.was * .9) { this._sharp = top; this._soft = false; p.skip = Infinity; }
    else if (ms < 18) { p.was = 0; if (q < top - .01 && p.hold <= 0) { this._sharp = Math.min(top, q * 1.18); p.skip = .3; } }
  }

  _frame(scene, camera, { time = performance.now() / 1000, target = this.renderer.getRenderTarget(), linear }) {
    const { renderer: R, THREE: T, u, rt, m } = this, flat = 'outputColorSpace' in R ? R.outputColorSpace !== T.SRGBColorSpace : R.outputEncoding !== T.sRGBEncoding, lin = target && (linear === undefined ? !flat : linear) ? 1 : 0;
    if (this.amount <= 0) { R.setRenderTarget(target); return R.render(scene, camera); }
    if (scene !== this._scene) { this._scene = scene; this.refit(); }
    this._glyphs(); this._resize(target);
    const keep = { rt: R.getRenderTarget(), clear: R.autoClear, tone: R.toneMapping, shadow: R.shadowMap.autoUpdate, xr: R.xr.enabled, bg: scene.background, over: scene.overrideMaterial, a: R.getClearAlpha(), c: R.getClearColor(new T.Color()) };
    const undo = [], back = () => { while (undo.length) undo.pop()(); }, set = (o, k, v) => { const old = o[k], own = Object.prototype.hasOwnProperty.call(o, k); o[k] = v; undo.push(() => { if (own) o[k] = old; else delete o[k]; }); }, hide = o => set(o.layers, 'mask', 0);
    const s = rt.lit.height / 900, blur = (from, to, x, y, k = 0) => { const q = m.blur.uniforms; q.t.value = from.texture; q.d.value.set(x * s / from.width, y * s / from.height); q.k.value = k; this._pass(m.blur, to); };
    const { code, tint, keep: same, drop, fade } = this._sort(scene, camera), rest = [...tint, ...same, ...drop], bare = this.sky === false, colors = typeof this.colors === 'string' ? COLORS[this.colors] || COLORS.green : this.colors;
    const hue = Math.min(Math.max(this.keepColor, 0), 1), stops = m.last.uniforms.stops.value; colors.forEach((c, i) => { const h = parseInt(String(c).replace('#', ''), 16); stops[i].set(h >> 16 & 255, h >> 8 & 255, h & 255).divideScalar(255); });
    try {
      R.xr.enabled = false; R.toneMapping = T.NoToneMapping; R.autoClear = true;
      if (!('outputColorSpace' in R) && R.outputEncoding === T.sRGBEncoding) {                          // r152 以前背景色不做色彩转换，这里补上
        if (scene.background && scene.background.isColor) scene.background = scene.background.clone().convertSRGBToLinear();
        else if (!scene.background) R.setClearColor(keep.c.clone().convertSRGBToLinear(), keep.a);
      }
      /* 第一遍：真实光照。只画要变成代码的东西；别的不画，但影子照投 */
      for (const o of rest) if (o.isMesh && o.castShadow && R.shadowMap.enabled) { set(o, 'material', this._ghost(o)); set(o, 'onBeforeRender', () => {}); } else hide(o);
      for (const { o } of code) for (const x of [].concat(o.material)) if (x && x.depthWrite === false) set(x, 'depthWrite', true);
      R.setRenderTarget(rt.lit); R.render(scene, camera); back();
      R.shadowMap.autoUpdate = false; this._uniforms(camera, time, bare, flat);
      this._pass(m.low, rt.low); blur(rt.low, rt.tmp, 1.1, 0); blur(rt.tmp, rt.low, 0, 1.1); u.mcLow.value = rt.low.texture;
      this._pass(m.stat, rt.stat);
      m.expo.uniforms.old.value = rt.e0.texture; m.expo.uniforms.stat.value = rt.stat.texture; m.expo.uniforms.k.value.set(1 - Math.exp(-Math.min(Math.abs(time - this._last), .1) * 3), this._fresh ? 1 : 0, this._halt ? 1 : 0); this._last = time;
      this._pass(m.expo, rt.e1); [rt.e0, rt.e1] = [rt.e1, rt.e0]; u.mcExpo.value = rt.e0.texture;
      if (u.mcDeep.value > 0) { this._pass(m.ao, rt.ao0); m.soft.uniforms.t.value = rt.ao0.texture; this._pass(m.soft, rt.ao1); u.mcAO.value = rt.ao1.texture; }
      this._fresh = false;

      /* 第二遍：换上代码材质 */
      rest.forEach(hide); for (const c of code) { set(c.o, 'material', this._dress(c)); set(c.o, 'onBeforeRender', () => {}); }
      scene.background = null; scene.overrideMaterial = null;
      m.sky.uniforms.mcWorld.value.multiplyMatrices(this._up, camera.matrixWorld); m.sky.uniforms.mcHue.value = hue; this._pass(m.sky, rt.code, bare ? 0 : 1, bare);
      R.autoClear = false; R.render(scene, camera); back();

      /* 后处理 */
      const g = [rt.g0, rt.g1, rt.g2, rt.g3, rt.g4], D = m.down.uniforms, P = m.up.uniforms;
      g.forEach((r, i) => { const from = i ? g[i - 1] : rt.code; D.t.value = from.texture; D.d.value.set(1 / from.width, 1 / from.height); D.k.value = i ? 0 : .42; this._pass(m.down, r); });
      for (let i = 4; i > 0; i--) { P.t.value = g[i].texture; P.d.value.set(1 / g[i].width, 1 / g[i].height); this._pass(m.up, g[i - 1]); }
      const q = m.last.uniforms; q.tCode.value = rt.code.texture; q.tB1.value = rt.g0.texture; q.mix3.value.set(Math.min(this.amount, 1), this.glow * this._ink, lin, 0);
      R.toneMapping = keep.tone; this._pass(m.last, target);

      /* 叠加层：借用第二遍的画布和深度，用原来的材质画，再叠到画面上。原色和换色的分两次画，另一类那次只遮挡、不出颜色，前后关系才对 */
      const lay = (list, veil, tinted, dim, cover) => {
        const on = new Set([...list, ...veil]), k = m.lay.uniforms, a = Math.min(this.amount, 1); for (const o of [...rest, ...code.map(c => c.o)]) if (!on.has(o)) hide(o);
        for (const o of veil) this._blend(o, set, 'veil'); for (const o of list) this._blend(o, set, tinted && !o.isMesh && !o.isSprite ? 'light' : ''); if (scene.fog && tinted) set(scene.fog, 'color', new T.Color(0));       // 换了色的隐进黑暗，不是隐进原来的背景色
        R.toneMapping = T.NoToneMapping; scene.overrideMaterial = keep.over; R.setRenderTarget(rt.code); R.setClearColor(0x000000, 0); R.clear(true, false, false); R.render(scene, camera); back();
        k.tCode.value = rt.code.texture; k.mix3.value.set(tinted * a, 1 + (dim - 1) * a, lin, cover * (list === fade ? 1 - a : 1)); R.toneMapping = keep.tone; this._pass(m.lay, target);
      };
      const dim = Math.max(this.lines, 0); if (fade.length && this.amount < 1) lay(fade, [], 0, 0, 1);                                         // 标了不画的，变化过程中慢慢淡出
      if (same.length || tint.length) { if (hue >= 1 && dim === 1) lay([...same, ...tint], [], 0, 1, 1); else { if (same.length) lay(same, tint.filter(o => o.isMesh || o.isSprite), 0, 1, 1); if (tint.length) lay(tint, same, 1 - hue, dim, same.length ? 0 : 1); } }
    } finally {
      back(); scene.background = keep.bg; scene.overrideMaterial = keep.over; R.toneMapping = keep.tone; R.shadowMap.autoUpdate = keep.shadow; R.setClearColor(keep.c, keep.a); R.autoClear = keep.clear; R.setRenderTarget(keep.rt); R.xr.enabled = keep.xr;
    }
  }

  _pass(material, target, clear, skip) { const R = this.renderer, a = R.autoClear; R.autoClear = false; this.quad.material = material; R.setRenderTarget(target); if (clear !== undefined) { R.setClearColor(0x000000, clear); R.clear(); } if (!skip) R.render(this.flat, this.flatCam); R.autoClear = a; }

  _resize(target) {
    const { rt, _size: s } = this; if (target) s.set(target.width, target.height); else { this.renderer.getDrawingBufferSize(s); s.multiplyScalar(this._sharp).round(); }
    if (rt.lit.width === s.x && rt.lit.height === s.y) return;
    rt.lit.setSize(s.x, s.y); rt.code.setSize(s.x, s.y); const f = (r, k) => r.setSize(Math.max(s.x / k | 0, 1), Math.max(s.y / k | 0, 1)); f(rt.low, 4); f(rt.tmp, 4); f(rt.ao0, 2); f(rt.ao1, 2); for (let i = 0; i < 5; i++) f(rt['g' + i], 2 << i);
  }

  _uniforms(camera, time, bare, flat) {
    const { u, rt, THREE: T, renderer: R } = this, w = rt.lit.width, h = rt.lit.height, e = camera.projectionMatrix.elements, ortho = camera.isOrthographicCamera, dpr = R.getPixelRatio() * this._sharp, cap = R.capabilities;
    if (this._fresh) {                                                                                  // 竖直方向以相机的 up 为准；地面上的雨朝镜头流
      this._up.makeRotationFromQuaternion(new T.Quaternion().setFromUnitVectors(camera.up.clone().normalize(), new T.Vector3(0, 1, 0))); this._p11 = e[5];
      const f = this._facing(camera, ortho || this.even > 0); u.mcFlow.value.set(...f, ...f);
    }
    /* 字号统一时（even > 0 或正交相机）：镜头停下来以后，按现在的远近重新铺一遍字，保证推近拉远后字还是 size 那么大 */
    const eye = [...camera.matrixWorld.elements, e[0], e[5], e[12], e[13], h]; this._calm = eye.every((x, i) => Math.abs(x - this._eye[i]) < 1e-5 * (1 + Math.abs(x))) ? this._calm + 1 : 0; this._eye = eye; this._turn = Math.min(this._turn + Math.min(Math.abs(time - this._last), .1) / .6, 1);
    this._halt = !this._fresh && this._turn >= 1 && (this._calm === 8 || this._calm === 90) && (ortho || this.even > 0);
    if (this._halt) { this._was = this._p11; if (Math.abs(Math.log(e[5] / this._p11)) > .12) this._p11 = e[5]; const f = u.mcFlow.value; f.set(...this._facing(camera, true), f.x, f.y); this._turn = 0; }
    u.mcWas.value.set(2 / ((this._was || this._p11) * h), this._turn * this._turn * (3 - 2 * this._turn));
    u.mcLit.value = rt.lit.texture; u.mcDepth.value = rt.lit.depthTexture; u.mcTime.value = time * this.speed % 4096; u.mcBig.value = this.big; u.mcDeep.value = this.light > 0 && !this._soft ? Math.max(this.depth, 0) : 0;
    u.mcView.value.set(w, h, 1 / w, 1 / h); u.mcProj.value.set(e[0], e[5], ortho ? e[12] : e[8], ortho ? e[13] : e[9]);
    u.mcCam.value.set(camera.near, camera.far, ortho ? 1 : 0, cap.logarithmicDepthBuffer ? 2 : cap.reversedDepthBuffer ? 1 : 0);
    u.mcAmt.value.set(this.light, this.rain, this.outline, bare ? 0 : this.sky); u.mcMore.value.set(this.even, bare ? 1 : 0, this.amount >= 1 ? 1 : 0, flat ? 1 : .4545); u.mcSize.value.set(this.size * dpr, 2 / (this._p11 * h), dpr);
  }

  /* 水平面上的雨往哪边流：朝着镜头，顺着房间的四面墙。字号统一时，等距视角（45°）改成顺着对角线，字才是正的 */
  _facing(camera, slant) {
    const d = camera.getWorldDirection(new this.THREE.Vector3()).transformDirection(this._up), a = Math.atan2(-d.x, -d.z), q = Math.PI / 4, k = Math.round(a / q), n = k & 1 && !(slant && Math.abs(a - k * q) < .2) ? 2 * Math.round(a / q / 2) : k; return [Math.sin(n * q), Math.cos(n * q)];
  }

  /* 给场景里每个看得见的东西定画法：code 变成代码，tint 只换颜色，keep 保持原样，drop 不画。标记写在组上时，里面的都跟着 */
  _sort(scene, camera) {
    const list = { code: [], tint: [], keep: [], drop: [], fade: [] }, N = this.THREE.NormalBlending, glass = s => !s || !s.visible || s.transmission > 0;
    const thin = s => glass(s) || s.transparent && (s.opacity < .5 || s.blending !== N || s.depthWrite === false && !s.isMeshStandardMaterial);        // 玻璃、光晕、薄膜：不是实心的面，铺字会糊成一片
    const walk = (o, flag, size, wrap) => {
      if (!o.visible) return; const d = o.userData; if (o.isLOD && o.autoUpdate) o.update(camera);
      if (d.matrixCode !== undefined) flag = d.matrixCode; if (d.matrixSize) size = d.matrixSize; if (d.matrixWrap !== undefined) wrap = d.matrixWrap;
      if (o.isMesh || o.isLine || o.isPoints || o.isSprite) {
        const f = flag === undefined && this.rule ? this.rule(o) : flag, mats = [].concat(o.material), soft = !o.isMesh || flag !== true && mats.every(thin);
        const to = f === 'hide' ? 'drop' : f === false ? 'keep' : f === 'tint' ? 'tint' : !soft ? 'code' : mats.every(glass) || this.lines <= 0 ? 'drop' : f === 'color' ? 'keep' : 'tint';
        if (to === 'drop' && !mats.every(glass)) list.fade.push(o); list[to].push(to === 'code' ? { o, hue: f === 'color' ? 1 : this.keepColor, size, wrap, thin: flag === true ? glass : thin } : o);
      }
      for (const c of o.children) walk(c, flag, size, wrap);
    };
    walk(scene, undefined, 1, undefined); return list;
  }
  _none() { return this._hidden || (this._hidden = new this.THREE.MeshBasicMaterial({ visible: false })); }
  /* 什么都不画、只投影子的材质 */
  _ghost(o) {
    const k = o.morphTargetInfluences ? '_ghost2' : '_ghost1'; if (this[k]) return this[k];
    const g = this[k] = new this.THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }); if ('skinning' in g) g.skinning = true; if ('morphTargets' in g) g.morphTargets = !!o.morphTargetInfluences; return g;
  }

  /* 临时换混合方式，材质可能和别的物体共用，所以画完一个马上还原。veil：只遮挡、不出颜色；light：只加光、不遮挡（换了色的线和点）；叠加发光的材质从不遮挡 */
  _blend(o, set, mode) {
    const T = this.THREE, glow = s => s && s.blending === T.AdditiveBlending; if (o.isSprite) set(o.material, 'depthWrite', false); if (!mode && ![].concat(o.material).some(glow)) return;      // 图片四周的透明边不该挡住后面的线
    const before = o.onBeforeRender, after = o.onAfterRender, keys = ['blending', 'blendSrc', 'blendDst', 'blendSrcAlpha', 'blendDstAlpha', 'blendEquation', 'blendEquationAlpha']; let old = null;
    set(o, 'onBeforeRender', function (...a) {
      before.apply(this, a); const s = a[4], add = glow(s), under = add ? T.OneFactor : T.OneMinusSrcAlphaFactor; if (!mode && !add) return; old = keys.map(k => s[k]); const bare = add || mode === 'light';
      [T.CustomBlending, mode === 'veil' ? T.ZeroFactor : s.premultipliedAlpha ? T.OneFactor : T.SrcAlphaFactor, under, bare ? T.ZeroFactor : T.OneFactor, bare ? T.OneFactor : T.OneMinusSrcAlphaFactor, T.AddEquation, T.AddEquation].forEach((v, i) => { s[keys[i]] = v; });
    });
    set(o, 'onAfterRender', function (...a) { if (old) keys.forEach((k, i) => { a[4][k] = old[i]; }); old = null; after.apply(this, a); });
  }

  _dress({ o, hue, size, wrap, thin }) {
    const src = o.material; return Array.isArray(src) ? src.map(s => thin(s) ? this._none() : this._material(o, s, hue, size, wrap)) : this._material(o, src, hue, size, wrap);
  }
  _material(mesh, src, hue, size, wrap) {
    let per = this._mats.get(mesh); if (!per) this._mats.set(mesh, per = new Map());
    let it = per.get(src); if (it && it.version !== src.version) { it.mat.dispose(); it = null; }
    if (!it) { it = { version: src.version, u: { mcRest: { value: null }, mcAxis: { value: null }, mcHue: { value: 0 }, mcFine: { value: 1 } } }; it.mat = this._wrap(src, { ...this.u, ...it.u }, !!mesh.geometry.attributes.mcHome); per.set(src, it); this._made.push(new WeakRef(it.mat)); }
    for (const k of ['side', 'displacementScale', 'displacementBias', 'depthTest']) if (src[k] !== undefined) it.mat[k] = src[k];
    const home = this._home(mesh, wrap); it.u.mcRest.value = home.m; it.u.mcAxis.value = home.axis; it.u.mcHue.value = Math.min(Math.max(hue, 0), 1); it.u.mcFine.value = size;
    return it.mat;
  }

  /* 复制原材质，顶点部分原样保留，只换片元部分 */
  _wrap(src, extra, baked) {
    const T = this.THREE, main = /void\s+main\s*\(\s*(void)?\s*\)/, base = src.isRawShaderMaterial ? new T.MeshBasicMaterial({ side: src.side }) : src, own = base.uniforms;
    if (own) base.uniforms = {}; const m = base.clone(); if (own) { base.uniforms = own; m.uniforms = { ...own, ...extra }; }      // 自定义材质的参数共用同一份，动画时间才跟得上
    const cut = base.alphaTest > 0 || base.alphaMap || base.transparent || own && /\bdiscard\b/.test(base.fragmentShader);
    m.transparent = false; m.opacity = 1; m.fog = false; m.toneMapped = false; m.blending = T.NoBlending; m.depthWrite = true; m.vertexColors = cut ? base.vertexColors : false;
    if (!own && !cut) m.map = m.map === undefined ? undefined : null;
    if (!own) for (const k of ['normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'lightMap', 'specularMap', 'envMap', 'clearcoatNormalMap']) if (m[k]) m[k] = null;
    if (baked) m.defines = { ...m.defines, MC_HOME: '' };
    const hook = base.onBeforeCompile, key = base.customProgramCacheKey(), clip = !own && !cut;                              // 剖切面照样有效
    m.onBeforeCompile = (shader, r) => {
      hook.call(base, shader, r); Object.assign(shader.uniforms, extra);
      shader.vertexShader = shader.vertexShader.replace(main, 'void mcMain()') + VERT;
      const out = /\bout\s+(?:highp\s+|mediump\s+|lowp\s+)?vec4\s+(\w+)\s*;/.exec(shader.fragmentShader), name = out ? out[1] : 'gl_FragColor';
      shader.fragmentShader = (cut ? shader.fragmentShader.replace(main, 'void mcMain()') : out ? out[0] : '') + (clip ? '\n#include <clipping_planes_pars_fragment>\n' : '') + COMMON + FRAG + `\nvoid main() {${clip ? '\n#include <clipping_planes_fragment>\n' : ''} ${cut ? `mcMain(); if (${name}.a < .5) discard;` : ''} ${name} = mcShade(); }`;
    };
    m.customProgramCacheKey = () => 'matrix-code|' + (cut ? 1 : 0) + (baked ? 1 : 0) + '|' + key;
    return m;
  }

  /* 物体第一次出现时的位置。带骨骼的模型，求出它从建模姿态到场景里的整体旋转和缩放。
     物体长高、放大时，字的大小不变，只是露出更多的字；25% 以内的伸缩当作弹性变形，字跟着表面走 */
  _home(mesh, wrap) {
    const T = this.THREE, far = (a, b) => a > b * 1.25 || a < b * .8; let h = this._rest.get(mesh);
    if (!mesh.isSkinnedMesh) {
      const e = mesh.matrixWorld.elements, s = [0, 4, 8].map(i => Math.hypot(e[i], e[i + 1], e[i + 2])); if (h && !h.live && !s.some((x, i) => far(x, h.s[i]))) return h;
      if (!h) { h = { r: [0, 4, 8].flatMap((i, k) => [e[i] / (s[k] || 1), e[i + 1] / (s[k] || 1), e[i + 2] / (s[k] || 1)]), t: [e[12], e[13], e[14]], s: null, live: 0, m: new T.Matrix4() }; if (s.every(x => x > 1e-9)) this._rest.set(mesh, h); }
      else if (s.every((x, i) => Math.abs(x - h.s[i]) <= h.s[i] * 1e-3)) { h.live--; return h; } else h.live = 12;                     // 停下来 12 帧后定住
      const r = h.r, t = h.t; h.s = s; h.m.set(r[0] * s[0], r[3] * s[1], r[6] * s[2], t[0], r[1] * s[0], r[4] * s[1], r[7] * s[2], t[1], r[2] * s[0], r[5] * s[1], r[8] * s[2], t[2], 0, 0, 0, 1).premultiply(this._up);
      h.axis = this._round(mesh, h.m, Math.max(...s), wrap); return h;
    }
    const scale = (mesh.skeleton.bones[0] || mesh).matrixWorld.getMaxScaleOnAxis(); if (h && !far(scale, h.scale)) return h;
    h = { scale, m: new T.Matrix4() }; this._rest.set(mesh, h);
    const pos = mesh.geometry.attributes.position, move = mesh.applyBoneTransform || mesh.boneTransform, P = [], Q = [], step = Math.max(1, Math.floor(pos.count / 200)), cp = new T.Vector3(), cq = new T.Vector3();
    for (let i = 0; i < pos.count; i += step) { const p = new T.Vector3().fromBufferAttribute(pos, i), q = p.clone(); move.call(mesh, i, q); q.applyMatrix4(mesh.matrixWorld); P.push(p); Q.push(q); cp.add(p); cq.add(q); }
    cp.divideScalar(P.length); cq.divideScalar(P.length); let a = 1e-12, b = 1e-12; const H = new Array(9).fill(0);
    P.forEach((p, i) => { p.sub(cp); const q = Q[i].sub(cq); a += p.lengthSq(); b += q.lengthSq(); [q.x, q.y, q.z].forEach((x, r) => [p.x, p.y, p.z].forEach((y, c) => { H[r * 3 + c] += x * y; })); });
    const M = new T.Matrix3().set(...H.map((v, i) => v / a + (i % 4 ? 0 : 1e-6))), N = new T.Matrix3();
    for (let i = 0; i < 24; i++) { N.copy(M).invert().transpose(); for (let j = 0; j < 9; j++) M.elements[j] = (M.elements[j] + N.elements[j]) / 2; }          // 极分解，只留旋转
    const k = Math.sqrt(b / a), e = M.elements, t = cp.clone().applyMatrix3(M).multiplyScalar(k);
    h.m.set(e[0] * k, e[3] * k, e[6] * k, cq.x - t.x, e[1] * k, e[4] * k, e[7] * k, cq.y - t.y, e[2] * k, e[5] * k, e[8] * k, cq.z - t.z, 0, 0, 0, 1);
    h.m.premultiply(this._up); h.axis = this._round(mesh, h.m, scale, wrap); return h;
  }

  /* 这个东西是不是圆的：表面朝向是否都背离中轴，并且四面八方都有。是的话返回中轴位置和平均半径 */
  _round(mesh, M, scale, want) {
    const T = this.THREE, pos = mesh.geometry.attributes.position, nor = mesh.geometry.attributes.normal, no = new T.Vector4(0, 0, 0, scale); if (want === false || !nor || !pos || mesh.geometry.attributes.mcHome) return no;
    const step = Math.max(1, Math.floor(pos.count / 400)), box = new T.Box3(), list = [], R = new T.Matrix3().getNormalMatrix(M), bins = new Set(); let dots = 0, rad = 0, n = 0;
    for (let i = 0; i < pos.count; i += step) { const p = new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(M); box.expandByPoint(p); list.push([p, new T.Vector3().fromBufferAttribute(nor, i).applyMatrix3(R).normalize()]); }
    const c = box.getCenter(new T.Vector3()), z = box.getSize(new T.Vector3());
    for (const [p, q] of list) { const x = p.x - c.x, y = p.z - c.z, r = Math.hypot(x, y), k = Math.hypot(q.x, q.z); if (Math.abs(q.y) > .8 || r < 1e-6) continue; dots += (x * q.x + y * q.z) / (r * k + 1e-9); rad += r; n++; bins.add(Math.round(Math.atan2(q.x, q.z) / Math.PI * 8) & 15); }
    if (!n || want !== true && (Math.min(z.x, z.z) < Math.max(z.x, z.z) * .6 || dots / n < .86 || bins.size < 11)) return no;
    return new T.Vector4(c.x, c.z, rad / n, scale);
  }

  /* 把字画到一张 8×8 的贴图上 */
  _glyphs() {
    const key = this.chars + this.mirror; if (key === this._key) return; this._key = key;
    const T = this.THREE, c = document.createElement('canvas'), x = c.getContext('2d'), list = [...this.chars].filter(s => s.trim()); c.width = c.height = 1024; if (!list.length) list.push('0');
    x.fillStyle = '#000'; x.fillRect(0, 0, 1024, 1024); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '500 106px "Yu Gothic","MS Gothic","Hiragino Kaku Gothic ProN","Noto Sans CJK JP","Noto Sans JP","Microsoft YaHei",sans-serif';
    for (let i = 0; i < 64; i++) { x.save(); x.translate(i % 8 * 128 + 64, (i >> 3) * 128 + 68); x.scale(this.mirror ? -1 : 1, 1); x.fillText(list[i % list.length], 0, 0, 116); x.restore(); }
    const d = x.getImageData(0, 0, 1024, 1024).data; let ink = 0; for (let i = 0; i < d.length; i += 52) ink += d[i]; ink /= 255 * d.length / 52; this._ink = Math.min(Math.max(.093 / Math.max(ink, .01), .4), 1.1);     // 笔画越密的字，辉光收得越多，免得糊成一片
    const t = new T.CanvasTexture(c); t.flipY = false; t.generateMipmaps = true; t.minFilter = T.LinearMipmapLinearFilter; t.anisotropy = 8; if ('colorSpace' in t && T.NoColorSpace !== undefined) t.colorSpace = T.NoColorSpace;
    this.u.mcGlyph.value?.dispose(); this.u.mcGlyph.value = t;
  }
}

/* ------------------------------------------------------------------ 接到 nnviz / mvworld 的舞台上 */
/** S 是 NV.stage 或 MV.stage 返回的舞台。返回 MatrixCode 实例，已经接管好。mode 随时可以改（code.mode = 'color'）：
 *    'env'    环境变成代码，表达数值的部件（方块墙、石柱、连线、箭头、粒子、小球）保持原样。默认
 *    'color'  全部变成代码，表达数值的部件保留自己的颜色
 *    'all'    全部变成绿色代码。颜色的含义会丢，只用在片头和转场
 *  环境 = mvworld 用配色表搭的石头，加上网格地面；星空由背景雨代替。自己搭的物体按数值部件处理，要变成代码就写 userData.matrixCode = true */
MatrixCode.stage = (S, options = {}) => {
  const root = globalThis, code = new MatrixCode(root.THREE, S.renderer, { mode: 'env', size: (root.devicePixelRatio || 1) < 1.5 ? 6.5 : 5.5, even: 1, sky: .4, glow: .8, ...options });
  let key = '', stone = new Set();
  code.rule = code.rule || (o => {
    const MV = root.MV, k = MV && MV.palette ? JSON.stringify(MV.palette) : ''; if (k !== key) { key = k; stone = new Set(k ? Object.keys(MV.palette).map(x => MV.mat(x)) : []); }
    if (o === S.stars) return 'hide'; if (stone.has(o.material) || o === S.grid || o.type === 'GridHelper') return true;      // 背景雨代替星空
    const dot = o.isInstancedMesh && o.geometry.type === 'SphereGeometry';                             // 飞行粒子太小，铺不了字
    return code.mode === 'all' ? (dot ? 'tint' : true) : code.mode === 'color' ? (dot ? false : 'color') : false;
  });
  return code.install(S.scene);
};
MatrixCode.version = '1.2.0'; MatrixCode.defaults = DEFAULTS; MatrixCode.palettes = COLORS;
globalThis.MatrixCode = MatrixCode;
})();
