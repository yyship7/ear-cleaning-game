const fs=require('fs');const p=f=>fs.readFileSync(__dirname+'/src/'+f,'utf8');
let h=p('shell.html');
for(const [k,f] of [['PHYSICS','physics.js'],['RENDER','render.js'],['AUDIO','audio.js'],['GAME','game.js']]){
  const tag='/*__'+k+'__*/'; if(!h.includes(tag)) throw new Error('missing '+tag);
  h=h.split(tag).join(p(f).replace(/<\/script/gi,'<\\/script'));
}
fs.mkdirSync(__dirname+'/dist',{recursive:true});fs.writeFileSync(__dirname+'/dist/index.html',h);console.log('bytes',h.length);
