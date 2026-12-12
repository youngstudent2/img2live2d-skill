// Texture-stage material operations. Straight RGBA in the original artwork grid.
// No screen-space key, backdrop substitution or per-frame processing.
'use strict';
const fs=require('node:fs');
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const byte=x=>clamp(Math.round(x),0,255);
const ramp=(a,b,x)=>{const f=clamp((x-a)/(b-a),0,1);return f*f*(3-2*f)};

// Solve C = alpha * F + (1-alpha) * B in the source plate's RGB space.
// The dark ink is local to each outline. A bright overshoot beyond B has
// negative projected coverage, even when its absolute distance from B is high.
function unmatte(src,w,h,bg) {
  const out=Buffer.from(src),N=w*h;
  const near=new Uint8Array(N);
  let n=0,clear=0;
  const [br,bgG,bb]=bg;
  for(let p=0;p<N;p++){
    const i=p*4,r=src[i],g=src[i+1],b=src[i+2];
    near[p]=+(src[i+3]<14 || (Math.min(r,g,b)>197 && Math.max(r,g,b)-Math.min(r,g,b)<39));
  }
  // Walk inward, never borrow a color across a transparent gap.
  const offsets=[];
  for(let y=-5;y<=5;y++)for(let x=-5;x<=5;x++) {
    const d=x*x+y*y;
    if(!d||d>25)continue;
    const steps=Math.max(Math.abs(x),Math.abs(y)), inner=[];
    for(let k=1;k<steps;k++)inner.push(Math.round(x*k/steps)+Math.round(y*k/steps)*w);
    offsets.push({d,delta:y*w+x,inner});
  }
  offsets.sort((a,b)=>a.d-b.d);
  for(let y=5;y<h-5;y++)for(let x=5;x<w-5;x++){
    const p=y*w+x,i=4*p;
    const r=src[i],g=src[i+1],b=src[i+2],a=src[i+3];
    if(!a||g<48)continue;
    const chroma=Math.max(r,g,b)-Math.min(r,g,b);
    // Painted raspberry strands and the pink/purple specular bands are chromatic.
    if(chroma>64 || (chroma>43 && g<128))continue;
    if(!near[p]&&!offsets.slice(0,20).some(q=>near[p+q.delta]))continue;
    let rank=Infinity,best=-1;
    for(const q of offsets){
      if(q.d>rank)break;
      const j=4*(p+q.delta);
      if(src[j+3]<195 || src[j+1]>Math.min(g-17,80))continue;
      if(q.inner.some(dp=>src[4*(p+dp)+3]<12))continue;
      const score=q.d+0.044*src[j+1]+0.019*Math.abs(src[j]-src[j+2]);
      if(score<rank){rank=score;best=j;}
    }
    if(best<0 && !(g>145 && chroma<48))continue;
    // Fallback only for pale, subpixel tips with no opaque neighbour.
    const fr=best<0?65:src[best],fg=best<0?30:src[best+1],fb=best<0?53:src[best+2];
    const dr=br-fr,dg=bgG-fg,db=bb-fb;
    const u=clamp(((br-r)*dr+(bgG-g)*dg+(bb-b)*db)/(dr*dr+dg*dg+db*db),0,1);
    const err=Math.hypot(r-br+u*dr,g-bgG+u*dg,b-bb+u*db);
    const trust=(1-ramp(29,57,err))*(1-ramp(40,64,chroma))*ramp(46,97,g);
    if(trust<.01||u>=.999)continue;
    const cov=Math.min(a,byte(255*u));
    const blend=ramp(.28,.86,u)*.72;
    for(let c=0;c<3;c++){
      const local=[fr,fg,fb][c],B=bg[c],v=src[i+c];
      const inv=B+(v-B)/Math.max(.06,u);
      const color=local+blend*clamp(inv-local,-30,30);
      out[i+c]=byte(v+(color-v)*trust);
    }
    out[i+3]=byte(a+trust*(cov-a));n++;
    if(out[i+3]<4){out[i+3]=0;clear++}
  }
  console.error('[hair] '+n+' matte samples, '+clear+' outside silhouette');
  return out;
}

// The hands face inward. Leave the forearm in the sleeve, turn the fingers
// about a smooth local palm axis, and let the compiler triangulate the result.
function thumbBelow(src,w,h,side,paint){
  const dst=Buffer.alloc(src.length),axis=new Float64Array(w);
  const col=u=>side==='L'?u:w-1-u;
  // Estimate only along the wrist. Using a separate axis for every fingertip
  // would fold the spaces between the thumb and index finger.
  for(let u=0;u<w;u++){
    let lo=h,hi=-1;
    for(let y=0;y<h;y++)if(src[(w*y+col(u))*4+3]>42){lo=Math.min(lo,y);hi=y}
    axis[u]=hi<lo?NaN:lo+hi;
  }
  for(let u=0;u<w;u++){
    if(!Number.isFinite(axis[u]))continue;
    const x=col(u),start=Math.max(0,u-13),end=Math.min(w-1,u+13);
    let sum=0,z=0;
    for(let k=start;k<=end;k++)if(Number.isFinite(axis[k])){
      const weight=14-Math.abs(k-u);sum+=axis[k]*weight;z+=weight;
    }
    const palm=ramp(.23,.54,u/w),wrist=ramp(.12,.22,u/w);
    const bend=(1-wrist)*axis[u]+wrist*sum/z;
    const pivot=bend+(h-1-bend)*palm;
    for(let y=0;y<h;y++){
      const i=4*(w*y+x);
      if(u/w<.065){dst.writeUInt32LE(src.readUInt32LE(i),i);continue;}
      const v=pivot-y,j=Math.floor(v);
      if(j<0||j>=h-1)continue;
      const k=4*(w*j+x),l=k+4*w;
      const a0=(j+1-v)*src[k+3],a1=(v-j)*src[l+3],a=a0+a1;
      if(a<1)continue;
      for(let c=0;c<3;c++)dst[i+c]=byte((a0*src[k+c]+a1*src[l+c])/a);
      dst[i+3]=byte(a);
    }
  }
  // Blend through the plain wrist under the cuff. A separate paint dab from
  // the original sleeve tuck can protrude below the wrist once turned over.
  const low=new Float64Array(w);
  for(let u=0;u<w*.38;u++){
    const x=col(u),mix=ramp(.08,.205,u/w);
    for(let y=0;y<h;y++){
      const i=4*(y*w+x);
      if(mix<1){
        const a=src[i+3]*(1-mix),b=dst[i+3]*mix;
        if(a+b>0)for(let c=0;c<3;c++)dst[i+c]=byte((src[i+c]*a+dst[i+c]*b)/(a+b));
        dst[i+3]=byte(a+b);
      }
      if(dst[i+3]>100)low[u]=y;
    }
  }
  for(let u=Math.ceil(.16*w);u<w*.32;u++){
    const line=.5*(low[u-15]+low[u+15]);
    if(low[u]<line+1.5)continue;
    for(let y=Math.floor(line)+1;y<h;y++){
      const i=4*(y*w+col(u))+3;
      dst[i]=byte(dst[i]*clamp(line+1.45-y,0,1));
    }
  }
  // Only retain the continuous wrist silhouette. Do not close the open
  // negative space between the thumb and fingers further along the palm.
  for(let u=Math.ceil(.15*w);u<w*.32;u++){
    const x=col(u),mid=Math.floor(axis[u]/2);
    let gap=false,ink=false;
    for(let y=mid;y<h;y++){
      const i=4*(w*y+x);
      if(dst[i+3]<65)gap=true;
      if(dst[i]<135&&dst[i+3]>128)ink=true;
      if(ink && dst[i]>202)gap=true;
      if(gap)dst.fill(0,i,i+4);
    }
  }
  // The inside fingertip of the right plate ends on a straight crop.
  // Complete its cap within the existing UV margin, behind the head.
  if(side==='R'){
    let edge=w,lo=h,hi=0;
    for(let x=0;x<w&&edge===w;x++)for(let y=0;y<h;y++){
      if(dst[4*(y*w+x)+3]>140){edge=x;lo=Math.min(y,lo);hi=y;}
    }
    if(hi-lo>22 && hi-lo<44 && edge<.03*w){
      const radius=(hi-lo)/2,rx=radius*.72,cy=(lo+hi)/2;
      const ink=4*(lo*w+edge);
      const stroke=[dst[ink],dst[ink+1],dst[ink+2]];
      for(let x=edge;x<=edge+rx;x++)for(let y=lo-3;y<=hi+1;y++){
        const i=4*(w*y+x);
        if(!dst[i+3])continue;
        const dx=x-edge;
        const q=(Math.hypot((dx-rx)/rx,(y-cy+.39*dx)/(radius+2.3))-1)*rx;
        const fade=1-ramp(.76*rx,rx,dx);
        const weight=fade*ramp(-1.55,-.42,q);
        for(let c=0;c<3;c++)dst[i+c]=byte(dst[i+c]*(1-weight)+stroke[c]*weight);
        dst[i+3]=byte(dst[i+3]*(1-fade*ramp(-.56,.5,q)));
      }
    }
  }
  return require('./hand_cel.cjs').celPalm(dst,w,h,side,paint);
}
module.exports={unmatte,thumbBelow};
if(require.main===module){
  const [op,width,height,...args]=process.argv.slice(2),w=+width,h=+height;
  if(!['curls','L','R'].includes(op))throw Error('Unknown material operation');
  const payload=fs.readFileSync(0), plane=w*h*4;
  const src=payload.subarray(0,plane), paint=payload.subarray(plane);
  if(src.length!==plane || (op==='curls' && paint.length))throw Error('Wrong source plane size');
  const result=op==='curls'?unmatte(src,w,h,args.map(Number)):thumbBelow(src,w,h,op,paint);
  process.stdout.write(result);
}
