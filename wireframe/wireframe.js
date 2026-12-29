/* wireframe.js 1.0 —— 给任意 three.js 场景换成网格线画法。它是一层渲染风格，不是组件库：场景照常搭，最后加一行
 *
 *   const wire = new Wireframe(THREE, renderer, { mode: 'mix' }).install();    // 接管 renderer.render，原来的动画循环不用改
 *   const wire = Wireframe.stage(S);                                          // S 是 NV.stage 或 MV.stage 返回的舞台
 *
 * 五种画法，随时改 wire.mode，下一帧生效：
 *   替换（只剩网格，原来的着色不再算）
 *     'lines'   只光栅化边        三角形换成线段来画
 *     'frag'    换片元着色器      三角形照常铺满，离边远的片元丢掉
 *   叠加（保留原样，再加线）
 *     'twice'   再画一遍          画完模型，再画一层线段
 *     'mix'     混入线条          只画一遍，在原来的着色器里靠近边就混入线色
 *     'post'    全屏后处理        场景画完，用深度还原位置，在画面上补空间格线
 *
 * wire.to(1) 从原来的画面扫到网格，wire.to(0) 扫回来。wire.render(scene, camera, { target }) 可以自己控制每一帧。
 * 场景、模型、材质、灯光都不会被改动：每一帧临时换上去，画完立刻还原，uninstall() 以后不留痕迹。
 * 普通 <script> 和 import 都能用（import 之后从 globalThis 取 Wireframe）。适用 WebGLRenderer，需要 WebGL2。
 *
 * 单个物体的标记写在 userData 里；写在组上时，里面的物体都跟着：
 *   wire = false                保持原样            wire = 'lines' / 'frag' / 'twice' / 'mix'   这个物体单独用一种画法
 *   wire = true                 一定加线（光晕、薄膜默认不加）        wire = 'hide'               在网格画法里不画
 *   wireColor、wireWidth、wireEdges、wireOpacity                     这个物体的线单独设
 */
(() => {
'use strict';

const MODES = {
  lines: { name: '只光栅化边', group: '替换', how: '三角形换成线段来画' },
  frag: { name: '换片元着色器', group: '替换', how: '离边远的片元丢掉' },
  twice: { name: '再画一遍', group: '叠加', how: '画完模型，再画一层线段' },
  mix: { name: '混入线条', group: '叠加', how: '只画一遍，靠近边就混入线色' },
  post: { name: '全屏后处理', group: '叠加', how: '场景画完，在画面上补空间格线' },
};
const DEFAULTS = {
  mode: 'mix',        // 用哪种画法
  amount: 1,          // 0 = 原来的画面，1 = 网格画法，中间值是扫到一半。0 的时候直接走原来的渲染，不多花时间
  color: 'own',       // 'own' = 跟着物体自己的颜色，也可以给任意颜色。替换时用原色，在背景上看不清的会提亮或压暗；叠加时浅色物体配深线，深色物体配浅线
  width: 1,           // 线宽，屏幕像素。lines 和 twice 用的是显卡的线段，永远是 1 像素
  opacity: 1,         // 线有多实
  edges: 'all',       // 'all' 三角形的每条边；'quad' 去掉四边形里的斜线；'sharp' 只留棱，圆滑的物体上会一条都没有
  angle: 25,          // edges 是 'sharp' 时，两个面折起来超过多少度算棱
  clay: null,         // 白模：给一个颜色（比如 '#f2ede1'），叠加画法里的表面都换成这个颜色的哑光材质。光晕、玻璃、标了保持原样的物体不变
  cell: 0,            // post 的格子边长，世界单位。0 = 第一帧按画面自动取一个整数值
  fade: 1,            // mix 和 post 里，格子小到只剩几个像素时淡掉，远处不会糊成一片黑。0 = 不淡
  sweep: 'near',      // 渐变从哪扫起：'near' 从近到远，'up' 从下到上，[x, y, z] 从这个点往外扩散
  rule: null,         // 函数 (物体) => 上面 wire 的任意一个值，按规则给整类物体定画法；userData 里写了的优先
};
const STILL = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;      // 系统设置了减少动画
const MAIN = /void\s+main\s*\(\s*(void)?\s*\)/, SOFT = .03;

/* ------------------------------------------------------------------ 着色器 */
const LIB = `
uniform vec4 wfPen, wfLine, wfTone, wfScan, wfP, wfQ, wfView, wfClay; uniform vec3 wfFrom; uniform vec2 wfLift; uniform mat4 wfCam;
vec2 wfHere() { return (gl_FragCoord.xy - wfView.xy) / wfView.zw * 2. - 1.; }
float wfZ() { return wfQ.x > .5 ? (wfQ.z - (wfQ.w > .5 ? gl_FragCoord.z : gl_FragCoord.z * 2. - 1.)) / wfQ.y : 1. / gl_FragCoord.w; }      // 离镜头多远
vec3 wfAt(vec2 n, float z) { return (wfCam * vec4(wfQ.x > .5 ? (n - wfP.zw) / wfP.xy : (n + wfP.zw) * z / wfP.xy, -z, 1.)).xyz; }      // 屏幕位置加距离，还原成世界坐标
float wfAhead(vec2 n, float z) {                                    // 大于 0：扫描线已经过去了
  float s = z; if (wfScan.w > .5) { vec3 p = wfAt(n, z); s = wfScan.w < 1.5 ? p.y : distance(p, wfFrom); }
  float t = (s - wfScan.y) / max(wfScan.z - wfScan.y, 1e-4), k = wfTone.w; if (t > 1.) t = k + (1. - k) * (1. - 1. / t); else t *= k;      // 主要物体以外的大地面，压缩在最后一小段里扫完
  return wfScan.x - t;
}
float wfGlow(float a) { return exp(-a * a * 1600.) * .9; }           // 扫描线本身
vec3 wfOwn(vec3 c) { return linearToOutputTexel(vec4(c, 1.)).rgb; }
vec3 wfHot() { return wfPen.a > .5 ? wfOwn(wfPen.rgb) : vec3(1.); }
vec3 wfInk(vec3 c, float light) { return wfPen.a > .5 ? wfOwn(wfPen.rgb) : light > wfTone.z ? c * wfTone.x : mix(c, vec3(1.), wfTone.y); }
float wfLum(vec3 c) { return dot(c, vec3(.3, .59, .11)); }
vec3 wfSelf(vec3 c) { float l = wfLum(c); return (c + max(0., wfLift.x - l)) * min(1., wfLift.y / max(l, 1e-3)); }      // 只剩线的时候，太暗、太亮的物体在背景上看不见，往回拉一点
`;
const EDGE = `
varying vec3 vWf;
float wfEdge(float fade) {                                          // 边上是 1，往里变成 0
  vec3 w = max(fwidth(vWf), 1e-6), p = vWf / w; float s = 1. / max(w.x, max(w.y, w.z));
  return (1. - smoothstep(wfLine.x - .5, wfLine.x + .5, min(p.x, min(p.y, p.z)))) * mix(1., smoothstep(1.5, 5., s), fade);
}
`;
// 每种用法插进片元着色器的几行。OUT 是输出颜色，BASE 是物体本身的颜色（线性），SELF 是它在屏幕上的样子
const DO = {
  blend: `float e = wfEdge(wfLine.z) * wfLine.y * smoothstep(0., ${SOFT}, a); vec3 k = wfInk(OUT.rgb, wfLum(BASE)); OUT = vec4(mix(mix(OUT.rgb, k, e), wfHot(), b), max(OUT.a, max(e, b)));`,
  cut: `float e = wfEdge(0.); if (e < mix(.5, .04, wfLine.w)) discard; OUT = vec4(wfPen.a > .5 ? wfHot() : wfSelf(SELF), wfLine.w > .5 ? e * wfLine.y : OUT.a * wfLine.y);`,
  swap: `float e = wfEdge(0.); if (a > 0. && e < .5 && b < .4) discard; if (a > 0.) OUT.rgb = wfPen.a > .5 ? wfHot() : wfSelf(SELF); OUT.rgb = mix(OUT.rgb, wfHot(), b);`,
  hold: `if (a > 0.) discard; OUT.rgb = mix(OUT.rgb, wfHot(), b);`,
  flat: `if (a <= 0.) discard; OUT = vec4(mix(wfPen.a > .5 ? wfHot() : wfSelf(SELF), wfHot(), b), OUT.a * wfLine.y);`,
  lace: `if (wfEdge(0.) < .3) discard;`,
  over: `if (a <= 0.) discard; vec3 k = wfClay.a > .5 ? wfInk(wfOwn(wfClay.rgb), wfLum(wfClay.rgb)) : wfInk(SELF, wfLum(BASE)); OUT = vec4(mix(k, wfHot(), b), wfLine.y * smoothstep(0., ${SOFT}, a));`,
  matte: '',
};
const POST = `
uniform sampler2D tColor, tDepth, tMask; uniform vec4 wfDep, wfGrid, wfFog; uniform vec2 wfSize;
float wfFar(float d) {                                              // 深度贴图里的值换成离镜头的距离
  if (wfDep.z > 0.) return exp2(d / wfDep.z) - 1.; float k = wfDep.w > .5 ? d : d * 2. - 1.; return wfQ.x > .5 ? (wfDep.y - k) / wfDep.x : wfDep.y / (k + wfDep.x);
}
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), last = ivec2(wfSize) - 1; vec2 n = wfHere(), s = 2. / wfView.zw; gl_FragColor = texelFetch(tColor, i, 0);
  float d = texelFetch(tDepth, i, 0).r, z = wfFar(d); vec3 q = wfAt(n, z);
  // 上下左右各看一个像素，每个方向取更接近的那一边，这样轮廓旁边的格线也是完整的
  float l = wfFar(texelFetch(tDepth, max(i - ivec2(1, 0), ivec2(0)), 0).r), r = wfFar(texelFetch(tDepth, min(i + ivec2(1, 0), last), 0).r), u = wfFar(texelFetch(tDepth, min(i + ivec2(0, 1), last), 0).r), v = wfFar(texelFetch(tDepth, max(i - ivec2(0, 1), ivec2(0)), 0).r);
  vec3 dx = (abs(l - z) < abs(r - z) ? q - wfAt(n - vec2(s.x, 0.), l) : wfAt(n + vec2(s.x, 0.), r) - q) / wfGrid.x, dy = (abs(v - z) < abs(u - z) ? q - wfAt(n - vec2(0., s.y), v) : wfAt(n + vec2(0., s.y), u) - q) / wfGrid.x;
  q /= wfGrid.x; vec3 w = abs(dx) + abs(dy), g = abs(fract(q - .5) - .5) / max(w, 1e-7), side = abs(normalize(cross(dx, dy) + vec3(1e-20)));
  vec3 k = (1. - smoothstep(wfLine.x - .5, wfLine.x + .5, g)) * (1. - smoothstep(.86, .97, side)) * (1. - smoothstep(.22, .55, w) * wfLine.z);      // 和格子平行的面上，那个方向的线会铺满整个面，去掉
  float e = max(k.x, max(k.y, k.z)), a = wfAhead(n, z), b = wfGlow(a), jump = max(w.x, max(w.y, w.z)), fog = wfFog.w < .5 ? 0. : wfFog.w < 1.5 ? smoothstep(wfFog.x, wfFog.y, z) : 1. - exp(-wfFog.z * wfFog.z * z * z);
  bool none = wfDep.w > .5 ? d <= 0. : d >= 1.;                       // 背景
  if (wfGrid.y > .5) for (int j = 0; j < 5; j++) if (wfFar(texelFetch(tMask, clamp(i + ivec2(j == 1 ? 1 : j == 2 ? -1 : 0, j == 3 ? 1 : j == 4 ? -1 : 0), ivec2(0), last), 0).r) <= z * 1.002 + 1e-4) none = true;      // 标了保持原样的物体，还有线、点、精灵图。周围一个像素也让开
  if (none) { e = 0.; b = 0.; } if (jump > 1.5) e = 0.;                                                                                          // 一两个像素宽的东西（线、点）不画
  gl_FragColor.rgb = mix(mix(gl_FragColor.rgb, wfInk(gl_FragColor.rgb, wfLum(gl_FragColor.rgb) > wfGrid.z ? 9. : 0.), e * (1. - fog) * wfLine.y * smoothstep(0., ${SOFT}, a)), wfHot(), b);
}`;

/* ------------------------------------------------------------------ 边：哪些要画 */
/* 返回每个三角形三条边要不要画（show），和去重以后的线段（lines，存的是原来的顶点编号）。
 * 第 k 条边从第 k 个角连到第 k+1 个角。位置相同的顶点算同一个，接缝处的边也只画一次。 */
function topology(g, kind, angle) {
  const P = g.attributes.position, I = g.index, V = P.count, n = (I ? I.count : V) / 3 | 0, id = new Uint32Array(n * 3), show = new Uint8Array(n * 3);
  for (let i = 0; i < n * 3; i++) id[i] = I ? I.getX(i) : i;
  // 1. 合并位置相同的顶点
  const xyz = new Float32Array(V * 3), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < V; i++) { const p = [P.getX(i), P.getY(i), P.getZ(i)]; for (let k = 0; k < 3; k++) { const v = xyz[i * 3 + k] = p[k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; } }
  const fine = 2e5 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-20), bits = c => 1 << Math.ceil(Math.log2(Math.max(4, c * 2)));
  const same = new Uint32Array(V), q = new Int32Array(V * 3), size = bits(V), table = new Int32Array(size).fill(-1);
  for (let i = 0; i < V; i++) {
    const a = q[i * 3] = Math.floor((xyz[i * 3] - lo[0]) * fine + .37), b = q[i * 3 + 1] = Math.floor((xyz[i * 3 + 1] - lo[1]) * fine + .37), c = q[i * 3 + 2] = Math.floor((xyz[i * 3 + 2] - lo[2]) * fine + .37);
    let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & size - 1;
    for (;; h = h + 1 & size - 1) { const j = table[h]; if (j < 0) { table[h] = i; same[i] = i; break; } if (q[j * 3] === a && q[j * 3 + 1] === b && q[j * 3 + 2] === c) { same[i] = j; break; } }
  }
  // 2. 每条边由哪两个三角形共用
  const mate = new Int32Array(n * 3).fill(-1), first = new Uint8Array(n * 3), many = new Uint8Array(n * 3), es = bits(n * 3), et = new Int32Array(es).fill(-1), next = e => e % 3 === 2 ? e - 2 : e + 1;
  for (let e = 0; e < n * 3; e++) {
    const a = same[id[e]], b = same[id[next(e)]]; if (a === b) continue; const l = Math.min(a, b), m = Math.max(a, b);
    for (let h = (Math.imul(l, 73856093) ^ Math.imul(m, 19349663)) & es - 1; ; h = h + 1 & es - 1) {
      const j = et[h]; if (j < 0) { et[h] = e; first[e] = show[e] = 1; break; }
      const c = same[id[j]], d = same[id[next(j)]]; if (Math.min(c, d) === l && Math.max(c, d) === m) { show[e] = 1; if (mate[j] < 0) { mate[j] = e; mate[e] = j; } else many[j] = many[e] = 1; break; }
    }
  }
  // 3. 按要求去掉一些
  if (kind !== 'all') {
    const N = new Float32Array(n * 3), at = (e, k) => xyz[id[e] * 3 + k];
    for (let t = 0; t < n; t++) {
      const i = t * 3, u = [0, 1, 2].map(k => at(i + 1, k) - at(i, k)), v = [0, 1, 2].map(k => at(i + 2, k) - at(i, k)), x = u[1] * v[2] - u[2] * v[1], y = u[2] * v[0] - u[0] * v[2], z = u[0] * v[1] - u[1] * v[0], s = Math.hypot(x, y, z) || 1;
      N[i] = x / s; N[i + 1] = y / s; N[i + 2] = z / s;
    }
    const turn = e => { const a = (e / 3 | 0) * 3, b = (mate[e] / 3 | 0) * 3; return N[a] * N[b] + N[a + 1] * N[b + 1] + N[a + 2] * N[b + 2]; };
    if (kind === 'sharp') { const c = Math.cos(angle * Math.PI / 180); for (let e = 0; e < n * 3; e++) if (show[e] && mate[e] >= 0 && !many[e] && turn(e) > c) show[e] = 0; }
    else {
      const len = (a, b) => Math.hypot(at(a, 0) - at(b, 0), at(a, 1) - at(b, 1), at(a, 2) - at(b, 2));
      // 斜线对着的角接近直角。圆盘、球的两极也满足，但那里的两个三角形拼成风筝形（邻边相等），四边形是对边相等，靠这个分开
      const lean = e => {
        const m = mate[e], b = next(e), c = next(b), y = next(next(m)), L = len(e, b), A = len(b, c), B = len(c, e), C = len(m, y), D = len(next(m), y);      // A、C 从斜线的一端出发，B、D 从另一端
        if (Math.abs(A - C) + Math.abs(B - D) < Math.abs(A - D) + Math.abs(B - C) - .15 * L) return 9; return Math.abs((A * A + B * B - L * L) / (2 * A * B || 1));
      };
      const used = new Uint8Array(n), match = (near, most) => {          // 每个三角形最多和一个邻居拼成四边形，两边都选中对方才算
        const best = new Int32Array(n).fill(-1), cost = new Float32Array(n).fill(9); let c = 0;
        for (let e = 0; e < n * 3; e++) { const m = mate[e], t = e / 3 | 0, u = m / 3 | 0; if (m < 0 || many[e] || used[t] || used[u] || near && Math.abs(t - u) !== 1 || turn(e) < .5) continue; const x = lean(e), y = lean(m); if (x < most && y < most && x + y < cost[t]) { cost[t] = x + y; best[t] = e; } }
        for (let t = 0; t < n; t++) { const e = best[t]; if (e >= 0 && best[mate[e] / 3 | 0] === mate[e]) { used[t] = 1; show[e] = 0; c++; } } return c;
      };
      // 建模软件和 three.js 都把一个四边形拆成相邻的两个三角形，先只在相邻的里面找；顺序被打乱过的模型再全部找一遍。
      // 大部分都拼得上，说明整个模型是四边形的，剩下那些被拉歪的放宽条件再拼一次
      let near = true, c = match(near, .45); if (c < n * .4) { near = false; c += match(near, .45); } if (c > n * .5) match(near, .9);
    }
  }
  // 4. 去重以后的线段，按材质分组
  const Index = V > 65535 ? Uint32Array : Uint16Array, lines = [], groups = [], parts = g.groups.length ? g.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
  for (const p of parts) { const s = lines.length; for (let e = p.start, z = Math.min(n * 3, p.start + p.count); e < z; e++) if (first[e] && show[e]) lines.push(id[e], id[next(e)]); groups.push({ start: s, count: lines.length - s, materialIndex: p.materialIndex }); }
  return { n, id, show, lines: new Index(lines), groups: g.groups.length ? groups : [] };
}

/* ------------------------------------------------------------------ 渲染器 */
class Wireframe {
  constructor(THREE, renderer, options = {}) {
    if (renderer.isWebGPURenderer || !renderer.getContext) throw new Error('Wireframe 只支持 WebGLRenderer');
    const gl = renderer.getContext(); if (!renderer.capabilities.isWebGL2 && !(typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext)) throw new Error('Wireframe 需要 WebGL2');
    const T = this.THREE = THREE, U = v => ({ value: v }), V4 = () => U(new T.Vector4()); this.renderer = renderer; Object.assign(this, DEFAULTS, options);
    this.u = { wfTone: V4(), wfScan: V4(), wfP: V4(), wfQ: V4(), wfView: V4(), wfFrom: U(new T.Vector3()), wfLift: U(new T.Vector2(0, 1)), wfClay: V4(), wfCam: U(new T.Matrix4()) };
    this._new = 'outputColorSpace' in renderer; this._ctx = gl.getContextAttributes() || {};
    this._pens = new Map(); this._geos = new WeakMap(); this._mats = new WeakMap(); this._made = []; this._rt = null; this._cell = 0; this._go = null; this._raw = null; this._busy = false; this._c = new T.Color(); this._v = new T.Vector4(); this._s = new T.Vector2();
  }

  /** 接管 renderer.render：画到屏幕的那次换成网格画法，画到贴图的、后处理用的全屏方片照旧。一帧里叠画好几个场景时，传入要换的那一个 */
  install(only = null) {
    if (this._raw) return this; const R = this.renderer, raw = this._raw = R.render;
    this._hook = R.render = (scene, camera) => !this._raw || this._busy || !scene.isScene || R.getRenderTarget() || R.xr.isPresenting || only && scene !== only ? raw.call(R, scene, camera) : this.render(scene, camera);
    return this;
  }
  uninstall() { if (this._raw && this.renderer.render === this._hook) this.renderer.render = this._raw; this._raw = null; return this; }
  dispose() { this.uninstall(); this._made.forEach(r => r.deref()?.dispose()); this._made = []; this._geos = new WeakMap(); this._mats = new WeakMap(); if (this._rt) { for (const t of [this._rt.a, this._rt.b]) { t?.depthTexture.dispose(); t?.dispose(); } this._rt.quad.geometry.dispose(); this._rt.m.dispose(); this._rt = null; } }

  /** 换了场景以后调用：重新估计 post 的格子大小 */
  refit() { this._cell = 0; return this; }

  /** 渐变：to(1) 用 1.6 秒扫成网格，to(0) 扫回原来的样子，to(1, 1.2, 0) 从头再扫一遍。系统设置减少动画时直接到位 */
  to(amount, seconds = 1.6, from = this.amount) { if (STILL || !(seconds > 0)) { this.amount = amount; this._go = null; } else { this.amount = from; this._go = { a: from, b: amount, v: from, e: 0, d: seconds * 1000 }; } return this; }
  get moving() { return !!this._go; }

  /** 每帧调用，代替 renderer.render(scene, camera)。target 可以传一个 WebGLRenderTarget，方便后面再接别的后处理 */
  render(scene, camera, options = {}) {
    const now = performance.now(), dt = Math.min(now - (this._when || now), 100); let g = this._go; this._when = now;
    if (g && this.amount !== g.v) g = this._go = null;                                                          // 渐变途中有人直接改了 amount，听他的
    if (g) { const k = Math.min((g.e += dt) / g.d, 1); g.v = this.amount = k < 1 ? g.a + (g.b - g.a) * k * k * (3 - 2 * k) : g.b; if (k >= 1) this._go = null; }
    const busy = this._busy; this._busy = true; try { this._frame(scene, camera, options); } finally { this._busy = busy; }
  }

  _draw(scene, camera) { const R = this.renderer; return (this._raw || R.render).call(R, scene, camera); }

  _frame(scene, camera, { target = this.renderer.getRenderTarget() }) {
    const R = this.renderer, T = this.THREE, before = R.getRenderTarget(); if (!MODES[this.mode]) throw new Error(`没有 ${this.mode} 这种画法，可选：${Object.keys(MODES).join('、')}`);
    if (!(this.amount > 0)) { R.setRenderTarget(target); this._draw(scene, camera); R.setRenderTarget(before); return; }
    if (scene !== this._scene) { this._scene = scene; this.refit(); }
    if (camera.parent) scene.updateMatrixWorld(); else camera.updateMatrixWorld();
    const { items, rest, plain, gone } = this._sort(scene, camera), post = this.mode === 'post', scan = this.amount < 1, over = scene.overrideMaterial, clay = this.clay ? '#' : '';
    const undo = [], set = (o, k, v) => { const old = o[k], own = Object.prototype.hasOwnProperty.call(o, k); o[k] = v; undo.push(() => { if (own) o[k] = old; else delete o[k]; }); }, back = () => { while (undo.length) undo.pop()(); }, hide = o => set(o.layers, 'mask', 0);
    const keep = { clear: R.autoClear, shadow: R.shadowMap.autoUpdate, a: R.getClearAlpha(), c: R.getClearColor(new T.Color()) };
    R.setRenderTarget(target); this._uniforms(camera, target, items);
    try {
      /* ---- 第一遍：该换材质的换材质 ---- */
      gone.forEach(hide);
      for (const { o, mode, pen } of items) {
        const src = over || o.material, each = f => Array.isArray(src) ? src.map(f) : f(src);
        if (mode === 'lines') { if (scan) set(o, 'material', each(s => this._wrap(s, 'hold', pen))); else this._asLines(o, src, 'flat', pen, set); }
        else if (mode === 'hide') { if (scan) set(o, 'material', each(s => this._wrap(s, 'hold', pen))); else hide(o); }
        else if (mode === 'twice') { for (const s of [].concat(src)) if (!s.polygonOffset) { set(s, 'polygonOffset', true); set(s, 'polygonOffsetFactor', 1); set(s, 'polygonOffsetUnits', 1); } if (clay) set(o, 'material', each(s => this._wrap(s, 'matte#', pen))); else if (over) set(o, 'material', over); }      // 表面往后推一点，线才不会和它抢同一个深度
        else if (mode !== 'post') { set(o, 'geometry', this._split(o.geometry, pen)); set(o, 'material', each(s => mode === 'mix' ? this._wrap(s, 'blend' + clay, pen) : scan ? this._wrap(s, 'swap', pen) : this._basic(s, 'cut', pen))); if (mode === 'frag' && !scan && o.castShadow && !o.customDepthMaterial) set(o, 'customDepthMaterial', this._lace([].concat(src)[0], pen)); }
        else if (clay) set(o, 'material', each(s => this._wrap(s, 'matte#', pen))); else if (over) set(o, 'material', over);
      }
      if (over) { for (const o of rest) if (o.isMesh) set(o, 'material', over); set(scene, 'overrideMaterial', null); }
      const to = post ? this._canvas(target).a : target;
      if (post && !keep.clear) { R.autoClear = true; R.setClearColor(0x000000, 0); }
      if (post && !target && this._new && parseInt(T.REVISION, 10) < 163 && R.outputColorSpace === T.SRGBColorSpace) {       // r152 到 r162 画到贴图时，背景和雾的颜色不会自己转换
        const f = c => c.clone().convertLinearToSRGB(); if (scene.background && scene.background.isColor) set(scene, 'background', f(scene.background)); else if (!scene.background && keep.clear) R.setClearColor(f(keep.c), keep.a); if (scene.fog) set(scene.fog, 'color', f(scene.fog.color));
      }
      R.setRenderTarget(to); this._draw(scene, camera); back(); R.setClearColor(keep.c, keep.a);

      /* ---- 第二遍：只画线段 ---- */
      const again = items.filter(x => x.mode === 'twice' || x.mode === 'lines' && scan);
      if (again.length) {
        const on = new Set(again.map(x => x.o)); for (const { o } of items) if (!on.has(o)) hide(o); rest.forEach(hide); gone.forEach(hide);
        for (const { o, mode, pen } of again) this._asLines(o, over || o.material, mode === 'twice' ? 'over' : 'flat', pen, set);
        set(scene, 'background', null); if (over) set(scene, 'overrideMaterial', null); R.autoClear = false; R.shadowMap.autoUpdate = false;
        R.setRenderTarget(to); this._draw(scene, camera); back();
      }

      /* ---- 最后：在画面上补格线 ---- */
      if (post) {
        const { a, b, m, quad, flat, eye } = this._rt, k = m.uniforms, e = camera.projectionMatrix.elements, bare = new Set(plain);
        if (bare.size) {                                                                                      // 标了保持原样的物体单独画一遍深度，格线绕开它们
          for (const { o } of items) if (!bare.has(o)) hide(o); for (const o of rest) if (!bare.has(o)) hide(o); gone.forEach(hide);
          set(scene, 'background', null); R.shadowMap.autoUpdate = false; R.autoClear = true; R.setRenderTarget(b); this._draw(scene, camera); back();
        }
        k.tColor.value = a.texture; k.tDepth.value = a.depthTexture; k.tMask.value = b.depthTexture; k.wfSize.value.set(a.width, a.height); k.wfGrid.value.set(this.cell > 0 ? this.cell : this._cell || (this._cell = this._guess(items, camera)), bare.size ? 1 : 0, this._ink, 0);
        { const f = scene.fog; k.wfFog.value.set(f ? f.near || 0 : 0, f ? f.far || 1 : 0, f ? f.density || 0 : 0, !f ? 0 : f.isFogExp2 ? 2 : 1); }
        k.wfDep.value.set(e[10], e[14], R.capabilities.logarithmicDepthBuffer && !this.u.wfQ.value.x ? 1 / (Math.log(camera.far + 1) / Math.LN2) : 0, R.capabilities.reversedDepthBuffer || R.capabilities.reverseDepthBuffer ? 1 : 0);
        quad.material = m; m.blending = keep.clear ? T.NoBlending : T.NormalBlending; R.autoClear = false; R.shadowMap.autoUpdate = false; R.setRenderTarget(target); this._draw(flat, eye);
      }
    } finally { back(); R.autoClear = keep.clear; R.shadowMap.autoUpdate = keep.shadow; R.setClearColor(keep.c, keep.a); R.setRenderTarget(before); }
  }

  /* 给场景里每个看得见的东西定画法。items 要换画法，rest 照旧，plain 是明说了保持原样的（post 要绕开） */
  _sort(scene, camera) {
    const items = [], rest = [], plain = [], gone = [], N = this.THREE.NormalBlending, all = this._pen({ color: this.color, width: this.width, opacity: this.opacity, edges: this.edges, angle: this.angle }, true);
    const thin = s => !s || !s.visible || s.transmission > 0 || s.transparent && (s.opacity < .5 || s.blending !== N || s.depthWrite === false && !s.isMeshStandardMaterial);      // 玻璃、光晕、薄膜：不是实心的面
    const walk = (o, flag, own) => {
      if (!o.visible) return; const d = o.userData; if (o.isLOD && o.autoUpdate) o.update(camera);
      if (d.wire !== undefined) flag = d.wire; if (d.wireColor !== undefined || d.wireWidth !== undefined || d.wireEdges !== undefined || d.wireOpacity !== undefined) own = { ...own, ...(d.wireColor !== undefined && { color: d.wireColor }), ...(d.wireWidth !== undefined && { width: d.wireWidth }), ...(d.wireEdges !== undefined && { edges: d.wireEdges }), ...(d.wireOpacity !== undefined && { opacity: d.wireOpacity }) };
      if (o.isMesh || o.isLine || o.isPoints || o.isSprite) {
        const f = flag === undefined && this.rule ? this.rule(o) : flag, mats = [].concat(o.material), said = f === true || f === 'hide' || typeof d.wire === 'string';
        const mode = f === false ? null : f === 'hide' ? f : MODES[f] && f !== 'post' ? f : this.mode;
        const able = o.isMesh && !o.isBatchedMesh && o.geometry.attributes.position && (said ? mats.some(s => s && s.visible) : !mats.every(thin) && !mats.some(s => s && s.wireframe) && !this._dome(o, mats[0], camera));
        if (mode === 'hide' && !able) gone.push(o); else if (mode && able) items.push({ o, mode, pen: own ? this._pen({ color: this.color, width: this.width, opacity: this.opacity, edges: this.edges, angle: this.angle, ...own }) : all }); else rest.push(o);
        if (f === false || mode && able && mode !== 'post' || !o.isMesh && [].concat(o.material).some(s => s && s.depthWrite)) plain.push(o);
      }
      for (const c of o.children) walk(c, flag, own);
    };
    walk(scene, undefined, null); return { items, rest, plain, gone };
  }
  /* 天空球：只画背面又不写深度；或者占了其中一条，而且镜头在它里面。不加线 */
  _dome(o, s, camera) {
    const back = s && s.side === this.THREE.BackSide, flat = s && s.depthWrite === false; if (back && flat) return true; if (!back && !flat) return false; const b = this._ball(o); return b.center.distanceTo(this._eye || (this._eye = new this.THREE.Vector3()).setFromMatrixPosition(camera.matrixWorld)) < b.radius;
  }
  _ball(o) { const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); return (this._sp || (this._sp = new this.THREE.Sphere())).copy(g.boundingSphere).applyMatrix4(o.matrixWorld); }

  /* 用户给的颜色，换成着色器里用的线性值 */
  _lin(v) { const T = this.THREE, c = this._c.set(v); if (!this._new && this.renderer.outputEncoding === T.sRGBEncoding && !(T.ColorManagement && T.ColorManagement.enabled)) c.convertSRGBToLinear(); return c; }

  /* 一支笔：颜色、粗细、画哪些边。全局的一支随时跟着选项变，单独设过的按内容各存一份 */
  _pen(p, main) {
    const T = this.THREE, own = p.color === 'own', key = main ? '' : [p.color && p.color.getHexString ? p.color.getHexString() : p.color, p.width, p.opacity].join('|'); let it = this._pens.get(key);
    if (!it) this._pens.set(key, it = { key, u: { wfPen: { value: new T.Vector4() }, wfLine: { value: new T.Vector4() } } });
    const c = this._lin(own ? 0xffffff : p.color);
    it.u.wfPen.value.set(c.r, c.g, c.b, own ? 0 : 1); it.u.wfLine.value.set(Math.max(p.width, .2) * this.renderer.getPixelRatio() / 2, p.opacity, this.fade ? 1 : 0, 0); return { ...it, own, edges: p.edges, angle: p.angle };
  }

  /* 背景有多亮，0 到 1。透明画布就看页面的背景色。贴图背景、叠在别的场景上面的，算不知道（-1） */
  _behind() {
    const R = this.renderer, b = this._scene.background, lum = (r, g, b) => .3 * r + .59 * g + .11 * b, c = b && b.isColor ? this._c.copy(b) : b ? null : R.getClearAlpha() > .5 ? R.getClearColor(this._c) : null;
    if (!b && !R.autoClear) return -1; if (c) { if (this._new) c.convertLinearToSRGB(); return lum(c.r, c.g, c.b); } if (b) return -1;
    const now = performance.now(); if (this._css && now - this._css.t < 1000) return this._css.v; let v = -1;
    for (let e = R.domElement; e && e.parentElement !== undefined && v < 0; e = e.parentElement) {
      const c = getComputedStyle(e), all = c.backgroundColor + c.backgroundImage, hit = (all.match(/rgba?\([^)]+\)/g) || []).map(x => x.match(/[\d.]+/g).map(Number)).filter(x => x.length < 4 || x[3] > .5); if (hit.length) v = hit.reduce((s, x) => s + lum(x[0], x[1], x[2]) / 255, 0) / hit.length;      // 渐变背景取平均
    }
    if (v < 0) v = 1; this._css = { t: now, v }; return v;
  }
  _uniforms(camera, target, items) {
    const R = this.renderer, u = this.u, e = camera.projectionMatrix.elements, ortho = e[15] === 1, T = this.THREE;
    if (this.clay) { const c = this._lin(this.clay); u.wfClay.value.set(c.r, c.g, c.b, 1); } else u.wfClay.value.w = 0;
    u.wfP.value.set(e[0], e[5], ortho ? e[12] : e[8], ortho ? e[13] : e[9]); u.wfQ.value.set(ortho ? 1 : 0, e[10], e[14], R.capabilities.reversedDepthBuffer || R.capabilities.reverseDepthBuffer ? 1 : 0); u.wfCam.value.copy(camera.matrixWorld);
    if (target) u.wfView.value.copy(target.viewport); else R.getCurrentViewport(u.wfView.value);
    const lin = target && (this._new ? R.outputColorSpace === T.SRGBColorSpace : R.outputEncoding === T.sRGBEncoding);                    // 画到贴图时颜色还是线性的，深浅的系数要跟着换
    const flat = !(this._new || !this._new && R.outputEncoding === T.sRGBEncoding); u.wfTone.value.set(lin ? .07 : .3, lin ? .3 : .62, flat ? .42 : .15, 1);
    const bg = this._behind(), pow = v => lin ? v ** 2.2 : v; u.wfLift.value.set(bg >= 0 && bg < .3 ? pow(.5) : 0, bg > .6 ? pow(.55) : 1); this._ink = pow(bg >= 0 && bg < .3 ? .45 : .14);      // 深色画面里，post 的线用浅的
    const smooth = !target && this._ctx.antialias && !this._ctx.alpha && this.mode !== 'post' ? 1 : 0; for (const p of this._pens.values()) p.u.wfLine.value.w = smooth; this._smooth = !!smooth;
    if (this.amount >= 1) { u.wfScan.value.set(1e9, 0, 1, 0); return; }
    // 扫描：先看要换的物体从哪到哪
    const at = Array.isArray(this.sweep) ? new T.Vector3(...this.sweep) : this.sweep && this.sweep.isVector3 ? this.sweep : null, up = this.sweep === 'up', m = camera.matrixWorldInverse, p = new T.Vector3(); let lo = Infinity, hi = -Infinity;
    if (at) u.wfFrom.value.copy(at); this._scene.updateMatrixWorld(); m.copy(camera.matrixWorld).invert();
    const balls = []; for (const { o } of items) for (const b of this._balls(o)) balls.push([at ? b.center.distanceTo(at) : up ? b.center.y : -p.copy(b.center).applyMatrix4(m).z, b.radius]);
    const big = balls.map(b => b[1]).sort((a, b) => a - b)[balls.length >> 1] * 5; let huge = false; for (const [s, r] of balls) if (r <= big) { lo = Math.min(lo, s - r); hi = Math.max(hi, s + r); } else huge = true;
    if (!(hi > lo)) { lo = 0; hi = 1; } if (at) lo = 0; else if (!up) { lo = Math.max(lo, camera.near || 0); hi = Math.max(Math.min(hi, camera.far || hi), lo + 1e-3); }
    u.wfTone.value.w = huge ? .85 : 1; u.wfScan.value.set(this.amount * (1 + SOFT * 3) - SOFT * 1.5, lo, hi, at ? 2 : up ? 1 : 0);
  }
  /* 实例化网格散在各处，抽一些实例来看范围 */
  _balls(o) {
    const T = this.THREE; if (!o.isInstancedMesh) return [this._ball(o)]; const g = o.geometry, out = [], m = new T.Matrix4(); if (!g.boundingSphere) g.computeBoundingSphere();
    for (let i = 0, d = Math.max(1, Math.ceil(o.count / 200)); i < o.count; i += d) { o.getMatrixAt(i, m); out.push(new T.Sphere().copy(g.boundingSphere).applyMatrix4(m.premultiply(o.matrixWorld))); } return out;
  }
  /* post 的格子：让画面中间的一格大约 44 个像素，再取成 1、2、5 这样的整数 */
  _guess(items, camera) {
    this._scene.updateMatrixWorld(); const m = camera.matrixWorld.clone().invert(), z = [], u = this.u; for (const { o } of items) { const b = this._ball(o), d = -b.center.clone().applyMatrix4(m).z; if (d > 0 && b.radius < d * 3) z.push(d); }
    z.sort((a, b) => a - b); const d = z.length ? z[z.length >> 1] : 10, tall = u.wfView.value.w / this.renderer.getPixelRatio(), px = u.wfP.value.y * tall / 2 / (u.wfQ.value.x ? 1 : d), x = 44 / px, k = 10 ** Math.floor(Math.log10(x)), r = x / k; return k * (r < 1.5 ? 1 : r < 3.5 ? 2 : r < 7.5 ? 5 : 10);
  }

  /* ---------------------------------------------------------------- 几何体 */
  _topo(g, pen) {
    let per = this._geos.get(g); if (!per) { this._geos.set(g, per = new Map()); g.addEventListener('dispose', () => { for (const x of per.values()) { x.split?.dispose(); x.lines?.dispose(); } per.clear(); }); }
    const key = pen.edges === 'sharp' ? 'sharp' + pen.angle : pen.edges, P = g.attributes.position; let it = per.get(key);
    if (it && (it.P !== P || it.I !== g.index || it.iv !== (g.index ? g.index.version : 0) || it.n !== P.count)) { it.split?.dispose(); it.lines?.dispose(); it = null; }
    if (!it) { if (!['all', 'quad', 'sharp'].includes(pen.edges)) throw new Error(`edges 只能是 all、quad、sharp，不能是 ${pen.edges}`); per.set(key, it = { P, I: g.index, iv: g.index ? g.index.version : 0, n: P.count, t: topology(g, pen.edges, pen.angle), split: null, lines: null, seen: new Map() }); }
    return it;
  }
  _shell(g) { const T = this.THREE, n = g.isInstancedBufferGeometry ? new T.InstancedBufferGeometry() : new T.BufferGeometry(); n.name = g.name; this._made.push(new WeakRef(n)); return n; }
  _follow(n, g) { if (g.isInstancedBufferGeometry) n.instanceCount = g.instanceCount; n.boundingSphere = g.boundingSphere; n.boundingBox = g.boundingBox; return n; }

  /* 线段版：顶点和原来的共用一份，只多一份编号，每条边只画一次 */
  _lines(g, pen) {
    const T = this.THREE, it = this._topo(g, pen); let n = it.lines;
    if (!n) { n = it.lines = this._shell(g); n.setIndex(new T.BufferAttribute(it.t.lines, 1)); it.t.groups.forEach(p => n.addGroup(p.start, p.count, p.materialIndex)); }
    for (const k in g.attributes) if (n.attributes[k] !== g.attributes[k]) n.setAttribute(k, g.attributes[k]); n.morphAttributes = g.morphAttributes; n.morphTargetsRelative = g.morphTargetsRelative; return this._follow(n, g);
  }

  /* 拆开版：每个三角形有自己的三个顶点，多带一个 wfB，三个分量是到三条边的距离，不画的边加 100 */
  _split(g, pen) {
    const T = this.THREE, it = this._topo(g, pen), { id, show, n: N } = it.t; let n = it.split;
    const open = (a, old) => {                                                                                  // 按编号把属性抄一遍；原来的在 CPU 上改过，就重抄
      const s = a.itemSize, src = a.isInterleavedBufferAttribute ? a.data : a, A = src.array, step = a.isInterleavedBufferAttribute ? a.data.stride : s, off = a.isInterleavedBufferAttribute ? a.offset : 0, out = old ? old.array : new A.constructor(N * 3 * s);
      for (let i = 0, j = 0; i < N * 3; i++) for (let k = 0, q = id[i] * step + off; k < s; k++) out[j++] = A[q + k];
      if (old) { old.needsUpdate = true; return old; } const b = new T.BufferAttribute(out, s, a.normalized); if (a.gpuType !== undefined) b.gpuType = a.gpuType; return b;
    }, stamp = a => a.isInterleavedBufferAttribute ? a.data.version : a.version;
    if (!n) {
      n = it.split = this._shell(g); const B = new Uint8Array(N * 12); for (let t = 0; t < N; t++) for (let c = 0; c < 3; c++) for (let i = 0; i < 3; i++) B[(t * 3 + c) * 4 + i] = (c === i ? 1 : 0) + (show[t * 3 + (i + 1) % 3] ? 0 : 100);
      n.setAttribute('wfB', new T.BufferAttribute(B, 4)); g.groups.forEach(p => n.addGroup(p.start, p.count, p.materialIndex)); n.morphTargetsRelative = g.morphTargetsRelative;
      for (const k in g.morphAttributes) n.morphAttributes[k] = g.morphAttributes[k].map(a => open(a));
    }
    for (const k in g.attributes) {
      const a = g.attributes[k], seen = it.seen.get(k), v = stamp(a); if (seen && seen.a === a && seen.v === v) continue;
      const each = a.isInstancedBufferAttribute || a.data && a.data.isInstancedInterleavedBuffer; n.setAttribute(k, each ? a : open(a, seen && seen.a === a ? n.attributes[k] : null)); it.seen.set(k, { a, v });
    }
    n.drawRange = g.drawRange; return this._follow(n, g);
  }

  _asLines(o, src, kind, pen, set) {
    set(o, 'geometry', this._lines(o.geometry, pen)); set(o, 'material', Array.isArray(src) ? src.map(s => this._basic(s, kind, pen)) : this._basic(src, kind, pen));
    set(o, 'isMesh', false); set(o, 'isLine', true); set(o, 'isLineSegments', true);                                 // 同一个物体，这一遍当成线段来画，骨骼、实例、变形都照旧
  }

  /* ---------------------------------------------------------------- 材质 */
  /* 只要一个颜色的画法，用最便宜的 MeshBasicMaterial。顶点被自定义过的（着色器材质、置换贴图、onBeforeCompile）必须沿用原来的顶点部分，位置才对得上 */
  _basic(src, kind, pen) {
    const custom = src.isShaderMaterial && !src.isRawShaderMaterial || src.displacementMap || Object.prototype.hasOwnProperty.call(src, 'onBeforeCompile'); if (custom) return this._wrap(src, kind, pen);
    const T = this.THREE; const map = pen.own && src.map && !(src.alphaTest > 0) && !src.alphaMap && !src.transparent; return this._get(src, kind + '*' + (map ? 1 : 0), pen, () => {
      const m = new T.MeshBasicMaterial(), lum = c => c ? .3 * c.r + .59 * c.g + .11 * c.b : 0; m.color = lum(src.color) < .02 && lum(src.emissive) > .02 ? src.emissive : src.color || m.color;      // 颜色对象共用同一个，原材质变色时跟着变
      return { m, hook: null, key: '', keys: ['side', 'opacity', 'transparent', 'visible', 'fog', 'clippingPlanes', 'clipIntersection', 'depthTest', 'vertexColors', 'skinning', 'morphTargets', ...(map ? ['map'] : [])].filter(k => k in src && k in m) };
    });
  }
  /* 换片元着色器以后，影子也只剩网格 */
  _lace(src, pen) {
    const T = this.THREE; return this._get(src, 'lace', pen, () => ({ m: new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking }), hook: null, key: '', keys: ['skinning', 'morphTargets', 'displacementMap', 'displacementScale', 'displacementBias'].filter(k => k in src) }));
  }
  /* 保留原来的着色器，只在末尾插几行 */
  _wrap(src, kind, pen) {
    if (src.isRawShaderMaterial) return /^(blend|matte|hold|swap)/.test(kind) ? src : this._basic(src, kind, pen);
    return this._get(src, kind, pen, () => {
      const own = src.uniforms, data = src.userData; if (own) src.uniforms = {}; src.userData = {}; let m; try { m = src.clone(); } finally { src.userData = data; if (own) src.uniforms = own; } m.userData = data;      // 自定义材质的参数共用同一份，动画时间才跟得上
      const keys = []; for (const k in m) { const v = src[k]; if (/^(uuid|id|name|type|version|userData|uniforms|uniformsGroups|defines|vertexShader|fragmentShader|onBeforeCompile|customProgramCacheKey|onBuild|onBeforeRender)$|^is[A-Z_]/.test(k) || typeof v === 'function') continue; if (v && typeof v === 'object' && !v.isTexture && !Array.isArray(v)) m[k] = v; else keys.push(k); }
      return { m, hook: src.onBeforeCompile, key: src.customProgramCacheKey(), keys, own };
    });
  }
  _get(src, kind, pen, make) {
    let per = this._mats.get(src); if (!per) { this._mats.set(src, per = new Map()); src.addEventListener('dispose', () => { for (const x of per.values()) x.m.dispose(); per.clear(); }); }
    const id = kind + '|' + pen.key; let it = per.get(id);
    if (it && it.v !== src.version) { if (it.own || it.key !== '' && it.key !== src.customProgramCacheKey()) { it.m.dispose(); it = null; } else { it.v = src.version; it.m.needsUpdate = true; if (src.defines && it.hook) it.m.defines = { ...src.defines }; } }
    if (!it) { it = make(); it.v = src.version; this._inject(it, src, kind.replace(/\*.*/, ''), pen); per.set(id, it); this._made.push(new WeakRef(it.m)); }
    for (const k of it.keys) if (it.m[k] !== src[k]) it.m[k] = src[k];
    const m = it.m, thinPen = pen.u.wfLine.value.y < 1;
    if (kind.startsWith('over')) { m.transparent = true; m.depthWrite = false; } else if (kind.startsWith('flat')) m.transparent = src.transparent || thinPen; else if (kind.startsWith('cut')) { m.transparent = src.transparent || thinPen && !this._smooth; m.alphaToCoverage = this._smooth; }
    return m;
  }
  _inject({ m, hook, own, key }, src, kind, pen) {
    const extra = { ...this.u, ...pen.u }, clay = kind.endsWith('#'), todo = kind.replace('#', ''), edge = !['hold', 'flat', 'over', 'matte'].includes(todo); if (own) m.uniforms = { ...own, ...extra };
    m.onBeforeCompile = (sh, r) => {
      if (hook) hook.call(src, sh, r); Object.assign(sh.uniforms, extra);
      if (edge) sh.vertexShader = sh.vertexShader.replace(MAIN, 'attribute vec3 wfB; varying vec3 vWf;\nvoid wfMain()') + '\nvoid main() { vWf = wfB; wfMain(); }';
      let f = sh.fragmentShader; if (clay) f = f.replace('#include <color_fragment>', s => s + `\nfloat wfC = wfClay.a * smoothstep(0., ${SOFT}, wfAhead(wfHere(), wfZ())); diffuseColor.rgb = mix(diffuseColor.rgb, wfClay.rgb, wfC);`).replace('#include <metalnessmap_fragment>', s => s + '\nroughnessFactor = mix(roughnessFactor, .8, wfC); metalnessFactor *= 1. - wfC;').replace('#include <emissivemap_fragment>', s => s + '\ntotalEmissiveRadiance *= 1. - wfC;');
      const name = (/\bout\s+(?:highp\s+|mediump\s+|lowp\s+)?vec4\s+(\w+)\s*;/.exec(f) || [])[1] || 'gl_FragColor', base = /vec4\s+diffuseColor\s*=/.test(f), fog = '#include <fog_fragment>';
      const lines = `{ float a = wfAhead(wfHere(), wfZ()), b = wfGlow(a); ${DO[todo]} }\n`.replace(/OUT/g, name).replace(/BASE/g, base && f.includes(fog) ? 'diffuseColor.rgb' : name + '.rgb').replace(/SELF/g, base && f.includes(fog) ? 'wfOwn(diffuseColor.rgb)' : name + '.rgb'), top = LIB + (edge ? EDGE : '');
      // 插在雾的前面，远处的线跟着表面一起淡进雾里；没有雾的着色器接在最后
      sh.fragmentShader = f.includes(fog) ? f.replace(MAIN, s => top + s).replace(fog, lines + fog) : f.replace(MAIN, top + 'void wfMain()') + `\nvoid main() { wfMain(); ${lines} }`;
    };
    m.customProgramCacheKey = () => 'wireframe|' + kind + '|' + key;
  }

  /* ---------------------------------------------------------------- post 用的画布 */
  _canvas(target) {
    const T = this.THREE, R = this.renderer, s = target ? this._s.set(target.width, target.height) : R.getDrawingBufferSize(this._s), old = T.WebGLMultisampleRenderTarget, aa = target ? target.samples || 0 : this._ctx.antialias ? 4 : 0;
    const type = target ? target.texture.type : 0; if (this._rt && (this._rt.aa !== aa || this._rt.type !== type)) { for (const t of [this._rt.a, this._rt.b]) { t.depthTexture.dispose(); t.dispose(); } this._rt.a = this._rt.b = null; }
    const rt = this._rt || (this._rt = {}); rt.aa = aa; rt.type = type;
    if (!rt.a) {
      const o = { type: target ? target.texture.type : T.UnsignedByteType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false }, D = stencil => stencil ? new T.DepthTexture(s.x, s.y, T.UnsignedInt248Type, undefined, undefined, undefined, undefined, undefined, undefined, T.DepthStencilFormat) : new T.DepthTexture(s.x, s.y, T.UnsignedIntType);
      if (aa && old) { rt.a = new old(s.x, s.y, { ...o, stencilBuffer: true }); rt.a.samples = aa; rt.a.depthTexture = D(true); }                     // r128 的多重采样画布，带上模板才有 24 位深度
      else { rt.a = new T.WebGLRenderTarget(s.x, s.y, { ...o, samples: aa }); rt.a.depthTexture = D(false); }
      if (!target && 'internalFormat' in rt.a.texture) rt.a.texture.internalFormat = 'RGBA8';                       // 存的就是屏幕上的值，不要再被当成 sRGB 贴图转一次
      rt.b = new T.WebGLRenderTarget(s.x, s.y, { minFilter: T.NearestFilter, magFilter: T.NearestFilter, generateMipmaps: false }); rt.b.depthTexture = D(false);
    }
    // 让 three.js 把这块画布当成屏幕：颜色转换、色调映射、背景都和直接画到屏幕时一模一样，自定义着色器也不会偏色
    const like = target ? target.texture : null; rt.a.isXRRenderTarget = target ? !!target.isXRRenderTarget : true; if (this._new) rt.a.texture.colorSpace = like ? like.colorSpace : R.outputColorSpace; else rt.a.texture.encoding = like ? like.encoding : R.outputEncoding;
    if (rt.a.width !== s.x || rt.a.height !== s.y) { rt.a.setSize(s.x, s.y); rt.b.setSize(s.x, s.y); }
    for (const t of [rt.a, rt.b]) { t.viewport.copy(this.u.wfView.value); t.scissor.copy(this.u.wfView.value); t.scissorTest = this.u.wfView.value.z < s.x || this.u.wfView.value.w < s.y; }
    if (!rt.m) {
      const pen = this._pens.get('');
      rt.m = new T.ShaderMaterial({ vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: LIB + POST, uniforms: { ...this.u, ...pen.u, tColor: { value: null }, tDepth: { value: null }, tMask: { value: null }, wfDep: { value: new T.Vector4() }, wfGrid: { value: new T.Vector4() }, wfFog: { value: new T.Vector4() }, wfSize: { value: new T.Vector2() } }, depthTest: false, depthWrite: false, transparent: true, premultipliedAlpha: true, toneMapped: false });
      rt.quad = new T.Mesh(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)), rt.m); rt.quad.frustumCulled = false; rt.flat = new T.Scene(); rt.flat.add(rt.quad); rt.eye = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    }
    return rt;
  }
}

/* ------------------------------------------------------------------ 接到 nnviz / mvworld 的舞台上 */
/** S 是 NV.stage 或 MV.stage 返回的舞台。scope 随时可以改（wire.scope = 'all'）：
 *    'env'   只给环境（mvworld 用配色表搭的石头）加线，表达数值的部件保持原样。页面里有 mvworld 时默认
 *    'all'   数值部件也加线，线的颜色跟着它们自己，正负仍然分得清。只有 nnviz 时默认
 *  飞行粒子太小，不加线。方块多，所以默认去掉斜线（edges: 'quad'） */
Wireframe.stage = (S, options = {}) => {
  const root = globalThis, wire = new Wireframe(root.THREE, S.renderer, { scope: root.MV ? 'env' : 'all', edges: 'quad', ...options }); let key = '', stone = new Set();
  wire.rule = options.rule || (o => {
    const MV = root.MV, k = MV && MV.palette ? JSON.stringify(MV.palette) : ''; if (k !== key) { key = k; stone = new Set(k ? Object.keys(MV.palette).map(x => MV.mat(x)) : []); }
    if (stone.has(o.material)) return undefined; if (o.isInstancedMesh && o.geometry.type === 'SphereGeometry') return false;
    return wire.scope === 'all' ? undefined : false;
  });
  return wire.install(S.scene);
};
Wireframe.version = '1.0.0'; Wireframe.modes = MODES; Wireframe.defaults = DEFAULTS;
globalThis.Wireframe = Wireframe;
})();
