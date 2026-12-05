// Small, continuous acting layer. No timers, frame randomness or React updates.
// References: Animation Mentor natural breathing / blink-and-eye-motion tutorials (2025).
export const clamp = (v:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v));
/** Smoothstep easing shared by every Havi motion. */
export const ease = (v:number)=>{const p=clamp(v);return p*p*(3-2*p);};
const phase = (t:number,period:number)=>((t%period)+period)%period;
function breathAt(t:number){const p=phase(t,5.2)/5.2;return p<.64?ease(p/.64):1-ease((p-.64)/.36);}
function blinkAt(t:number,start:number){const p=(t-start)/.22;return p<0||p>1?0:p<.3?ease(p/.3):p<.46?1:1-ease((p-.46)/.54);}
export function sampleLife(seconds:number,reduced=false){
  if(reduced)return {scaleX:1,scaleY:1,blink:0,lookX:0,lookY:0,chin:0,feet:0,headY:0};
  const t=Math.max(0,seconds), cycle=Math.floor(t/19.7), local=phase(t,19.7);
  const breath=breathAt(t+.13*Math.sin(t*.21));
  const glance=local<2.2?0:local<5.1?1:local<9.3?2:local<13.8?3:4;
  const looks=[[0,0],[-1,0],[-1,1],[0,1],[0,0]];
  const blink=Math.max(...[2.12,5.02,9.2,15.1].map(at=>blinkAt(local,at)),cycle%3===1?blinkAt(local,5.36):0);
  // One brief chin-touch every ~20 seconds, with quiet holds around it.
  const f=(local-6.5)/1.25, chin=f>0&&f<1?Math.sin(Math.PI*f):0;
  return {scaleX:1-breath*.009,scaleY:1+breath*.032,blink,
    lookX:looks[glance][0]*(cycle%2?-1:1),lookY:looks[glance][1],chin,
    feet:Math.sin(t*1.15)*Math.sin(t*.22),headY:(breathAt(t-.2)-breath)*.7};
}
export function transitionLife(logicalAge:number,approach:number,reduced=false){
  if(reduced)return {progress:1,scaleX:1,scaleY:1};
  const prepare=.16;
  const anticipation=logicalAge<prepare?Math.sin(Math.PI*clamp(logicalAge/prepare)):0;
  const landing=(logicalAge-approach)/.32;
  const settle=landing>0&&landing<1?Math.sin(landing*Math.PI*2)*(1-landing):0;
  const squash=anticipation*.045+settle*.025;
  return {progress:ease((logicalAge-prepare)/(approach-prepare)),scaleX:1+squash*.4,scaleY:1-squash};
}
