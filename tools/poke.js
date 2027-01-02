// 把每一页能点的都点一遍、能拉的都拉到头，看有没有报错、有没有冒出 NaN、有没有横向滚动条。node tools/poke.js [0 1 2 3 4 5 7] [m 手机尺寸]
const {open}=require('./lib.js'),fs=require('fs'),path=require('path');
const PAGE={0:'layer0-loop.html',1:'layer1-joints.html',2:'layer2-ticks.html',3:'layer3-frame.html',4:'layer4-clone.html',5:'layer5-drift.html',7:'layer7-kettle.html'};
(async()=>{
  const a=process.argv.slice(2),m=a.includes('m'),list=a.filter(v=>v!=='m').map(Number);let bad=0;
  for(const n of list.length?list:Object.keys(PAGE).map(Number)){
    if(!fs.existsSync(path.join(__dirname,'..',PAGE[n])))continue;const {b,p,errs,step,w}=await open(PAGE[n],m?{w:390,h:844,dpr:1}:{w:1280,h:860});let clicks=0;const nan=new Set();
    const look=async tag=>{const t=await p.evaluate(()=>[...document.querySelectorAll('.panel,.ctrl,.rd,#insetT,.nv-labels,#code')].map(e=>e.innerText).join('\n'));if(/NaN|undefined|Infinity|∞/.test(t))nan.add(tag+'：'+(t.match(/.{0,16}(NaN|undefined|Infinity|∞).{0,16}/)||[''])[0])};
    const poke=async tag=>{
      const k=await p.$$eval('#own:not([hidden]) button',e=>e.length);for(let i=0;i<k;i++){const q=(await p.$$('#own:not([hidden]) button'))[i];if(!q)break;await q.click();clicks++;await w(140);await look(tag+' 按钮 '+i)}
      for(const s of await p.$$eval('.ctrl input[type=range]:not(:disabled),#own:not([hidden]) input[type=range]',e=>e.map(x=>'#'+x.id)))for(const v of ['min','max','mid']){await p.evaluate(([s,v])=>{const e=document.querySelector(s);if(!e||e.disabled)return;e.value=v==='mid'?(+e.min+ +e.max)/2:e[v];e.dispatchEvent(new Event('input',{bubbles:true}))},[s,v]);clicks++;await w(170);await look(tag+' '+s+' '+v)}
    };
    const k=await p.$$eval('#dots button',e=>e.length);for(let i=0;i<k;i++){await step(i);await w(500);await look('第 '+i+' 步');await poke('第 '+i+' 步')}
    for(const x of await p.$$eval('[data-try]',e=>e.map(q=>q.dataset.try))){await p.click(`[data-try=${x}]`);await w(500);await look(x);await poke(x)}
    await p.click('#bReset').catch(()=>{});await step(0);await p.click('#play');await w(1500);await p.click('#play');
    const wide=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);if(errs.length||nan.size||wide>0)bad=1;
    console.log(`第${n}层${m?'（手机）':''}：动了 ${clicks} 下，`,errs.length?[...new Set(errs)]:'没有报错',nan.size?[...nan]:'没有 NaN',wide>0?`宽出去 ${wide}`:'不宽');await b.close();
  }
  process.exit(bad);
})();
