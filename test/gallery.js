// node test/gallery.js [levels csv] —— 每关第 0 帧整图 + 每块耳屎 2× 放大裁切，便于看材质
const {createCanvas}=require('@napi-rs/canvas');
global.WaxPhysics=require('../src/physics.js');const R=require('../src/render.js');
const bot=require('./bot_lib.js');const fs=require('fs');
const lvs=(process.argv[2]||'1,3,4,5,7,12').split(',').map(Number),css=400,dpr=2,S=css*dpr,k=S/1000;
const cv=createCanvas(S,S);R.init(cv,{createCanvas:(w,h)=>createCanvas(w,h),cssSize:css,dpr});
const crops=[];const timing=[];
for(const lv of lvs){
  const w=WaxPhysics.createWorld(bot.LEVELS[lv-1],1000+(lv-1)*37);
  let a=Date.now();R.setLevel(w,1000+(lv-1)*37);const tBg=Date.now()-a;
  a=Date.now();R.draw(w,{x:500,y:760,down:false},0);const t1=Date.now()-a;
  a=Date.now();for(let i=0;i<10;i++)R.draw(w,{x:500,y:760,down:false},0.016*(i+1));const t2=(Date.now()-a)/10;
  timing.push(`L${lv} bg ${tBg}ms first ${t1}ms steady ${t2.toFixed(1)}ms`);
  fs.writeFileSync(`test/out/gal_L${lv}.png`,cv.toBuffer('image/png'));
  for(const p of w.pieces){const x0=p.ox*k,y0=p.oy*k,ww=p.gw*4*k;crops.push([lv,p.type,x0,y0,ww]);
    const c=createCanvas(ww*2,ww*2),g=c.getContext('2d');g.drawImage(cv,x0,y0,ww,ww,0,0,ww*2,ww*2);crops[crops.length-1].push(c);}
}
// 拼一张材质表
const T=260,cols=5,rows=Math.ceil(crops.length/cols);const sh=createCanvas(cols*T,rows*T),g=sh.getContext('2d');g.fillStyle='#000';g.fillRect(0,0,sh.width,sh.height);
crops.forEach((c,i)=>{g.drawImage(c[5],(i%cols)*T,Math.floor(i/cols)*T,T,T);g.fillStyle='#fff';g.font='14px sans-serif';g.fillText('L'+c[0]+' '+c[1],(i%cols)*T+6,Math.floor(i/cols)*T+16);});
fs.writeFileSync('test/out/gal_wax.png',sh.toBuffer('image/png'));
console.log(timing.join('\n'));
