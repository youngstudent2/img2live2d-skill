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

  function custom(layer, pose) {
    const {drive={},bbox:[x,y,w,h],mesh:{verts:src}}=layer;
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
        if (!head || !role || role==='custom') {
          layers[layer.id]=custom(layer,pose);
          continue;
        }
        const eye=eyes[side], ocular=isEye.has(role) && eye?.center;
        const [ex,ey]=eye?.center || [0,0];
        const [ew,eh]=eye?.size || [0,0];
        const shut=unit(input['blink'+side]??blink);
        const bend=.137-.282*smile;
        const lidAlpha=ease(.66,.90,shut);
        const [tx,ty]=layer.drive?.pivot || [left+w*.5,top+h*.15];
        const tailAngle=rad*(pose.x*3+lagX*5+breath*1.5);
        const tc=Math.cos(tailAngle),ts=Math.sin(tailAngle);
        const verts=new Array(mesh.verts.length);
        let opacity=layer.opacity;
        if(ocular) {
          if(role==='lid') opacity*=lidAlpha;
          else if(role==='lash') opacity*=1-lidAlpha;
          else opacity*=1-ease(.93,.998,shut);
        } else if(role==='cavity') {
          opacity*=ease(.01,.12,open);
        }
        for(let i=0;i<verts.length;i+=2) {
          let x=mesh.verts[i], y=mesh.verts[i+1];
          const u=(x-left)/w, v=(y-top)/h;
          if(ocular) {
            if(role==='iris') {
              // Preserve the painted iris diameter. The deformed sclera is its stencil.
              // The upper rim is already tucked under the lash. Blend the
              // displacement out there so the clipped edge never flashes.
              x+=gazeX*ew*.10*ease(0,.35,v);
              y-=gazeY*eh*.075*ease(0,.32,v);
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
          } else if(role==='tail') {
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
          const anchor=ocular || role==='feature' || role==='mouth' || role==='cavity'
            ? .17 : ease(hy+.52*hh,by-.04*hh,mesh.verts[i+1]);
          headX+=(baseX-headX)*anchor;
          headY+=(baseY-headY)*anchor;
          if(role==='hair') {
            // The derivative is zero through the root zone. Buns, clips and
            // nearby cut lines remain attached while the loose ends trail.
            const loose=ease(by+.14*hh,by+.95*hh,y)*ease(.42,.85,Math.abs(x-cx)/hw);
            headX-=loose*hw*(.024*lagX+.002*pose.z);
            headY+=loose*hh*(.016*lagY+.004*breath);
          }
          verts[i]=headX; verts[i+1]=headY;
        }
        const visible=layer.visible && (!layer.generated || byId.get(layer.owner)?.visible) && opacity>.0001;
        layers[layer.id]={verts,opacity:visible?opacity:0,visible};
      }
      return {layers};
    }
    return {solve};
  }
  globalThis.L2DBinding={create};
})();
