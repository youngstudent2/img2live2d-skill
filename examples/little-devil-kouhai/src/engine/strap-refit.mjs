import {hemPin} from './hem-refit.mjs';
// Silver hearts are painted in the leather. Project all overlapping plates
// with the same shoulder and clip contacts, preserving the metal's shape.
export function strapPins(top,clip,side){
 const [x,y,u,v]=side==='L'?[915,1210,1072,1917]:[1455,1210,1556,1875];
 const a=hemPin(top,x,y),b=hemPin(clip,u,v);
 const dx=x-u,dy=y-v,n=dx*dx+dy*dy;
 function project(p,q,s){
   const du=p[0]-q[0],dv=p[1]-q[1],r=(du*dx+dv*dy)/n,t=(dv*dx-du*dy)/n;
   const out=new Float32Array(s.length);
   for(let i=0;i<s.length;i+=2){
     const j=s[i]-u,k=s[i+1]-v;
     out[i]=q[0]+j*r-k*t;out[i+1]=q[1]+k*r+j*t;
   }
   return out;
 }
 return {a,b,project};
}
const cache=new WeakMap();
export function refitStraps(layers){
 for(const side of 'LR'){
   const layer=id=>layers.get('suspender_'+side+'_'+id);
   const top=layer('strap'),clip=layer('bat_clip'),trim=layer('heart_buckle');
   if(!top||!clip||!trim)continue;
   if(!cache.has(top))cache.set(top,strapPins(top.def.mesh,clip.def.mesh,side));
   const {a,b,project}=cache.get(top);
   const p=[0,1].map(i=>a(top.curPos,i)),q=[0,1].map(i=>b(clip.curPos,i));
   for(const target of [top,trim]){
      target.curPos.set(project(p,q,target.def.mesh.verts));target.uploadPositions();
   }
 }
}
