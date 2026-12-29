/* armviz.js v0.1 — 「从一只杯子到具身 Agent」的主角和道具
 * 手臂（SO-101 的真尺寸：官方 URDF，Apache-2.0，TheRobotStudio/SO-ARM100）、杯子、水壶、盒子、相机、石板桌面、正着算和倒着算的运动学。
 * 依赖：three.js r128、nnviz.js、mvworld.js、armviz/lesson.js；影子手臂用 wireframe.js，动画画法用 pleintoon.js，没加载也能用。
 *
 * 坐标：算的时候用厘米，手臂底座是原点，x 向前，y 向左，z 向上，和 LeRobot、URDF 一样。
 *       画面里 1 个单位是 10 厘米：向前是画面的右边，向左是画面的里头，向上还是向上（AV.w 换过去，AV.un 换回来）。
 * 六个关节的顺序也和 LeRobot 一样：底座、肩、肘、腕、转腕、夹爪。前五个是度，夹爪是 0 到 100（0 合上，100 全张开）。
 */
(function(root){
'use strict';
const AV=root.AV,V3=AV.V3,clamp=AV.clamp,D2R=Math.PI/180;
AV.NAMES=['底座','肩','肘','腕','转腕','夹爪'];
AV.KEYS=['shoulder_pan','shoulder_lift','elbow_flex','wrist_flex','wrist_roll','gripper'];
AV.LIM=[[-110,110],[-100,100],[-96.8,96.8],[-95,95],[-157.2,162.8],[0,100]];
AV.C={man:0xF5B94A,bot:0x00F2A9,real:0xF0F9FF,bad:0xF43F5E,pos:0x38BDF8,neg:0xF97316,see:0xA78BFA,dim:0x64748B};   // 人、机器、真的、出错、正、负、看见的、陪衬
AV.w=(x,y,z=0)=>V3(x*.1,z*.1,-y*.1);
AV.un=p=>[p.x*10,-p.z*10,p.y*10];

/* ---------- 正着算：六个角度 → 夹爪在哪儿 ---------- */
// 三节：离转轴多远、多长、零位时朝哪（度）。从 URDF 量出来的，和按 URDF 一节一节乘矩阵比，差不到 0.02 毫米
const G=AV.GEO={px:3.8835,r0:3.0399,z0:11.66,L:[11.6,13.5,15.9423],a:[76.0323,2.2075,-2.8405]};
const GA=15.4,GB=2.1;                                                         // 夹住杯子时，杯子中心在手腕前面多远、离那片不动的夹爪那边偏多少（厘米）
AV.ROLL=90;                                                                   // 抓杯子时手腕转 90 度，两片夹爪一左一右
AV.fk=q=>{                                                                    // 返回手臂平面里的四个点 [r, z]，和指尖的 x y z（厘米）
  const s=[q[1],q[1]+q[2],q[1]+q[2]+q[3]],P=[[G.r0,G.z0]];
  for(let i=0;i<3;i++){const t=(G.a[i]-s[i])*D2R,[r,z]=P[i];P.push([r+G.L[i]*Math.cos(t),z+G.L[i]*Math.sin(t)])}
  const [r,z]=P[3],p=q[0]*D2R;return {P,r,x:G.px+r*Math.cos(p),y:-r*Math.sin(p),z,pitch:-s[2]};
};
AV.grip=q=>{                                                                  // 两片夹爪中间那一点：杯子该在的地方
  const s=-(q[1]+q[2]+q[3])*D2R,W=AV.fk(q).P[2],b=GB*Math.cos(q[4]*D2R),v=GB*Math.sin(q[4]*D2R),r=W[0]+GA*Math.cos(s)-b*Math.sin(s),p=q[0]*D2R;
  return [G.px+r*Math.cos(p)+v*Math.sin(p),-r*Math.sin(p)+v*Math.cos(p),W[1]+GA*Math.sin(s)+b*Math.cos(s)];
};
/* ---------- 倒着算：想让夹爪到哪儿 → 六个角度 ---------- */
// pitch 夹爪朝哪（0 平着往前，−90 朝正下方）；o：grip 按两片夹爪中间算（默认按指尖）、low 肘朝下的那种解、roll、g
// 够不着就尽量伸过去，返回的数组带 ok
AV.ik=(x,y,z,pitch=-90,o={})=>{
  const roll=o.roll===undefined?(o.grip?AV.ROLL:0):o.roll,v=o.grip?GB*Math.sin(roll*D2R):0,b0=o.grip?GB*Math.cos(roll*D2R):0,[L3,a3]=o.grip?[Math.hypot(GA,b0),Math.atan2(b0,GA)/D2R]:[G.L[2],G.a[2]],t3=(a3+pitch)*D2R;
  const dx=x-G.px,R0=Math.hypot(dx,y),R=Math.sqrt(Math.max(1e-9,R0*R0-v*v)),q1=-(Math.atan2(y,dx)-Math.asin(clamp(v/Math.max(R0,1e-6),-1,1)))/D2R;
  let wr=R-L3*Math.cos(t3)-G.r0,wz=z-L3*Math.sin(t3)-G.z0;const [l1,l2]=G.L,d=Math.hypot(wr,wz),far=l1+l2-1e-6,ok=d<=far&&d>=Math.abs(l1-l2);
  const k=ok?1:(d>far?far:Math.abs(l1-l2)+1e-6)/d;wr*=k;wz*=k;const D=d*k;
  const c=clamp((D*D-l1*l1-l2*l2)/(2*l1*l2),-1,1),b=Math.acos(c)*(o.low?1:-1),th1=Math.atan2(wz,wr)-Math.atan2(l2*Math.sin(b),l1+l2*Math.cos(b)),th2=th1+b;
  const q2=G.a[0]-th1/D2R,q3=G.a[1]-th2/D2R-q2,q4=-pitch-q2-q3,q=[q1,q2,q3,q4,roll,o.g===undefined?60:o.g];
  q.ok=ok&&q.every((v,i)=>v>=AV.LIM[i][0]-1e-9&&v<=AV.LIM[i][1]+1e-9);return q;
};
AV.lerp=(a,b,k)=>a.map((v,i)=>v+(b[i]-v)*k);
AV.HOME=[0,-62,72,62,90,20];                                                   // 待机：手臂收着，夹爪朝下
AV.CUP={r0:2.5,r1:3.3,h:8,hold:4.6};                                          // 纸杯：底半径、口半径、高、夹在多高（厘米）

/* ---------- 材质：动画画法的主角；没有 pleintoon 就用普通的 ---------- */
const mat=(S,c,o={})=>AV.cel(S)?root.PT.toon(new THREE.Color(c),{rim:1.4,stroke:1.1,...o}):new THREE.MeshLambertMaterial({color:c,side:o.double?THREE.DoubleSide:THREE.FrontSide});
AV.mat=mat;
const TC=()=>AV._tc||(AV._tc=new THREE.Color());
AV.paint=(m,c)=>{const k=TC().set(c),u=m.material.uniforms;if(u&&u.uColor)u.uColor.value.set(k.r,k.g,k.b);else m.material.color.copy(k);return m};      // 换一个部件的颜色，两种材质都行
// 两头是圆的一块板：从 (0,0) 到 (L,0)，厚 t，带一点倒角
const plate=(L,r0,r1,t)=>{
  const s=new THREE.Shape(),a=Math.asin(clamp((r0-r1)/L,-1,1)),n=10;
  for(let i=0;i<=n;i++){const u=Math.PI/2-a+(Math.PI+2*a)*i/n;s[i?'lineTo':'moveTo'](r0*Math.cos(u),r0*Math.sin(u))}
  for(let i=0;i<=n;i++){const u=-Math.PI/2+a+(Math.PI-2*a)*i/n;s.lineTo(L+r1*Math.cos(u),r1*Math.sin(u))}
  const g=new THREE.ExtrudeGeometry(s,{depth:t-.03,bevelEnabled:true,bevelThickness:.015,bevelSize:.015,bevelSegments:2,curveSegments:8});g.translate(0,0,-t/2+.015);return g;
};
const box=(w,h,d,x=0,y=0,z=0)=>new THREE.BoxGeometry(w,h,d).translate(x,y,z);
const disc=(r,t,x=0,y=0,z=0)=>new THREE.CylinderGeometry(r,r,t,26).rotateX(Math.PI/2).translate(x,y,z);
const poly=(pts,t,z=0)=>{const s=new THREE.Shape(pts.map(p=>new THREE.Vector2(...p))),g=new THREE.ExtrudeGeometry(s,{depth:t-.03,bevelEnabled:true,bevelThickness:.015,bevelSize:.012,bevelSegments:1});g.translate(0,0,z-t/2+.015);return g};

/* ---------- 手臂 ---------- */
// o：group、at（底座放哪，画面坐标）、ghost（影子手臂：只剩网格线，机器打算去的样子）、color（影子的颜色）、jaw（夹爪颜色，默认薄荷绿）、body、q、scale
// A.set(q) 立刻摆好；A.q 现在的角度；A.tip() 指尖、A.mid() 两片夹爪中间（画面坐标）；A.joint(i) 第 i 个关节在哪；A.lit(i) 只亮第 i 个电机；A.hold(东西) 夹住，跟着走
AV.arm=(S,o)=>{
  const R=new THREE.Group(),ms=[],gc=o.color===undefined?AV.C.bot:o.color,body=o.body||0xDCE5F2,dark=0x33415E,jaw=o.jaw===undefined?AV.C.bot:o.jaw;
  R.position.copy(o.at||V3(0,0,0));if(o.scale)R.scale.setScalar(o.scale);S.add(o.group,R);
  const mk=(par,g,c,opt)=>{
    let m;if(o.ghost){m=new THREE.Mesh(g,new THREE.MeshLambertMaterial({color:gc,side:THREE.DoubleSide}));if(AV.net(S,m,{color:gc,width:o.width||1.3}))m.userData.wireEdges='sharp';else Object.assign(m.material,{transparent:true,opacity:.22,depthWrite:false})}
    else m=new THREE.Mesh(g,mat(S,c,opt));par.add(m);ms.push(m);return m;
  };
  const node=(par,x,y,z=0)=>{const n=new THREE.Group();n.position.set(x,y,z);par.add(n);return n},servo=[];
  const sv=(par,i,g,horn)=>{servo[i]=[mk(par,g,dark)];if(horn)servo[i].push(mk(par,horn,0x8FA3C4))};
  // 底座：一块板、一个立柱，里头是 1 号电机
  mk(R,box(1.12,.12,.92,.2,.06,0),0x8A97AF);mk(R,box(.62,.42,.62,.36,.33,0),body);
  sv(R,0,disc(.3,.12).rotateX(Math.PI/2).translate(G.px*.1,.6,0));
  const pan=node(R,G.px*.1,0),sh=node(pan,G.r0*.1,G.z0*.1);
  mk(pan,box(.56,.12,.6,.1,.72,0),body);mk(pan,poly([[-.12,.78],[.4,.78],[.5,1.2],[.3,1.34],[.12,1.2]],.08,.27),body);mk(pan,poly([[-.12,.78],[.4,.78],[.5,1.2],[.3,1.34],[.12,1.2]],.08,-.27),body);
  // 大臂：两片板夹着电机
  const up=sh,L=G.L.map(v=>v*.1);sv(up,1,box(.44,.3,.36,.02,0,0),disc(.17,.66));
  mk(up,plate(L[0],.21,.19,.07).translate(0,0,.23),body);mk(up,plate(L[0],.21,.19,.07).translate(0,0,-.23),body);mk(up,box(.36,.2,.4,L[0]*.52,0,0),body);
  const el=node(up,L[0],0);sv(el,2,box(.42,.3,.34,0,0,0),disc(.155,.6));
  mk(el,plate(L[1],.18,.16,.06).translate(0,0,.2),body);mk(el,plate(L[1],.18,.16,.06).translate(0,0,-.2),body);mk(el,box(.5,.17,.36,L[1]*.5,0,0),body);
  // 手：腕、转腕、一片不动的夹爪、一片会动的
  const wr=node(el,L[1],0);sv(wr,3,box(.38,.28,.32,.02,0,0),disc(.14,.54));mk(wr,box(.24,.3,.3,.3,0,0),body);
  const hand=node(wr,0,0);sv(hand,4,disc(.17,.14).rotateY(Math.PI/2).translate(.5,0,0));
  mk(hand,box(.2,.44,.42,.66,.02,0),body);sv(hand,5,box(.3,.24,.38,.84,.16,0),disc(.13,.44,.845,.202,0));
  mk(hand,poly([[.72,-.2],[1.0,-.19],[1.3,-.19],[1.6,-.13],[1.6,-.09],[1.3,-.085],[1.02,-.06],[.76,.06]],.3),jaw);
  const jw=node(hand,.845,.202);
  mk(jw,poly([[-.1,.1],[.06,.13],[.4,-.02],[.76,-.22],[.75,-.28],[.42,-.19],[.1,-.12],[-.08,-.1]],.28),jaw);
  const wrist=wr,A={g:R,ms,servo,q:[0,0,0,0,0,0],held:null,node:{pan,sh,el,wr,hand,jw}},tmp=V3();
  A.set=q=>{
    A.q=q.slice();pan.rotation.y=-q[0]*D2R;const a1=G.a[0]-q[1],a2=G.a[1]-q[1]-q[2],a3=-(q[1]+q[2]+q[3]);
    sh.rotation.z=a1*D2R;el.rotation.z=(a2-a1)*D2R;wrist.rotation.z=(a3-a2)*D2R;hand.rotation.x=-q[4]*D2R;jw.rotation.z=1.1*q[5]*D2R;
    if(A.held){R.updateMatrixWorld(true);A.held.carry(A)}return A;
  };
  A.at=(n,x,y,z=0)=>{R.updateMatrixWorld(true);return n.localToWorld(V3(x,y,z))};
  A.tip=()=>A.at(hand,1.592,-.079);A.mid=()=>A.at(hand,1.54,.21);
  A.joint=i=>[()=>A.at(R,G.px*.1,.62),()=>A.at(sh,0,0),()=>A.at(el,0,0),()=>A.at(wr,0,0),()=>A.at(hand,.5,0),()=>A.at(hand,.845,.202)][i]();
  A.lit=i=>servo.forEach((a,k)=>a.forEach(m=>{const on=k===i,c=on?AV.C.man:m===a[0]?dark:0x8FA3C4;if(!o.ghost)AV.paint(m,c)}));
  A.tint=c=>{if(o.ghost)ms.forEach(m=>{m.userData.wireColor=c;m.material.color.set(c)})};
  A.hold=c=>{A.held=c;if(c)c.grab(A)};A.drop=()=>{const c=A.held;A.held=null;return c};
  return A.set(o.q||AV.HOME);
};

/* ---------- 杯子、水壶、盒子、相机 ---------- */
// 纸杯：C.put(x, y, z)（厘米，杯底中心）；C.p 现在在哪；C.tip(度, 朝哪) 倒下去；被夹住时跟着夹爪走
AV.cup=(S,o)=>{
  const q=o.size||1,K=AV.CUP,g=new THREE.Group(),r0=K.r0*.1*q,r1=K.r1*.1*q,h=K.h*.1*q,prof=[[0,0],[r0,0],[r0+(r1-r0)*.98,h*.98],[r1+.012,h],[r1-.02,h],[r0-.03,.03],[0,.03]].map(a=>new THREE.Vector2(...a));
  const add=(geo,c,opt)=>{const m=new THREE.Mesh(geo,o.ghost?new THREE.MeshLambertMaterial({color:c,side:THREE.DoubleSide}):mat(S,c,opt));if(o.ghost)if(AV.net(S,m,{color:o.color||AV.C.bot,width:1.2}))m.userData.wireEdges='quad';else Object.assign(m.material,{transparent:true,opacity:.25});g.add(m);return m};
  add(new THREE.LatheGeometry(prof,o.ghost?14:30),o.color||0xF3F6FB,{double:true});
  const rr=k=>r0+(r1-r0)*k+.006;if(!o.ghost)add(new THREE.CylinderGeometry(rr(.62),rr(.3),h*.32,30,1,true).translate(0,h*.46,0),o.band===undefined?0x3BA7F0:o.band,{double:true});
  const at=o.at||V3(0,0,0);S.add(o.group,g);
  const C={g,p:[0,0,0],h,off:null};
  C.put=(x,y,z=0)=>{C.p=[x,y,z];g.position.copy(at).add(AV.w(x,y,z));g.quaternion.identity();return C};
  C.lay=(deg,dir=0)=>{g.rotation.set(0,0,0);g.position.y=at.y+C.p[2]*.1+r1*Math.sin(Math.abs(deg)*D2R)*.92;g.rotateOnWorldAxis(V3(Math.sin(dir),0,Math.cos(dir)),deg*D2R);return C};       // 倒下：往 dir 方向歪 deg 度
  C.grab=A=>{const m=A.mid();C.off=[C.p[0]-AV.un(m.clone().sub(at))[0],C.p[1]-AV.un(m.clone().sub(at))[1],C.p[2]-AV.un(m.clone().sub(at))[2]]};
  C.carry=A=>{const u=AV.un(A.mid().sub(at));C.put(u[0]+C.off[0],u[1]+C.off[1],u[2]+C.off[2])};
  C.top=()=>g.position.clone().add(V3(0,h+.3,0));
  return C.put(...(o.p||[24,0,0]));
};
// 水壶：挡在中间的那个。o：p（厘米）、size
AV.kettle=(S,o)=>{
  const g=new THREE.Group(),add=(geo,c,opt)=>{const m=new THREE.Mesh(geo,mat(S,c,opt));g.add(m);return m},P=a=>a.map(v=>new THREE.Vector2(...v));
  add(new THREE.LatheGeometry(P([[0,0],[.5,0],[.56,.06],[.6,.3],[.55,.62],[.4,.86],[.24,.95],[0,.97]]),34),o.color||0xE07A5F);
  add(new THREE.LatheGeometry(P([[0,.95],[.24,.95],[.22,1.0],[.06,1.05],[.05,1.1],[.09,1.16],[0,1.2]]),24),0x33415E);
  const tube=(a,r,c)=>add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(a.map(v=>V3(...v))),24,r,10),c);
  tube([[.5,.3,0],[.78,.42,0],[.86,.66,0],[1.0,.82,0]],.075,o.color||0xE07A5F);tube([[-.36,.86,0],[-.5,1.2,0],[0,1.42,0],[.5,1.2,0],[.36,.86,0]],.045,0x33415E);
  g.rotation.y=o.turn===undefined?.9:o.turn;g.scale.setScalar(o.size||.78);S.add(o.group,g);
  const K={g,r:.6*(o.size||.78)*10,p:[0,0],put(x,y){K.p=[x,y];g.position.copy(AV.w(x,y,0));return K}};return K.put(...(o.p||[0,0]));
};
// 没盖的盒子。o：p（厘米，底面中心）、w d h（厘米）、color
AV.crate=(S,o)=>{
  const w=(o.w||12)*.1,d=(o.d||12)*.1,h=(o.h||6)*.1,t=.07,g=new THREE.Group(),c=o.color||0x7C8DB5;
  [[w,t,d,0,t/2,0],[w,h,t,0,h/2,d/2-t/2],[w,h,t,0,h/2,-d/2+t/2],[t,h,d-2*t,w/2-t/2,h/2,0],[t,h,d-2*t,-w/2+t/2,h/2,0]].forEach(b=>g.add(new THREE.Mesh(box(...b),mat(S,c))));
  const p=o.p||[10,20];g.position.copy(AV.w(p[0],p[1],0));S.add(o.group,g);
  return {g,p,w:w*10,d:d*10,h:h*10,has:(x,y)=>Math.abs(x-p[0])<w*5-AV.CUP.r0*.6&&Math.abs(y-p[1])<d*5-AV.CUP.r0*.6,top:()=>g.position.clone().add(V3(0,h+.12,0))};
};
// 相机：一个小盒子加镜头，四条线画出它看得见多大一块
AV.cam=(S,o)=>{
  const g=new THREE.Group();[[box(.3,.2,.2),0x33415E],[disc(.075,.12).rotateY(0).translate(0,0,.13),0x0E1729],[disc(.05,.02).translate(0,0,.2),0xA78BFA]].forEach(([a,c])=>g.add(new THREE.Mesh(a,mat(S,c))));
  const at=o.at,to=o.to,ln=AV.bars(S,{group:o.cone||o.group,n:8,size:.014,color:o.color||AV.C.see,opacity:.55});
  S.add(o.group,g);const C={g,at:at.clone(),to:to.clone()};
  C.aim=(a,b,hw=o.hw||1.6,hd=o.hd||1.2)=>{C.at.copy(a);C.to.copy(b);g.position.copy(a);g.lookAt(b);const cs=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>V3(b.x+i*hw,b.y,b.z+j*hd));cs.forEach((p,i)=>{ln.set(i,a,p);ln.set(4+i,p,cs[(i+1)%4])});ln.end(8);return C};
  return C.aim(at,to);
};

/* ---------- 六个数：一块小石板上六根石柱，高低看大小，冰蓝是正、琥珀橙是负 ---------- */
// o：group、x z（石板中心）、row（true 就横着排，窄屏用）、gap、scale（多大算满高）。N.set(q)、N.on(i) 哪个亮（-1 都不亮）
AV.six=(S,o)=>{
  const id=o.group,g=o.gap||.66,row=o.row,x=o.x,z=o.z||0,y=o.y||0,at=i=>row?[x+(i-2.5)*g,y,z]:[x,y,z+(i-2.5)*g];
  MV.island(S,{group:id,x,y:y-.02,z,w:row?6*g+.15:.8,d:row?.8:6*g+.15});
  const P=AV.NAMES.map((n,i)=>MV.pillar(S,{group:id,at:at(i),size:.34,scale:o.scale||90,maxH:o.maxH||1.05,min:.05,delay:.05*i,value:0})),nm=o.names||AV.NAMES;
  const A=nm.map((n,i)=>{const [a,b,c]=at(i);return row?S.label(n,[a,b-.02,c+.62],{group:id,cls:'sm'}):S.label('',[a+1.05,b+.02,c],{group:id})}),B=row?nm.map((n,i)=>{const [a,b,c]=at(i);return S.label('',[a,b-.02,c+.95],{group:id,cls:'num'})}):null;let lit=-2,last=[];
  const N={P,box:row?AV.b3(x-3*g-.1,x+3*g+.1,y-.1,y+1,z-.4,z+1.05):AV.b3(x-.45,x+1.75,y-.1,y+1,z-3*g-.1,z+3*g+.1),set(q){q.forEach((v,i)=>{P[i].set(v);const s=i<5?NV.fmt(v,1)+(row?'':'°'):Math.round(v)+'';if(last[i]!==s){last[i]=s;if(row)B[i].el.textContent=s;else A[i].el.innerHTML=`${nm[i]} <b>${s}</b>`}});return N},
    on(i){if(i!==lit){lit=i;A.forEach((l,k)=>l.el.style.color=k===i?'#F5B94A':'')}return N}};
  return N;
};

/* ---------- 石板桌面：悬在半空的一块石头，一格 5 厘米 ---------- */
// o：group、x0 x1 y0 y1（厘米）、foot（底下那几级，默认有）、marks（前后左右标多少厘米，默认标）
AV.desk=(S,o)=>{
  const id=o.group,x0=o.x0,x1=o.x1,y0=o.y0,y1=o.y1,w=(x1-x0)*.1,d=(y1-y0)*.1,cx=(x0+x1)*.05,cz=-(y0+y1)*.05,P=MV.palette;
  const I=MV.island(S,{group:id,x:cx,y:-.06,z:cz,w:w+.3,d:d+.3,top:'body'});
  const nx=Math.round((x1-x0)/5),nz=Math.round((y1-y0)/5),tl=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshLambertMaterial({color:0xffffff}),nx*nz),M=new THREE.Matrix4(),a=new THREE.Color(P.top),b=new THREE.Color(P.top2);tl.frustumCulled=false;
  for(let i=0;i<nx;i++)for(let j=0;j<nz;j++){M.makeScale(.468,.07,.468).setPosition((x0+5*i+2.5)*.1,-.035,-(y0+5*j+2.5)*.1);tl.setMatrixAt(i*nz+j,M);tl.setColorAt(i*nz+j,(i+j)%2?a:b)}
  S.add(id,tl);const T={x0,x1,y0,y1,I,tl,box:AV.b3(x0*.1-.1,x1*.1+.1,-.35,0,-y1*.1-.1,-y0*.1+.1),in:(x,y,m=0)=>x>=x0+m&&x<=x1-m&&y>=y0+m&&y<=y1-m};
  if(o.marks!==false){const g=o.lab||id;for(let v=Math.ceil(x0/10)*10;v<=x1;v+=10)if(v>0)S.label(v+(v+10>x1?' 厘米':''),[v*.1,0,-y0*.1+.34],{group:g,cls:'sm',minPPU:34})}
  T.paint=(f)=>{for(let i=0;i<nx;i++)for(let j=0;j<nz;j++){const c=f(x0+5*i+2.5,y0+5*j+2.5);tl.setColorAt(i*nz+j,c?a.clone().set(c):(i+j)%2?new THREE.Color(P.top):new THREE.Color(P.top2))}tl.instanceColor.needsUpdate=true};
  return T;
};
// 指到桌面上哪儿（厘米）
AV.on=(S,e,z=0)=>{const p=AV.hit(S,e,z*.1);return p?[p.x*10,-p.z*10]:null};

/* ---------- 放大的一块桌面：手臂跟前那一小块，画大了看。一格 1 厘米 ---------- */
// o：group、x z（石板中心，画面坐标）、k（1 厘米画多长）、u0 u1 v0 v1（厘米：横着是往前，往里是往左）、cell（一格几厘米，默认 1）
// B.at(u, v, h) 那一点在画面哪儿；B.un(p) 倒回来
AV.board=(S,o)=>{
  const {u0,u1,v0,v1,k}=o,id=o.group,W=(u1-u0)*k,Dp=(v1-v0)*k,x=o.x,z=o.z,y=o.y||0,c=o.cell||1,nu=Math.round((u1-u0)/c),nv=Math.round((v1-v0)/c);
  MV.island(S,{group:id,x,y:y-.06,z,w:W+.24,d:Dp+.24,top:'body'});const tl=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshLambertMaterial({color:0xffffff}),nu*nv),M=new THREE.Matrix4(),a=new THREE.Color(0x3C4760),b=new THREE.Color(0x465270);tl.frustumCulled=false;
  const B={W,D:Dp,k,at:(u,v,h=0)=>V3(x-W/2+(u-u0)*k,y+h,z+Dp/2-(v-v0)*k),un:p=>[u0+(p.x-x+W/2)/k,v0+(z+Dp/2-p.z)/k],box:AV.b3(x-W/2-.12,x+W/2+.12,y-.2,y+.3,z-Dp/2-.12,z+Dp/2+.12),in:(u,v)=>u>=u0&&u<=u1&&v>=v0&&v<=v1};
  for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){const p=B.at(u0+(i+.5)*c,v0+(j+.5)*c,-.035);M.makeScale(c*k-.02,.07,c*k-.02).setPosition(p.x,p.y,p.z);tl.setMatrixAt(i*nv+j,M);tl.setColorAt(i*nv+j,(i+j)%2?a:b)}
  S.add(id,tl);return B;
};
/* ---------- 一片箭头：站在这儿，它会往哪走 ---------- */
// o：group、board、n 最多几个、size。F.set(i, u, v, du, dv, 颜色, 多大)、F.end(n)
AV.flow=(S,o)=>{
  const s=new THREE.Shape([[-.5,-.075],[.1,-.075],[.1,-.23],[.5,0],[.1,.23],[.1,.075],[-.5,.075]].map(a=>new THREE.Vector2(...a))),g=new THREE.ShapeGeometry(s).rotateX(-Math.PI/2),q=new THREE.InstancedMesh(g,new THREE.MeshBasicMaterial({color:0xffffff,side:THREE.DoubleSide,transparent:true,opacity:o.opacity||.95}),o.n),M=new THREE.Matrix4(),Q=new THREE.Quaternion(),Y=V3(0,1,0),c=new THREE.Color();q.frustumCulled=false;for(let i=0;i<o.n;i++)q.setColorAt(i,c.set(0xffffff));q.count=0;S.add(o.group,q);
  return {mesh:q,set(i,u,v,du,dv,col,k=1){const L=Math.hypot(du,dv);Q.setFromAxisAngle(Y,Math.atan2(dv,du));const s=(o.size||.3)*k*(L<1e-6?.001:1);q.setMatrixAt(i,M.compose(o.board.at(u,v,o.h||.03),Q,V3(s,1,s)));q.setColorAt(i,c.set(col))},end(n){q.count=n;q.instanceMatrix.needsUpdate=true;q.instanceColor.needsUpdate=true}};
};

/* ---------- 一段轨迹：一串小球加连线。L.set(点数组（画面坐标）, 颜色, 到第几个点为止, 淡出) ---------- */
AV.trail=(S,o)=>{
  const n=o.n||80,B=AV.bars(S,{group:o.group,n,size:o.size||.03,color:o.color===undefined?AV.C.bot:o.color,opacity:o.opacity}),K=o.dots?AV.balls(S,{group:o.group,n,r:o.dots,seg:12,glow:true,opacity:o.opacity}):null;
  return {B,K,set(p,c,upto=p.length){const m=Math.min(p.length,Math.max(0,upto),n);let k=0;for(let i=1;i<m;i++)B.set(k++,p[i-1],p[i],Array.isArray(c)?c[i]:c);B.end(k);if(K){for(let i=0;i<m;i++)K.set(i,p[i],Array.isArray(c)?c[i]:c);K.end(m)}return this}};
};
// 桌面上的圈：某个范围有多大
AV.ring=(S,o)=>{
  const m=new THREE.Mesh(new THREE.RingGeometry(.94,1,56).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:o.color||AV.C.bot,transparent:true,opacity:o.opacity||.9,side:THREE.DoubleSide,depthWrite:false}));S.add(o.group,m);
  return {m,set(x,y,r,c){m.position.copy(AV.w(x,y,.25));m.scale.setScalar(r*.1);if(c!==undefined)m.material.color.set(c);return this}};
};
/* ---------- 一个圈：看、想、做，转一圈回到看。每一层都有它，这一层盯着哪一段，哪一段就亮 ---------- */
// o：group、at（圆心，画面坐标）、r。W.go(p)：p 从 0 到 3，走到哪一段；W.say(看, 想, 做) 三个点旁边写什么；W.mid(文字) 圆心写什么
AV.WC=[0xA78BFA,0x00F2A9,0xF0F9FF];
AV.wheel=(S,o)=>{
  const g=new THREE.Group(),r=o.r||1,at=o.at,ang=[90,-30,-150].map(d=>d*D2R),P=ang.map(a=>V3(at.x+r*Math.cos(a),at.y+r*Math.sin(a),at.z)),nm=['看','想','做'],pad=.36/r;
  const N=P.map((p,i)=>{const m=new THREE.Mesh(new THREE.CylinderGeometry(.29,.29,.12,36).rotateX(Math.PI/2),new THREE.MeshLambertMaterial({color:AV.WC[i],emissive:AV.WC[i],emissiveIntensity:.05}));m.position.copy(p);g.add(m);return m});
  const arcs=ang.map((a,i)=>{const len=2*Math.PI/3-2*pad,m=new THREE.Mesh(new THREE.TorusGeometry(r,.03,8,30,len),new THREE.MeshBasicMaterial({color:0x475569}));m.position.copy(at);m.rotation.z=a-pad-len;g.add(m);
    const e=a-pad-len,c=new THREE.Mesh(new THREE.ConeGeometry(.085,.2,14),m.material);c.position.set(at.x+r*Math.cos(e),at.y+r*Math.sin(e),at.z);c.rotation.z=e+Math.PI;g.add(c);return m});
  const run=new THREE.Mesh(new THREE.SphereGeometry(.075,16,12),new THREE.MeshBasicMaterial({color:AV.C.bot}));g.add(run);S.add(o.group,g);
  P.forEach((p,i)=>S.label(nm[i],[p.x,p.y,p.z+.08],{group:o.group,cls:'mid wh'}));
  const off=o.off||[[0,.5],[.42,-.74],[-.42,-.74]],T=P.map((p,i)=>S.label('',[p.x+off[i][0],p.y+off[i][1],p.z],{group:o.group,cls:'sm'})),C=S.label('',[at.x,at.y,at.z],{group:o.group,cls:'sm'});
  const W={g,P,at,r,go(p,still){p=((p%3)+3)%3;const i=Math.floor(p);N.forEach((m,k)=>{const on=!still&&k===i;m.material.emissiveIntensity=on?.55:.05;m.scale.setScalar(on?1.14:1)});const a=ang[0]-p*2*Math.PI/3;run.position.set(at.x+r*Math.cos(a),at.y+r*Math.sin(a),at.z+.1);run.visible=!still;return W},
    say(...t){t.forEach((s,i)=>{if(s!==undefined&&T[i].el.innerHTML!==s)T[i].el.innerHTML=s});return W},mid(s){if(C.el.innerHTML!==s)C.el.innerHTML=s;return W},
    only(on){N.forEach((m,k)=>m.material.color.set(!on||on.includes(k+1)?AV.WC[k]:0x3A465E));return W}};
  return W.go(0,true);
};
})(typeof window!=='undefined'?window:this);
