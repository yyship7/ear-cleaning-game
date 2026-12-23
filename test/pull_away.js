const WP=require('../src/physics.js');
for(const type of ['sheet','dry','soft'])for(const spd of [120,200,280,400,550])for(const seed of [3,9]){
 const def={pieces:[{type,x:600,y:640,size:140,curl:0.6}]};const w=WP.createWorld(def,seed);const p=w.pieces[0];
 // find most lifted edge cell
 let bk=-1,bl=-1;for(let k=0;k<p.mask.length;k++)if(p.mask[k]&&p.lift[k]>bl){bl=p.lift[k];bk=k;}
 const o={};WP.cellWorld(p,bk,o);const cx=p.px,cy=p.py;let ux=o.x-cx,uy=o.y-cy,ul=Math.hypot(ux,uy);ux/=ul;uy/=ul;
 // approach from outside, press, then pull away along (ux,uy) ... but keep inside view: if hits r>440 turn along circle
 let x=o.x+ux*20,y=o.y+uy*20,t=0,ev={};const step=(nx,ny,d)=>{WP.step(w,{x:nx,y:ny,down:d},1/60);t+=1/60;for(const e of w.events){if(e.t=="tear")ev["why_"+e.why]=1;}for(const e of w.events)ev[e.t]=(ev[e.t]||0)+1;w.events.length=0;};
 step(x,y,false);
 for(let i=0;i<30;i++){x-=ux*1.2;y-=uy*1.2;step(x,y,true);} // push into edge
 let dir=[ux,uy];
 while(t<12&&w.carryId==null&&p.state=='wall'){x+=dir[0]*spd/60;y+=dir[1]*spd/60;const r=Math.hypot(x-500,y-500);
   if(r>430){const tx=-(y-500)/r,ty=(x-500)/r;dir=(tx*dir[0]+ty*dir[1]>0)?[tx,ty]:[-tx,-ty];}
   step(x,y,true); if(w.flapId==null&&w.carryId==null&&t>1.5)break;}
 console.log(type,spd,seed,'t',t.toFixed(2),'carry',w.carryId,'state',p.state,'rem',WP.remainingFraction(w).toFixed(2),JSON.stringify(ev));
}
