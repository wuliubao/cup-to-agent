/* lesson.js v0.4 — 「从一只杯子到具身 Agent」一页课的骨架
 * 步骤、小实验、讲解面板、代码面板、镜头、小图表、光带、小球、箭头、猜的画成网、路线。
 * 从 pgviz v0.4（「从一枚硬币到概率图」）抽出来的通用部分，名字从 PG 改成 AV；顶上常驻的代码换成三行（AV.loop）。
 * 依赖：three.js r128、nnviz.js、mvworld.js；画网用 wireframe.js，动画画法用 pleintoon.js，没加载也能用。
 */
(function(root){
'use strict';
const AV=root.AV=root.AV||{};
AV.version='0.4.0';
const V3=root.THREE?(x,y,z)=>new THREE.Vector3(x,y,z):(x,y,z)=>({x,y,z});      // three.js 没下载下来，文字和数照样能用
const ease=k=>k<=0?0:k>=1?1:1-(1-k)**3;
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
AV.V3=V3;AV.ease=ease;AV.clamp=clamp;
AV.smooth=k=>{k=clamp(k,0,1);return k*k*(3-2*k)};

/* ---------- 算式 ---------- */
AV.lin=(A,c)=>{
  const n=c.length,M=A.map((r,i)=>[...r,c[i]]);
  for(let i=0;i<n;i++){
    let p=i;for(let r=i+1;r<n;r++)if(Math.abs(M[r][i])>Math.abs(M[p][i]))p=r;
    [M[i],M[p]]=[M[p],M[i]];if(!M[i][i])return null;
    for(let r=i+1;r<n;r++){const f=M[r][i]/M[i][i];for(let k=i;k<=n;k++)M[r][k]-=f*M[i][k]}
  }
  const w=new Array(n);for(let i=n-1;i>=0;i--){let s=M[i][n];for(let k=i+1;k<n;k++)s-=M[i][k]*w[k];w[i]=s/M[i][i]}
  return w;
};
AV.chol=A=>{const n=A.length,L=A.map(r=>r.map(()=>0));for(let i=0;i<n;i++)for(let j=0;j<=i;j++){let s=A[i][j];for(let k=0;k<j;k++)s-=L[i][k]*L[j][k];L[i][j]=i===j?Math.sqrt(s):s/L[j][j]}return L};
AV.fsub=(L,b)=>{const n=b.length,x=new Array(n);for(let i=0;i<n;i++){let s=b[i];for(let k=0;k<i;k++)s-=L[i][k]*x[k];x[i]=s/L[i][i]}return x};
AV.bsub=(L,b)=>{const n=b.length,x=new Array(n);for(let i=n-1;i>=0;i--){let s=b[i];for(let k=i+1;k<n;k++)s-=L[k][i]*x[k];x[i]=s/L[i][i]}return x};
AV.dot=(a,b)=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s};
AV.mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
AV.sd=a=>{const m=AV.mean(a);return Math.sqrt(a.reduce((s,v)=>s+(v-m)**2,0)/a.length)};
AV.quant=(a,q)=>{const s=[...a].sort((x,y)=>x-y),h=q*(s.length-1),i=Math.floor(h);return s[i]+(h-i)*((i+1<s.length?s[i+1]:s[i])-s[i])};

/* ---------- 取景：把几个三维外框正好装进画面 ---------- */
AV.dir=(x,y,z)=>V3(x,y,z).normalize();
AV.b3=(x0,x1,y0,y1,z0,z1)=>({x0,x1,y0,y1,z0,z1});
// m：四周留白占画面的比例 {l, r, t, b}，k 再放远一点。左上角有小图的步骤把 l 调大
AV.sky=0;                                                                 // 上面至少留出几成：角上的小图挡得多的时候，AV.lesson 会临时调大
AV.fit=(S,boxes,dir,m={})=>{
  const tv=Math.tan(S.camera.fov*Math.PI/360),th=tv*(S.camera.aspect||1.6);
  const z=dir.clone().normalize(),x=V3(0,1,0).cross(z).normalize(),y=z.clone().cross(x);
  const nr=S.W&&S.W<520,g=(k,d)=>m[k]===undefined?d:nr&&k==='l'?Math.min(m[k],.06):m[k],l=-1+2*g('l',.035),r=1-2*g('r',nr?.11:.035),b=-1+2*g('b',.05),t=1-2*Math.max(g('t',.08),AV.sky);
  const u={x0:1e9,x1:-1e9,y0:1e9,y1:-1e9,z0:1e9,z1:-1e9};
  boxes.forEach(q=>{for(const a of 'xyz'){u[a+'0']=Math.min(u[a+'0'],q[a+'0']);u[a+'1']=Math.max(u[a+'1'],q[a+'1'])}});
  const c=V3((u.x0+u.x1)/2,(u.y0+u.y1)/2,(u.z0+u.z1)/2),p=V3();
  let A=-1e9,B=1e9,C=-1e9,D=1e9,Z=0;
  boxes.forEach(q=>{for(let i=0;i<8;i++){
    p.set(i&1?q.x1:q.x0,i&2?q.y1:q.y0,i&4?q.z1:q.z0).sub(c);const px=p.dot(x),py=p.dot(y),pz=p.dot(z);
    A=Math.max(A,px+pz*th*r);B=Math.min(B,px+pz*th*l);C=Math.max(C,py+pz*tv*t);D=Math.min(D,py+pz*tv*b);Z=Math.max(Z,pz);
  }});
  const d=Math.max((A-B)/(th*(r-l)),(C-D)/(tv*(t-b)),Z+1.2)*(m.k||1);
  const ox=((A-d*th*r)+(B-d*th*l))/2,oy=((C-d*tv*t)+(D-d*tv*b))/2,tg=c.clone().addScaledVector(x,ox).addScaledVector(y,oy);
  return {p:tg.clone().addScaledVector(z,d),t:tg};
};

/* ---------- 拖动：抓住部件时先把镜头控制关掉 ---------- */
// o.pick(e) 返回抓到的东西或 null；o.move(h, e)；o.end(h)
AV.drag=(S,o)=>{
  let h=null;const el=S.renderer.domElement;
  S.wrap.addEventListener('pointerdown',e=>{
    if(e.target!==el||e.button>0)return;h=o.pick(e);
    if(h){S.controls.enabled=false;S.tw=null;S.moved=true;if(el.setPointerCapture)try{el.setPointerCapture(e.pointerId)}catch(_){}el.style.cursor='grabbing';if(o.start)o.start(h,e)}
  },true);
  S.wrap.addEventListener('pointermove',e=>{if(h)o.move(h,e);else if(e.target===el&&e.pointerType==='mouse'&&!e.buttons)el.style.cursor=o.pick(e)?'grab':''},true);
  const up=()=>{if(!h)return;const k=h;h=null;S.controls.enabled=true;el.style.cursor='';if(o.end)o.end(k)};
  addEventListener('pointerup',up);addEventListener('pointercancel',up);
  return {get on(){return !!h}};
};
const RAY=root.THREE&&new THREE.Raycaster(),MP=root.THREE&&new THREE.Vector2(),PL=root.THREE&&new THREE.Plane();
// 鼠标指到的那条线和平面的交点：默认水平面 y = h；也可以给法线和平面上一点
AV.hit=(S,e,h=0,n,at)=>{
  const r=S.wrap.getBoundingClientRect();MP.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);RAY.setFromCamera(MP,S.camera);
  if(n)PL.setFromNormalAndCoplanarPoint(n,at);else PL.set(V3(0,1,0),-h);
  return RAY.ray.intersectPlane(PL,V3());
};

/* ---------- 动画画法：站得近的主角只分明暗两档，边缘干脆 ---------- */
const cel=S=>{
  if(S.cel!==undefined)return S.cel;S.cel=false;const P=root.PT;if(!P)return false;
  try{P.init(S.renderer);P.air({sun:[-7,6,-.6],ambUp:[.66,.72,.95],ambDown:[.52,.58,.84],rim:'#eaf6ff'});P.uniforms.uRimK.value=.2;const no=new THREE.DataTexture(new Uint8Array([255,255,255,255]),1,1,THREE.RGBAFormat);no.needsUpdate=true;P.uniforms.uShadowA.value=P.uniforms.uShadowB.value=no;S.onFrame(t=>{P.uniforms.uTime.value=t;P.uniforms.uPx.value=S.renderer.getPixelRatio()});S.cel=true}catch(e){}
  return S.cel;
};
AV.cel=cel;

// 猜的，画成网。规矩：实心的是真的，网是机器猜的。把一块曲面交给它，就只剩网格线，底下的东西都看得见
// o：color（不写就跟着那块面自己的颜色）、width。没加载 wireframe.js 时返回 false，那块面照原样画
AV.net=(S,m,o={})=>{
  if(!root.Wireframe)return false;
  if(!S.wire){S.wire=root.Wireframe.stage(S,{mode:'mix',edges:'quad'});S.wire.rule=()=>false}      // 只有点了名的画成网，别的一概不动
  Object.assign(m.userData,{wire:'frag',wireWidth:o.width||(AV.tall()?1.1:1.4)});if(o.color!==undefined)m.userData.wireColor=o.color;return true;
};

/* ---------- 光带、棍子：两点之间的方条，一批一起画 ---------- */
// o：group、n（最多几根）、size（粗细）、color、opacity、add（叠加发光）
AV.bars=(S,o)=>{
  const n=o.n||1,m=new THREE.MeshBasicMaterial({color:0xffffff,transparent:o.opacity!==undefined||!!o.add,opacity:o.opacity===undefined?1:o.opacity,depthWrite:!o.add&&o.opacity===undefined});
  if(o.add)m.blending=THREE.AdditiveBlending;
  const q=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),m,n);q.frustumCulled=false;const c0=new THREE.Color(o.color===undefined?0xffffff:o.color);for(let i=0;i<n;i++)q.setColorAt(i,c0);q.count=0;S.add(o.group,q);
  const Z=V3(0,0,1),dv=V3(),mid=V3(),qt=new THREE.Quaternion(),sc=V3(),M=new THREE.Matrix4(),tc=new THREE.Color();
  const B={mesh:q,n,size:o.size||.03};
  B.set=(i,a,b,col,sz)=>{
    const s=sz===undefined?B.size:sz;dv.copy(b).sub(a);const L=dv.length();mid.copy(a).add(b).multiplyScalar(.5);if(L>1e-6)qt.setFromUnitVectors(Z,dv.multiplyScalar(1/L));else qt.identity();
    q.setMatrixAt(i,M.compose(mid,qt,sc.set(s,s,Math.max(L,1e-4))));if(col!==undefined)q.setColorAt(i,tc.set(col));return B;
  };
  B.end=k=>{q.count=k;q.instanceMatrix.needsUpdate=true;if(q.instanceColor)q.instanceColor.needsUpdate=true;return B};
  return B;
};
// 一批小球。L.set(i, 位置, 颜色, 多大)
AV.balls=(S,o)=>{
  const q=new THREE.InstancedMesh(new THREE.SphereGeometry(o.r||.12,o.seg||14,o.seg?o.seg-4:10),o.glow?new THREE.MeshBasicMaterial({color:0xffffff,transparent:o.opacity!==undefined,opacity:o.opacity===undefined?1:o.opacity}):new THREE.MeshLambertMaterial({color:0xffffff,emissive:0xffffff,emissiveIntensity:.18}),o.n);
  q.frustumCulled=false;const c0=new THREE.Color(o.color===undefined?0xF0F9FF:o.color),M=new THREE.Matrix4(),tc=new THREE.Color();for(let i=0;i<o.n;i++)q.setColorAt(i,c0);q.count=0;S.add(o.group,q);
  return {mesh:q,n:o.n,set(i,p,col,k=1){q.setMatrixAt(i,M.makeScale(k,k,k).setPosition(p.x,p.y,p.z));if(col!==undefined)q.setColorAt(i,tc.set(col))},end(k){q.count=k;q.instanceMatrix.needsUpdate=true;q.instanceColor.needsUpdate=true}};
};
// 细曲线：n 条，每条最多 m 个点。L.set(i, 点数组, 颜色)
AV.curves=(S,o)=>{
  const n=o.n,m=o.m,pos=new Float32Array(n*(m-1)*6),col=new Float32Array(n*(m-1)*6),g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('color',new THREE.BufferAttribute(col,3));
  const ls=new THREE.LineSegments(g,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:o.opacity||.6,blending:THREE.AdditiveBlending,depthWrite:false}));ls.frustumCulled=false;S.add(o.group,ls);
  const tc=new THREE.Color();
  return {ls,set(i,pts,c,k=1){tc.set(c).multiplyScalar(k);const b=i*(m-1)*6;for(let s=0;s<m-1;s++){const p=pts[Math.min(s,pts.length-1)],q=pts[Math.min(s+1,pts.length-1)];pos.set([p.x,p.y,p.z,q.x,q.y,q.z],b+s*6);col.set([tc.r,tc.g,tc.b,tc.r,tc.g,tc.b],b+s*6)}},end(){g.attributes.position.needsUpdate=true;g.attributes.color.needsUpdate=true}};
};
// 箭头：从 a 指到 b
AV.arrow=(S,o)=>{
  const m=new THREE.MeshBasicMaterial({color:o.color===undefined?0x00F2A9:o.color,transparent:o.opacity!==undefined,opacity:o.opacity===undefined?1:o.opacity}),r=o.r||.045;
  const sh=new THREE.Mesh(new THREE.CylinderGeometry(1,1,1,12),m),hd=new THREE.Mesh(new THREE.ConeGeometry(1,1,18),m);S.add(o.group,sh,hd);
  const up=V3(0,1,0),d=V3(),q=new THREE.Quaternion();
  return {m,set(a,b){d.copy(b).sub(a);const L=Math.max(1e-4,d.length()),h=Math.min(L*.5,r*6.5);d.multiplyScalar(1/L);q.setFromUnitVectors(up,d);sh.quaternion.copy(q);hd.quaternion.copy(q);sh.scale.set(r,L-h,r);sh.position.copy(a).addScaledVector(d,(L-h)/2);hd.scale.set(r*2.5,h,r*2.5);hd.position.copy(a).addScaledVector(d,L-h/2)}};
};

/* ---------- 三行代码：代码面板顶上永远是这三行，这一层盯着哪一行，哪一行就亮 ---------- */
// o：on:[1,2,3] 亮哪几行，n1 n2 n3 行尾说明（不写就用平常的那句）
AV.loop=(el,o={})=>{
  const on=new Set(o.on||[1,2,3]),L=[['o = 看()','看','画面，加上六个关节各在几度'],['a = 想(o)','想','接下来这一小段，关节各去几度'],['做(a)','做','手臂动了，杯子也可能动了，回到第一行']];
  el.innerHTML=L.map(([c,n,t],k)=>{const w=o['n'+(k+1)]||t;return `<div class="l${on.has(k+1)?' on':''}"><code>${on.has(k+1)?c.replace(n,`<i>${n}</i>`):c}</code><span>${w}</span></div>`}).join('');
};

/* ---------- 代码面板：复制出去就能跑，跑出来就是页面上的数 ---------- */
// L：[[代码, 注释, 是不是现在算的, 名字], ...]；on：要高亮的名字；btn：复制按钮
AV.code=(el,L,on,o={})=>{NV.code(el,L,L.map((l,i)=>on.includes(l[3])?i:-1).filter(i=>i>=0),o);el.dataset.src=L.map(l=>l[0]+(l[1]?(l[0]?'  ':'')+l[1]:'')).join('\n')};
AV.copy=(btn,el)=>btn.addEventListener('click',async()=>{
  const t=el.dataset.src||el.textContent,back=btn.textContent;let ok=false;
  try{await navigator.clipboard.writeText(t);ok=true}catch(_){const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.append(a);a.select();try{ok=document.execCommand('copy')}catch(e){}a.remove()}
  btn.textContent=ok?'复制好了':'复制不了，手动选吧';setTimeout(()=>btn.textContent=back,1600);
});

/* ---------- 小图表：左上角的小图，前后各层共用 ---------- */
// 按显示宽度画，字号不跟着缩。o：w、h（宽 280 时的高）、x:[lo,hi] y:[lo,hi]、log（横轴取对数）、xt yt（刻度：数或 [值, 文字]）、grid、
//    lines:[{p:[[x,y],...], c, w, dash, o, fill}]、bars:[{x0,x1,y,c,o}]、vs:[{x,c,dash,t}]、dots:[{x,y,c,r}]、segs:[{x0,x1,y,c,w}]
AV.chart=(svg,o)=>{
  const W=o.w||svg.clientWidth||280,H=Math.round((o.h||130)*clamp(W/280,.7,1)),l=o.l===undefined?34:o.l,r=W-(o.r||12),b=H-(o.b===undefined?17:o.b),t=o.t||10,lg=o.log?Math.log:v=>v;
  const X=v=>l+(lg(v)-lg(o.x[0]))/(lg(o.x[1])-lg(o.x[0]))*(r-l),Y=v=>b-(clamp(v,Math.min(o.y[0],o.y[1]),Math.max(o.y[0],o.y[1]))-o.y[0])/(o.y[1]-o.y[0])*(b-t),f=v=>v.toFixed(1);
  let h=`<line x1="${l}" x2="${r}" y1="${b}" y2="${b}" stroke="#334155"/>`;
  (o.yt||[]).forEach(q=>{const [v,s]=Array.isArray(q)?q:[q,q];h+=`<text x="${l-4}" y="${f(Y(v)+3)}" text-anchor="end" fill="#64748B">${s}</text>`;if(o.grid)h+=`<line x1="${l}" x2="${r}" y1="${f(Y(v))}" y2="${f(Y(v))}" stroke="#1E293B"/>`});
  (o.xt||[]).forEach(q=>{const [v,s]=Array.isArray(q)?q:[q,q];const e=X(v)>r-16&&String(s).length>3;h+=`<text x="${f(e?W-3:clamp(X(v),l+4,r-2))}" y="${H-3}" text-anchor="${e?'end':'middle'}" fill="#64748B">${s}</text>`});
  (o.bars||[]).forEach(q=>h+=`<rect x="${f(X(q.x0)+.4)}" y="${f(Y(q.y))}" width="${f(Math.max(.6,X(q.x1)-X(q.x0)-.8))}" height="${f(Math.max(0,b-Y(q.y)))}" fill="${q.c}" fill-opacity="${q.o===undefined?.8:q.o}"/>`);
  (o.lines||[]).forEach(q=>{if(!q.p.length)return;const p=q.p.map(([x,y])=>f(X(x))+','+f(Y(y))).join(' ');if(q.fill)h+=`<polygon points="${f(X(q.p[0][0]))},${b} ${p} ${f(X(q.p[q.p.length-1][0]))},${b}" fill="${q.c}" fill-opacity="${q.fill}"/>`;h+=`<polyline points="${p}" fill="none" stroke="${q.c}" stroke-width="${q.w||1.6}" stroke-opacity="${q.o===undefined?1:q.o}" stroke-linejoin="round"${q.dash?` stroke-dasharray="${q.dash}"`:''}/>`});
  (o.segs||[]).forEach(q=>h+=`<line x1="${f(X(q.x0))}" x2="${f(X(q.x1))}" y1="${f(Y(q.y))}" y2="${f(Y(q.y))}" stroke="${q.c}" stroke-width="${q.w||1}"/>`);
  (o.vs||[]).forEach(q=>{h+=`<line x1="${f(X(q.x))}" x2="${f(X(q.x))}" y1="${t}" y2="${b}" stroke="${q.c}" stroke-width="${q.w||1.4}"${q.dash?` stroke-dasharray="${q.dash}"`:''}/>`;if(q.t)h+=`<text x="${f(clamp(X(q.x)+(q.dx||4),l,r-4))}" y="${t+(q.dy||8)}" fill="${q.c}" text-anchor="${q.a||'start'}">${q.t}</text>`});
  (o.dots||[]).forEach(q=>h+=`<circle cx="${f(X(q.x))}" cy="${f(Y(q.y))}" r="${q.r||3.4}" fill="${q.c}"/>`);
  svg.setAttribute('viewBox',`0 0 ${W} ${H}`);svg.innerHTML=h;
};

/* ---------- 一页课的骨架：步骤、小实验、讲解面板、代码面板、镜头都在这里接好，页面只管写内容和画面 ---------- */
// o：n 第几层；steps、exps；groups 全部分组，base 里的一开始就在、不用等；
//    build() 建 3D，返回舞台；enter(步骤, {anim, intro, exp}) 换场景：改设置、摆企鹅；draw() 重画跟着设置变的东西；ui() 读数和控件；
//    code() 代码行；two() 两行代码条；own:{名字: () => HTML} 讲解面板里的按钮；inset(名字, svg, 文字元素) 左上角的小图；stop() 停掉正在放的动画
// 一步：{t 标题, on 出场的分组, cam() 取景, d 讲解, f() 式子, fw 往后看, code 要高亮的代码（名字数组或函数）, own, inset}；小实验多写 no 第几个、step 挂在哪一步
AV.tall=()=>document.querySelector('#stage').clientWidth<520;             // 窄屏：右边的东西挪到下面
AV.lesson=o=>{
  const $=s=>document.querySelector(s),X={cur:0,exp:null,S:null,ctl:null},timers=[],val=v=>typeof v==='function'?v():v,TALL=AV.tall();let first=true,last=0,pend=0;
  X.sc=()=>X.exp?o.exps[X.exp]:o.steps[X.cur];
  X.is=k=>X.exp===k||!X.exp&&X.cur===k;                                    // 现在是不是第 k 步，或名叫 k 的小实验
  X.at=(f,s)=>timers.push(setTimeout(f,s*1000));
  X.clear=()=>{timers.forEach(clearTimeout);timers.length=0;if(o.stop)o.stop()};
  X.vis=g=>!!X.S&&X.S.group(g).vis;
  X.formulas=()=>{$('#sf').innerHTML=X.sc().f().filter(t=>t&&t.say!=='').map(t=>t.eq?`<div class="eq">${t.eq}</div>`:t.say!==undefined?`<div class="say">${t.say}</div>`:`<div>${NV.tex(t)}</div>`).join('')};
  X.inset=()=>{const k=X.S&&val(X.sc().inset),el=$('#inset');el.hidden=!k;if(k)o.inset(k,$('#insetSvg'),$('#insetT'))};
  X.panel=()=>{
    last=NV.clock();const s=X.sc();$('#cnt').textContent=X.exp?`小实验 ${s.no} / ${Object.keys(o.exps).length}`:X.cur?`第 ${X.cur} 步 / 共 ${o.steps.length-1} 步`:'总览';
    $('#st').textContent=s.t;$('#sd').textContent=val(s.d);X.formulas();
    const w=$('#own');w.hidden=!s.own;if(s.own){const h=o.own[s.own]();if(w.dataset.h!==h){w.innerHTML=h;w.dataset.h=h}}
    $('#fw').innerHTML='<b>往后看：</b>';$('#fw').append(val(s.fw));
    AV.code($('#code'),o.code(),val(s.code),{alignTo:'commented',maxCol:TALL?24:46});AV.loop($('#two'),o.two());
  };
  // 重画一遍；拖滑块时讲解面板隔一会儿才跟一次，停下来以后一定补上
  X.refresh=force=>{o.draw();X.inset();o.ui();if(force||NV.clock()-last>.12)X.panel();else if(!pend)pend=setTimeout(()=>{pend=0;X.panel()},140)};
  X.shows=anim=>{const on=val(X.sc().on),base=o.base||[];o.groups.forEach(g=>{const v=X.S.group(g).vis;if(!on.includes(g)){X.S.show(g,false);return}if(!v)X.S.show(g,true,!anim?-1:(base.includes(g)?0:.5)+(o.delay&&o.delay(g)||0))})};
  const land=(anim,intro)=>{if(X.S){X.S.clearSparks();X.shows(anim);if(o.after)o.after(X.sc(),{anim,intro});X.S.fly(X.sc().cam())}X.refresh(true);if(X.S&&mid())X.S.fly(X.sc().cam());first=false};      // 小图这时候才挪到位，中等宽度再取一次景
  X.go=(i,{anim})=>{X.clear();X.cur=i;X.exp=null;const intro=i===0&&first&&!NV.RM&&!!X.S;o.enter(X.sc(),{anim:anim||intro,intro});land(anim||intro,intro)};
  X.goExp=k=>{X.clear();X.ctl.setPlay(false);X.exp=k;X.cur=o.exps[k].step;o.enter(X.sc(),{anim:true,exp:k});land(true);$('#stage').scrollIntoView({behavior:NV.RM?'auto':'smooth',block:'center'})};
  X.again=()=>X.exp?X.goExp(X.exp):X.ctl.go(X.cur);
  // 笔记本、侧边栏那么宽的时候，角上的小图占掉上面三分之一，取景往下让一让
  const mid=()=>{const w=$('#stage').clientWidth;return o.sky!==0&&w>=520&&w<780};                    // 小图不挡画面的那几页，写上 sky:0
  [...o.steps,...Object.values(o.exps)].forEach(s=>{const c=s.cam;s.cam=()=>{
    const e=$('#inset'),b=$('#stage');if(e&&mid()&&val(s.inset)){const h=e.hidden;e.hidden=false;if(e.getBoundingClientRect().top-b.getBoundingClientRect().top<b.clientHeight/3)AV.sky=.26;e.hidden=h}
    try{return c()}finally{AV.sky=0}}});
  X.start=()=>{
    try{if(root.THREE&&THREE.OrbitControls&&root.NV&&root.MV){X.S=o.build();X.S.refit=()=>X.sc().cam();$('#load').remove()}}catch(e){X.S=null;console.error(e)}
    if(!X.S)$('#load').textContent='3D 视图加载失败，公式、代码和读数仍可使用。';
    X.ctl=NV.steps({steps:o.steps,dots:$('#dots'),prev:$('#prev'),next:$('#next'),play:$('#play'),onGo:X.go,dwell:o.dwell||13});
    AV.route($('#route'),o.n);AV.copy($('#copy'),$('#code'));X.ctl.start();
    $('#ov').addEventListener('click',()=>{X.ctl.setPlay(false);X.ctl.go(0)});const r=$('#bReset');if(r)r.addEventListener('click',X.again);
    document.querySelectorAll('[data-try]').forEach(b=>b.addEventListener('click',()=>X.goExp(b.dataset.try)));return X;
  };
  return X;
};

/* ---------- 路线：做好的能点。内容在 armviz/route.js，每页和首页共用。here 是这一页的编号：层写数字，支线写 id ---------- */
AV.route=(el,here)=>{
  const e=NV.esc,all=[...(root.ROUTE||[]),...(root.BRANCH?[{h:'支线：可以穿插着做',items:root.BRANCH}]:[])];
  el.innerHTML=all.map(g=>`<h3>${e(g.h)}</h3>`+g.items.map(i=>{
    const at=i.n===here||i.id!==undefined&&i.id===here,n=typeof i.n==='number'?`第${i.n}层`:i.n,b=`<b>${n}</b><span><i>${e(i.t)}</i>：${e(i.q)}<em>${e(i.d)}${at?'（这一页）':''}</em><em>${e(i.l||'')}</em></span>`;
    return at?`<p class="here">${b}</p>`:i.href?`<a href="${i.href}">${b}</a>`:`<p class="soon">${b}</p>`}).join('')).join('');
};
})(typeof window!=='undefined'?window:this);
