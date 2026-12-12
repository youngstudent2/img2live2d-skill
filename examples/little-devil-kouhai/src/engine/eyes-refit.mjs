// Fold only the tail of the upper liner back towards the lower canthus
// during a blink. The original blink left that descending stroke about
// one-quarter eye height below the lower lid. Coordinates use the two
// lash plates, with zero correction at a fully open eye.
const sat=x=>Math.min(1,Math.max(0,x));
export function cornerLift(side,box,x,y,open,smile) {
  const [l,t,w,h]=box, u=(x-l)/w;
  const z=sat(((side==='R'?u:1-u)-.48)/.21);
  const tail=Math.max(0,y-t-h*(side==='R' ? .316 : .367));
  return (1-sat(open))*(1-.20*sat(smile))*tail*.378*z*z*(3-2*z);
}

// Smile follows the closed eye at the outside corner but cushions the
// inner opening at the center. The mask and the lash use the same travel.
export function sharedLidLift(relX,open,smile) {
  const t=sat(open),arch=Math.max(0,1-Math.abs(relX)*1.7);
  return sat(smile)*(11*(1-t)+6*t*arch);
}

export function refitEyes(layers,params,phys) {
  for(const side of ['L','R']){
    const lash=layers.get('eye_'+side+'_lash_upper_main');
    if(!lash?.def?.bbox||!lash?.basePos||!lash?.curPos)continue;
    const open=(params['eyeOpen'+side]??1)*(params.autoBlink?(phys.autoBlink??1):1);
    for(const name of ['sclera_base','lash_lower']) {
      const part=layers.get('eye_'+side+'_'+name);
      if(part && positiveEye(part.basePos,part.curPos,part.tris))part.uploadPositions();
    }
    if(open>=1)continue;
    const smile=params['eyeSmile'+side]??params.eyeSmile??0;
    // Recover the current vertical from the transformed patch, including
    // head rotation. The closure is applied in this local frame.
    const v=lash.basePos,p=lash.curPos,b=lash.def.bbox;
    let lo=0,hi=0;
    for(let i=2;i<v.length;i+=2){
      if(v[i]<v[lo])lo=i;
      if(v[i]>v[hi])hi=i;
    }
    const sx=p[hi]-p[lo],sy=p[hi+1]-p[lo+1];
    const norm=Math.hypot(sx,sy); if(norm<.01)continue;
    for(let i=0;i<v.length;i+=2) {
      const d=cornerLift(side,b,v[i],v[i+1],open,smile);
      p[i]+=sy/norm*d;p[i+1]-=sx/norm*d;
    }
    positiveEye(v,p,lash.tris);lash.uploadPositions();
  }
}

// Protect the lower sclera from a smile lift that overtakes the upper edge,
// as well as the compressed tail of the liner. For baked poses preserve x
// so the area remains linear in y over interpolated opening keyforms.
export function positiveEye(p,q,t,verticalOnly=false,margin=.025) {
 let updated=false;
 for(let pass=0;pass<(verticalOnly?90:22);pass++) {
  let changed=false;
  for(let i=0;i<t.length;i+=3){
   const a=t[i]*2,b=t[i+1]*2,c=t[i+2]*2;
   const ref=(p[b]-p[a])*(p[c+1]-p[a+1])-(p[b+1]-p[a+1])*(p[c]-p[a]);
   if(Math.abs(ref)<.8)continue;
   const area=(q[b]-q[a])*(q[c+1]-q[a+1])-(q[b+1]-q[a+1])*(q[c]-q[a]);
   if(area/ref>=margin*.84)continue;
   const ax=verticalOnly?0:q[b+1]-q[c+1],ay=q[c]-q[b];
   const bx=verticalOnly?0:q[c+1]-q[a+1],by=q[a]-q[c];
   const cx=verticalOnly?0:q[a+1]-q[b+1],cy=q[b]-q[a];
   const norm=ax*ax+ay*ay+bx*bx+by*by+cx*cx+cy*cy;
   const step=(margin*ref-area)/Math.max(norm,1e-8);
   q[a]+=ax*step;q[a+1]+=ay*step;q[b]+=bx*step;
   q[b+1]+=by*step;q[c]+=cx*step;q[c+1]+=cy*step;
   changed=updated=true;
  }
  if(!changed)break;
 }
 return updated;
}
