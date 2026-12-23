var NC=require('@napi-rs/canvas');var fs=require('fs');
var [,,inp,out,x,y,w,h,s]=process.argv;x=+x;y=+y;w=+w;h=+h;s=+(s||2);
NC.loadImage(fs.readFileSync(inp)).then(img=>{var c=NC.createCanvas(w*s,h*s);var g=c.getContext('2d');g.imageSmoothingEnabled=false;g.drawImage(img,x,y,w,h,0,0,w*s,h*s);fs.writeFileSync(out,c.toBuffer('image/png'));});
