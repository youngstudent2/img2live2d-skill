// Classic worker: the MediaPipe WASM loader uses importScripts. Everything
// including the model and runtime is local. There are no remote fallbacks.
const root = new URL('../../assets/audio/',self.location.href);
let classifier;
async function boot() {
  const { AudioClassifier, FilesetResolver } = await import(new URL('audio_bundle.mjs',root));
  const files = await FilesetResolver.forAudioTasks(new URL('wasm',root).href);
  const wasm = await fetch(files.wasmBinaryPath);
  if (!wasm.ok) throw Error('Audio WASM '+wasm.status);
  const url = URL.createObjectURL(new Blob([await wasm.arrayBuffer()],{type:'application/wasm'}));
  try {
    classifier = await AudioClassifier.createFromOptions({...files,wasmBinaryPath:url},{
      baseOptions:{ modelAssetPath:new URL('yamnet.tflite',root).href },
      maxResults:12
    });
  } finally { URL.revokeObjectURL(url); }
  self.postMessage({ready:true});
}
boot().catch(e=>self.postMessage({error:String(e)}));
self.onmessage = ({data}) => {
  try {
    const result = classifier.classify(data.pcm,16000)[0].classifications[0].categories;
    const best = (...ids)=>Math.max(0,...result.filter(c=>ids.includes(c.index)).map(c=>c.score));
    // Pinned YAMNet labels 13/15–18 are human laughter, giggle, snicker,
    // belly laugh and chuckle. Do not count baby laughter or cheering.
    const laugh = best(13,15,16,17,18);
    const other = best(0,1,2,3,5,6,7,8,9,10,11,14,19,20,22,24,42,43);
    self.postMessage({laugh,other,at:data.at});
  } catch(e) { self.postMessage({error:String(e)}); }
};
