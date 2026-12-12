// The right skirt seam joins three independently moving surfaces. Two
// inner strips borrow actual shaded cloth UVs, never a screen-space cover.
const skirt='skirt_pleat_R2',inner='skirt_pleat_R1',rim='skirt_pleat_R3',knit='cardigan_flap_R_main',leg='leg_R_thigh_skin';
export const hemLining=[
  // Each row has an interior and an exterior attachment. Keep the interior
  // well under the pleat even when the cardigan swings across it.
  [[inner,1270,2020],[knit,1580,2020]],
  [[inner,1300,2270],[knit,1620,2270]],
  [[inner,1330,2355],[knit,1690,2355]],
  [[inner,1370,2448],[knit,1767,2471]],
];
export const laceLining=[
  [[skirt,1530,2390],[rim,1668,2390]],
  [[leg,1550,2450],[rim,1727,2450]],
  [[leg,1575,2523],[rim,1733,2512]]
];
// The back of the cardigan is a continuous panel. Its edges follow the
// insides of the two plackets, even when the shirt rolls in the opposite
// direction. The multiply shadow stays independently clipped to the knit.
const leftKnit='cardigan_flap_L_main';
export const jacketLining=[
  [[leftKnit,600,1175],[knit,1760,1175]],
  [[leftKnit,643,1350],[knit,1720,1350]],
  [[leftKnit,689,1540],[knit,1710,1540]],
  [[leftKnit,745,1730],[knit,1690,1730]],
  [[leftKnit,780,1890],[knit,1650,1890]],
  [[leftKnit,700,2040],[knit,1620,2040]],
  [[leftKnit,675,2210],[knit,1625,2210]],
];
export const lining=[hemLining,laceLining,jacketLining];
export const hemAnchors=lining.flat(2);
export function liningMesh(m){
  const [x,y,w,h]=m.bbox, {verts,uvs}=m.mesh;
  const sx=(w-1)/w,sy=(h-1)/h;
  const scale=axis=>{
    let lo=axis,hi=axis;
    for(let i=axis;i<verts.length;i+=2){
      if(verts[i]<verts[lo])lo=i;
      if(verts[i]>verts[hi])hi=i;
    }
    return (uvs[hi]-uvs[lo])/(verts[hi]-verts[lo]);
  };
  const s=scale(0),t=scale(1);
  const uv=(u,v)=>[uvs[0]+s*(x+u-verts[0]),uvs[1]+t*(y+v-verts[1])];
  if(!Number.isFinite(s+t)||Math.abs(s/sx-t/sy)>1e-6)throw Error('Missing cloth UV reference');
  const coords=[],indices=[],uvsExtra=[];
  for(const patch of lining){
    for(let r=0;r<patch.length;r++){
      const i=(verts.length+coords.length)/2;
      const v=221+52*r/(patch.length-1);
      for(const [k,[,px,py]] of patch[r].entries()){
        coords.push(px,py);uvsExtra.push(...uv(328+37*k,v));
      }
      if(r)indices.push(i-2,i-1,i,i,i-1,i+1);
    }
  }
  return {coords,indices,uvsExtra};
}
// Material-space barycentric pin. A point just outside an irregular hull
// may use a close boundary face, with extrapolation strictly bounded.
export function hemPin(mesh,x,y) {
  const p=mesh.verts,t=mesh.tris;
  let best=Infinity,pin;
  for(let i=0;i<t.length;i+=3){
    const a=2*t[i],b=2*t[i+1],c=2*t[i+2];
    const u=p[b]-p[a],v=p[b+1]-p[a+1],m=p[c]-p[a],n=p[c+1]-p[a+1];
    const d=u*n-v*m;
    if(Math.abs(d)<.001)continue;
    const j=((x-p[a])*n-(y-p[a+1])*m)/d,k=(u*(y-p[a+1])-v*(x-p[a]))/d,h=1-j-k;
    const err=Math.max(0,-j,-k,-h);
    if(err>=best)continue;
    best=err;
    pin=(q,axis)=>q[a+axis]*h+q[b+axis]*j+q[c+axis]*k;
    if(!err)break;
  }
  if(best>.6)throw Error('Insufficient seam pin support '+[x,y,best]);
  return pin;
}
// Skin and stockings on both sides share a central vertical cut. A trim on
// either leg can cross that cut. Always paint both substrates before trim.
export const hemPriority=id=>/thigh_skin$/.test(id)?0:/thigh_shadow_mul$/.test(id)?1:
    /_shadow_mul$/.test(id)?2:/sock_sheer$/.test(id)?3:/sock_lace_trim$/.test(id)?4:5;
const cache=new WeakMap();
// Apply a single span correction about the hidden root, after the physical
// flap. Independent bounds per membrane would double the rim at the tips.
function settleWing(layers,params,side){
  const frame=layers.get('wing_'+side+'_bone_frame');
  const turn=Math.min(1,Math.abs(params?.bodyAngleX||0)/16);
  if(!frame||!turn)return;
  function bounds(p){
    let lo=Infinity,hi=-Infinity;
    for(let i=0;i<p.length;i+=2){
      lo=Math.min(lo,p[i]);hi=Math.max(hi,p[i]);
    }
    return [lo,hi];
  }
  const [a,b]=bounds(frame.def.mesh.verts),[l,r]=bounds(frame.curPos);
  const origin=side==='R'?l:r;
  const scale=1+turn*Math.min(.65,Math.max(-.28,.48*((b-a)/Math.max(1,r-l)-1)));
  for(const part of ['bone_frame','rim_highlight','membrane_inner','membrane_outer']){
    const layer=layers.get('wing_'+side+'_'+part);
    if(!layer)continue;
    const p=layer.curPos;
    for(let i=0;i<p.length;i+=2)p[i]=origin+(p[i]-origin)*scale;
    layer.uploadPositions();
  }
}
export function refitHem(layers,params,phys,list){
  if(list){
    const parked=[];
    for(const d of list){
      if(/^leg_[LR]_/.test(d.id)&&!/_calf_back$|_foot_tip$/.test(d.id))parked.push(d);
      if(/^wing_[LR]_shadow_mul$/.test(d.id))d.clipBy=d.id.replace('shadow_mul','bone_frame');
    }
    if(parked.length){
      const q=parked.slice().sort((a,b)=>hemPriority(a.id)-hemPriority(b.id));
      const idx=new Set(parked);
      let i=0;
      for(let j=0;j<list.length;j++)if(idx.has(list[j]))list[j]=q[i++];
    }
    // The new gusset is a backing surface. Only the scalloped front
    // hem should be allowed to paint over the skin edge.
    const panel=list.findIndex(m=>m.id==='skirt_base_core');
    const first=list.findIndex(m=>m.id==='leg_L_thigh_skin');
    if(first>=0&&panel>first)list.splice(first,0,...list.splice(panel,1));
    const placket=list.findIndex(m=>m.id==='cardigan_waist_placket_R');
    const bow=list.findIndex(m=>m.id.startsWith('waist_bow_'));
    if(bow>=0&&placket>bow)list.splice(bow,0,...list.splice(placket,1));
    // WebGL accepts one mask per pass. This shadow was visible over clear
    // background between the jacket and wing when the arm swung outward.
    const back=list.findIndex(m=>m.id==='cardigan_back_lining');
    if(back>=0){
      list[back].clipBy='cardigan_flap_L_main';
      list.splice(back+1,0,{...list[back],clipBy:'cardigan_flap_R_main'});
    }
  }
  for(const side of ['L','R'])settleWing(layers,params,side);
  const core=layers.get('skirt_base_core');
  if(!core||!core.def?.hemStart)return;
  let pins=cache.get(layers);
  if(!pins){
    pins=hemAnchors.map(([id,x,y])=>{
      const target=layers.get(id);
      return {target,pin:hemPin(target.def.mesh,x,y)};
    });cache.set(layers,pins);
  }
  let i=core.def.hemStart;
  for(const {target,pin} of pins){
    core.curPos[i++]=pin(target.curPos,0);core.curPos[i++]=pin(target.curPos,1);
  }
  core.uploadPositions();
}
