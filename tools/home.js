// 首页的开场走一遍：抓、放、再拿出来；中途拖走杯子；闭着眼挪开杯子。node tools/home.js [宽 高]
const {open}=require('./lib.js'),[,,w='1000',h='760']=process.argv;
(async()=>{
  const {b,p,errs,w:wait}=await open('index.html',{w:+w,h:+h});let bad=0;const say=(t,ok)=>{console.log((ok?'✓ ':'✗ ')+t);if(!ok)bad++};
  const ph=()=>p.evaluate(()=>HOME.ph),until=async(q,ms=20000)=>{const t=Date.now();while(Date.now()-t<ms){if(q.includes(await ph()))return true;await wait(60)}return false};
  const cup=()=>p.evaluate(()=>HOME.C.p),spot=()=>p.evaluate(()=>{const v=HOME.C.g.position.clone().add(new THREE.Vector3(0,.4,0)).project(HOME.S.camera),r=document.querySelector('#stage').getBoundingClientRect();return [r.left+(v.x+1)/2*r.width,r.top+(1-v.y)/2*r.height]});
  say('抓起来',await until(['lift']));say('放进盒子',await until(['rise']));say('再拿出来，换个地方放下',await until(['let2'],25000));
  await until(['reach']);const c=await spot(),a=await cup();await p.mouse.move(...c);await p.mouse.down();for(let i=1;i<=8;i++){await p.mouse.move(c[0]-i*9,c[1]+i*8);await wait(50)}await p.mouse.up();const d=await cup();say(`杯子拖得动：挪了 ${Math.hypot(d[0]-a[0],d[1]-a[1]).toFixed(1)} 厘米`,Math.hypot(d[0]-a[0],d[1]-a[1])>2);say('掉头追过来，抓到',await until(['lift']));
  await until(['home'],30000);await p.click('#bEye');await until(['reach']);await p.waitForFunction(()=>HOME.P[2]<11.5,null,{polling:30,timeout:20000});const e=await cup();await p.evaluate(([x,y])=>HOME.put(x>22?x-7:x+7,y>0?y-9:y+9),e);say('闭着眼，抓空',await until(['empty']));
  await p.click('#bMat');await wait(2500);say('换成它看到的',await p.evaluate(()=>!!HOME.code&&HOME.code.amount>0));say('没有横向滚动条',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));say('没有报错 '+[...new Set(errs)].join('；'),!errs.length);
  await b.close();process.exit(bad?1:0);
})();
