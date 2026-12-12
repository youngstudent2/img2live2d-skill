// Shared construction for the 2304 x 3456 Kouhai artwork. Anchors lie in
// painted material, not in the transparent padding of a part's bounding box.
const smooth=t=>(t=Math.min(1,Math.max(0,t)),t*t*(3-2*t));
export const joints={
 L:{seat:[830,488],knot:[760,428],foot:[821,534],loop:[804,473],contact:[858,938],edge:618,dir:1},
 R:{seat:[1475,488],knot:[1543,477],foot:[1479,533],loop:[1501,472],contact:[1475,944],edge:1685,dir:-1}
};
export function samplePoint(p,t,x,y){
 let best=null,score=-Infinity;
 for(let i=0;i<t.length;i+=3){
  const a=t[i]*2,b=t[i+1]*2,c=t[i+2]*2;
  const u=p[b]-p[a],v=p[b+1]-p[a+1],s=p[c]-p[a],h=p[c+1]-p[a+1],det=u*h-s*v;
  if(Math.abs(det)<1e-6)continue;
  const j=((x-p[a])*h-(y-p[a+1])*s)/det,k=(u*(y-p[a+1])-v*(x-p[a]))/det;
  const m=Math.min(j,k,1-j-k);
  if(m>score){
   score=m;
   best=q=>[(1-j-k)*q[a]+j*q[b]+k*q[c],(1-j-k)*q[a+1]+j*q[b+1]+k*q[c+1]];
   if(m>=-1e-6)break;
  }
 }
 if(score<-.075)throw Error('Invalid attachment at '+x+','+y);
 return best;
}
export function ornament(side,name,x,y,yaw,pitch,swing=0,ribbon=0) {
 const {seat,loop,dir}=joints[side];
 // One local plane across the silver ring, red stone, bow cut and horn.
 // An independent hinge bends only the hanging charm and its own shadow.
 if(name.endsWith('heart_charm')){
   const u=x-loop[0],v=y-loop[1],a=swing;
   x=loop[0]+Math.cos(a)*u-Math.sin(a)*v;
   y=loop[1]+Math.sin(a)*u+Math.cos(a)*v;
 }
 const u=x-seat[0],v=y-seat[1];
 const tip=smooth((-v-95)/146);
 const tail=name.endsWith('_tails')?smooth((y-595)/209):0;
 return [u*(1+.088*dir*yaw-.044*yaw*yaw)-.065*yaw*v+tip*yaw*7+tail*ribbon*34,
         v*(1-.042*pitch)+u*(-.039*dir*pitch+.02*yaw)-tip*pitch*8];
}
export function handWeight(side,x) {
 const {edge,dir}=joints[side];
 return smooth((dir*(x-edge)+16)/270);
}
// Move the wrist and adjacent cuff together. The remaining travel bends
// the fingers instead of stretching all of the skin from a fixed sleeve.
export function contactWeight(side,name,x,y) {
 const j=joints[side],u=(x-j.edge)*j.dir;
 const wrist=smooth((u+343)/297)*(1-smooth((y-1000)/172));
 return .46*wrist+(name.endsWith('_hand_behind')?.54*handWeight(side,x):0);
}
export function neckWeight(x,y){
 return smooth((1230-y)/155)*smooth((y-940)/150);
}
export function throatEase(x,y){
 // Stretch the underlap only under the rear collar and side of the choker.
 const dx=x-1190;
 return Math.sign(dx)*smooth((Math.abs(dx)-60)/56)*smooth((y-1095)/85)*(1-smooth((y-1180)/49));
}
export function gripOffset(side,dx,dy){
 const k=joints[side].dir,along=dx*k;
 return [k*(along>0?99:54)*Math.tanh(along/(along>0?108:106)),46*Math.tanh(dy/70)];
}
export function neckOffset(x,y,dx,dy,active) {
 const w=neckWeight(x,y);
 return [w*38*Math.tanh(dx/88)+throatEase(x,y)*active*14,w*12*Math.tanh(dy/85)];
}
export function createHeadRefit(rig){
 const byId=new Map(rig.layers.map(x=>[x.id,x.mesh]));
 const pin=(id,p)=>samplePoint(byId.get(id).verts,byId.get(id).tris,...p);
 const sides=Object.keys(joints).map(s=>{
  const palm='arm_'+s+'_hand_behind',ear='ear_'+s+'_base',j=joints[s];
  const group=[...byId.keys()].filter(id=>id.startsWith('horn_'+s+'_')||id.startsWith('hair_ribbon_'+s+'_'));
  return {s,palm,ear,group,touch:pin(palm,j.contact),temple:pin(ear,j.contact),seat:pin('hair_crown_cap',j.seat),
   knot:pin('hair_crown_cap',j.knot),foot:pin('hair_crown_cap',j.foot)};
 });
 const throat=pin('neck_cylinder_bleed',[1170,1150]),jaw=pin('face_skin_base',[1170,1150]);
 const capA=pin('hair_crown_cap',[1040,440]),capB=pin('hair_crown_cap',[1270,440]);
 return (layers,p,phys)=>{
  const crown=layers.get('hair_crown_cap').curPos, a=capA(crown),b=capB(crown);
  const yaw=p.angleX/42,pitch=p.angleY/38;
  // Ignore the change in apparent width of a turned head when estimating scale.
  const theta=(p.angleZ+p.bodyAngleZ*.95*.42)*Math.PI/180;
  const scale=Math.min(1.17,Math.max(.87,Math.hypot(b[0]-a[0],b[1]-a[1])/230));
  const c=Math.cos(theta)*scale,h=Math.sin(theta)*scale;
  for(const {s,palm,ear,group,touch,temple,seat,knot,foot} of sides){
   const anchor=seat(crown);
   // Fit three points in the contact patch, fading to a rigid tip. Both
   // parts of the red jewel cross this patch and must have identical motion.
   const j=joints[s],ref=([x,y],at)=>{
    const [u,v]=ornament(s,'',x,y,yaw,pitch),q=at(crown);
    return [q[0]-anchor[0]-c*u+h*v,q[1]-anchor[1]-h*u-c*v];
   };
   const k=ref(j.knot,knot),f=ref(j.foot,foot);
   const knotX=j.knot[0]-j.seat[0],knotY=j.knot[1]-j.seat[1],footX=j.foot[0]-j.seat[0],footY=j.foot[1]-j.seat[1];
   const det=knotX*footY-knotY*footX;
   const sw=.46*Math.tanh(((phys['hornRing'+s]||0)*.42-theta*.36)/.46);
   for(const id of group){
    const g=layers.get(id); if(!g)continue;
    const v=g.basePos,d=g.curPos;
    for(let i=0;i<v.length;i+=2){
     const [x,y]=ornament(s,id,v[i],v[i+1],yaw,pitch,sw,Math.tanh((phys['hairRibbon'+s]||0)*2));
     const u=v[i]-j.seat[0],z=v[i+1]-j.seat[1],fall=1/Math.max(1,Math.hypot(u,z)/112);
     const wk=(u*footY-z*footX)*fall/det,wf=(z*knotX-u*knotY)*fall/det;
     d[i]=anchor[0]+x*c-y*h+wk*k[0]+wf*f[0];d[i+1]=anchor[1]+x*h+y*c+wk*k[1]+wf*f[1];
    }
    g.uploadPositions();
   }
   const q=touch(layers.get(palm).curPos),r=temple(layers.get(ear).curPos);
   const [x,y]=gripOffset(s,r[0]-q[0],r[1]-q[1]);
   for(const suffix of ['hand_behind','upper_sleeve','cuff_stripes','forearm_sleeve']){
    const name='arm_'+s+'_'+suffix,hand=layers.get(name),v=hand.basePos,d=hand.curPos;
    for(let i=0;i<v.length;i+=2){const w=contactWeight(s,name,v[i],v[i+1]);d[i]+=x*w;d[i+1]+=y*w}
    hand.uploadPositions();
   }
  }
  const neck=layers.get('neck_cylinder_bleed'),v=neck.basePos,d=neck.curPos;
  const q=throat(d),r=jaw(layers.get('face_skin_base').curPos);
  const active=Math.min(1,Math.abs(yaw)*1.6+Math.abs(pitch)*1.45+Math.abs(theta));
  for(let i=0;i<v.length;i+=2){
   const [x,y]=neckOffset(v[i],v[i+1],r[0]-q[0],r[1]-q[1],active);
   d[i]+=c*x-h*y;d[i+1]+=h*x+c*y;
  }
  neck.uploadPositions();
 };
}
