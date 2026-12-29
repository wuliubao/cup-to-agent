// 打开页面做检查：Playwright 加软件渲染。CDN 上的三个库换成 tools/vendor 里的本地包，组件库从旁边那份 ../skills 里取，字体等外部请求一律拦掉
const {chromium}=require('playwright'),{execFileSync}=require('child_process'),fs=require('fs'),path=require('path');
const ROOT=path.join(__dirname,'..'),V=path.join(__dirname,'vendor'),J='text/javascript',T={'.js':J,'.css':'text/css','.html':'text/html; charset=utf-8','.csv':'text/csv','.json':'application/json'};
const LIB=[['three.min.js','three/package/build/three.min.js'],['OrbitControls','three/package/examples/js/controls/OrbitControls.js'],['katex.min.js','katex/package/dist/katex.min.js']];
// 页面引用的组件库地址是 skills@标签/路径：取的就是那个标签上的文件，换了版本也不用改这里
const SK=path.join(ROOT,'../skills'),GH='https://cdn.jsdelivr.net/gh/wuliubao/skills@',skill=u=>execFileSync('git',['-C',SK,'show',u.slice(GH.length).replace('/',':')],{maxBuffer:1e8,stdio:['ignore','pipe','pipe']});
exports.ROOT=ROOT;
// o：w h dpr、rm（减少动画：全部直接出现，截图是确定的）、nogl、nolib（显卡用不了、three.js 没下载下来，文字和数也要能用）
exports.open=async(page,o={})=>{
  if(!fs.existsSync(V))throw new Error('先按 tools/README.md 把 three 和 katex 装到 tools/vendor');
  if(!fs.existsSync(SK))throw new Error('先按 tools/README.md 在旁边放一份 skills');
  const b=await chromium.launch({args:o.nogl?['--disable-gpu','--disable-webgl','--disable-3d-apis']:['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
  const p=await b.newPage({viewport:{width:o.w||1360,height:o.h||900},deviceScaleFactor:o.dpr||1,reducedMotion:o.rm?'reduce':'no-preference'}),errs=[];
  p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))errs.push(m.text().slice(0,300))});
  await p.route('**/*',r=>{
    const u=r.request().url(),l=LIB.find(([k])=>u.includes(k));if(l&&o.nolib&&l[0]!=='katex.min.js')return r.abort();if(l)return r.fulfill({path:path.join(V,l[1]),contentType:J});
    if(u.startsWith(GH))try{return r.fulfill({body:skill(u),contentType:T[path.extname(u)]})}catch(e){errs.push('旁边的 skills 里没有 '+u.slice(GH.length)+'，先运行 git -C ../skills fetch --tags');return r.abort()}
    if(!u.startsWith('http://page/'))return r.abort();
    const f=path.join(ROOT,decodeURIComponent(new URL(u).pathname));return fs.existsSync(f)&&fs.statSync(f).isFile()?r.fulfill({path:f,contentType:T[path.extname(f)]||'application/octet-stream'}):r.fulfill({status:404,body:''});
  });
  await p.goto('http://page/'+page);await p.waitForTimeout(o.wait||1500);
  return {b,p,errs,w:ms=>p.waitForTimeout(ms),step:i=>p.click(`#dots button[data-i="${i}"]`)};
};
