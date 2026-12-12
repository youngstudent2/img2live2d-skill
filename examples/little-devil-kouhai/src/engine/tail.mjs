import {joints,weights} from './tail_weights.mjs';

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=t=>t*t*(3-2*t);
const turn=(x,y,a)=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)];
const knot=joints.at(-1),root=joints[0];

// V3 pelvis mapping evaluated once at the root. Follow its rotation and depth
// scale as a unit; per-vertex pelvic shear would stretch the free end.
function pelvis(A,p,f){
  const [wx,wy]=A.waistPivot,px=A.bodyPivot[0],py=A.kneeBottomY+60;
  const bx=clamp(p.bodyAngleX||0,-28,28)/28;
  const by=clamp(p.bodyAngleY??(p.angleY||0)*.30,-22,22)/22;
  const lean=clamp(p.bodyLeanZ||0,-1,1);
  const h=clamp((A.kneeBottomY-root[1])/(A.kneeBottomY-wy+100),0,1.18),w=Math.min(1,h);
  const side=clamp((root[0]-px)/520,-1,1);
  const scale=1+lean*(lean>0 ? .1+.05*w : .05+.02*w);
  const a=-.28*h*clamp(p.bodyAngleZ||0,-24,24)*Math.PI*.95/180;
  const x=wx+(root[0]-wx)*scale+bx*92*h**1.12;
  const y=wy+240+(root[1]-wy-240)*scale+Math.max(0,lean)*(82+30*w)
    -(f.breath||0)*9*h+side*bx*26*h-by*(by>0?18:14)*h**1.12;
  const [rx,ry]=turn(x-px,y-py,a);
  return {x:px+rx,y:py+ry,a,scale,bx};
}

// A few contour triangles have heights below 0.01 source pixel. Keep these
// collinear points on their shared chord rather than folding them at a bend.
function rimSegments(l){
  const v=Float32Array.from(l.mesh.verts),t=l.mesh.tris;
  const groups=[];
  // Narrow lower-shaft strips have two close parallel rows. Keep them
  // independent. The upper shaft and streamers have larger contour slivers.
  const slender=l.id==='tail_bow_ribbon_tails' ? .046 : l.id==='tail_seg_03_upper' ? .025 : .009;
  for(let i=0;i<t.length;i+=3){
    const [a,b,c]=t.slice(i,i+3).map(j=>2*j);
    const area=Math.abs((v[b]-v[a])*(v[c+1]-v[a+1])-(v[b+1]-v[a+1])*(v[c]-v[a]));
    const d=(u,w)=>(v[u]-v[w])**2+(v[u+1]-v[w+1])**2;
    if(area>slender*Math.max(d(a,b),d(b,c),d(c,a)))continue;
    const set=new Set([a,b,c]);
    for(let j=groups.length-1;j>=0;j--){
      if([...groups[j]].some(q=>set.has(q))){
        groups[j].forEach(q=>set.add(q));
        groups.splice(j,1);
      }
    }
    groups.push(set);
  }
  return groups.map(set=>{
    let a,b,d=0;
    for(const i of set)for(const j of set){
      const length=(v[i]-v[j])**2+(v[i+1]-v[j+1])**2;
      if(length>d){a=i;b=j;d=length}
    }
    const dx=v[b]-v[a],dy=v[b+1]-v[a+1];
    return [...set].filter(i=>i!==a&&i!==b).map(i=>({i,a,b,
      u:((v[i]-v[a])*dx+(v[i+1]-v[a+1])*dy)/d,
      v:((v[i+1]-v[a+1])*dx-(v[i]-v[a])*dy)/d}));
  }).flat();
}

export function createTail(rig){
  const A=rig.anchors;
  const entries=rig.layers.filter(l=>l.id.startsWith('tail_')).map(l=>{
    if(weights[l.id] && weights[l.id].length!==l.mesh.verts.length/2)
      throw Error('Tail art changed. Regenerate weights with tail_build.py');
    return {id:l.id,rim:weights[l.id] || l.id==='tail_bow_ribbon_tails' ? rimSegments(l):[]};
  });
  const tip=A.tailTip;
  // Interpolate the four existing V3 inertial samples along arc length. The
  // lower curve bends first, then the vertical shaft counters the movement.
  const bends=[0,.095,.166,.219,.247,.24,.178,.058,-.093,-.187,-.209];
  return function applyTail(layers,p,f){
    const {x,y,a,scale,bx}=pelvis(A,p,f);
    const pressure=(f.tail||[0,0,0,0]).map((v,i)=>Math.tanh(v/[.87,1.54,2.5,3.4][i]));
    const frames=[],tail=[[x,y]];
    for(let j=0;j<bends.length;j++){
      const s=j*3/(bends.length-1),lo=Math.floor(s),k=s-lo;
      const wave=pressure[lo]*(1-k)+pressure[Math.min(3,lo+1)]*k;
      const angle=a+bends[j]*wave+.058*bx*s/3;
      const [ox,oy]=joints[j],[xx,yy]=tail[j];
      const c=Math.cos(angle)*scale,d=Math.sin(angle)*scale;
      const at=(u,v)=>[xx+c*(u-ox)-d*(v-oy),yy+d*(u-ox)+c*(v-oy)];
      frames.push(at);
      tail.push(at(...joints[j+1]));
    }
    const terminal=frames.at(-1);
    tail.push(terminal(...tip));
    const bow=-.21*Math.tanh((f.tailBow||0)*.26);
    for(const {id,rim} of entries){
      const m=layers.get(id);
      if(!m)continue;
      const b=m.basePos,v=m.curPos,w=weights[id];
      for(let i=0;i<b.length;i+=2){
        const u=b[i],z=b[i+1];
        if(w){
          const [l,r,t]=w[i/2];
          const left=frames[l](u,z),right=frames[r](u,z);
          v[i]=left[0]+t*(right[0]-left[0]);v[i+1]=left[1]+t*(right[1]-left[1]);
        }else if(id==='tail_bow_ribbon_tails'){
          const free=smooth(clamp((z-knot[1]-24)/125,0,1));
          const [du,dv]=turn(u-knot[0],z-knot[1],bow*free);
          [v[i],v[i+1]]=terminal(knot[0]+du,knot[1]+dv);
        }else{
          [v[i],v[i+1]]=terminal(u,z);
        }
      }
      for(const {i,a,b,u,v:w} of rim){
        const dx=v[b]-v[a],dy=v[b+1]-v[a+1];
        v[i]=v[a]+u*dx-w*dy;
        v[i+1]=v[a+1]+u*dy+w*dx;
      }
      m.uploadPositions();
    }
    return {tail};
  };
}

