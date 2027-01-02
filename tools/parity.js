// 页面里的 JS 和 ref/ 里的 Python 逐个数比。node tools/parity.js [0 1 2 3 4 5 7]
const {open}=require('./lib.js'),{execFileSync}=require('child_process'),path=require('path');
const PAGE={0:'layer0-loop.html',1:'layer1-joints.html',2:'layer2-ticks.html',3:'layer3-frame.html',4:'layer4-clone.html',5:'layer5-drift.html',7:'layer7-kettle.html'};
const JS={
 0:()=>{const {loop,err,hit,steady,kmax,kbest,once,many,settle}=window.L0,o=[];
  const run=(T,k,q)=>{const E=loop(T,k,q);o.push(...E.G.flat(),...E.C.flat(),...E.S.flat())};
  for(const k of [.1,.3,1,1.9,2.1])run(20,k,{});for(const d of [3,10,30])run(120,.3,{late:d});run(60,kbest(10),{late:10});run(26,.3,{bump:[12,3,8]});run(42,.3,{belt:.6,cup:[27,-16],start:[24,4]});for(const e of [5,10])run(34,.3,{every:e,bump:[12,3,8]});run(40,.3,{s:1.5,seed:50003});
  for(let q=0;q<200;q++)o.push(...once(q,1.5),...many(q,1.5,.3));for(let d=0;d<=30;d++)o.push(kmax(d),kbest(d),settle(d));for(const s of [.5,1,1.5,3])o.push(hit(s));for(const k of [.1,.3,.6,1.5])o.push(steady(k));return o},
 1:()=>window.L1.dump(),2:()=>window.L2.dump(),3:()=>window.L3.dump(),4:()=>window.L4.dump(),5:()=>window.L5.dump(),7:()=>window.L7.dump()
};
(async()=>{
  const want=process.argv.slice(2).map(Number),list=(want.length?want:Object.keys(PAGE).map(Number));let bad=0;
  for(const n of list){
    if(!require('fs').existsSync(path.join(__dirname,'..',PAGE[n])))continue;
    const {b,p,errs}=await open(PAGE[n],{rm:true});const a=await p.evaluate(`(${JS[n]})()`),r=JSON.parse(execFileSync('python3',[path.join(__dirname,'parity_ref.py'),n],{maxBuffer:1<<28}));await b.close();
    let mx=0,at=-1;if(a.length!==r.length){console.log(`第${n}层：个数不一样 ${a.length} / ${r.length}`);bad=1;continue}
    a.forEach((v,i)=>{const d=Math.abs(v-r[i])/Math.max(1,Math.abs(r[i]));if(!(d<=mx)){mx=d;at=i}});
    console.log(`第${n}层：比了 ${a.length} 个数，最大差 ${mx.toExponential(1)}（第 ${at} 个：页面 ${a[at]}，Python ${r[at]}）`,errs.length?errs:'');if(!(mx<1e-6))bad=1;
  }
  process.exit(bad);
})();
