/** Turns microphone audio into 16 kHz, 16-bit chunks of 100 ms. */
class Mic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.position = 0;
    this.sum = 0;
    this.count = 0;
    this.out = new Int16Array(1600);
    this.at = 0;
    this.energy = 0;
    // Cuts the rumble of desks and fans below 90 Hz, which can drown a quiet voice.
    const w = (2 * Math.PI * 90) / sampleRate;
    const alpha = Math.sin(w) / Math.SQRT2;
    this.a1 = (2 * Math.cos(w)) / (1 + alpha);
    this.a2 = (1 - alpha) / (1 + alpha);
    this.b = (1 + Math.cos(w)) / 2 / (1 + alpha);
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      const x = channel[i];
      const y = this.b * (x - 2 * this.x1 + this.x2) + this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1;
      this.x1 = x;
      this.y2 = this.y1;
      this.y1 = y;
      this.sum += y;
      this.count++;
      this.position++;
      if (this.position >= this.ratio) {
        this.position -= this.ratio;
        const s = Math.max(-1, Math.min(1, this.sum / this.count));
        this.energy += s * s;
        this.out[this.at++] = s < 0 ? s * 32768 : s * 32767;
        this.sum = 0;
        this.count = 0;
        if (this.at === this.out.length) {
          const chunk = this.out;
          this.port.postMessage({ pcm: chunk.buffer, level: Math.sqrt(this.energy / chunk.length) }, [chunk.buffer]);
          this.out = new Int16Array(1600);
          this.at = 0;
          this.energy = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("mic", Mic);
