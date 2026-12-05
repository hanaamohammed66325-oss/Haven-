// Original pixel props for Notes Havi. Painted in sprite grid units: (0,0) is the body's top-left pixel, one unit is one body pixel.
type Ctx = CanvasRenderingContext2D;
import { clamp } from './life';
const K='#111111', G='#a8d98a', W='#ffffff';
function px(c:Ctx,col:string,x:number,y:number,w=1,h=1){c.fillStyle=col;c.fillRect(Math.round(x),Math.round(y),w,h);}
function line(c:Ctx,col:string,a:[number,number],b:[number,number]){
  const n=Math.max(Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]),1);
  for(let i=0;i<=n;i++)px(c,col,a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n);
}
function fade(c:Ctx,alpha:number,draw:()=>void){c.save();c.globalAlpha*=clamp(alpha);draw();c.restore();}

/** Blue dome with a cream band (owner's reference), strings meeting at two hands. */
export function parachute(c:Ctx,cx:number,bottom:number,hands:[[number,number],[number,number]],alpha=1){
  fade(c,alpha,()=>{
    for(let i=-26;i<=26;i++){
      const h=Math.round(Math.sqrt(Math.max(0,1-(i/26.5)**2))*17),top=bottom-h;
      px(c,'#1c3461',cx+i,top-1);px(c,'#2b4f8e',cx+i,top,1,h+1);
      if(Math.abs(i)<21){const band=Math.max(1,Math.round(Math.sqrt(1-(i/21)**2)*6));px(c,'#efe3c8',cx+i,top+3,1,band);}
    }
    px(c,'#1c3461',cx-26,bottom+1,53,1);
    line(c,'#2b2f2c',[cx-25,bottom+1],hands[0]);line(c,'#2b2f2c',[cx-11,bottom+1],hands[0]);
    line(c,'#2b2f2c',[cx+11,bottom+1],hands[1]);line(c,'#2b2f2c',[cx+25,bottom+1],hands[1]);
  });
}
/** Little arms raised to hold the parachute strings. */
export function raisedArms(c:Ctx){
  for(const [x,dir] of [[1,-1],[25,1]] as const){px(c,K,x+(dir<0?-1:2),4,1,6);px(c,K,x,3,2,1);px(c,G,x,4,2,6);}
}
/** Black laptop like the owner's reference: the open lid's back faces us (small white mark), the keyboard deck sits below. */
export function laptop(c:Ctx,x:number,y:number){
  for(let r=0;r<9;r++){const s=Math.round((8-r)*.25);px(c,K,x+s-1,y+r);px(c,K,x+s+15,y+r);px(c,'#2b2b2b',x+s,y+r,15,1);}
  px(c,K,x+1,y-1,15,1);px(c,'#404040',x+2,y,13,1);
  for(const [dx,dy] of [[7,3],[8,4],[10,4],[11,5]] as const)px(c,W,x+dx,y+dy);
  px(c,K,x-3,y+9,23,1);px(c,'#505050',x-2,y+9,21,1);px(c,'#343434',x-2,y+10,21,1);px(c,K,x-3,y+11,23,1);px(c,K,x-3,y+10,1,1);px(c,K,x+19,y+10,1,1);
}
/** His hands tapping on the keyboard deck, either side of the lid. */
export function laptopHands(c:Ctx,x:number,y:number,tap:number){
  for(const [hx,up] of [[x-2,tap],[x+16,1-tap]] as const){px(c,K,hx,y+7-up,3,1);px(c,G,hx,y+8-up,3,2);}
}
/** A small coffee mug held at the left side; steam rises in pixels. */
export function mug(c:Ctx,x:number,y:number,t:number,steam=true){
  px(c,K,x-1,y-1,6,1);px(c,K,x-1,y,1,5);px(c,K,x+4,y,1,5);px(c,K,x-1,y+5,6,1);
  px(c,'#f4e4c8',x,y,4,5);px(c,'#6b4a33',x,y,4,1);px(c,K,x+5,y+1,1,3);px(c,G,x+3,y+2,3,2);
  if(steam)for(let i=0;i<2;i++){const u=(t*.6+i/2)%1;fade(c,1-u,()=>px(c,'#e9dcc4',x+1+i*2+Math.round(Math.sin(u*6+i)),y-2-Math.round(u*6)));}
}
export function wizardHat(c:Ctx){
  px(c,'#5b4a8a',9,-1,10,5);px(c,'#5b4a8a',11,-4,6,3);px(c,'#5b4a8a',13,-6,3,2);px(c,'#3f335f',6,4,16,1);
  px(c,'#f2d94e',14,1);px(c,'#f2d94e',12,-3);
}
/** Wand from his right hand; angle in radians, sparkles trail the star. */
export function wand(c:Ctx,t:number,angle:number){
  const bx=26,by=10;px(c,G,24,10,3,2);
  for(let s=0;s<9;s++)px(c,'#6b4a33',bx+Math.cos(angle)*s,by+Math.sin(angle)*s);
  const sx=bx+Math.cos(angle)*10,sy=by+Math.sin(angle)*10;px(c,'#f2d94e',sx,sy-1,1,3);px(c,'#f2d94e',sx-1,sy,3,1);
  for(let i=0;i<3;i++){const u=(t*.9+i/3)%1;fade(c,1-u,()=>px(c,'#f2d94e',sx+2+i*2,sy-2-u*6));}
}
export function detectiveHat(c:Ctx){px(c,'#57452f',9,0,10,3);px(c,'#6e5844',6,3,16,2);px(c,'#3d3122',4,5,20,1);}
/** Magnifier held out to the right, sweeping slowly. */
export function magnifier(c:Ctx,t:number){
  const gx=29+Math.round(Math.sin(t*1.4)*3),gy=11;
  px(c,K,gx-3,gy-3,7,1);px(c,K,gx-3,gy+3,7,1);px(c,K,gx-3,gy-2,1,5);px(c,K,gx+3,gy-2,1,5);px(c,'#dfeef0',gx-2,gy-2,5,5);px(c,W,gx-1,gy-1);
  px(c,'#6b4a33',gx-5,gy+4,2,2);px(c,'#6b4a33',gx-7,gy+6,2,2);px(c,G,24,13,3,2);
}
export function chefHat(c:Ctx){
  const O='#bdb8ab';px(c,O,5,-5,7,1);px(c,O,11,-6,7,1);px(c,O,16,-5,7,1);px(c,O,5,-4,1,4);px(c,O,22,-4,1,4);px(c,O,6,0,1,4);px(c,O,21,0,1,4);
  px(c,'#fbfaf5',6,-4,16,4);px(c,'#fbfaf5',12,-5,5,1);px(c,'#fbfaf5',7,0,14,4);px(c,'#e7e3d8',8,1,1,3);px(c,'#e7e3d8',13,1,1,3);px(c,'#e7e3d8',18,1,1,3);px(c,'#d2cdc0',6,4,16,1);
}
/** Pan on the right; a little pancake flips every 1.4 seconds. */
export function pan(c:Ctx,t:number){
  const x=27,y=12;px(c,'#2c312e',x,y,9,2);px(c,'#2c312e',x-4,y,4,1);px(c,G,x-6,y-1,3,2);
  const u=(t/1.4)%1,fly=Math.round(Math.sin(u*Math.PI)*9);px(c,'#e8b860',x+2,y-1-fly,5,1);px(c,'#f2d94e',x+3,y-2-fly,3,1);
}
/** Pomodoro-style sleep letters rising beside his head. */
export function sleepZ(c:Ctx,t:number){
  for(let i=0;i<3;i++){const u=(t*.35+i/3)%1,x=24+i*2+Math.round(Math.sin(u*4)),y=4-Math.round(u*9);
    fade(c,1-u,()=>{px(c,'#7f77dd',x,y,3,1);px(c,'#7f77dd',x+1,y+1);px(c,'#7f77dd',x,y+2,3,1);});}
}
/** Big open book like the owner's sleep reference: cream pages as a roof, warm cover showing at the edges. */
export function bigBook(c:Ctx,x:number,y:number){
  // A tent: the spine is highest, the pages slope down and the cover hangs over his sides.
  for(let i=0;i<34;i++){const d=Math.abs(i-16.5),h=d<1.5?0:Math.min(4,Math.round((d-1)/3.5));
    px(c,K,x+i,y+h-1);px(c,'#f6eedc',x+i,y+h,1,3);px(c,'#d9cdb1',x+i,y+h+3);px(c,'#b5793f',x+i,y+h+4);}
  px(c,'#c9b896',x+16,y,2,3);px(c,K,x-1,y+3,1,6);px(c,K,x+34,y+3,1,6);px(c,'#8f5c2c',x,y+9,2,1);px(c,'#8f5c2c',x+32,y+9,2,1);
}
/** Havi melted flat and wide under the book (sleep reference proportions), eyes closed, little feet. */
export function meltedBody(c:Ctx,t:number){
  const breath=Math.sin(t*1.3)>0.6?1:0;
  const top=11+breath;
  px(c,K,1,top,26,1);px(c,K,-1,top+1,2,1);px(c,K,27,top+1,2,1);
  px(c,G,1,top+1,26,1);
  for(let y=top+2;y<20;y++){px(c,K,-2,y);px(c,G,-1,y,30,1);px(c,K,29,y);}
  px(c,'#93c974',-1,19,30,1);px(c,K,-2,20,32,1);
  for(const fx of [0,8,18,26])px(c,G,fx,21,2,1);
  px(c,K,6,16,3,1);px(c,K,19,16,3,1);
}

