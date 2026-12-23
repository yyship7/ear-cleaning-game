// 整页测试：jsdom 载入 dist/index.html，canvas 用 @napi-rs/canvas 顶替；模拟手机 390×844 触摸玩第 1 关，截图
const fs=require('fs');const {JSDOM}=require('jsdom');const NC=require('@napi-rs/canvas');
const DESK=!!process.env.DESKTOP;const VW=DESK?1440:390,VH=DESK?900:844;
const html=fs.readFileSync(__dirname+'/../dist/index.html','utf8');const errs=[];
const dom=new JSDOM(html,{runScripts:'dangerously',pretendToBeVisual:true,url:'https://example.test/',
 beforeParse(win){
  Object.defineProperty(win,'innerWidth',{value:VW,configurable:true});Object.defineProperty(win,'innerHeight',{value:VH,configurable:true});
  win.devicePixelRatio=2;
  const P=win.HTMLCanvasElement.prototype;const map=new WeakMap();
  const nc=el=>{let c=map.get(el);if(!c){c=NC.createCanvas(el._w||300,el._h||150);map.set(el,c);}return c;};
  for(const dim of ['width','height'])Object.defineProperty(P,dim,{get(){return this['_'+dim[0]]||(dim=='width'?300:150);},set(v){this['_'+dim[0]]=v|0;const c=map.get(this);if(c)c[dim]=v|0;}});
  const unwrap=x=>(x&&x instanceof win.HTMLCanvasElement)?nc(x):x;
  P.getContext=function(t){if(t!=='2d')return null;const c=nc(this);const g=c.getContext('2d');
    if(!g.__p){const di=g.drawImage.bind(g);g.drawImage=(im,...a)=>di(unwrap(im),...a);const cp=g.createPattern.bind(g);g.createPattern=(im,r)=>cp(unwrap(im),r);g.__p=1;}
    g.canvas=this;return g;};
  P.toDataURL=function(){return nc(this).toDataURL();};
  win.__nc=nc;
  win.addEventListener('error',e=>errs.push(e.message));
  win.requestAnimationFrame=cb=>setTimeout(()=>cb(win.performance.now()),16);
  win.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){},addListener(){}});
 }});
const win=dom.window,doc=win.document;
win.console.error=(...a)=>errs.push(a.join(' '));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// jsdom 没布局：给 #view 一个尺寸
for(const id of ['view'])Object.defineProperty(doc.getElementById(id)||{},'clientWidth',{value:DESK?1432:382});
const v=doc.getElementById('view');if(v)Object.defineProperty(v,'clientHeight',{value:DESK?760:620});
function ptr(type,x,y,id=1){const e=new win.Event(type,{bubbles:true,cancelable:true});Object.assign(e,{clientX:x,clientY:y,pointerId:id,pointerType:DESK?'mouse':'touch',isPrimary:true,button:0,buttons:type=='pointerup'?0:1});(doc.getElementById('stage')||doc.body).dispatchEvent(e);}
(async()=>{
  await sleep(300);
  const btns=[...doc.querySelectorAll('button')].filter(b=>/开始/.test(b.textContent));console.log('start buttons',btns.map(b=>b.textContent.trim()));
  btns[0].click();await sleep(1500);
  const G=win.EarGame;console.log('phase',G.phase,'tip',JSON.stringify(G.tip));
  const cv=doc.getElementById('cv');const shot=n=>fs.writeFileSync(__dirname+'/out/page_'+(DESK?'desk_':'')+n+'.png',win.__nc(cv).toBuffer('image/png'));
  shot('a');
  // 找第一块耳屎翘得最高的边：读 world
  const w=G.world;if(!w){console.log('no world accessor; keys',Object.keys(G));}
  let fx=200,fy=500; ptr('pointerdown',fx,fy);
  // 手指随便拖：先往右上 
  const scale=1000/parseFloat(cv.style.width);console.log('css size',cv.style.width,'scale',scale);
  async function drag(dx,dy,ms){const n=Math.ceil(ms/16);for(let i=0;i<n;i++){fx+=dx/n;fy+=dy/n;ptr('pointermove',fx,fy);await sleep(16);}}
  if(w){const p=w.pieces[0];let bk=-1,bl=-1;for(let k=0;k<p.mask.length;k++)if(p.mask[k]&&p.lift[k]>bl){bl=p.lift[k];bk=k;}
    const o={};win.WaxPhysics.cellWorld(p,bk,o);const t=Object.assign({},G.tip);ptr('pointerup',fx,fy);
    let ux=o.x-p.px,uy=o.y-p.py,ul=Math.hypot(ux,uy);ux/=ul;uy/=ul;
    // 先悬空移动到边缘外 20
    ptr('pointerdown',fx,fy);ptr('pointerup',fx,fy); // tap
    console.log('target',o.x|0,o.y|0,'tip',t.x|0,t.y|0);
    // 鼠标式悬空移动不可能用触摸；触摸时按下=接触。所以：按下在空皮肤处慢慢移到边缘（慢不疼）
    ptr('pointerdown',fx,fy);await drag((o.x+ux*22-t.x)/scale,(o.y+uy*22-t.y)/scale,1500);
    shot('b');await drag(-ux*30/scale,-uy*30/scale,500);shot('c');
    // 往外拉 120 u/s
    await drag(ux*160/scale,uy*160/scale,1300);shot('d');
    console.log('carry',w.carryId,'flap',w.flapId,'rem',win.WaxPhysics.remainingFraction(w).toFixed(2));
    const t2=G.tip;const a=Math.atan2(t2.y-500,t2.x-500);await drag((500+489*Math.cos(a)-t2.x)/scale,(500+489*Math.sin(a)-t2.y)/scale,900);
    ptr('pointerup',fx,fy);await sleep(1500);shot('e');
  }
  console.log('phase',G.phase,'result visible', [...doc.querySelectorAll('section,.screen,[id^=scr]')].filter(s=>!s.hidden&&!/hidden/.test(s.className)).map(s=>s.id).join(','));
  console.log('ERRORS',errs.length,errs.slice(0,5));process.exit(0);
})();
