// Device-free smoke test for cancellation, reopening, mute and track loss.
import assert from 'node:assert/strict';
import { VowelMicLipSync } from '../src/engine/tracking.js';

const descriptors = ['window','navigator'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
class TestContext {
  state = 'running';
  sampleRate = 48000;
  async resume() {}
  async close() { this.state = 'closed'; }
  createMediaStreamSource() { return {connect: () => {}}; }
  createAnalyser() {
    return {
      frequencyBinCount:1024,
      getFloatTimeDomainData(a) {
        for(let i=0;i<a.length;i++) a[i]=.11*Math.sin(i*.1);
      },
      getFloatFrequencyData(a) { a.fill(-Infinity); a[30]=-32; }
    };
  }
}
function stream() {
  const track=new EventTarget();
  track.readyState='live';
  track.stop=()=>{track.readyState='ended'};
  return {track,getTracks:()=>[track],getAudioTracks:()=>[track]};
}
let ask, ended=0;
Object.defineProperty(globalThis,'window',{configurable:true,value:{AudioContext:TestContext}});
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
  getUserMedia(opt) { assert.equal(opt.video,false);return ask(); }
}}});
try {
  const mic=new VowelMicLipSync();
  mic.onEnded=()=>ended++;
  ask=async()=>{throw Error('denied')};
  await assert.rejects(mic.start(),/denied/);
  assert(!mic.active&&!mic.loading&&!mic.ctx);
  const late=stream(), current=stream();
  let reply;
  ask=()=>new Promise(resolve=>{reply=resolve});
  const pending=mic.start();
  const context=mic.ctx;
  mic.stop();
  assert.equal(context.state,'closed');
  ask=async()=>current;
  await mic.start();
  reply(late);await pending;
  assert.equal(late.track.readyState,'ended');
  assert.equal(mic.stream,current);
  for(let i=0;i<20;i++)mic.sample(i*16);
  assert(mic.speaking && mic.open>.2);
  current.track.muted=true;
  for(let i=20;i<40;i++)mic.sample(i*16);
  assert(!mic.speaking&&mic.open===0);
  current.track.muted=false;
  assert(mic.sample(640).open>0);
  current.track.dispatchEvent(new Event('ended'));
  assert.equal(ended,1);
  assert(!mic.active&&!mic.loading&&!mic.ctx&&!mic.speaking&&mic.open===0);
  assert.equal(current.track.readyState,'ended');
  console.log('Microphone permission, late grant, mute, recovery and disconnect passed.');
} finally {
  for(const [key,desc] of descriptors){
    if(desc)Object.defineProperty(globalThis,key,desc);
    else delete globalThis[key];
  }
}
