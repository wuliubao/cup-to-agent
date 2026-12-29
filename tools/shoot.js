// 每一步、每个小实验截一张图。node tools/shoot.js layer0-loop.html out [宽 高 像素比] [只截哪几步，逗号隔开]
const {open}=require('./lib.js'),fs=require('fs'),path=require('path');
const [,,page,out='out',w='1280',h='860',dpr='1',only='']=process.argv;
(async()=>{
  fs.mkdirSync(out,{recursive:true});const {b,p,errs,step,w:wait}=await open(page,{w:+w,h:+h,dpr:+dpr}),nm=page.split('-')[0]+(+w<600?'m':'');await wait(2000);
  const n=await p.$$eval('#dots button',a=>a.length),ex=await p.$$eval('[data-try]',a=>a.map(e=>e.dataset.try)),list=only?only.split(','):[...Array(n).keys(),...ex].map(String);
  for(const s of list){if(/^\d+$/.test(s))await step(+s);else await p.click(`[data-try=${s}]`);await wait(5000);await p.evaluate(()=>document.querySelector('.main').scrollIntoView());await p.screenshot({path:path.join(out,`${nm}-${s}.png`)});console.log(s,await p.textContent('#st'))}
  console.log('页面宽',await p.evaluate(()=>document.documentElement.scrollWidth+' / '+innerWidth),errs.length?[...new Set(errs)]:'没有报错');await b.close();process.exit(errs.length?1:0);
})();
