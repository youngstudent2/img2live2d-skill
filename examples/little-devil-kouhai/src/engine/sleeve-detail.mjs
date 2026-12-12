// Protect the knitted shoulder when a turn, a tilt and a raised wrist pull
// in opposite directions. Work in rest-relative coordinates. The base UV
// hull also contains near-collinear helper triangles along transparent edges.
const cache=new WeakMap();
function topology(g){
 const t=g.tris,v=g.basePos,q=[];
 for(let j=0;j<t.length;j+=3){
  const i=t[j]*2,k=t[j+1]*2,l=t[j+2]*2;
  const x=v[k]-v[i],y=v[k+1]-v[i+1],u=v[l]-v[i],w=v[l+1]-v[i+1];
  const a=x*w-y*u;
  if(Math.abs(a)<.05*Math.max(x*x+y*y,u*u+w*w,(x-u)**2+(y-w)**2))continue;
  q.push({i,k,l,x,y,u,w,a});
 }
 return q;
}
function protect(g){
 let faces=cache.get(g);
 if(!faces){faces=topology(g);cache.set(g,faces);}
 const p=g.curPos;
 let worst=1;
 for(const f of faces){
  const {i,k,l}=f;
  const det=(p[k]-p[i])*(p[l+1]-p[i+1])-(p[k+1]-p[i+1])*(p[l]-p[i]);
  worst=Math.min(worst,det/f.a);
 }
 // Two subpixel hull triangles on the left elbow include visible edge ink.
 // Fit their control points to the neighboring boundary endpoints even on
 // relaxed poses. Otherwise a nearly collinear dark texel can fan out.
 const edge=g.def.id==='arm_L_upper_sleeve'&&g.basePos[34]===276&&g.basePos[40]===388.5;
 if(worst>=.65&&!edge)return;
 const orig=p.slice();
 const t=Math.max(0,Math.min(1,(.65-worst)/.46)),gain=t*t*(3-2*t);
 // Clamp the signed singular values, never interchange the two sides of a
 // knit face. Each projection preserves the current triangle's centroid.
 for(let round=0;gain>0&&round<30;round++){
  let err=0;
  for(let h=0;h<faces.length;h++){
   const f=faces[round&1?faces.length-h-1:h],{i,k,l,x,y,u,w,a}=f;
   const ax=p[k]-p[i],ay=p[k+1]-p[i+1],bx=p[l]-p[i],by=p[l+1]-p[i+1];
   const m=(ax*w-bx*y)/a,n=(bx*x-ax*u)/a,r=(ay*w-by*y)/a,s=(by*x-ay*u)/a;
   const tx=(m+s)*.5,ty=(r-n)*.5,hx=(m-s)*.5,hy=(r+n)*.5;
   const t=Math.sqrt(tx*tx+ty*ty),q=Math.sqrt(hx*hx+hy*hy);
   const lo=t-q,hi=t+q;
   if(lo>.53&&hi<1.48)continue;
   const low=Math.max(.53,Math.min(lo,1.48)),high=Math.min(1.48,Math.max(hi,.53));
   const tc=(high+low)*.5/Math.max(t,.00001)-1,qc=(high-low)*.5/Math.max(q,.00001)-1;
   const a0=tx*tc+hx*qc,a1=hy*qc-ty*tc,b0=ty*tc+hy*qc,b1=tx*tc-hx*qc;
   const dx=a0*x+a1*y,dy=b0*x+b1*y,du=a0*u+a1*w,dv=b0*u+b1*w;
   const mx=(dx+du)/3,my=(dy+dv)/3;
   p[i]-=mx;p[i+1]-=my;p[k]+=dx-mx;p[k+1]+=dy-my;
   p[l]+=du-mx;p[l+1]+=dv-my;
   err=Math.max(err,Math.abs(dx),Math.abs(du),Math.abs(dy),Math.abs(dv));
  }
  if(err<.035)break;
 }
 for(let i=0;i<p.length;i++)p[i]=orig[i]+(p[i]-orig[i])*gain;
 if(edge){
  const v=g.basePos,x=v[40]-v[34],y=v[41]-v[35],d=x*x+y*y;
  const u=p[40]-p[34],w=p[41]-p[35];
  const a=(u*x+w*y)/d,b=(w*x-u*y)/d;
  for(const i of [36,38]){
    const h=v[i]-v[34],k=v[i+1]-v[35];
    p[i]=p[34]+a*h-b*k;
    p[i+1]=p[35]+b*h+a*k;
  }
 }
 // A neighboring face may have perturbed an already updated hull vertex.
 // Correct only the remaining shortfall with the signed area gradient.
 for(let round=0;round<48;round++){
  let stable=true;
  for(const {i,k,l,a} of faces){
   const x=p[k]-p[i],y=p[k+1]-p[i+1],u=p[l]-p[i],v=p[l+1]-p[i+1];
   const area=x*v-y*u;
   if(area/a>.2399)continue;
   stable=false;
   const den=(x-u)**2+(y-v)**2+x*x+y*y+u*u+v*v;
   const step=(.26*a-area)/Math.max(1e-6,den);
   p[i]+=step*(y-v);p[i+1]+=step*(u-x);
   p[k]+=step*v;p[k+1]-=step*u;
   p[l]-=step*y;p[l+1]+=step*x;
  }
  if(stable)break;
 }
 for(let i=0;i<p.length;i++)orig[i]=p[i]-orig[i];
 g.uploadPositions();
 return orig;
}
// Keep the forearm shading, cuff reference mesh and shoulder backing
// in the same material coordinates as the paint they follow.
const links=new WeakMap();
function transfer(g,to,delta){
 let points=links.get(to);
 if(!points){
  points=[];
  const v=g.basePos,p=to.basePos,tri=g.tris;
  for(let j=0;j<p.length;j+=2){
   for(let n=0;n<tri.length;n+=3){
    const a=2*tri[n],b=2*tri[n+1],c=2*tri[n+2];
    const x=v[b]-v[a],y=v[b+1]-v[a+1],u=v[c]-v[a],w=v[c+1]-v[a+1];
    const det=x*w-y*u;
    if(Math.abs(det)<.0001)continue;
    const dx=p[j]-v[a],dy=p[j+1]-v[a+1];
    const B=(dx*w-dy*u)/det,C=(x*dy-y*dx)/det,A=1-B-C;
    if(Math.min(A,B,C)<-.0001)continue;
    points.push({j,a,b,c,A,B,C});break;
   }
  }
  links.set(to,points);
 }
 for(const {j,a,b,c,A,B,C} of points){
  to.curPos[j]+=delta[a]*A+delta[b]*B+delta[c]*C;
  to.curPos[j+1]+=delta[a+1]*A+delta[b+1]*B+delta[c+1]*C;
 }
 to.uploadPositions();
}
// At high yaw the shirt can retract behind the lining near the raised
// arm. Let the unprinted seam allowance track the underside of the
// adjacent sleeve while the two are vertically overlapping.
function seam(layers){
 const shirt=layers.get('shirt_torso_base'),arm=layers.get('arm_L_upper_sleeve'),right=layers.get('arm_R_upper_sleeve');
 if(!shirt||!arm||!right||shirt.basePos[56]!==628||Math.round(arm.basePos[294])!==645||Math.round(right.basePos[34])!==1691)return;
 const p=shirt.curPos,q=arm.curPos;
 const t=Math.max(0,Math.min(1,(p[59]-q[295]-18)/39));
 const gap=t*t*(3-2*t)*Math.max(0,Math.min(72,p[58]-q[294]+5));
 const lift=Math.max(0,Math.min(45,p[3]-right.curPos[35]+6));
 // Keep the two almost collinear top and side boundaries collinear.
 const run=p[63]-p[57];
 if(run>24){
  for(let i=56;i<=60;i+=2)p[i]-=1.32*gap*(p[63]-p[i+1])/run;
  // Vertices 28, 29, 31 are collinear to float precision in the source.
  // Keep the middle point on its authored side after float32 conversion.
  p[58]=Math.max(p[58],p[56]+(p[62]-p[56])*(p[59]-p[57])/run+.001);
 }
 for(let i=0;i<4;i++)p[1+2*i]-=lift*(p[2*i]-p[56])/Math.max(1,p[2]-p[56]);
 shirt.uploadPositions();
}
export function refitSleeves(layers, stabilize){
 for(const side of 'LR'){
  const g=layers.get('arm_'+side+'_upper_sleeve');
  if(!g)continue;
  // Treat hull stabilization as part of the sleeve deformation. Carry its
  // displacement to every overlapping piece before the final local guard.
  const start=g.curPos.slice();
  let d=protect(g);
  if(stabilize && stabilize(g,true)){
   for(let j=0;j<start.length;j++)start[j]=g.curPos[j]-start[j];
   d=start;
   g.uploadPositions();
  }
  if(!d)continue;
  for(const role of ['forearm_sleeve','cuff_stripes','shoulder_cap_bleed']){
   const tgt=layers.get('arm_'+side+'_'+role);
   if(tgt)transfer(g,tgt,d);
  }
 }
 seam(layers);
}
