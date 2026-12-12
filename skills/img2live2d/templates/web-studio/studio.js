/* A small local previewer for atlas-backed meshes. The UI and QA adapter share one solver. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const canvas = $('preview');
  const clamp = (n, low, high) => Math.max(low, Math.min(high, Number(n)));
  const controls = {angleX:'左右', angleY:'抬低头', angleZ:'歪头', blink:'闭眼', mouth:'张嘴'};
  const limits = {angleX:'yawDeg', angleY:'pitchDeg', angleZ:'rollDeg'};
  const names = {neutral:'常态',smile:'微笑',blink:'闭眼'};
  const state = {expression:'neutral',hidden:new Set(),pose:{},grid:false,zoom:1};
  const fps = 24;

  function status(message){
    $('status').textContent = message;
    $('status').hidden = !message;
  }

  function program(gl){
    const result=gl.createProgram();
    function attach(type,source){
      const s=gl.createShader(type);
      gl.shaderSource(s,'#version 300 es\n'+source);
      gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(result,s);
      gl.deleteShader(s);
    }
    attach(gl.VERTEX_SHADER,[
      'layout(location=0) in vec2 pos;',
      'layout(location=1) in vec2 uv;',
      'uniform vec2 center,scale; out vec2 texCoord;',
      'void main(){texCoord=uv;gl_Position=vec4((pos-center)*scale,0.,1.);}'
    ].join('\n'));
    attach(gl.FRAGMENT_SHADER,[
      'precision highp float;in vec2 texCoord;out vec4 color;',
      'uniform sampler2D atlas;uniform float opacity;uniform int pass;',
      'void main(){vec4 t=texture(atlas,texCoord);float a=t.a*opacity;',
      'if(pass==1 && t.a<0.16) discard;',
      'if(pass==2) color=vec4(0.1,0.75,0.68,0.8);',
      'else if(pass==3)color=vec4(mix(vec3(1.),t.rgb,a),1.);',
      'else color=vec4(t.rgb*a,a);}'
    ].join('\n'));
    gl.linkProgram(result);
    if(!gl.getProgramParameter(result,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(result));
    gl.useProgram(result);
    return Object.fromEntries(['center','scale','pass','opacity'].map(k=>[k,gl.getUniformLocation(result,k)]));
  }

  async function texture(gl,entry){
    const url=new URL(typeof entry==='string'?entry:entry.file,location.href);
    if(url.origin!==location.origin)throw Error('图集应放在本地项目内。');
    const image=new Image();
    image.src=url.href;
    try{await image.decode()}catch{throw Error('无法读取图集 '+url.pathname)}
    if(Math.max(image.naturalWidth,image.naturalHeight)>gl.getParameter(gl.MAX_TEXTURE_SIZE))
      throw Error('图集尺寸超过设备上限，请使用较小的图集。');
    const tex=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
    for(const dim of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D,dim,gl.CLAMP_TO_EDGE);
    for(const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D,filter,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    return tex;
  }

  function mesh(gl,def){
    const {verts,uvs}=def.mesh,indices=def.mesh.tris??def.mesh.indices;
    const vao=gl.createVertexArray();
    gl.bindVertexArray(vao);
    function attr(slot,values,usage){
      const buf=gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER,buf);
      gl.bufferData(gl.ARRAY_BUFFER,values,usage);
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot,2,gl.FLOAT,false,0,0);
      return buf;
    }
    const curPos=new Float32Array(verts);
    const pos=attr(0,curPos,gl.DYNAMIC_DRAW);
    attr(1,new Float32Array(uvs),gl.STATIC_DRAW);
    // Triangles first, then line indices in the same element buffer.
    const data=new Uint32Array(indices.length*3);
    data.set(indices);
    for(let i=0;i<indices.length;i+=3){
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      data.set([a,b,b,c,c,a],indices.length+i*2);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,data,gl.STATIC_DRAW);
    const [x,y,w,h]=def.bbox;
    const drive=def.drive||{};
    return {def,curPos,pos,vao,count:indices.length,drive,
      pivot:drive.pivot??[x+w/2,y+h/2]};
  }

  function deform(layer,pose,vertices){
    const {def,drive,pivot:[cx,cy]}=layer;
    const [xx,xy]=drive.angleX??[0,0], [yx,yy]=drive.angleY??[0,0];
    const x=cx+xx*pose.angleX+yx*pose.angleY, y=cy+xy*pose.angleX+yy*pose.angleY;
    const angle=(drive.angleZ||0)*pose.angleZ*Math.PI/180;
    const c=Math.cos(angle), s=Math.sin(angle);
    const stretch=(drive.blink?1-.94*pose.blink:1)*(drive.mouth?1+pose.mouth:1);
    const source=def.mesh.verts;
    for(let i=0;i<source.length;i+=2){
      const dx=source[i]-cx,dy=(source[i+1]-cy)*stretch;
      vertices[i]=x+dx*c-dy*s;
      vertices[i+1]=y+dx*s+dy*c;
    }
  }

  async function start(){
    if(location.protocol==='file:')throw Error('请在 web 目录启动本地 HTTP 服务，再用浏览器访问。');
    const response=await fetch('./rig.json',{cache:'no-store'});
    if(!response.ok)throw Error('找不到 rig.json，请重新构建网页。');
    const rig=await response.json();
    const [w,h]=rig.canvasSize;
    const gl=canvas.getContext('webgl2',{alpha:true,stencil:true,antialias:true,premultipliedAlpha:true});
    if(!gl||!gl.getContextAttributes().stencil)throw Error('浏览器需要支持 WebGL 2 和模板缓冲。');
    const uniforms=program(gl);
    const textures=await Promise.all(rig.atlases.map(x=>texture(gl,x)));
    const layers=new Map(rig.layers.map(def=>[def.id,mesh(gl,def)]));
    const presets={neutral:{},...rig.presets};
    const range=rig.motionRange||{};
    const bound=Object.keys(controls).filter(key=>rig.layers.some(({drive})=>{
      const value=drive?.[key];
      return Array.isArray(value)?value.some(Boolean):Boolean(value);
    }));
    const visible=def=>def.visible??def.defaultVisible??true;
    const initialHidden=rig.layers.filter(l=>!visible(l)).map(l=>l.id);

    function parameters(input){
      const key=input.expression??'neutral';
      if(!Object.hasOwn(presets,key))throw Error('未知表情 '+key);
      const values={...presets[key],...input,...input.normalized};
      const pose={};
      for(const k of Object.keys(controls)){
        pose[k]=clamp(values[k]??0,limits[k]?-1:0,1);
        if(!Number.isFinite(pose[k]))throw Error('无效参数 '+k);
      }
      return pose;
    }
    // Fixed-clock pose queries never depend on pointer state, zoom or the browser clock.
    function solve(input={}){
      const pose=parameters(input);
      const hidden=new Set(input.hiddenLayers??initialHidden);
      const result=Object.create(null),inactive=[],active=[];
      for(const [id,layer] of layers){
        if(hidden.has(id)||layer.def.opacity===0){
          result[id]={visible:false};
          inactive.push(id);
          continue;
        }
        const vertices=new Float32Array(layer.curPos.length);
        deform(layer,pose,vertices);
        result[id]={verts:Array.from(vertices),opacity:layer.def.opacity??1,visible:true};
        active.push(id);
      }
      return {order:inactive.concat(active),layers:result};
    }
    function pass(layer,mode,opacity=1){
      gl.bindVertexArray(layer.vao);
      gl.bindTexture(gl.TEXTURE_2D,textures[layer.def.atlas??0]);
      gl.uniform1i(uniforms.pass,mode);
      gl.uniform1f(uniforms.opacity,opacity);
      if(mode===2)gl.drawElements(gl.LINES,layer.count*2,gl.UNSIGNED_INT,layer.count*4);
      else gl.drawElements(gl.TRIANGLES,layer.count,gl.UNSIGNED_INT,0);
    }
    function draw(){
      const ratio=Math.min(devicePixelRatio||1,2,2048/Math.max(canvas.clientWidth,canvas.clientHeight,1));
      const width=Math.max(1,Math.round(canvas.clientWidth*ratio));
      const height=Math.max(1,Math.round(canvas.clientHeight*ratio));
      if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
      gl.viewport(0,0,width,height);
      const factor=2*state.zoom*.93*Math.min(width/w,height/h);
      gl.uniform2f(uniforms.center,w/2,h/2);
      gl.uniform2f(uniforms.scale,factor/width,-factor/height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      const list=[];
      for(const layer of layers.values()){
        deform(layer,state.pose,layer.curPos);
        gl.bindBuffer(gl.ARRAY_BUFFER,layer.pos);
        gl.bufferSubData(gl.ARRAY_BUFFER,0,layer.curPos);
      }
      for(const [id,layer] of layers){
        const def=layer.def,opacity=def.opacity??1;
        const show=!state.hidden.has(id);
        list.push({id,opacity,visible:show});
        if(!show||opacity<=0)continue;
        const mask=def.clipBy||def.inverseClipBy;
        if(mask){
          if(!layers.has(mask))throw Error('找不到遮罩 '+mask);
          gl.enable(gl.STENCIL_TEST);
          gl.clear(gl.STENCIL_BUFFER_BIT);
          gl.stencilFunc(gl.ALWAYS,1,255);
          gl.stencilOp(gl.KEEP,gl.KEEP,gl.REPLACE);
          gl.colorMask(false,false,false,false);
          pass(layers.get(mask),1);
          gl.colorMask(true,true,true,true);
          gl.stencilOp(gl.KEEP,gl.KEEP,gl.KEEP);
          gl.stencilFunc(def.inverseClipBy?gl.NOTEQUAL:gl.EQUAL,1,255);
        }
        if(def.blend==='multiply')gl.blendFuncSeparate(gl.DST_COLOR,gl.ZERO,gl.ZERO,gl.ONE);
        else if(def.blend==='add')gl.blendFuncSeparate(gl.ONE,gl.ONE,gl.ZERO,gl.ONE);
        else gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        pass(layer,def.blend==='multiply'?3:0,opacity);
        if(state.grid){
          gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
          pass(layer,2);
        }
        gl.disable(gl.STENCIL_TEST);
      }
      return list;
    }

    const inputs={},buttons=new Map(),checks=new Map();
    const title=rig.name||rig.title||'模型工作室';
    $('name').textContent=title;
    document.title=title+' · img2live2d';
    $('meta').textContent=w+' × '+h+'　·　'+layers.size+' 层';
    $('unbound').hidden=bound.length>0;
    function refresh(){
      for(const [key,b] of buttons)b.setAttribute('aria-pressed',String(key===state.expression));
      for(const [key,el] of Object.entries(inputs)){
        el.value=state.pose[key];
        const deg=range[limits[key]];
        el.nextElementSibling.value=deg?Math.round(deg*state.pose[key])+'°':Math.round(state.pose[key]*100)+'%';
      }
      draw();
    }
    function choose(key){
      state.expression=key;
      state.pose=parameters({expression:key});
      refresh();
    }
    for(const [key,label] of Object.entries(controls)){
      const row=document.createElement('label'),input=document.createElement('input');
      input.type='range';input.min=limits[key]?-1:0;input.max=1;input.step=.01;
      input.id=key;
      input.disabled=!bound.includes(key);
      if(input.disabled)input.title='尚未绑定图层';
      input.setAttribute('aria-label',label);
      input.oninput=()=>{state.pose[key]=Number(input.value);refresh()};
      row.append(label,input,document.createElement('output'));
      $('sliders').append(row);inputs[key]=input;
    }
    for(const [key,preset] of Object.entries(presets)){
      const b=document.createElement('button');
      b.textContent=preset.label??(Object.hasOwn(names,key)?names[key]:key);
      b.dataset.preset=key;
      const unbound=key!=='neutral'&&!Object.keys(preset).length;
      if(unbound)b.textContent+=' · 待绑定';
      b.disabled=!bound.length||unbound;
      b.onclick=()=>choose(key);
      $('presets').append(b);
      buttons.set(key,b);
    }
    for(const def of [...rig.layers].reverse()){
      const row=document.createElement('label'),check=document.createElement('input');
      const name=document.createElement('span'),group=document.createElement('small');
      name.textContent=def.label||def.name||def.id;
      group.textContent=def.group||'';
      check.type='checkbox';check.dataset.layer=def.id;
      check.onchange=()=>{
        if(check.checked) state.hidden.delete(def.id);
        else state.hidden.add(def.id);
        draw();
      };
      row.append(check,name,group);
      row.dataset.search=(row.textContent+' '+def.id).toLowerCase();
      $('list').append(row);checks.set(def.id,check);
    }
    function filter(){
      const term=$('filter').value.trim().toLowerCase();
      let found=0;
      for(const row of $('list').children){
        row.hidden=!row.dataset.search.includes(term);
        if(!row.hidden) found++;
      }
      $('empty').hidden=found>0;
    }
    function tab(active){
      $('poses').hidden=active!=='motion';
      $('parts').hidden=active!=='layers';
      for(const id of ['motion','layers'])$(id).setAttribute('aria-pressed',String(active===id));
    }
    function showLayers(hidden){
      state.hidden=new Set(hidden);
      for(const [id,el] of checks)el.checked=!state.hidden.has(id);
    }
    $('filter').oninput=filter;
    $('show-all').onclick=()=>{showLayers([]);draw()};
    $('motion').onclick=()=>tab('motion');
    $('layers').onclick=()=>tab('layers');
    function zoom(level){
      state.zoom=clamp(level,.5,3);
      $('fit').textContent=Math.round(state.zoom*100)+'%';
      $('smaller').disabled=state.zoom<=.5;
      $('larger').disabled=state.zoom>=3;
      draw();
    }
    $('smaller').onclick=()=>zoom(state.zoom-.25);
    $('larger').onclick=()=>zoom(state.zoom+.25);
    $('fit').onclick=()=>zoom(1);
    $('grid').onclick=()=>{state.grid=!state.grid;$('grid').setAttribute('aria-pressed',String(state.grid));draw()};
    $('light').onclick=()=>$('light').setAttribute('aria-pressed',String($('stage').classList.toggle('light')));
    function reset(){
      $('stage').classList.remove('light');
      $('light').setAttribute('aria-pressed','false');
      $('grid').setAttribute('aria-pressed','false');
      state.grid=false;
      $('filter').value='';filter();
      showLayers(initialHidden);
      tab('motion');choose('neutral');zoom(1);
    }
    $('reset').disabled=false;
    $('reset').onclick=reset;
    canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag(e)};
    function drag(e){
      if(!canvas.hasPointerCapture(e.pointerId))return;
      const rect=canvas.getBoundingClientRect();
      state.pose.angleX=clamp((e.clientX-rect.left)*2/rect.width-1,-1,1);
      state.pose.angleY=clamp(1-(e.clientY-rect.top)*2/rect.height,-1,1);
      refresh();
    }
    canvas.onpointermove=drag;
    canvas.onkeydown=e=>{
      if(e.key==='Home'){e.preventDefault();reset();return}
      const moves={ArrowRight:['angleX',.1],ArrowLeft:['angleX',-.1],ArrowUp:['angleY',.1],ArrowDown:['angleY',-.1]};
      if(!Object.hasOwn(moves,e.key))return;
      e.preventDefault();
      const [key,delta]=moves[e.key];
      state.pose[key]=clamp(state.pose[key]+delta,-1,1);refresh();
    };
    // Fixed-rate samples of the current controls. Keep a finite, local in-memory clip.
    const limit=Math.max(2,Math.min(240,Math.floor(8000000/Math.max(1,[...layers.values()].reduce((n,l)=>n+l.curPos.length,0)))));
    $('hint').textContent='拖动画面转头。录制时每秒采样 '+fps+' 帧，最多 '+limit+' 帧。再次录制会替换上次轨迹。';
    $('hint').hidden=!bound.length;
    const recorder=L2DMotion.create({layers},{fps,maxFrames:limit});
    let timer;
    function stop(){
      clearInterval(timer);timer=undefined;
      $('record').setAttribute('aria-pressed','false');
      $('record').querySelector('span').textContent='录制';
      $('save').disabled=!recorder.length;
    }
    function tick(){
      const {angleX,angleY,angleZ,blink,mouth}=state.pose;
      const input={expression:state.expression,blink,mouth,normalized:{angleX,angleY,angleZ},
        hiddenLayers:[...state.hidden]};
      for(const [key,axis] of Object.entries(limits)){
        if(Number.isFinite(range[axis]))input[key]=state.pose[key]*range[axis];
      }
      recorder.push(draw(),input);
      $('count').value=recorder.length+' 帧';
      if(recorder.length>=limit)stop();
    }
    $('record').disabled=false;
    $('record').onclick=()=>{
      if(timer!==undefined){stop();return}
      recorder.reset({camera:{zoom:state.zoom}});
      $('save').disabled=true;
      $('record').setAttribute('aria-pressed','true');
      $('record').querySelector('span').textContent='停止';
      timer=setInterval(tick,1000/fps);
      tick();
    };
    $('save').onclick=()=>recorder.save();
    document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
    canvas.addEventListener('webglcontextlost',()=>{stop();status('图形连接中断，请刷新页面。')});
    new ResizeObserver(()=>draw()).observe(canvas);
    reset();
    status('');
    document.body.dataset.ready='true';
    return solve;
  }
  const ready=start();
  window.l2dSolveFrame=async input=>(await ready)(input);
  ready.catch(error=>status(error.message));
})();
