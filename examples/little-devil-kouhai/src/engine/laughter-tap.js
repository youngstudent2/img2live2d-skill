// An input-only worklet. A block contains 160 ms of mono, reduced to 16 kHz.
class LaughterTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.pcm = new Float32Array(2560);
    this.n = this.phase = this.sum = this.count = 0;
  }
  process(inputs) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    for (const x of mono) {
      this.sum += x; this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.pcm[this.n++] = this.sum / this.count;
      this.sum = this.count = 0;
      if (this.n === this.pcm.length) {
        this.port.postMessage(this.pcm,[this.pcm.buffer]);
        this.pcm = new Float32Array(2560);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('laughter-tap',LaughterTap);
