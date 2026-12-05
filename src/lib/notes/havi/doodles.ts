// Original little pen drawings. Coordinates stay local until a free paper slot is chosen.
export type Point = [number, number];
export type Drawing = { strokes: Point[][]; color: string; width?: number; alpha?: number };
export type Doodle = Drawing & { id: string; label: string };
function curve(a: Point,b: Point,c: Point,d: Point): Point[] {
  return Array.from({length:25},(_,i)=>{const t=i/24,u=1-t;return [u*u*u*a[0]+3*u*u*t*b[0]+3*u*t*t*c[0]+t*t*t*d[0],u*u*u*a[1]+3*u*u*t*b[1]+3*u*t*t*c[1]+t*t*t*d[1]];});
}
const circle=(x:number,y:number,r:number):Point[]=>Array.from({length:33},(_,i)=>[x+Math.cos(i/32*Math.PI*2)*r,y+Math.sin(i/32*Math.PI*2)*r]);
const star: Point[]=Array.from({length:11},(_,i)=>{const a=-Math.PI/2+i*Math.PI/5,r=i%2?12:28;return [40+Math.cos(a)*r,34+Math.sin(a)*r];});
const green='#547459';
export const DOODLES: readonly Doodle[] = [
  {id:'coil',label:'خربشة ملتفة',color:green,strokes:[curve([7,30],[-7,4],[48,3],[38,29]),curve([38,29],[24,54],[1,13],[52,20]),curve([52,20],[76,15],[38,46],[76,31])]},
  {id:'cat',label:'قط صغير',color:green,strokes:[[[9,36],[9,7],[24,18],[35,14],[47,14],[59,18],[73,7],[73,36]],curve([73,36],[75,67],[6,67],[9,36]),[[24,29],[24,34]],[[57,29],[57,34]],[[35,41],[41,45],[47,41]],[[15,39],[0,35]],[[66,39],[80,35]]]},
  {id:'heart',label:'قلب',color:'#b8757f',strokes:[curve([40,61],[-3,34],[17,0],[40,22]),curve([40,22],[62,0],[84,35],[40,61])]},
  {id:'star',label:'نجمة',color:green,strokes:[star]},
  {id:'flower',label:'زهرة',color:green,strokes:[circle(40,24,7),...Array.from({length:5},(_,i)=>{const a=i*Math.PI*2/5;return circle(40+Math.cos(a)*16,24+Math.sin(a)*16,10);}),[[40,44],[40,67]],curve([40,55],[20,39],[16,61],[40,60])]},
  {id:'fish',label:'سمكة',color:green,strokes:[curve([13,34],[31,5],[58,10],[65,32]),curve([65,32],[49,57],[27,57],[13,34]),[[65,32],[79,14],[78,51],[65,32]],[[27,28],[27,31]],curve([38,20],[49,29],[49,37],[38,45])]},
  {id:'butterfly',label:'فراشة',color:green,strokes:[[[40,19],[40,58]],curve([40,29],[-7,-6],[-4,65],[40,41]),curve([40,41],[6,37],[12,82],[40,49]),curve([40,29],[86,-6],[86,65],[40,41]),curve([40,41],[73,37],[69,82],[40,49]),[[40,22],[30,9]],[[40,22],[50,9]]]},
  {id:'moon',label:'هلال',color:green,strokes:[curve([57,6],[4,0],[3,65],[57,64]),curve([57,64],[25,48],[25,22],[57,6]),[[71,12],[71,23]],[[66,18],[76,18]]]},
  {id:'cloud',label:'غيمة',color:green,strokes:[curve([14,49],[-5,47],[-1,23],[17,25]),curve([17,25],[18,-1],[51,0],[55,22]),curve([55,22],[77,10],[88,48],[66,49]),[[66,49],[14,49]],[[28,58],[24,67]],[[49,58],[45,67]]]},
  {id:'rabbit',label:'أرنب',color:green,strokes:[curve([23,29],[0,-11],[31,-3],[32,27]),curve([44,27],[46,-8],[72,-4],[55,30]),curve([55,30],[86,73],[3,73],[23,29]),[[29,39],[29,43]],[[50,39],[50,43]],[[36,49],[40,53],[44,49]]]},
  {id:'plane',label:'طائرة ورقية',color:green,strokes:[[[2,28],[77,4],[50,65],[35,41],[2,28]],[[35,41],[77,4]],[[35,41],[28,59],[43,49]],curve([5,48],[1,68],[19,73],[29,67])]},
  {id:'turtle',label:'سلحفاة',color:green,strokes:[curve([14,43],[12,1],[65,1],[65,43]),[[65,43],[14,43]],circle(73,35,9),[[24,44],[20,56],[29,56]],[[53,44],[57,56],[48,56]],[[34,17],[28,29],[39,41],[51,29],[46,17]],[[15,30],[28,29]],[[51,29],[64,30]]]},
];
export function placeDoodle(doodle:Doodle,at:Point,scale=1):Drawing {
  return {color:doodle.color,strokes:doodle.strokes.map(s=>s.map(p=>[p[0]*scale+at[0],p[1]*scale+at[1]]))};
}
