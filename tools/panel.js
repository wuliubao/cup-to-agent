// 把每一步、每个小实验的代码面板抄出来真的跑，和注释里写的数比。node tools/panel.js [0 1 2 3 4 5 7]
const {open}=require('./lib.js'),{execFileSync}=require('child_process'),fs=require('fs'),path=require('path');
const PAGE={0:'layer0-loop.html',1:'layer1-joints.html',2:'layer2-ticks.html',3:'layer3-frame.html',4:'layer4-clone.html',5:'layer5-drift.html',7:'layer7-kettle.html'};
(async()=>{
  const want=process.argv.slice(2).map(Number),list=want.length?want:Object.keys(PAGE).map(Number),all=[];
  for(const n of list){
    if(!fs.existsSync(path.join(__dirname,'..',PAGE[n])))continue;const {b,p,errs,step,w}=await open(PAGE[n],{rm:true});
    const grab=async tag=>{await w(350);const src=await p.evaluate(()=>document.querySelector('#code').dataset.src);all.push({name:`第${n}层 ${tag}`,src})};
    const k=await p.$$eval('#dots button',a=>a.length);for(let i=0;i<k;i++){await step(i);await grab('第 '+i+' 步');const m=await p.$$eval('#own:not([hidden]) button[data-k]',a=>a.length);for(let j=0;j<m;j++){const bs=await p.$$('#own:not([hidden]) button[data-k]');if(!bs[j])break;await bs[j].click();await grab(`第 ${i} 步，按钮 ${j}`)}}
    for(const x of await p.$$eval('[data-try]',a=>a.map(e=>e.dataset.try))){await p.click(`[data-try=${x}]`);await grab('小实验 '+x);const m=await p.$$eval('#own:not([hidden]) button[data-k]',a=>a.length);for(let j=0;j<m;j++){const bs=await p.$$('#own:not([hidden]) button[data-k]');if(!bs[j])break;await bs[j].click();await grab(`小实验 ${x}，按钮 ${j}`)}}
    if(errs.length)console.log(PAGE[n],'报错',errs);await b.close();
  }
  const uniq=[...new Map(all.map(a=>[a.src,a])).values()].map(a=>({n:a.name,c:a.src}));
  try{process.stdout.write(execFileSync('python3',[path.join(__dirname,'panel_run.py')],{input:JSON.stringify(uniq),maxBuffer:1<<28}))}catch(e){process.stdout.write(e.stdout||String(e));process.exit(1)}
  process.exit(0);
})();
