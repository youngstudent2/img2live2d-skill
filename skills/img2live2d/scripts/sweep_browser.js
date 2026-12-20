/* Standalone classic script. L2DSweep.create(rig, atlas URLs) uses an isolated GL context.
 * Optional Studio binding (before starting the sweep):
 * window.l2dSolveFrame = L2DSweep.studioSolver(renderer, getDrawList, stepFixed)
 * stepFixed(params, seconds, frameIndex) must reset at index zero and advance exactly once.
 */
(() => {
  'use strict';
  const VERT = `#version 300 es
  layout(location=0) in vec2 aPos;
  layout(location=1) in vec2 aUV;
  uniform vec2 uOrigin,uSize;
  uniform float uScale;
  out vec2 vUV;
  void main(){vUV=aUV;vec2 p=(aPos-uOrigin)*uScale/uSize;
    gl_Position=vec4(p*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);}`;
  const HEADER = `#version 300 es
  precision highp float;
  in vec2 vUV;
  uniform sampler2D uTex;
  uniform float uOpacity;
  out vec4 color;
  `;
  const FRAG_LAYER_ID = HEADER + `
  uniform vec3 uCode;
  void main(){float alpha=texture(uTex,vUV).a*uOpacity;
    if(alpha<0.1) discard;
    color=vec4(uCode,1.);}`;
  const fragments = {
    ids:FRAG_LAYER_ID,
    normal:HEADER+'void main(){vec4 t=texture(uTex,vUV);float a=t.a*uOpacity;color=vec4(t.rgb*a,a);}',
    multiply:HEADER+'void main(){vec4 t=texture(uTex,vUV);color=vec4(mix(vec3(1.),t.rgb,t.a*uOpacity),1.);}',
    add:HEADER+'void main(){vec4 t=texture(uTex,vUV);color=vec4(t.rgb*t.a*uOpacity,0.);}',
    mask:HEADER+'void main(){if(texture(uTex,vUV).a<0.16)discard;color=vec4(0.);}',
    solo:HEADER+'void main(){vec4 t=texture(uTex,vUV);color=vec4(t.rgb,t.a*uOpacity);}'
  };
  function studioSolver(renderer,getDrawList,stepFixed){
    return async (params,time,index)=>{
      await stepFixed(params,time,index);
      const list=getDrawList(), layers={};
      const order=list.map(item=>item.id);
      for(const item of list){
        const mesh=renderer.layers.get(item.id);
        layers[item.id]={verts:Array.from(mesh.curPos),opacity:item.opacity,visible:item.visible};
      }
      // Inactive rig layers omitted by the Studio are explicitly invisible.
      for(const name of renderer.layers.keys())if(!Object.hasOwn(layers,name)){order.unshift(name);layers[name]={visible:false}}
      return {order,layers};
    };
  }
  async function create(rig,atlasURLs){
    const canvas=document.createElement('canvas');
    const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,stencil:true,preserveDrawingBuffer:true});
    if(!gl||!gl.getContextAttributes().stencil)throw Error('WebGL2 with a stencil buffer required');
    function shader(kind,source){
      const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      return s;
    }
    const vs=shader(gl.VERTEX_SHADER,VERT);
    const programs=Object.fromEntries(Object.entries(fragments).map(([name,frag])=>{
      const p=gl.createProgram();gl.attachShader(p,vs);gl.attachShader(p,shader(gl.FRAGMENT_SHADER,frag));gl.linkProgram(p);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
      const u={};for(const key of ['uOrigin','uSize','uScale','uCode','uOpacity'])u[key]=gl.getUniformLocation(p,key);
      return [name,{p,u}];
    }));
    const textures=await Promise.all(atlasURLs.map(async url=>{
      const image=new Image();image.src=url;await image.decode();
      const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
      for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
      for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);return t;
    }));
    function attr(slot,values){
      const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(values),gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(slot);gl.vertexAttribPointer(slot,2,gl.FLOAT,false,0,0);return b;
    }
    const meshes=new Map(rig.layers.map((l,index)=>{
      const vao=gl.createVertexArray();gl.bindVertexArray(vao);const pos=attr(0,l.mesh.verts);attr(1,l.mesh.uvs);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(l.mesh.tris),gl.STATIC_DRAW);
      return [l.id,{l,index:index+1,vao,pos}];
    }));
    let frame={},order=[];
    function pose(f){
      frame=f;order=f.order??rig.layers.map(l=>l.id);
      for(const [id,{l,pos}] of meshes){
        const change=f.layers?.[id],coords=new Float32Array(change?.verts??l.mesh.verts);
        if(change?.offset)for(let i=0;i<coords.length;i++)coords[i]+=change.offset[i%2];
        gl.bindBuffer(gl.ARRAY_BUFFER,pos);gl.bufferSubData(gl.ARRAY_BUFFER,0,coords);
      }
    }
    function render({origin,size,scale,wanted,display,solo}){
      canvas.width=size[0];canvas.height=size[1];gl.viewport(0,0,...size);gl.disable(gl.DITHER);
      function draw(id,mode,opacity){
        const {l,vao,index}=meshes.get(id),{p,u}=programs[mode];
        gl.useProgram(p);gl.uniform2fv(u.uOrigin,origin);gl.uniform2fv(u.uSize,size);gl.uniform1f(u.uScale,scale);
        gl.uniform1f(u.uOpacity,opacity);gl.uniform3f(u.uCode,(index&255)/255,(index>>>8)/255,0);
        gl.bindTexture(gl.TEXTURE_2D,textures[l.atlas]);gl.bindVertexArray(vao);gl.drawElements(gl.TRIANGLES,l.mesh.tris.length,gl.UNSIGNED_INT,0);
      }
      function capture(pass,names){
        gl.disable(gl.STENCIL_TEST);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
        for(const id of names){
          const {l}=meshes.get(id),change=frame.layers?.[id],opacity=change?.opacity??l.opacity??1;
          if(!(change?.visible??l.defaultVisible??true)||opacity<=0)continue;
          const mask=l.clipBy||l.inverseClipBy;
          if(mask){
            gl.enable(gl.STENCIL_TEST);gl.clearStencil(0);gl.clear(gl.STENCIL_BUFFER_BIT);
            gl.stencilFunc(gl.ALWAYS,1,255);gl.stencilOp(gl.KEEP,gl.KEEP,gl.REPLACE);
            gl.colorMask(false,false,false,false);draw(mask,'mask',1);gl.colorMask(true,true,true,true);
            gl.stencilOp(gl.KEEP,gl.KEEP,gl.KEEP);gl.stencilFunc(l.inverseClipBy?gl.NOTEQUAL:gl.EQUAL,1,255);
          }
          const rawBlend=pass==='rgba'?(solo?'normal':l.blend||'normal'):pass;
          const mode=rawBlend==='metallic'||rawBlend==='screen'?'normal':rawBlend;
          if(pass==='rgba'){
            gl.enable(gl.BLEND);
            if(rawBlend==='multiply')gl.blendFuncSeparate(gl.DST_COLOR,gl.ZERO,gl.ZERO,gl.ONE);
            else if(rawBlend==='add')gl.blendFuncSeparate(gl.ONE,gl.ONE,gl.ZERO,gl.ONE);
            else if(rawBlend==='screen')gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_COLOR,gl.ZERO,gl.ONE);
            else gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
          }else gl.disable(gl.BLEND);
          draw(id,mode,opacity);gl.disable(gl.STENCIL_TEST);
        }
        if(display)return canvas;
        const [w,h]=size,bytes=new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
        const copy=document.createElement('canvas');copy.width=w;copy.height=h;
        const ctx=copy.getContext('2d'),img=ctx.createImageData(w,h);
        for(let y=0;y<h;y++)img.data.set(bytes.subarray((h-1-y)*w*4,(h-y)*w*4),y*w*4);
        if(pass==='rgba')for(let p=0;p<img.data.length;p+=4){
          const a=img.data[p+3];if(a>0&&a<255)for(let k=0;k<3;k++)img.data[p+k]*=255/a;
        }
        ctx.putImageData(img,0,0);return copy.toDataURL('image/png').split(',')[1];
      }
      if(display)return capture('rgba',solo?[solo]:order);
      return {rgba:capture('rgba',order),ids:capture('ids',order),
        solos:Object.fromEntries(wanted.map(n=>[n,capture('solo',[n])]))};
    }
    return {pose,render};
  }
  window.L2DSweep={create,studioSolver,FRAG_LAYER_ID};
})();
