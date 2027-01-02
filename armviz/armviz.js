/* armviz.js v0.4 — 「从一只杯子到具身 Agent」的主角和道具
 * 手臂（SO-101 的真尺寸：官方 URDF，Apache-2.0，TheRobotStudio/SO-ARM100）、杯子、水壶、盒子、相机、现拍画面的两台相机、石板桌面、罩在桌面上的一张网、看得见旋钮的小网络、桌上的刻度圈、一站接一站的石桥、正着算和倒着算的运动学。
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
// A.set(q) 立刻摆好；A.q 现在的角度；A.tip() 指尖、A.mid() 两片夹爪中间（画面坐标）；A.joint(i) 第 i 个关节在哪；A.lit(i) 只亮第 i 个电机；A.by(颜色) 夹爪换颜色：谁在带着它；A.hold(东西) 夹住，跟着走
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
  const claw=[mk(hand,poly([[.72,-.2],[1.0,-.19],[1.3,-.19],[1.6,-.13],[1.6,-.09],[1.3,-.085],[1.02,-.06],[.76,.06]],.3),jaw)];
  const jw=node(hand,.845,.202);
  claw.push(mk(jw,poly([[-.1,.1],[.06,.13],[.4,-.02],[.76,-.22],[.75,-.28],[.42,-.19],[.1,-.12],[-.08,-.1]],.28),jaw));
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
  let cl=jaw;A.by=c=>{if(!o.ghost&&c!==cl){cl=c;claw.forEach(m=>AV.paint(m,c))}return A};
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

/* ---------- 两台真相机：桌上什么样，当场拍下来。一台在上面朝下看，像张地图；一台装在手腕上，跟着手走 ---------- */
// o：arm（手腕那台装在它手上）、group（只拍这一组里的东西，别的一概看不见；先把东西都放进这一组，再装相机）、x（上面那台对着哪儿，画面坐标）
// E.rt(宽, 高) 新建一张底片（底片.texture 能当贴图）；E.shoot(E.up 或 E.wrist, 底片, [x, y, 宽, 高]) 拍一张，最后一项是只拍进底片的哪一格；E.read(底片, 宽, 高) 每个点的红绿蓝
AV.eyes=(S,o)=>{
  const objs=S.group(o.group).objs.slice(),R=S.renderer,x=o.x===undefined?1.25:o.x,up=new THREE.PerspectiveCamera(2*Math.atan(1.85/7.5)/D2R,4/3,.1,60),wrist=new THREE.PerspectiveCamera(72,4/3,.03,30),hand=o.arm.node.hand,p=V3(.93,.05,.72),eye=new THREE.Group();
  objs.forEach(v=>v.traverse(m=>m.layers.enable(1)));S.scene.traverse(v=>{if(v.isLight)v.layers.enable(1)});up.layers.set(1);wrist.layers.set(1);      // 相机只看得见 1 号图层
  up.position.set(x,7.5,0);up.up.set(0,0,-1);up.lookAt(x,0,0);wrist.position.copy(p);wrist.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(p,V3(1.6,.06,0),V3(0,0,1)));hand.add(wrist);
  eye.add(new THREE.Mesh(box(.15,.17,.15),mat(S,0x33415E)),new THREE.Mesh(new THREE.CylinderGeometry(.05,.05,.06,18).rotateX(Math.PI/2).translate(0,0,-.1),mat(S,AV.C.see)));eye.position.set(.86,.05,.8);eye.quaternion.copy(wrist.quaternion);hand.add(eye,new THREE.Mesh(box(.06,.06,.5,.8,.05,.5),mat(S,0x33415E)));
  return {up,wrist,rt:(w,h)=>R.capabilities.isWebGL2?new THREE.WebGLMultisampleRenderTarget(w,h):new THREE.WebGLRenderTarget(w,h),
    shoot(c,rt,cell){objs.forEach(v=>v.visible=true);if(cell){rt.viewport.set(...cell);rt.scissor.set(...cell);rt.scissorTest=true}R.setRenderTarget(rt);R.render(S.scene,c);R.setRenderTarget(null)},
    read(rt,w,h){const a=new Uint8Array(w*h*4);R.readRenderTargetPixels(rt,0,0,w,h,a);return a}};      // 从最下面一排往上数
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

/* ---------- 一格一格的小石板，想涂哪块涂哪块 ---------- */
// o：group、nu nv（横几块、竖几块）、at(i, j) 第几块的中心（画面坐标）、w h d（一块多大）、color(i, j) 本来什么颜色
// T.paint((i, j) => 颜色)，不给颜色就变回本来的
AV.tiles=(S,o)=>{
  const {nu,nv}=o,q=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshLambertMaterial({color:0xffffff}),nu*nv),M=new THREE.Matrix4(),c=new THREE.Color();q.frustumCulled=false;
  for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){const p=o.at(i,j);M.makeScale(o.w,o.h,o.d).setPosition(p.x,p.y,p.z);q.setMatrixAt(i*nv+j,M);q.setColorAt(i*nv+j,c.set(o.color(i,j)))}
  S.add(o.group,q);return {mesh:q,paint(f){for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){const k=f(i,j);q.setColorAt(i*nv+j,c.set(k===undefined||k===null?o.color(i,j):k))}q.instanceColor.needsUpdate=true;return this}};
};
/* ---------- 放大的一块桌面：手臂跟前那一小块，画大了看。一格 1 厘米 ---------- */
// o：group、x z（石板中心，画面坐标）、k（1 厘米画多长）、u0 u1 v0 v1（厘米：横着是往前，往里是往左）、cell（一格几厘米，默认 1）
// B.at(u, v, h) 那一点在画面哪儿；B.un(p) 倒回来；B.paint((u, v) => 颜色) 给每一格涂颜色
AV.board=(S,o)=>{
  const {u0,u1,v0,v1,k}=o,id=o.group,W=(u1-u0)*k,Dp=(v1-v0)*k,x=o.x,z=o.z,y=o.y||0,c=o.cell||1,nu=Math.round((u1-u0)/c),nv=Math.round((v1-v0)/c);
  MV.island(S,{group:id,x,y:y-.06,z,w:W+.24,d:Dp+.24,top:'body'});
  const B={W,D:Dp,k,u0,u1,v0,v1,at:(u,v,h=0)=>V3(x-W/2+(u-u0)*k,y+h,z+Dp/2-(v-v0)*k),un:p=>[u0+(p.x-x+W/2)/k,v0+(z+Dp/2-p.z)/k],box:AV.b3(x-W/2-.12,x+W/2+.12,y-.2,y+.3,z-Dp/2-.12,z+Dp/2+.12),in:(u,v)=>u>=u0&&u<=u1&&v>=v0&&v<=v1};
  B.tl=AV.tiles(S,{group:id,nu,nv,at:(i,j)=>B.at(u0+(i+.5)*c,v0+(j+.5)*c,-.035),w:c*k-.02,h:.07,d:c*k-.02,color:(i,j)=>(i+j)%2?0x3C4760:0x465270});
  B.paint=f=>{B.tl.paint((i,j)=>f(u0+(i+.5)*c,v0+(j+.5)*c));return B};return B;
};
/* ---------- 一张网，罩在放大的那块桌面上：底下每个位置，它猜的那个数有多大，网就有多高 ---------- */
// o：group、board、nu nv（横几格、竖几格）、size（线多粗）、pad（四边往里收几厘米）。N.set((u, v) => [多高, 颜色])
AV.sheet=(S,o)=>{
  const b=o.board,nu=o.nu||8,nv=o.nv||12,p=o.pad===undefined?.5:o.pad,L=AV.bars(S,{group:o.group,n:nu*(nv+1)+nv*(nu+1),size:o.size||.018,opacity:o.opacity}),U=i=>b.u0+p+(b.u1-b.u0-2*p)*i/nu,V=j=>b.v0+p+(b.v1-b.v0-2*p)*j/nv,G=[],ca=new THREE.Color(),cb=new THREE.Color();
  return {L,set(f){for(let i=0;i<=nu;i++)for(let j=0;j<=nv;j++){const [h,c]=f(U(i),V(j));G[i*(nv+1)+j]=[b.at(U(i),V(j),h),c]}let k=0;const seg=(a,q)=>L.set(k++,a[0],q[0],ca.set(a[1]).lerp(cb.set(q[1]),.5).getHex());
    for(let i=0;i<=nu;i++)for(let j=0;j<=nv;j++){const a=G[i*(nv+1)+j];if(i<nu)seg(a,G[(i+1)*(nv+1)+j]);if(j<nv)seg(a,G[i*(nv+1)+j+1])}L.end(k);return this}};
};
/* ---------- 一张小网络，旋钮都看得见：几列圆点，点和点之间连着线，一根线就是一个旋钮 ---------- */
// o：group、at（正中，画面坐标）、n:[2,16,16,4] 每列几个点、w h（多宽多高）、tilt（往后仰多少，默认迎着镜头）
// W.set(旋钮 [第 1 层的线, 第 2 层, …], 每列各亮多少)：线粗是拧得大，冰蓝是正、琥珀橙是负；W.at(第几列, 第几个) 那个点在哪
AV.web=(S,o)=>{
  const n=o.n,m=n.length,w=o.w||3,h=o.h||2.4,t=o.tilt===undefined?-.72:o.tilt,q=new THREE.Quaternion().setFromAxisAngle(V3(1,0,0),t),at=(l,i)=>V3(-w/2+w*l/(m-1),h*(.5-(n[l]>1?i/(n[l]-1):.5))*(n[l]<8?(o.few||.62):1),0).applyQuaternion(q).add(o.at);
  let c=0;for(let l=1;l<m;l++)c+=n[l-1]*n[l];const L=AV.bars(S,{group:o.group,n:c,size:.012}),K=AV.balls(S,{group:o.group,n:n.reduce((a,b)=>a+b,0),r:o.r||.06,seg:14,glow:true}),pos=new THREE.Color(AV.C.pos),neg=new THREE.Color(AV.C.neg),dim=new THREE.Color(0x1B2740),hi=new THREE.Color(0xF0F9FF),out=new THREE.Color(AV.C.bot),tc=new THREE.Color(),P=n.map((k,l)=>[...Array(k)].map((_,i)=>at(l,i)));
  return {at:(l,i)=>P[l][i].clone(),set(W,A){let k=0,b=0;for(let l=1;l<m;l++){let mx=1e-9;for(const v of W[l-1])mx=Math.max(mx,Math.abs(v));for(let i=0;i<n[l-1];i++)for(let j=0;j<n[l];j++){const v=W[l-1][i*n[l]+j]/mx,g=Math.abs(v),a=clamp(Math.abs(A[l-1][i]),0,1);L.set(k++,P[l-1][i],P[l][j],tc.copy(dim).lerp(v>0?pos:neg,Math.min(1,g*(.25+.95*a))).getHex(),.006+.026*g)}}L.end(k);
    for(let l=0;l<m;l++)for(let i=0;i<n[l];i++){const a=clamp(Math.abs(A[l][i]),0,1);K.set(b++,P[l][i],tc.set(0x475569).lerp(l===m-1?out:hi,.15+.85*a).getHex(),l===0||l===m-1?1.5:.7+.55*a)}K.end(b);return this}};
};
/* ---------- 一片箭头：站在这儿，它会往哪走 ---------- */
// o：group、board、n 最多几个、size。F.set(i, u, v, du, dv, 颜色, 多大)、F.end(n)
AV.flow=(S,o)=>{
  const s=new THREE.Shape([[-.5,-.075],[.1,-.075],[.1,-.23],[.5,0],[.1,.23],[.1,.075],[-.5,.075]].map(a=>new THREE.Vector2(...a))),g=new THREE.ShapeGeometry(s).rotateX(-Math.PI/2),q=new THREE.InstancedMesh(g,new THREE.MeshBasicMaterial({color:0xffffff,side:THREE.DoubleSide,transparent:true,opacity:o.opacity||.95}),o.n),M=new THREE.Matrix4(),Q=new THREE.Quaternion(),Y=V3(0,1,0),c=new THREE.Color();q.frustumCulled=false;for(let i=0;i<o.n;i++)q.setColorAt(i,c.set(0xffffff));q.count=0;S.add(o.group,q);
  return {mesh:q,set(i,u,v,du,dv,col,k=1){const L=Math.hypot(du,dv);Q.setFromAxisAngle(Y,Math.atan2(dv,du));const s=(o.size||.3)*k*(L<1e-6?.001:1);q.setMatrixAt(i,M.compose(o.board.at(u,v,o.h||.03),Q,V3(s,1,s)));q.setColorAt(i,c.set(col))},end(n){q.count=n;q.instanceMatrix.needsUpdate=true;q.instanceColor.needsUpdate=true}};
};

/* ---------- 一圈刻度：平铺在桌上，套在底座外头。同一个方向，几圈尺子各读各的 ---------- */
// o：group、x z（圆心，画面坐标）、r（半径）、a0 a1（从几度到几度；和底座的角度一样，负的往左）、color、len（长刻度多长）、n（最多几条刻度）、nl（最多几个字）、cls
// R.set(长刻度 [[几度, 写什么], ...], 短刻度 [几度, ...])；R.at(几度, 半径, 多高) 那个方向上的一点
AV.dial=(S,o)=>{
  const id=o.group,x=o.x||0,z=o.z||0,y=o.y===undefined?.03:o.y,r=o.r,len=o.len||.13,col=o.color||0xF0F9FF,at=(a,q=r,h=y)=>V3(x+q*Math.cos(a*D2R),h,z+q*Math.sin(a*D2R));
  const arc=new THREE.Mesh(new THREE.RingGeometry(r-.011,r+.011,120,1,-o.a1*D2R,(o.a1-o.a0)*D2R).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:col,transparent:true,opacity:.6,side:THREE.DoubleSide,depthWrite:false}));arc.position.set(x,y,z);S.add(id,arc);
  const B=AV.bars(S,{group:id,n:o.n||90,size:.02,color:col}),L=[...Array(o.nl||9)].map(()=>S.label('',[0,0,0],{group:id,cls:o.cls||'num'})),ok=a=>a>=o.a0-1e-6&&a<=o.a1+1e-6;
  return {at,r,arc,L,set(big,small=[]){let k=0,j=0;big.forEach(([a,t,c])=>{if(!ok(a))return;B.set(k++,at(a),at(a,r+len),c||col,.026);const l=L[j++];if(!l)return;l.p.copy(at(a,r+len+(o.gap||.13)));if(l.el.textContent!==t)l.el.textContent=t;l.el.style.color=c?'#'+new THREE.Color(c).getHexString():''});
    for(;j<L.length;j++)if(L[j].el.textContent)L[j].el.textContent='';small.forEach(a=>{if(ok(a))B.set(k++,at(a),at(a,r+len*.55),col,.014)});B.end(k);return this}};
};
// 一块扇形，平铺在桌上：从几度到几度
AV.fan=(S,o)=>{
  const m=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({color:o.color||AV.C.bot,transparent:true,opacity:o.opacity||.22,side:THREE.DoubleSide,depthWrite:false}));m.position.set(o.x||0,o.y===undefined?.02:o.y,o.z||0);S.add(o.group,m);let k='';
  return {m,set(a0,a1,r0=o.r0||0,r1=o.r1){const s=[a0,a1,r0,r1].join();if(s===k)return this;k=s;m.geometry.dispose();m.geometry=new THREE.RingGeometry(r0,r1,40,1,-Math.max(a0,a1)*D2R,Math.max(1e-4,Math.abs(a1-a0)*D2R)).rotateX(-Math.PI/2);return this}};
};

/* ---------- 一座石桥：一站接一站，一个数从桥头走到桥尾，过一站换一副样子 ---------- */
// o：group、x y z（桥中间）、gap（两站隔多远）、st:[{n 站名, kind 站上立着什么：brain book snip gear servo eye}]
// Q.say(i, 牌子上写什么, {bad 出错了, was 本来该是几, dim 还没轮到, op 这一站干什么})；Q.flip(i) 翻一下牌；Q.ball(u) 亮球走到第几站（小数，null 收起来）；Q.on(i) 哪站亮着；Q.turn(弧度) 电机转；Q.snip(张多大, 剪没剪)；Q.at(i, 高) 那一站的位置
AV.bridge=(S,o)=>{
  const id=o.group,n=o.st.length,g=o.gap||1.16,x0=o.x-(n-1)*g/2,y=o.y||0,z=o.z,at=(i,h=0,d=0)=>V3(x0+i*g,y+h,z+d),W=Math.min(.98,g-.16),PQ=o.plaque||[.86,.36],st=[],B=AV.C;
  for(let i=0;i<n-1;i++){const m=MV.boxMesh(g-W+.12,.09,.44,MV.mat('step'),x0+(i+.5)*g,y-.07,z);MV.rise(S,id,m,.05*i+.1,1);const k=MV.boxMesh(.1,.2,.3,MV.mat('body'),x0+(i+.5)*g,y-.2,z);MV.rise(S,id,k,.05*i+.1,1)}
  const kit={                                                                  // 每一站立着的东西，朝镜头这边；原点在站台面上
    brain(q){const m=q.add(box(.44,.4,.36,0,.22,0),0x26334D),d=[];for(let a=0;a<3;a++)for(let b=0;b<3;b++)d.push(q.glow(new THREE.SphereGeometry(.03,10,8).translate(-.12+.12*a,.11+.11*b,.19),B.bot));return {tick(t,on){d.forEach((s,i)=>s.material.opacity=on?.45+.55*Math.max(0,Math.sin(t*5+i*2.1)):.28)}}},
    book(q){q.add(box(.24,.34,.05,0,.2,0).rotateY(.32).translate(-.12,0,.02),0xD9C7A0);q.add(box(.24,.34,.05,0,.2,0).rotateY(-.32).translate(.12,0,.02),0xD9C7A0);[.3,.22,.14].forEach(h=>[-1,1].forEach(s=>q.add(box(.15,.02,.02,0,h,.03).rotateY(-.32*s).translate(.12*s,0,.03),0x6B5B3E)));return {}},
    snip(q){const a=new THREE.Group(),b=new THREE.Group();[a,b].forEach((v,i)=>{v.position.set(0,.2,.03+.035*i);q.g.add(v);const s=i?-1:1;q.add(box(.05,.34,.025,0,.17,0),0xE2E8F0,v);q.add(new THREE.TorusGeometry(.065,.02,8,18).translate(.03*s,-.1,0),0xF43F5E,v);q.add(box(.04,.08,.025,0,-.02,0),0xE2E8F0,v)});return {set(w){a.rotation.z=w;b.rotation.z=-w}}},
    gear(q){const w=new THREE.Group();w.position.set(0,.25,0);q.g.add(w);q.add(new THREE.CylinderGeometry(.21,.21,.07,30).rotateX(Math.PI/2),0x8FA3C4,w);for(let i=0;i<16;i++){const t=i*Math.PI/8;q.add(box(.05,.05,.07).translate(.225,0,0).rotateZ(t),0x8FA3C4,w)}q.add(box(.035,.12,.03,0,.14,.045),B.man,w);q.add(disc(.05,.09),0x26334D,w);return {turn(a){w.rotation.z=-a}}},
    servo(q){q.add(box(.42,.3,.32,0,.16,0),0x33415E);const h=new THREE.Group();h.position.set(.08,.33,0);q.g.add(h);q.add(new THREE.CylinderGeometry(.12,.12,.05,24),0x8FA3C4,h);q.add(box(.24,.045,.07,.1,.03,0),B.man,h);return {turn(a){h.rotation.y=-a}}},
    eye(q){q.add(new THREE.TorusGeometry(.15,.032,10,26).translate(0,.29,0),B.see);q.add(box(.05,.16,.05,0,.07,0),B.see);const e=q.glow(new THREE.SphereGeometry(.06,16,12).translate(0,.29,0),B.see);return {tick(t,on){e.material.opacity=on?1:.4}}}
  };
  o.st.forEach((s,i)=>{
    const p=at(i);MV.island(S,{group:id,x:p.x,y,z,w:W,d:.98,delay:.06*i});
    const G=new THREE.Group();G.position.copy(at(i,0,-.2));MV.rise(S,id,G,.06*i+.12,.7);
    const q={g:G,add(geo,c,par){const m=new THREE.Mesh(geo,mat(S,c));(par||G).add(m);return m},glow(geo,c){const m=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color:c,transparent:true}));G.add(m);return m}},T=kit[s.kind](q)||{};
    const pl=new THREE.Group();pl.position.copy(at(i,.24,.33));MV.rise(S,id,pl,.06*i+.2,.7);const face=new THREE.Mesh(box(PQ[0],PQ[1],.06),new THREE.MeshLambertMaterial({color:0x1B2740})),rim=new THREE.Mesh(box(PQ[0]+.05,PQ[1]+.05,.04,0,0,-.012),new THREE.MeshLambertMaterial({color:0x5B6B8C}));pl.rotation.x=-.42;pl.add(face,rim);
    const f=at(i,.25,.38),L={v:S.label('',[f.x,f.y,f.z],{group:id,cls:'plq'}),n:S.label(s.n,[p.x,y-.05,z+.66],{group:id,cls:'sm'}),op:S.label('',[p.x,y-.08,z+1],{group:id,cls:'sm op1'}),was:S.label('',[p.x,y+.74,z-.2],{group:id,cls:'sm was'})};
    st.push({T,pl,face,rim,L,t:'',f0:-9,on:false,bad:false,dim:false});
  });
  const ball=new THREE.Mesh(new THREE.SphereGeometry(.075,18,14),new THREE.MeshBasicMaterial({color:B.bot}));S.add(id,ball);ball.scale.setScalar(.001);let u=null,lit=-1,sn=[.5,0],snAt=-9;
  const col=s=>{const c=s.bad?0x5A1B2C:s.dim?0x141C2E:s.on?0x123B3A:0x1B2740,r=s.bad?B.bad:s.dim?0x2A3650:s.on?B.bot:0x5B6B8C;s.face.material.color.set(c);s.rim.material.color.set(r)};
  const Q={at,st,box:AV.b3(x0-W/2-.05,x0+(n-1)*g+W/2+.05,y-.3,y+.8,z-.5,z+1.08),
    say(i,t,a={}){const s=st[i],put=(l,v)=>{v=v||'';if(l.el.innerHTML!==v)l.el.innerHTML=v};s.bad=!!a.bad;s.dim=!!a.dim;s.t=t;if(!(MV.clock()-s.f0<.2))put(s.L.v,t);put(s.L.op,a.dim?'':a.op);put(s.L.was,a.was);const c='lb plq'+(s.bad?' no':s.dim?' off':'');if(s.L.v.el.className!==c)s.L.v.el.className=c;s.L.n.el.style.opacity=s.dim?.45:1;col(s);return Q},
    flip(i){if(!MV.RM)st[i].f0=MV.clock();return Q},on(i){if(i!==lit){lit=i;st.forEach((s,k)=>{s.on=k===i;col(s)})}return Q},ball(v){u=v;return Q},turn(a,b){st.forEach(s=>s.T.turn&&s.T.turn(a));return Q},
    snip(w,hit){sn[0]=w;if(hit)snAt=MV.clock();return Q}};
  S.onFrame(now=>{
    if(u===null||u<0||u>n-1)ball.scale.setScalar(.001);else{const i=Math.floor(u),k=u-i;ball.scale.setScalar(1);ball.position.copy(at(u,.1+.16*Math.sin(Math.PI*k),.08))}
    st.forEach((s,i)=>{const k=(now-s.f0)/.42;if(k<1){s.pl.rotation.x=-.42+2*Math.PI*AV.smooth(k);s.L.v.el.style.opacity=k>.25&&k<.7?0:1;if(k>.45&&s.L.v.el.innerHTML!==s.t)s.L.v.el.innerHTML=s.t}else if(s.f0>0){s.f0=-9;s.pl.rotation.x=-.42;s.L.v.el.style.opacity=1;s.L.v.el.innerHTML=s.t}
      if(s.T.tick)s.T.tick(now,s.on||lit<0);if(s.T.set){const q=clamp((now-snAt)/.32,0,1);s.T.set(sn[0]*(1-Math.sin(Math.PI*q))+.04)}});
  });
  return Q;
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
