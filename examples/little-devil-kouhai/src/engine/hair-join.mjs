// Resampled continuous hair contact over the packed vertical slices.
// Each cache row is a local weighted plane of the existing displacement,
// retaining the sweep, bend and natural spring of the active rig.
const cached=new WeakMap();
function build(layers,side) {
 const parts=[],samples=[];
 for(let i=1;i<=6;i++)for(const type of ['base','crimson']){
   const l=layers.get('twintail_'+side+'_strand_0'+i+'_'+type);
   if(!l)continue;
   const rest=l.basePos;
   parts.push(l);
   if(type==='base')for(let k=0;k<rest.length;k+=2)if(rest[k+1]>830)
     samples.push({l,k,x:rest[k],y:rest[k+1]});
 }
 const operators=[];
 for(const layer of parts){
   const r=layer.basePos;
   for(let i=0;i<r.length;i+=2){
     const x=r[i],y=r[i+1];
     if(y<=1100)continue;
     const t=Math.min(1,(y-1100)/390),fade=t*t*(3-2*t);
     const neighbors=[];
     let sw=0,sx=0,sy=0,sxx=0,sxy=0,syy=0;
     for(let j=0;j<samples.length;j++){
       const p=samples[j],dx=(p.x-x)/240,dy=(p.y-y)/135,r2=dx*dx+dy*dy;
       if(r2>10)continue;
       const w=Math.exp(-r2);sw+=w;sx+=dx*w;sy+=dy*w;
       sxx+=dx*dx*w;sxy+=dx*dy*w;syy+=dy*dy*w;
       neighbors.push([j,w,dx,dy]);
     }
     const a=sxx*syy-sxy*sxy,b=sy*sxy-sx*syy,c=sx*sxy-sy*sxx,n=a*sw+b*sx+c*sy;
     if(n<=1e-7)continue;
     const idx=new Uint16Array(neighbors.length),wgt=new Float32Array(neighbors.length);
     for(let j=0;j<neighbors.length;j++){
       const [k,w,dx,dy]=neighbors[j];idx[j]=k;wgt[j]=w*(a+dx*b+dy*c)/n;
     }
     operators.push({layer,i,idx,wgt,fade});
   }
 }
 const dx=new Float32Array(samples.length),dy=new Float32Array(samples.length);
 return ()=>{
   for(let j=0;j<samples.length;j++){
     const p=samples[j],v=p.l.curPos;dx[j]=v[p.k]-p.x;dy[j]=v[p.k+1]-p.y;
   }
   for(const {layer,i,idx,wgt,fade} of operators){
     let x=0,y=0;
     for(let j=0;j<idx.length;j++){const k=idx[j];x+=dx[k]*wgt[j];y+=dy[k]*wgt[j]}
     const v=layer.curPos,r=layer.basePos;
     v[i]+=fade*(x+r[i]-v[i]);v[i+1]+=fade*(y+r[i+1]-v[i+1]);
   }
   for(const l of parts)l.uploadPositions();
 };
}
export function settleHairSlices(layers){
 if(!cached.has(layers))cached.set(layers,['L','R'].map(s=>build(layers,s)));
 for(const run of cached.get(layers))run();
}
