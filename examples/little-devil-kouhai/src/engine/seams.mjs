// V3-specific soft Glue. Coordinates mark alpha-overlapping pixels in the
// original 2304 x 3456 painting. V3 meshes are irregular so retain the original
// topology and bind barycentric anchors instead of inserting extra grid lines.
function locate(mesh,x,y) {
  const p=mesh.verts,t=mesh.tris;
  for(let offset=0;offset<t.length;offset+=3){
    const a=2*t[offset],b=2*t[offset+1],c=2*t[offset+2];
    const u=p[b]-p[a],v=p[b+1]-p[a+1],m=p[c]-p[a],n=p[c+1]-p[a+1];
    const det=u*n-v*m;
    if(Math.abs(det)<1e-6)continue;
    const j=((x-p[a])*n-(y-p[a+1])*m)/det,k=(u*(y-p[a+1])-v*(x-p[a]))/det;
    if(Math.min(j,k,1-j-k)>=-1e-6){
      return values=>[0,1].map(q=>(1-j-k)*values[a+q]+j*values[b+q]+k*values[c+q]);
    }
  }
  throw Error('Uncovered V3 seam point '+[x,y]);
}

function ease(t){
  t=Math.min(1,Math.max(0,t));
  return t*t*(3-2*t);
}

export function createSeams(rig){
  const [width,height]=rig.canvasSize;
  const sx=width/2304,sy=height/3456;
  const meshes=new Map(rig.layers.map(l=>[l.id,l.mesh]));
  function pin(group,cloth,anchor,x,y,wx,wy,falloff){
    const src=meshes.get(cloth),fixed=meshes.get(anchor),v=src.verts;
    const sample=locate(src,x*sx,y*sy),target=locate(fixed,x*sx,y*sy);
    const weights=new Float64Array(v.length);
    for(let i=0;i<v.length;i+=2){
      const px=v[i]/sx,py=v[i+1]/sy;
      const r=Math.hypot((px-x)/wx,(py-y)/wy);
      weights[i]=weights[i+1]=(1-ease(r))*falloff(px,py);
    }
    // Pin arbitrary material coordinates exactly, even on coarse triangles.
    const normalization=sample(weights)[0];
    if(!(normalization>.35))throw Error('Weak V3 seam support '+cloth);
    const patch=[];
    for(let i=0;i<weights.length;i+=2)if(weights[i])patch.push([i,weights[i]/normalization]);
    const triangles=[],t=src.tris;
    for(let j=0;j<t.length;j+=3){
      const a=t[j]*2,b=t[j+1]*2,c=t[j+2]*2;
      const u=(weights[b]-weights[a])/normalization,v=(weights[c]-weights[a])/normalization;
      if(u||v)triangles.push({a,b,c,u,v});
    }
    return {group,cloth,anchor,sample,target,patch,triangles};
  }
  const pins=[
    // The two painted strips overlap at the cheek. Move the free end as
    // a unit, tapering into the upper fringe without pulling the scalp.
    pin('fringe','bang_inner_L','bang_outer_L',1004,1400,4000,4000,
      (x,y)=>ease((y-990)/325)),
    // Keep the choker and opposite wall untouched. The lower neck already
    // shares the cloth transform, so begin tapering before it reaches the V.
    pin('collar','neck_cylinder_bleed','sailor_collar_R',1403,1284,78,104,
      (x,y)=>ease((y-1240)/34)*(1-ease((y-1278)/32))),
    // Follow the tucked shirt with the top corner of the belt. Its detached hem contour contains near-zero triangles.
    pin('waist','waist_belt_strap','shirt_torso_base',932,1935,120,108,(x,y)=>(1-ease((y-1960)/55))*(1-.91*ease((x-915)/37))),
  ];
  return function applySeams(layers,params,phys){
    const overlay={collar:[],waist:[],fringe:[]};
    for(const {group,cloth,anchor,sample,target,patch,triangles} of pins){
      const source=layers.get(cloth),p=source.curPos;
      const from=sample(p),to=target(layers.get(anchor).curPos);
      overlay[group].push(to);
      const dx=to[0]-from[0],dy=to[1]-from[1];
      if(Math.hypot(dx,dy)<.00025)continue;
      let gain=1;
      // All shifts in one patch are parallel, so signed triangle area is
      // linear in gain. Respect already compressed triangles in extreme turns.
      for(const {a,b,c,u,v} of triangles){
        const x=p[b]-p[a],y=p[b+1]-p[a+1],m=p[c]-p[a],n=p[c+1]-p[a+1];
        const area=x*n-y*m;
        if(!area){gain=0;break}
        const delta=(u*(dx*n-dy*m)+v*(x*dy-y*dx))/area;
        if(delta<-.7)gain=Math.min(gain,-.7/delta);
      }
      for(const [i,w] of patch){p[i]+=gain*dx*w;p[i+1]+=gain*dy*w}
      overlay[group][0]=sample(p);
      source.uploadPositions();
    }
    return overlay;
  };
}
