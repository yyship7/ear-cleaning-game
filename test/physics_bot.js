// node test/physics_bot.js [关卡号 秒数]
// 粗糙的"玩家机器人"：把 game.js 的 12 关和随机关都玩一遍（撬边→慢拉→拖出；硬痂先来回刮），
// 检查能否过关、有没有 NaN/异常、单步最坏耗时。机器人用了 Math.random，结果每次略有不同。
var fs=require('fs'),path=require('path');var WP=require('../src/physics.js');var DT=1/60,C=500;
// 从 game.js 抠出 P() 和 LEVELS（只为了测试，不修改 game.js）
var gsrc=fs.readFileSync(path.join(__dirname,'../src/game.js'),'utf8');
var a=gsrc.indexOf('  function P('), b=gsrc.indexOf('  var LEVELS = ['), e=gsrc.indexOf('\n  ];', b);
var LEVELS=new Function('var CX=500,CY=500;'+gsrc.slice(a,b)+gsrc.slice(b,e+5)+'\nreturn LEVELS;')();
function cellPos(p,k){var i=k%p.gw,j=(k-i)/p.gw;return [p.ox+(i+.5)*4,p.oy+(j+.5)*4];}
function play(def,seed,maxT){
 var w=WP.createWorld(def,seed),tip=w.tip,t=0,inp={x:500,y:760,down:false},plan=[],cnt={},nan=0,maxStep=0;
 function go(x,y,spd,down){plan.push({x:x,y:y,spd:spd,down:down});}
 while(t<maxT){
  if(WP.remainingFraction(w)<0.03&&w.carryId==null)break;
  if(!plan.length){
   if(w.carryId!=null){var a=Math.atan2(tip.y-C,tip.x-C);go(C+489*Math.cos(a),C+489*Math.sin(a),200,true);}
   else if(w.flapId!=null){var f=WP.byId(w,w.flapId);var ux=f._nx,uy=f._ny,ul=Math.hypot(ux,uy)||1;ux/=ul;uy/=ul; // 顺着剥离方向（抓点→铰线）往前推着剥
     var nx=tip.x+ux*40,ny=tip.y+uy*40;var r=Math.hypot(nx-C,ny-C);if(r>470||r<170){ // 转个方向：沿圆周
       var tx=-(tip.y-C)/Math.hypot(tip.x-C,tip.y-C),ty=(tip.x-C)/Math.hypot(tip.x-C,tip.y-C); if(tx*ux+ty*uy<0){tx=-tx;ty=-ty;} nx=tip.x+tx*40;ny=tip.y+ty*40;}
     go(nx,ny,110,true);}
   else{ // 选最近的还在墙上的块
     var best=null,bd=1e9;for(var p of w.pieces)if(p.state=='wall'&&p._stuck>0){var d=Math.hypot(p.px-tip.x,p.py-tip.y);if(d<bd){bd=d;best=p;}}
     if(!best){go(tip.x,tip.y,100,false);}
     else{ var mc=0,n=0;for(var k=0;k<best.mask.length;k++)if(best.mask[k]){mc+=best.crack[k];n++;}
      // 找翘得最高的边缘格（硬痂先刮）
      var bk=-1,bl=-1;for(k=0;k<best.mask.length;k++){if(!best.mask[k]||best.hooked[k])continue;var i=k%best.gw,j=(k-i)/best.gw;
        var edge=i==0||j==0||i==best.gw-1||j==best.gh-1||!best.mask[k-1]||!best.mask[k+1]||!best.mask[k-best.gw]||!best.mask[k+best.gw];
        if(!edge)continue;var pc=cellPos(best,k),rr=Math.hypot(pc[0]-C,pc[1]-C);var sc=best.lift[k]+best.crack[k]*0.5-(rr<200?1:0)+Math.random()*0.05;if(sc>bl){bl=sc;bk=k;}}
      var pc=cellPos(best,bk),cx=best.px,cy=best.py;var ox=pc[0]-cx,oy=pc[1]-cy,ol=Math.hypot(ox,oy);if(ol<2){ox=pc[0]-C;oy=pc[1]-C;ol=Math.hypot(ox,oy);}ox/=ol;oy/=ol;
      if(best.type=='crust'&&mc/n<0.45){ // 来回刮
        var sx=cx-oy*60,sy=cy+ox*60,ex=cx+oy*60,ey=cy-ox*60; go(sx,sy,250,false);go(ex,ey,300,true);go(sx,sy,300,true);go(ex,ey,300,true);go(sx,sy,300,true);}
      else{ go(pc[0]+ox*16,pc[1]+oy*16,300,false); go(pc[0]-ox*14,pc[1]-oy*14,60,true);} }
   }
  }
  var g=plan[0];
  if(!g.down&&tip.down){inp.down=false;}
  else{var dx=g.x-tip.x,dy=g.y-tip.y,d=Math.hypot(dx,dy),L=g.spd*DT;if(d<=L){inp.x=g.x;inp.y=g.y;plan.shift();}else{inp.x=tip.x+dx/d*L;inp.y=tip.y+dy/d*L;}inp.down=g.down;
   if(w.flapId!=null&&plan.length&&!plan[0].down)plan=[];}
  if(process.argv[2]&&Math.round(t/DT)%120==0)console.log('t',t.toFixed(1),'tip',tip.x.toFixed(0),tip.y.toFixed(0),tip.down,'flap',w.flapId,'carry',w.carryId,'plan',JSON.stringify(plan[0]),'rem',WP.remainingFraction(w).toFixed(3));
  var a=process.hrtime.bigint();WP.step(w,inp,DT);var b=Number(process.hrtime.bigint()-a)/1e6;if(b>maxStep)maxStep=b;if(b>3&&process.env.SLOW)console.log('slow',b.toFixed(2),t.toFixed(2),w.events.map(e=>e.t+(e.cells?':'+e.cells:'')).join(','));t+=DT;
  for(var e of w.events){cnt[e.t]=(cnt[e.t]||0)+1;for(var kk in e)if(typeof e[kk]=='number'&&!isFinite(e[kk]))nan++;}
  w.events.length=0;
  if(w.carryId!=null||w.flapId!=null){ if(plan.length&&plan[0].spd!==200&&plan[0].spd!==110) plan=[]; }
  if(!isFinite(tip.x)||!isFinite(w.pain))nan++;
 }
 if(process.env.PIECES)w.pieces.forEach(p=>console.log('   piece',p.id,p.type,p.state,p.cells,p._stuck,p.initialCells));return {t:t,rem:WP.remainingFraction(w),stats:w.stats,pain:w.painTotal,cnt:cnt,nan:nan,maxStep:maxStep,pieces:w.pieces.length};
}
if(!process.argv[2])LEVELS.forEach(function(L,i){var r=play(L,1000+i*37,240);
 console.log(String(i+1).padStart(2),L.name.padEnd(6),'t='+r.t.toFixed(0)+'s','rem='+r.rem.toFixed(3),'whole='+r.stats.wholeSheets,'tears='+r.stats.tears,'removed='+r.stats.removedCells+'/'+r.stats.totalCells,'debris='+r.stats.debrisCells,'pain='+r.pain.toFixed(1),'nan='+r.nan,'worst='+r.maxStep.toFixed(2)+'ms','pieces='+r.pieces,JSON.stringify(r.cnt));});
if(!process.argv[2])for(var d of [0,0.5,1]){var L=WP.randomLevel(77,d),r=play(L,77,240);console.log('rand d='+d,'t='+r.t.toFixed(0),'rem='+r.rem.toFixed(3),'whole='+r.stats.wholeSheets,'tears='+r.stats.tears,'nan='+r.nan);}
if(process.argv[2]){var r=play(LEVELS[+process.argv[2]-1],1000+(+process.argv[2]-1)*37,+process.argv[3]||40);console.log(r.rem,JSON.stringify(r.cnt));}
