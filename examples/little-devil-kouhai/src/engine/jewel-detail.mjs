// The choker turns behind the throat at two small material tangencies.
// Fit only these rear returns after the head and throat have settled.
// The front plaque and its hinge keep their original motion.
import {samplePoint} from './head-refit.mjs';

export const returns=[[1090,1207],[1316,1207]];
const smooth=t=>(t=Math.min(1,Math.max(0,t)),t*t*(3-2*t));
export function fitting(neck,band){
 const weights=[];
 for(let i=0;i<band.verts.length;i+=2){
   const x=band.verts[i],y=band.verts[i+1],side=x<1190?0:1;
   const dx=Math.abs(x-returns[side][0]);
   weights.push([side,smooth((1274-y)/59)*smooth((82-dx)/54),x-returns[side][0],y-returns[side][1],.26*smooth((1256-y)/43)]);
 }
 const points=returns.map(([x,y])=>[neck,band].map(m=>samplePoint(m.verts,m.tris,x,y)));
 return {weights,points};
}
const known=new WeakMap();
export function refitJewels(layers,params,phys,list){
 // The added backing strip of skirt_base_core reaches the shoulders.
 // Keep it behind the inside collar rather than visible at the throat.
 if(list){
   const back=list.findIndex(d=>d.id==='back_collar_inner');
   const before=list.findIndex(d=>d.id==='neck_cylinder_bleed');
   if(back>=0&&before>back+1)list.splice(before-1,0,...list.splice(back,1));
 }
 const neck=layers.get('neck_cylinder_bleed'),band=layers.get('choker_band');
 if(!neck||!band)return;
 if(!known.has(band)){
   const mesh=band.def.mesh;
   const row=returns.map(([x])=>samplePoint(mesh.verts,mesh.tris,x,1236));
   known.set(band,{...fitting(neck.def.mesh,mesh),row});
 }
 const {weights,points,row}=known.get(band);
 const target=points.map(([skin])=>skin(neck.curPos));
 const source=points.map(([,strap])=>strap(band.curPos));
 const unit=returns[1][0]-returns[0][0];
 const c=(target[1][0]-target[0][0])/unit,d=(target[1][1]-target[0][1])/unit;
 // At strong opposing rotations the hidden skin can fold back over
 // itself. Keep some leather thickness in the projected neck normal.
 const norm=Math.hypot(c,d)||1,nx=-d/norm,ny=c/norm;
 for(let s=0;s<2;s++){
   const p=target[s],q=row[s](band.curPos);
   const lift=Math.max(0,.26*(1236-returns[s][1])*norm-(q[0]-p[0])*nx-(q[1]-p[1])*ny);
   p[0]-=nx*lift;p[1]-=ny*lift;
 }
 for(let i=0;i<weights.length;i++){
   const [s,w,x,y,r]=weights[i];
   // Return to the Web neck solver's own skinning before the first
   // leather contact row. The neck side already follows mapNeck there.
   const f=w*smooth((1236-band.def.mesh.verts[2*i+1])/23.5);
   band.curPos[2*i]+=f*(target[s][0]-source[s][0]+r*(source[s][0]+x*c-y*d-band.curPos[2*i]));
   band.curPos[2*i+1]+=f*(target[s][1]-source[s][1]+r*(source[s][1]+x*d+y*c-band.curPos[2*i+1]));
 }
 band.uploadPositions();
}
