/* Browser bridge for a fixed-step Studio. All data stays in memory until save(). */
(() => {
  'use strict';
  function create(renderer,{fps=24,maxFrames=240}={}) {
    if (!Number.isFinite(fps)||fps<=0||!Number.isSafeInteger(maxFrames)||maxFrames<1)
      throw Error('Invalid recording rate or capacity');
    const frames=[], inputs=[];
    let initial;
    function reset(state={}) {
      // May include the solver seed, simulated warm-up and initial camera.
      initial=structuredClone(state);
      frames.length=inputs.length=0;
    }
    reset();
    function push(drawList,input,step=frames.length) {
      if (step!==frames.length) throw Error('Missing or reordered simulation tick '+frames.length);
      if (step>=maxFrames) throw Error('Recording full. Save the clip before recording again.');
      if (!input||typeof input!=='object'||Array.isArray(input)||!Object.keys(input).length)
        throw Error('Pass the applied pose, expression and optional driver state for this tick.');
      const layers=Object.create(null), order=[], hidden=[];
      for (const item of drawList) {
        if (item.visible===false || item.opacity<=0) continue;
        const mesh=renderer.layers.get(item.id);
        if(!mesh?.curPos) throw Error('Missing mesh '+item.id);
        if(Object.hasOwn(layers,item.id)) throw Error('Flatten multiple live draw passes before recording '+item.id);
        order.push(item.id);
        layers[item.id]={verts:Array.from(mesh.curPos),opacity:item.opacity??1,visible:true};
      }
      for(const name of renderer.layers.keys()) if(!Object.hasOwn(layers,name)){
        hidden.push(name);
        layers[name]={visible:false};
      }
      const params=structuredClone(input);
      frames.push({index:step,time:step/fps,order:hidden.concat(order),layers,
                   label:params.expression??'Frame '+step});
      inputs.push(params);
    }
    function snapshot(){
      if(!frames.length) throw Error('No solved frames recorded');
      return structuredClone({fps,frameCount:frames.length,initial,frames,inputs});
    }
    function save(filename='trajectory.json'){
      const json=JSON.stringify(snapshot(),(_,v)=>{
        if(typeof v==='number'&&!Number.isFinite(v)) throw Error('Non-finite value in recording');
        return v;
      });
      const url=URL.createObjectURL(new Blob([json],{type:'application/json'}));
      const a=document.createElement('a');
      a.download=filename; a.href=url; a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    return {reset,push,snapshot,save,get length(){return frames.length}};
  }
  globalThis.L2DMotion={create};
})();
