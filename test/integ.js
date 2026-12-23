// 真物理 + 真渲染：按关卡用机器人玩，按时间点出帧
const {createCanvas}=require('@napi-rs/canvas');
global.WaxPhysics=require('../src/physics.js');const R=require('../src/render.js');
const bot=require('./bot_lib.js');const fs=require('fs');
const lv=+process.argv[2]||1, times=(process.argv[3]||'0,1,2,3,4').split(',').map(Number), css=+process.argv[4]||400, dpr=2;
const cv=createCanvas(css*dpr,css*dpr);R.init(cv,{createCanvas:(w,h)=>createCanvas(w,h),cssSize:css,dpr});R.resize(css,dpr);
let first=true,ti=0,frames=[];let dts=[];
global.HOOK=(w,inp,t)=>{ if(first){R.setLevel(w,1000+(lv-1)*37);first=false;}
  R.handleEvents(w.events);
  if(ti<times.length&&t>=times[ti]){const a=Date.now();R.draw(w,{x:inp.x,y:inp.y,down:inp.down},t);dts.push(Date.now()-a);
    const out=createCanvas(css*dpr,css*dpr);out.getContext('2d').drawImage(cv,0,0);frames.push([t,out]);ti++;}
};
const r=bot.play(bot.LEVELS[lv-1],1000+(lv-1)*37,Math.max(...times)+1);
const n=frames.length,cols=Math.min(n,3),rows=Math.ceil(n/cols),S=css*dpr/2;
const sheet=createCanvas(cols*S,rows*S),g=sheet.getContext('2d');g.fillStyle='#000';g.fillRect(0,0,sheet.width,sheet.height);
frames.forEach(([t,c],i)=>{g.drawImage(c,(i%cols)*S,Math.floor(i/cols)*S,S,S);g.fillStyle='#fff';g.font='16px sans-serif';g.fillText('t='+t.toFixed(1),(i%cols)*S+8,Math.floor(i/cols)*S+20);});
fs.writeFileSync(`test/out/integ_L${lv}.png`,sheet.toBuffer('image/png'));
if(process.argv[5])frames.forEach(([t,c],i)=>fs.writeFileSync(`test/out/integ_L${lv}_${i}.png`,c.toBuffer('image/png')));
console.log('rem',r.rem.toFixed(3),'t',r.t.toFixed(1),'draw ms',dts.join(','),JSON.stringify(r.cnt));
