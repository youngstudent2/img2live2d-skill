// Runs inside the same generated Studio as the recording. Use its drawn mesh,
// clipping and packed RGBA, including meshes that have no chain or joint.
export async function installSurface(){
  const api=window.L2DStudio,{renderer,rig}=api;
  const {PixelAttributionInspector}=await import('/pixel-inspector.js');
  const layers=renderer.layers,src=document.createElement('canvas');
  const ctx=src.getContext('2d',{willReadFrequently:true});
  const inspector=new PixelAttributionInspector(rig,renderer.atlasImages.map(img=>{
    src.width=img.width;src.height=img.height;ctx.drawImage(img,0,0);
    return ctx.getImageData(0,0,img.width,img.height);
  }));
  src.width=src.height=0;
  let order,active;
  function prepare(){
    const frame=api.getFrame();
    if(active===frame)return;
    active=frame;
    order=rig.layers.filter(l=>frame.layers[l.id]?.visible)
      .map(({id})=>({id,visible:true,opacity:frame.layers[id].opacity}));
    inspector.prepareFrame(layers);
  }
  const hit=(x,y)=>inspector.inspectPoint(x,y,layers,order);
  function describe(x,y){
    prepare();
    const r=hit(x,y);
    const stack=r.allHits.map(h=>{
      const mesh=layers.get(h.id),[u,v,w,t]=mesh.def.bbox;
      const samples=Array.from(inspector.fragmentsAt(mesh,x,y)).filter(p=>p.rgba[3]>1);
      return {id:h.id,role:mesh.def.role,contribution:h.contributionScore,
        alpha:h.effectiveAlpha,rgba:h.localRgba.map(Math.round),
        source:samples.map(p=>({xy:[u+w*p.localU,v+t*p.localV],tri:p.tri,atlas:mesh.def.atlas,uv:[p.u,p.v]}))};
    }).reverse();
    return {model:[x,y],rgba:r.finalRgba,owner:r.topContributors[0]?.id??null,stack};
  }
  const project=(x,y,size)=>api.project(x,y).map((p,i)=>Math.floor(p*size[i]/(i?api.canvas.height:api.canvas.width)));
  const cross=(v,a,b,c)=>(v[b]-v[a])*(v[c+1]-v[a+1])-(v[b+1]-v[a+1])*(v[c]-v[a]);
  const necks=rig.layers.filter(l=>l.role==='neck');
  // A thin tab of torso material beyond the neck, backed by hair/air and
  // ending in an abrupt material change, merits review even at full alpha.
  const joins=necks.flatMap(neck=>{
    const [x,y,w,h]=neck.bbox;
    return rig.layers.filter(l=>{
      const [a,b,c]=l.bbox;
      return l.role==='body' && b>y && b<y+h*.85 && a<x+w && a+c>x;
    }).map(l=>({neck,cloth:l}));
  });
  function candidates(size){
    prepare();
    const found=[];
    const visible=(x,y)=>{const p=project(x,y,size);return p.every((v,i)=>v>=0&&v<size[i])?p:null};
    for(const {id} of order){
      const m=layers.get(id),v=m.curPos,t=m.tris;
      for(let j=0;j<t.length;j+=3){
        const a=2*t[j],b=2*t[j+1],c=2*t[j+2];
        const rest=cross(m.basePos,a,b,c);
        if(!rest || cross(v,a,b,c)*rest>=0)continue;
        const x=(v[a]+v[b]+v[c])/3,y=(v[a+1]+v[b+1]+v[c+1])/3,point=visible(x,y);
        if(!point)continue;
        const fragment=Array.from(inspector.fragmentsAt(m,x,y)).find(s=>s.tri===j/3);
        if(fragment?.rgba[3]>=32 && hit(x,y).allHits.some(h=>h.id===id&&h.contributionScore>.03)){
          found.push({rule:'visible-inversion',id,triangle:j/3,point});break;
        }
      }
    }
    for(const {neck,cloth} of joins){
      const stem=active.layers[neck.id],part=active.layers[cloth.id];
      if(!stem.visible||!part.visible)continue;
      const [left,top,right,bottom]=inspector.bounds.get(layers.get(neck.id));
      const [l,b,r]=inspector.bounds.get(layers.get(cloth.id));
      const w=right-left,h=bottom-top;
      if(w<4||h<4)continue;
      for(const side of [-1,1]){
        const x=side<0?left-.25*w:right+.25*w;
        if(x<l||x>r)continue;
        for(const step of [.04,.07,.1,.13]){
          const y=b+step*h,point=visible(x,y);
          if(!point || y>bottom || hit(x,y).topContributors[0]?.id!==cloth.id)continue;
          const samples=[-.14,.14].map(k=>hit(x,y+h*k));
          const near=samples.map(s=>s.topContributors[0]?.id);
          const outside=id=>!id||layers.get(id)?.def.role==='hair';
          const rgb=hit(x,y).finalRgba;
          const contrast=Math.hypot(...rgb.slice(0,3).map((v,i)=>v-samples[1].finalRgba[i]));
          if(outside(near[0])&&(outside(near[1])||contrast>50)){
            found.push({rule:'neck-edge',id:cloth.id,anchor:neck.id,side,point,neighbors:near,contrast});break;
          }
        }
      }
    }
    return found;
  }
  window.__surface={describe,candidates};
}
