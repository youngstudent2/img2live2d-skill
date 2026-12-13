/* img2live2d. One deterministic solver for Studio, replay and headless checks.
   Inputs are normalized. The caller supplies breath and damped tip lag, so
   scrubbing time never carries hidden physics from a previous frame. */
(() => {
  'use strict';
  const rad = Math.PI / 180;
  const limit = (value, lo=-1, hi=1) => Math.max(lo, Math.min(hi, Number(value) || 0));
  const unit = value => limit(value, 0, 1);
  const ease = (a, b, x) => {
    const t = unit((x-a)/(b-a));
    return t*t*(3-2*t);
  };

  function lineY(line,x) {
    const t=unit((x-line.x)/line.width)*(line.y.length-1);
    const i=Math.min(Math.floor(t),line.y.length-2);
    return line.y[i]+(t-i)*(line.y[i+1]-line.y[i]);
  }

  // Rotate each link about its *posed* parent, then blend the two adjacent
  // rigid transforms per vertex. Keep the accumulated state outside the
  // solver: scrubbing, a native bake and a live frame use identical inputs.
  function linkFrames(chain,pose,lagX,lagY,breath) {
    const {points:p,kind,strength=1}=chain, n=p.length-1;
    const [rootX,rootY]=p[0];
    const frames=[];
    let x=rootX,y=rootY,elbow,wrist;
    if(kind==='arm') {
      // A two-link IK target in shoulder space. Reach is bounded by the
      // triangle inequality. Keep the elbow on the painted side of the arm.
      const ax=p[1][0]-x, ay=p[1][1]-y;
      const bx=p[2][0]-p[1][0], by=p[2][1]-p[1][1];
      const a=Math.hypot(ax,ay), b=Math.hypot(bx,by);
      const u=ax+bx+(a+b)*strength*.08*pose.x;
      const v=ay+by-(a+b)*strength*.07*pose.y;
      const d=limit(Math.hypot(u,v),Math.max(1e-7,Math.abs(a-b)),a+b);
      const dir=Math.atan2(v,u);
      const sign=ax*by-ay*bx<0?1:-1;
      const turn=dir+sign*Math.acos(limit((a*a+d*d-b*b)/(2*a*d)));
      elbow=[x+a*Math.cos(turn),y+a*Math.sin(turn)];
      wrist=[x+d*Math.cos(dir),y+d*Math.sin(dir)];
    }
    for(let j=0;j<n;j++) {
      const [ox,oy]=p[j], dx=p[j+1][0]-ox, dy=p[j+1][1]-oy;
      let turn;
      if(kind==='arm') {
        const [ex,ey]=j?wrist:elbow;
        turn=Math.atan2(ey-y,ex-x)-Math.atan2(dy,dx);
      } else {
        // A fixed proximal link protects the cut line. Gravity counteracts
        // head roll. Distal links receive more of the damped lag signal.
        const t=j/(n-1), heading=Math.atan2(dy,dx);
        const gain=kind==='tail'?1.35:kind==='ribbon'?1.18:1;
        const swing=lagX*7*Math.sin(heading)-lagY*4*Math.cos(heading);
        const drape=kind==='tail'?pose.x*5+breath*1.5:-pose.z*2.7+breath*.6;
        turn=strength*gain*rad*t*(drape+swing*(.55+.45*t));
      }
      const c=Math.cos(turn),s=Math.sin(turn);
      frames.push({ox,oy,tx:x-ox,ty:y-oy,c:c-1,s});
      x+=c*dx-s*dy;
      y+=s*dx+c*dy;
    }
    return frames;
  }

  function skin(mesh,chain,pose,lagX,lagY,breath) {
    const {verts:src,tris}=mesh;
    if(!chain || chain.strength===0 ||
        !(pose.x||pose.y||pose.z||lagX||lagY||breath))return src;
    const frames=linkFrames(chain,pose,lagX,lagY,breath);
    const dst=new Array(src.length);
    for(let i=0;i<src.length;i+=2){
      const x=src[i],y=src[i+1], [l,r,t]=chain.weights[i/2];
      const a=frames[l], b=frames[r];
      const ax=x-a.ox, ay=y-a.oy, bx=x-b.ox, by=y-b.oy;
      dst[i]=x+(1-t)*(a.tx+a.c*ax-a.s*ay)+t*(b.tx+b.c*bx-b.s*by);
      dst[i+1]=y+(1-t)*(a.ty+a.s*ax+a.c*ay)+t*(b.ty+b.s*bx+b.c*by);
    }
    // Nearby branches of a tightly curled lock can map to distant links.
    // Limit this layer as a whole, preserving continuity across triangle edges.
    // Twice the area under linear blending is quadratic in the blend.
    // Use its first crossing, avoiding visible steps when a limit engages.
    let amount=1;
    for(let j=0;j<tris.length;j+=3){
      const i=2*tris[j],a=2*tris[j+1],b=2*tris[j+2];
      const x=src[a]-src[i],y=src[a+1]-src[i+1],u=src[b]-src[i],v=src[b+1]-src[i+1];
      const dx=dst[a]-dst[i]-x,dy=dst[a+1]-dst[i+1]-y;
      const du=dst[b]-dst[i]-u,dv=dst[b+1]-dst[i+1]-v;
      const A=dx*dv-dy*du,B=x*dv+dx*v-y*du-dy*u,C=.82*(x*v-y*u);
      const disc=B*B-4*A*C;
      if(disc<=0 || (B>=0 && A>=0))continue;
      const t=2*C/(Math.sqrt(disc)-B);
      if(t>0 && t<amount)amount=t;
    }
    if(amount<1)for(let i=0;i<src.length;i++)dst[i]=src[i]+(dst[i]-src[i])*amount;
    return dst;
  }

  function prepareGlue(glues,byId) {
    const pins=[],members=new Map(),fields=[];
    for(const {a,b,pairs,radius} of glues){
      for(const [ia,ib,w] of pairs){
        const index=pins.push({a,b,i:ia*2,j:ib*2,w})-1;
        for(const [id,k] of [[a,ia],[b,ib]]){
          if(!members.has(id))members.set(id,[]);
          members.get(id).push({index,k:k*2,r:radius*Math.max(...byId.get(id).bbox.slice(2))});
        }
      }
    }
    // Precompute a smooth correction around each shared vertex. At the pin
    // only its own displacement contributes, even near another constraint.
    for(const [id,list] of members){
      const src=byId.get(id).mesh.verts;
      for(let i=0;i<src.length;i+=2){
        const weights=[];
        let total=0,falloff=0;
        for(const {index,k,r} of list){
          if(i===k){weights.length=0;weights.push([index,1]);total=falloff=1;break}
          const d=Math.hypot(src[i]-src[k],src[i+1]-src[k+1])/r;
          if(d>=1)continue;
          const factor=1-ease(0,1,d), weight=factor/(d*d);
          weights.push([index,weight]);
          total+=weight;
          falloff=Math.max(falloff,factor);
        }
        if(total)fields.push({id,i,weights:weights.map(([p,w])=>[p,w/total*falloff])});
      }
    }
    return layers=>{
      const shifts=pins.map(({a,b,i,j,w})=>{
        const u=layers[a].verts,v=layers[b].verts;
        return {a,w,x:v[j]-u[i],y:v[j+1]-u[i+1]};
      });
      for(const {id,i,weights} of fields){
        const verts=layers[id].verts;
        for(const [p,f] of weights){
          const {a,w,x,y}=shifts[p],m=f*(id===a?w:w-1);
          verts[i]+=x*m; verts[i+1]+=y*m;
        }
      }
    };
  }

  function custom(layer, pose, src) {
    const {drive={},bbox:[x,y,w,h]}=layer;
    const [cx,cy]=drive.pivot || [x+w/2,y+h/2];
    const [xx,xy]=drive.angleX || [0,0], [yx,yy]=drive.angleY || [0,0];
    const dx=cx+xx*pose.x+yx*pose.y, dy=cy+xy*pose.x+yy*pose.y;
    const roll=(drive.angleZ||0)*pose.z*rad;
    const c=Math.cos(roll), s=Math.sin(roll), verts=new Array(src.length);
    for(let i=0;i<src.length;i+=2) {
      const u=src[i]-cx, v=src[i+1]-cy;
      verts[i]=dx+c*u-s*v;
      verts[i+1]=dy+s*u+c*v;
    }
    return {verts,opacity:layer.opacity,visible:layer.visible};
  }

  function create(rig) {
    const {binding={},motionRange:range={},canvasSize:[width,height]}=rig;
    const {head,eyes={},mouth={}}=binding;
    const [hx,hy,hw,hh]=head || [0,0,width,height];
    const [cx,cy]=binding.pivot || [hx+hw/2,hy+hh*.92];
    const by=hy+hh, sy=hy+hh*.56;
    const byId = new Map(rig.layers.map(l=>[l.id,l]));
    const chains=new Map((binding.skeleton?.chains||[]).map(c=>[c.layer,c]));
    const glue=prepareGlue(binding.skeleton?.glues||[],byId);
    const isEye = new Set(['iris','sclera','lash','lid']);
    function solve(input={}) {
      const pose={x:limit(input.angleX),y:limit(input.angleY),z:limit(input.angleZ)};
      const yaw=pose.x*(range.yawDeg??15)*rad;
      const pitch=pose.y*(range.pitchDeg??12)*rad;
      const roll=pose.z*(range.rollDeg??12)*rad;
      const sinR=Math.sin(roll),cosR=Math.cos(roll);
      const sinX=Math.sin(yaw),sinY=Math.sin(pitch),shrinkX=1-Math.cos(yaw);
      const gazeX=limit(input.gazeX), gazeY=limit(input.gazeY);
      const blink=unit(input.blink), open=unit(input.mouth), smile=unit(input.smile);
      const breath=limit(input.breath),lagX=limit(input.lagX),lagY=limit(input.lagY);
      const bx=limit(input.bodyX)*Math.sin((range.bodyDeg??0)*rad);
      const lift=(limit(input.bodyY)*Math.sin((range.bodyDeg??0)*rad)*.08+breath*.009)*hh;
      const layers=Object.create(null);
      for(const layer of rig.layers) {
        const {role,side,bbox:[left,top,w,h],mesh}=layer;
        const chain=chains.get(layer.id);
        const rest=skin(mesh,chain,pose,lagX,lagY,breath);
        if (!head || !role || role==='custom') {
          layers[layer.id]=custom(layer,pose,rest);
          continue;
        }
        const eye=eyes[side], ocular=isEye.has(role) && eye?.center;
        const [ex,ey]=eye?.center || [0,0];
        const [ew,eh]=eye?.size || [0,0];
        const shut=unit(input['blink'+side]??blink);
        const bend=.137-.282*smile;
        const lidAlpha=eye?.seal?ease(.54,.68,shut):ease(.66,.90,shut);
        const [tx,ty]=layer.drive?.pivot || [left+w*.5,top+h*.15];
        const tailAngle=rad*(pose.x*5+lagX*7+breath*1.8);
        const tc=Math.cos(tailAngle),ts=Math.sin(tailAngle);
        const verts=new Array(mesh.verts.length);
        let opacity=layer.opacity;
        if(ocular) {
          if(role==='lid') opacity*=lidAlpha;
          else if(role==='lash') opacity*=1-(eye.seal?ease(.59,.72,shut):lidAlpha);
          else opacity*=1-ease(.93,.998,shut);
        } else if(role==='cavity') {
          opacity*=ease(.01,.12,open);
        }
        for(let i=0;i<verts.length;i+=2) {
          let x=rest[i], y=rest[i+1];
          const u=(x-left)/w, v=(y-top)/h;
          if(ocular) {
            if(role==='iris') {
              // Preserve the painted iris diameter. The deformed sclera is its stencil.
              // The upper rim is already tucked under the lash. Blend the
              // displacement out there so the clipped edge never flashes.
              x+=gazeX*ew*.10*ease(0,.35,v);
              y-=gazeY*eh*.075*ease(0,.32,v);
            } else if(eye.seal && (role==='lid'||role==='sclera'||role==='lash')) {
              // Match the open stroke to the actual painted lid. Both ends stay
              // anchored as the smile lifts the arch. Winks use only this side.
              const {closed,open,smile:lift}=eye.seal;
              const t=unit((x-closed.x)/closed.width);
              const arc=4*t*(1-t);
              const baseline=lineY(closed,x);
              const seam=baseline-lift*eh*smile*arc;
              if(role==='lid') {
                const start=open?lineY(open,x):ey-.37*eh*arc;
                y+=(seam-baseline)+(start-seam)*(1-shut);
              } else {
                // Use the same approach rate so no skin slit opens above the
                // eye white. The lower rim trails until the upper lash meets it.
                const lower=ease(.22,.95,(y-ey)/eh+.5);
                const rise=4*shut*(1-shut);
                const weight=role==='lash'&&open?.y?.length ? .34*(y-lineY(open,x)) : 0;
                y+=(seam+weight-y)*shut*.998;
                if(role==='sclera') y+=eh*rise*lower*(.142*arc-.096);
              }
            } else if(role==='lid' && layer.generated) {
              // Taper both ends and extend the outer corner in the lash direction.
              const outer=side==='L'?1-u:u;
              const wing=ease(.74,1,outer);
              const taper=Math.pow(Math.max(.0005,Math.sin(Math.PI*u)),.55);
              x+=(side==='L'?-1:1)*wing*ew*.117;
              const closed=.008+bend*4*u*(1-u)-.074*wing*ease(.78,1,shut);
              const upper=-.085-.42*Math.sin(Math.PI*u);
              y=ey+eh*(closed*shut+upper*(1-shut)
                       +(v-.5)*(.079+.044*outer)*taper);
            } else if(role==='sclera' || role==='lash') {
              const q=unit((x-ex)/ew+.5);
              const seam=ey+eh*(.008+bend*4*q*(1-q));
              const t=role==='sclera' ? shut*.998 : shut*.979;
              // Eyelids meet along an arc. The lower rim stays round in
              // half-blinks even when smiling reverses the closed lash curve.
              const rise=4*shut*(1-shut);
              const lower=ease(.22,.95,(y-ey)/eh+.5);
              const curve=4*q*(1-q);
              y+=(seam-y)*t+eh*rise*lower*(.142*curve-.096);
            }
          } else if(role==='brow') {
            const outward=side==='L' ? 1-u : u;
            const mask=layer.joinedBrow ? Math.sin(Math.PI*u)*Math.sin(Math.PI*v)*.55 : 1;
            y+=hh*((.009-.032*outward)*smile+.008*shut)*mask;
          } else if((role==='mouth'||role==='cavity') && mouth.corners) {
            const [mx,my]=mouth.corners[0], [mw,mh]=mouth.size;
            const q=(x-mx)/mw, rel=2*q-1;
            if (role==='cavity') {
              if(layer.generated) {
                const index=(i/2)%(mesh.grid[0]+1);
                const line=mouth.stroke[index];
                const taper=Math.pow(Math.max(.001,4*u*(1-u)),.70);
                // The upper lip tracks the source stroke. Only the lower lip
                // descends. Rounded lower contour and constant painted corners.
                const upper=my+line*mh;
                const lower=my+mh*.60+mw*.50*taper;
                y=upper+v*Math.max(.05,(lower-upper)*open);
              } else {
                y=my+(y-my)*open;
              }
            }
            x+=smile*mw*.066*rel;
            y-=smile*mw*.078*rel*rel;
          } else if(role==='tail' && !chain) {
            const dx=x-tx, dy=y-ty;
            // Keep the overlapping tail/skirt matte stationary at the root.
            const free=ease(.58,1.04,Math.hypot(dx,dy)/Math.max(w,h));
            x+=free*(dx*(tc-1)-dy*ts);
            y+=free*(dx*ts+dy*(tc-1));
          }

          // Shared field: connected cutouts receive exactly the same motion at
          // the same rest point, regardless of atlas, layer crop or pivot.
          const bodyWeight=1-ease(by,Math.max(by+1,height),y);
          const baseX=x+bodyWeight*(hw*.29*bx+.003*(x-cx)*breath);
          const baseY=y-bodyWeight*lift;
          if(role==='body' || role==='tail') {
            verts[i]=baseX; verts[i+1]=baseY;
            continue;
          }
          const depthX=(x-cx)/(.56*hw), depthY=(y-sy)/(.74*hh);
          const depth=1/(1+.8*depthX*depthX+.44*depthY*depthY);
          const vx=(x-cx)*(1-shrinkX*(.25+.75*depth))+hw*sinX*(.06+.32*depth);
          const vy=(y-cy)-hh*sinY*(.046+.25*depth);
          let headX=baseX+vx*cosR-vy*sinR-(x-cx);
          let headY=baseY+vx*sinR+vy*cosR-(y-cy);
          // Pin the shared neckline. Head, rear hair and neck come to rest
          // on the same contour before any shoulder/trim matte begins.
          // Far from the pivot, a roll can move a lock farther than the
          // height of the neck blend, reversing its triangles. Spread that
          // turn over more of the lock. Use rest coordinates shared by every
          // cut, keeping the central neck and all face controls unchanged.
          const span=binding.hairFalloff && role==='hair'
            ? Math.max(0,Math.abs(mesh.verts[i]-cx)-hw*.30) : 0;
          const anchor=ocular || role==='feature' || role==='mouth' || role==='cavity'
            ? .17 : ease(hy+.52*hh-span*.25,by-.04*hh+span*.65,mesh.verts[i+1]);
          headX+=(baseX-headX)*anchor;
          headY+=(baseY-headY)*anchor;
          if(role==='hair' && !chain) {
            // The derivative is zero through the root zone. Buns, clips and
            // nearby cut lines remain attached while the loose ends trail.
            const loose=ease(by+.14*hh,by+.95*hh,y)*ease(.42,.85,Math.abs(x-cx)/hw);
            headX-=loose*hw*(.043*lagX+.016*pose.z);
            headY+=loose*hh*(.022*lagY+.006*breath);
          }
          verts[i]=headX; verts[i+1]=headY;
        }
        const visible=layer.visible && (!layer.generated || byId.get(layer.owner)?.visible) && opacity>.0001;
        layers[layer.id]={verts,opacity:visible?opacity:0,visible};
      }
      glue(layers);
      // Shared waist pivot: roll/lean the assembled character once. This
      // keeps the same pins coincident across body and head branches.
      const theta=limit(input.bodyZ)*(range.bodyDeg||0)*rad;
      const scale=1+.045*limit(input.bodyLeanZ)*(range.bodyLeanZ||0);
      if(theta || scale!==1){
        const ox=width*.5,oy=height*.77,c=scale*Math.cos(theta),s=scale*Math.sin(theta);
        for(const {verts} of Object.values(layers)){
          for(let i=0;i<verts.length;i+=2){
            const dx=verts[i]-ox,dy=verts[i+1]-oy;
            verts[i]=ox+dx*c-dy*s;
            verts[i+1]=oy+dx*s+dy*c;
          }
        }
      }
      return {layers};
    }
    return {solve};
  }
  globalThis.L2DBinding={create};
})();
