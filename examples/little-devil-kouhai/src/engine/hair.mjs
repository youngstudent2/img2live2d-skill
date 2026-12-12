import data from './hair_data.mjs';

// Each lock is a single painted curve, although it crosses several atlas cuts.
// Sample V3's posed triangles first: perspective, skull following, the socket
// and existing springs are already present and are not applied a second time.
function sample(layers, [id,a,b,c,u,v,w]) {
  const p=layers.get(id).curPos;
  return [0,1].map(k=>u*p[2*a+k]+v*p[2*b+k]+w*p[2*c+k]);
}
const soft=(x,bound)=>bound*Math.tanh(x/bound);

function matrices(points, params, phys, key) {
  const roll=((params.angleZ||0)+.399*(params.bodyAngleZ||0))*Math.PI/180;
  const near=key.startsWith('hime'), side=key.endsWith('L')?-1:1;
  const s=phys[key];
  const links=near?s:[0,1,2].map(j=>s.reduce((v,strand)=>v+strand[j],0)/s.length);
  const [a,b=a,c=b]=links;
  // A damped correction to each link's existing rotation. Let locks fall
  // toward vertical on a tilt, protect the cheek, and trim the overshoot
  // of the three oscillators on the long, overlapping ponytail strips.
  const n=points.length-1, frames=[];
  let dx=0,dy=0;
  for(let j=0;j<n;j++){
    const t=j/(n-1),wave=t<.5?a+(b-a)*2*t:b+(c-b)*(2*t-1);
    let angle;
    if(near){
      const correction=-.26*roll+.23*wave+.07*(c-a)*t;
      angle=t*soft(correction,side*correction>0?.125:.21);
    } else {
      const correction=-.16*roll+.17*wave+.042*(c-b)*t;
      angle=t*soft(correction,.192);
    }
    const [x,y]=points[j],px=points[j+1][0]-x,py=points[j+1][1]-y;
    const co=Math.cos(angle)-1,si=Math.sin(angle);
    // The posed link has the same length as the source link. Keeping this
    // differential form makes the identity pose exact, including float32.
    frames.push({x,y,co,si,dx,dy});
    dx+=px*co-py*si;
    dy+=px*si+py*co;
  }
  return frames;
}

function fillDelta({weights,delta}, p, frames) {
  for(const [i,t] of weights){
    const k=Math.floor(t),mix=t-k,a=frames[k],b=frames[Math.min(k+1,frames.length-1)];
    const ax=p[i]-a.x,ay=p[i+1]-a.y,bx=p[i]-b.x,by=p[i+1]-b.y;
    delta[i]=(1-mix)*(a.dx+a.co*ax-a.si*ay)+mix*(b.dx+b.co*bx-b.si*by);
    delta[i+1]=(1-mix)*(a.dy+a.si*ax+a.co*ay)+mix*(b.dy+b.co*bx+b.si*by);
  }
}

// Some original atlas hulls contain nearly collinear triangles. A poor
// condition number in a single transparent sliver must not suppress the
// entire lock. Project the area constraint locally before global limiting.
function projectArea({tris,delta:d,mobile},p){
  for(let repeat=0;repeat<12;repeat++){
    let changed=false;
    for(let k=0;k<tris.length;k+=3){
      const i=tris[k],a=tris[k+1],b=tris[k+2];
      const x=p[a]-p[i],y=p[a+1]-p[i+1],u=p[b]-p[i],v=p[b+1]-p[i+1];
      const area=x*v-y*u;
      const X=x+d[a]-d[i], Y=y+d[a+1]-d[i+1], U=u+d[b]-d[i], V=v+d[b+1]-d[i+1];
      const projected=X*V-Y*U;
      if(!area || projected===area) continue;
      const span=Math.max(Math.abs(X),Math.abs(Y),Math.abs(U),Math.abs(V));
      // Preserve at least a few float32 units of altitude on painted hulls.
      const lower=Math.max(.65*Math.abs(area),.0015*span);
      // A near-collinear source triangle can change its signed area by
      // rounding. Bound expansion too so crossing zero cannot release it.
      const upper=Math.max(lower,8*Math.abs(area));
      const signed=Math.sign(area)*projected;
      const target=signed<lower?lower:upper;
      if(signed>=lower&&signed<=upper)continue;
      const gx=(Y-V)*mobile[i],gy=(U-X)*mobile[i],ax=V*mobile[a],ay=-U*mobile[a];
      const bx=-Y*mobile[b],by=X*mobile[b];
      const m=(Math.sign(area)*target-projected)/(gx*gx+gy*gy+ax*ax+ay*ay+bx*bx+by*by+1e-9);
      d[i]+=m*gx;d[i+1]+=m*gy;
      d[a]+=m*ax;d[a+1]+=m*ay;
      d[b]+=m*bx;d[b+1]+=m*by;
      changed=true;
    }
    if(!changed)break;
  }
}

// Emergency area limiter for nonconverged final poses, in posed rather than
// rest space. Apply a single limit to all cutouts, including their streaks.
function safeAmount({tris,delta:d},p,limit,fullOnly=true){
  for(let k=0;k<tris.length;k+=3){
    const i=tris[k],a=tris[k+1],b=tris[k+2];
    const x=p[a]-p[i],y=p[a+1]-p[i+1],u=p[b]-p[i],v=p[b+1]-p[i+1];
    const dx=d[a]-d[i],dy=d[a+1]-d[i+1],du=d[b]-d[i],dv=d[b+1]-d[i+1];
    const area=x*v-y*u;
    if(Math.abs(area)<.1) continue;
    const A=(dx*dv-dy*du)/area, B=(x*dv+dx*v-y*du-dy*u)/area;
    // Only full poses are rendered. A safe endpoint may dip and recover
    // at an intermediate amount, so do not clamp it to a tangent root.
    if(fullOnly ? A+B>=-.8 : B>=0&&A>=0)continue;
    const disc=B*B-3.2*A;
    if(disc<=0)continue;
    const t=1.6/(Math.sqrt(disc)-B);
    if(t>0)limit=Math.min(t,limit);
  }
  return limit;
}
export function createHair(rig) {
  const defs=new Map(rig.layers.map(l=>[l.id,l]));
  const work=Object.entries(data).map(([key,{anchors,layers}])=>{
    const strips=Object.entries(layers).map(([id,weights])=>{
      const mesh=defs.get(id).mesh;
      const delta=new Float32Array(mesh.verts.length);
      const tris=[];
      // On an old tracing, several fan triangles form the same straight
      // exterior edge as the scalp. Keep that boundary on its source pose.
      const v=mesh.verts, immovable=new Set();
      for(let k=0;k<mesh.tris.length;k+=3){
        const [i,a,b]=mesh.tris.slice(k,k+3).map(n=>n*2);
        const x=v[a]-v[i],y=v[a+1]-v[i+1],u=v[b]-v[i],w=v[b+1]-v[i+1];
        if(Math.abs(x*w-y*u)<1 && Math.max(Math.abs(x),Math.abs(u))<3){
          immovable.add(i);immovable.add(a);immovable.add(b);
        }
      }
      weights=weights.filter(([i])=>!immovable.has(i));
      const affected=new Set(weights.map(([i])=>i));
      for(let i=0;i<mesh.tris.length;i+=3){
        const tri=mesh.tris.slice(i,i+3).map(i=>2*i);
        if(tri.some(i=>affected.has(i)))tris.push(...tri);
      }
      const mobile=new Uint8Array(delta.length);
      for(const i of affected)mobile[i]=1;
      return {id,weights,delta,mobile,tris:new Uint16Array(tris)};
    });
    return {key,anchors,strips};
  });
  return function applyHair(layers,params,phys) {
    const overlay={};
    for(const {key,anchors,strips} of work){
      const centers=anchors.map(anchor=>sample(layers,anchor));
      const frames=matrices(centers,params,phys,key);
      let amount=1;
      for(const strip of strips){
        const p=layers.get(strip.id).curPos;
        fillDelta(strip,p,frames);
        projectArea(strip,p);
        amount=safeAmount(strip,p,amount);
      }
      // If one patch failed to converge, the shared gain can land inside
      // another patch's unsafe interval. Bound the whole path in that case.
      if(amount<1)for(const strip of strips){
        amount=safeAmount(strip,layers.get(strip.id).curPos,amount,false);
      }
      for(const {id,delta,weights} of strips){
        const layer=layers.get(id),p=layer.curPos;
        for(const [i] of weights){
          p[i]+=amount*delta[i];p[i+1]+=amount*delta[i+1];
        }
        layer.uploadPositions();
      }
      overlay[key]=anchors.map(anchor=>sample(layers,anchor));
    }
    return overlay;
  };
}
