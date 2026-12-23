// node test/perf_integ.js <level> <seconds> —— 真物理 + 渲染每帧都画，统计 draw 耗时（含缓存重建）
// 每帧 getImageData 一个像素：@napi-rs/canvas 是延迟光栅化的，不读回就会把很多帧的命令攒到一起执行（浏览器每帧都会上屏，没有这个问题）
const {createCanvas}=require('@napi-rs/canvas');
global.WaxPhysics=require('../src/physics.js');const R=require('../src/render.js');const bot=require('./bot_lib.js');
const lv=+process.argv[2]||1,T=+process.argv[3]||6,css=400,dpr=2;
const cv=createCanvas(css*dpr,css*dpr);R.init(cv,{createCanvas:(w,h)=>createCanvas(w,h),cssSize:css,dpr});
let first=true;const dts=[];
global.HOOK=(w,inp,t)=>{if(first){R.setLevel(w,1000+(lv-1)*37);first=false;}R.handleEvents(w.events);
  const a=process.hrtime.bigint();R.draw(w,{x:inp.x,y:inp.y,down:inp.down},t);cv.getContext('2d').getImageData(0,0,1,1);dts.push(Number(process.hrtime.bigint()-a)/1e6);};
bot.play(bot.LEVELS[lv-1],1000+(lv-1)*37,T);
const s=dts.slice(1).sort((a,b)=>a-b);const avg=s.reduce((a,b)=>a+b,0)/s.length;
console.log(`L${lv} frames ${s.length} avg ${avg.toFixed(2)}ms p50 ${s[s.length>>1].toFixed(2)} p95 ${s[(s.length*0.95)|0].toFixed(2)} max ${s[s.length-1].toFixed(2)} first ${dts[0].toFixed(0)}`);
