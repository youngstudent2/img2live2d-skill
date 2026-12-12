// Roughly one second of rolling audio lives in RAM and is discarded on stop.
export class LaughterDetector {
  constructor() {
    this.pcm = new Float32Array(15600);
    this.score = this.votes = 0;
    this.lastHit = -Infinity;
    this.status = '笑声分析加载中';
  }

  async start(context, source) {
    try {
      this.worker = new Worker(new URL('./laughter-worker.js',import.meta.url));
      this.worker.onerror = () => this.stop('笑声分析不可用');
      this.worker.onmessage = ({data}) => {
        if (data.error) return this.stop('笑声分析不可用');
        if (data.ready) { this.ready = true; this.status = '笑声分析就绪'; return; }
        this.busy = false;
        this.accept(data);
      };
      await context.audioWorklet.addModule(new URL('./laughter-tap.js',import.meta.url));
      if (!this.worker) return;
      this.tap = new AudioWorkletNode(context,'laughter-tap',{numberOfInputs:1,numberOfOutputs:0});
      this.tap.port.onmessage = e=>this.push(e.data,performance.now());
      this.source = source;
      source.connect(this.tap);
    } catch { this.stop('笑声分析不可用'); }
  }

  push(pcm,at) {
    this.pcm.copyWithin(0,pcm.length);
    this.pcm.set(pcm,this.pcm.length-pcm.length);
    if (!this.ready || this.busy) return;
    this.busy = true;
    this.worker.postMessage({pcm:this.pcm,at});
  }

  accept({laugh,other,at}) {
    const hit = laugh >= .19 && laugh > other*.93 && other < .32;
    this.votes = hit ? this.votes+1 : 0;
    // An extended quiet chuckle can score below a single sharp squeal.
    this.quiet = laugh >= .14 && other < .40 && laugh > .39*other ? (this.quiet||0)+1 : 0;
    if (this.votes >= 3 || this.quiet >= 5 || this.votes >= 2 && laugh>.56) {
      this.lastHit = at;
      this.score = Math.min(1,.54 + laugh*.75);
    }
  }

  value(now) { return now-this.lastHit < 310 ? this.score : 0; }

  stop(status = '') {
    this.status = status;
    this.ready = this.busy = false;
    this.worker?.terminate();
    if (this.tap) {
      this.tap.port.onmessage = null;
      this.tap.port.close();
      this.source?.disconnect(this.tap);
      this.tap.disconnect();
    }
    this.source = this.worker = this.tap = null;
    this.pcm.fill(0);
    this.lastHit = -Infinity;
    this.score = this.votes = this.quiet = 0;
  }
}
