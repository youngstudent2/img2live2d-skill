const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const en = document.documentElement.lang === 'en';

for (const button of all('.copy')) {
  let timer;
  button.addEventListener('click', async () => {
    const content=button.previousElementSibling;
    try {
      await navigator.clipboard.writeText(content.textContent);
      button.textContent=en?'Copied':'已复制';
    } catch {
      const range=document.createRange();
      range.selectNodeContents(content);
      const selection=window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent=en?'Select & copy':'请手动复制';
    }
    clearTimeout(timer);
    timer=setTimeout(()=>button.textContent=en?'Copy':'复制',1800);
  });
}
if ($('.workshop')) {
  const {default:layers}=await import('./pieces.js');
  for (const holder of all('[data-piece]')) {
    const neck=holder.dataset.piece==='neck';
    const [x,y,size]=neck?[895,900,650]:[1040,1380,555];
    for (const [id,[left,top,w,h]] of Object.entries(layers)) {
      if (id.startsWith('chest_bow_')===neck) continue;
      const piece=new Image();
      piece.src='../pieces/'+id+'.png';
      piece.dataset.id=id;
      piece.alt='';
      Object.assign(piece.style,{left:(left-x)*100/size+'%',top:(top-y)*100/size+'%',
        width:w*100/size+'%',height:h*100/size+'%'});
      holder.append(piece);
    }
  }
  for (const button of all('[data-layer]')) {
    button.onclick=()=>{
      const visible=button.getAttribute('aria-pressed')!=='true';
      button.setAttribute('aria-pressed',String(visible));
      for(const layer of button.dataset.layer.split(',')){
        all('[data-id^="'+layer+'"]').forEach(image=>image.hidden=!visible);
      }
    };
  }
  const buttons=all('[data-step]'), articles=all('.example');
  let current=1;
  function change(step) {
    current=step;
    buttons.forEach((button,i)=>{
      const selected=i+1===step;
      button.setAttribute('aria-pressed',String(selected));
      articles[i].hidden=!selected;
      const video=articles[i].querySelector('video');
      if(video) {
        if(!selected) video.pause();
        else if(!matchMedia('(prefers-reduced-motion: reduce)').matches) video.play().catch(()=>{});
      }
    });
    $('#prev-step').disabled=step===1;
    $('#next-step').disabled=step===buttons.length;
    $('#step-num').value='0'+current+' / 0'+buttons.length;
    if(innerWidth<=760) {
      const bar=$('.steps'), btn=buttons[current-1];
      bar.scrollLeft=btn.offsetLeft-(bar.clientWidth-btn.offsetWidth)/2;
    }
  }
  function go(step) {
    history.replaceState(null,'','#step-'+step);
    change(step);
  }
  buttons.forEach((b,i)=>b.onclick=()=>go(i+1));
  $('#prev-step').onclick=()=>go(current-1);
  $('#next-step').onclick=()=>go(current+1);
  function openStep(){change(Number(location.hash.match(/^#step-([1-7])$/)?.[1]||1))}
  openStep();
  window.addEventListener('hashchange',openStep);
}
if ($('.quality-view')) {
  const video=$('#sample'), play=$('#play-video'), scrub=$('#scrub'), output=$('#frame-no');
  // Keep frame stepping accurate across cuts encoded at different rates.
  let fps=8;
  const frame=()=>Math.min(+scrub.max,Math.floor(video.currentTime*fps+.0001));
  function update(){
    scrub.value=frame();
    output.value=(frame()+1)+' / '+(+scrub.max+1);
    $('#back').disabled=frame()===0;
    $('#ahead').disabled=frame()===+scrub.max;
  }
  function loaded(){
    scrub.max=Math.round(video.duration*fps)-1;
    video.playbackRate=+$('#speed').value;
    update();
  }
  function seek(index){
    video.pause();
    if(video.readyState<1) return;
    video.currentTime=(Math.max(0,Math.min(index,+scrub.max))+.01)/fps;
    update();
  }
  function toggle(){
    play.querySelector('use').setAttribute('href',video.paused?'#play':'#pause');
    play.setAttribute('aria-label',video.paused?(en?'Play':'播放'):(en?'Pause':'暂停'));
    if(!video.paused) requestAnimationFrame(tick);
  }
  function tick(){update();if(!video.paused) requestAnimationFrame(tick)}
  video.onloadedmetadata=loaded;
  if(video.readyState>=1) loaded();
  video.onplay=video.onpause=toggle;
  video.onseeked=video.onended=update;
  play.onclick=()=>video.paused?video.play().catch(()=>{}):video.pause();
  $('#back').onclick=()=>seek(frame()-1);
  $('#ahead').onclick=()=>seek(frame()+1);
  scrub.oninput=()=>seek(+scrub.value);
  $('#speed').onchange=e=>video.playbackRate=+e.target.value;
  const tests=all('[data-test]');
  // A local static server may not implement byte ranges.
  // Buffer only the current clip, so frame seeking works locally too.
  let pending, blob;
  const status=$('#clip-state');
  async function loadClip(file){
    const task=pending=new AbortController();
    status.hidden=false;
    status.textContent=en?'Loading clip…':'正在加载片段…';
    $('.transport').inert=true;
    try{
      const response=await fetch(file,{signal:task.signal});
      if(!response.ok) throw Error(response.status);
      const data=await response.blob();
      if(task.signal.aborted) return;
      blob=URL.createObjectURL(data);
      video.src=blob;
    }catch(err){
      if(!task.signal.aborted) retry();
    }
  }
  function retry(){
    status.hidden=false;
    const button=document.createElement('button');
    button.textContent=en?'Retry clip':'重新加载片段';
    button.onclick=()=>loadClip('../qa/'+tests.find(b=>b.getAttribute('aria-pressed')==='true').dataset.test);
    status.replaceChildren(button);
  }
  video.onerror=retry;
  video.onloadeddata=()=>{status.hidden=true;$('.transport').inert=false;};
  function selectTest(b){
    const i=tests.indexOf(b);
    video.pause();
    pending?.abort();
    if(blob) {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(blob);
      blob=null;
    }
    status.hidden=true;
    tests.forEach(t=>t.setAttribute('aria-pressed',String(t===b)));
    all('.explain p').forEach((p,j)=>p.hidden=j!==i);
    const file='../qa/'+b.dataset.test;
    fps=Number(b.dataset.fps||8);
    const movie=file.endsWith('.mp4');
    $('#still-link').hidden=movie;
    $('.transport').hidden=video.hidden=!movie;
    if(movie) loadClip(file);
    else $('#still-link').href=$('#still-image').src=file;
  }
  const hashFor=b=>'#'+b.dataset.test.split('.')[0];
  const openTest=()=>selectTest(tests.find(b=>hashFor(b)===location.hash)||tests[0]);
  tests.forEach(b=>b.onclick=()=>{
    if(b.getAttribute('aria-pressed')==='true')return;
    history.replaceState(null,'',hashFor(b));
    selectTest(b);
  });
  openTest();
  window.addEventListener('hashchange',openTest);
}
