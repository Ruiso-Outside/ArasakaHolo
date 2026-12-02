/* ARASAKA HOLO // supressor de ruído do microfone (calls).
 *
 * Cadeia (tudo dentro do Denoiser): microfone -> filtro de graves (85 Hz: ronco de ventilador) -> RNNoise (rede neural que separa a voz do
 * ruído: ventilador, chiado, teclado) -> "porteira" (entre uma fala e outra, o detector de voz do RNNoise fecha o som)
 * -> o que vai para a call. Tudo no aparelho de quem fala; nada sai antes de passar por aqui.
 *
 * Este mesmo arquivo roda em dois lugares:
 *   - no processador de áudio do navegador (AudioWorklet), em outra thread: registra "holo-denoise";
 *   - na página: expõe HoloDenoise.chain(stream) (e, se o AudioWorklet não abrir, faz o mesmo na própria página).
 */
(function (root) {
  "use strict";
  const FRAME = 480;                 // o RNNoise trabalha em quadros de 10 ms a 48 kHz
  const SCALE = 32768;               // ele espera amostras na escala de 16 bits

  class Denoiser {
    // instance: WebAssembly.Instance do rnnoise.wasm (exports: c memória, d construtores, f criar, g malloc, j processar)
    constructor(instance, opts = {}) {
      const x = instance.exports;
      this.x = x;
      if (x.d) x.d();
      this.state = x.f(0);
      this.inPtr = x.g(FRAME * 4); this.outPtr = x.g(FRAME * 4);
      this.fin = new Float32Array(FRAME); this.nin = 0;
      this.fout = new Float32Array(FRAME * 8); this.rd = 0; this.wr = 0; this.cnt = 0;
      this.gain = 1; this.hold = 0; this.vad = 0;
      this.floor2 = 0; this.frames = 0;       // piso de ruído (energia média dos quadros mais baixos), medido o tempo todo
      // filtro de graves (Butterworth de 2ª ordem em 85 Hz): o ronco do ventilador fica quase todo abaixo de 100 Hz
      const w = 2 * Math.PI * 85 / 48000, q = Math.SQRT1_2, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al;
      this.hb = [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0]; this.hz = [0, 0, 0, 0];
      this.set(opts);
    }
    static imports(getMem) {
      return { a: {
        a: (size) => { try { const m = getMem(); const need = size - m.buffer.byteLength; if (need > 0) m.grow(Math.ceil(need / 65536)); return 1; } catch { return 0; } },   // resize_heap
        b: (dest, src, num) => { const u8 = new Uint8Array(getMem().buffer); u8.copyWithin(dest, src, src + num); },                                               // memcpy_big
      } };
    }
    // na thread do áudio (pode compilar sem esperar)
    static sync(bytes, opts) {
      let mem = null;
      const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), Denoiser.imports(() => mem));
      mem = inst.exports.c;
      return new Denoiser(inst, opts);
    }
    // na página (o navegador não deixa compilar módulos grandes sem esperar)
    static async create(bytes, opts) {
      let mem = null;
      const { instance } = await WebAssembly.instantiate(bytes, Denoiser.imports(() => mem));
      mem = instance.exports.c;
      return new Denoiser(instance, opts);
    }
    set(o) {
      if (o.gate !== undefined) this.gateOn = !!o.gate;
      if (o.thr !== undefined) this.thr = +o.thr;
      if (this.thr === undefined) this.thr = 0.5;           // probabilidade de voz para abrir a porteira
      if (o.floor !== undefined) this.floor = +o.floor;
      if (this.floor === undefined) this.floor = 0;           // quanto deixa passar com a porteira fechada (0 = nada)
      if (o.margin !== undefined) this.margin = +o.margin;
      if (this.margin === undefined) this.margin = 6;         // a fala precisa passar ~8 dB do piso de ruído
    }
    frame() {
      const heap = new Float32Array(this.x.c.buffer);
      const i0 = this.inPtr >> 2, o0 = this.outPtr >> 2;
      const [b0, b1, b2, a1, a2] = this.hb, z = this.hz;
      for (let i = 0; i < FRAME; i++) {
        const x = this.fin[i], y = b0 * x + b1 * z[0] + b2 * z[1] - a1 * z[2] - a2 * z[3];
        z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y;
        heap[i0 + i] = y * SCALE;
      }
      const vad = this.x.j(this.state, this.outPtr, this.inPtr);
      this.vad = vad;
      // energia do quadro já limpo e o piso de ruído (sobe devagar, desce na hora)
      const res = new Float32Array(this.x.c.buffer, this.outPtr, FRAME);
      let e = 0; for (let i = 0; i < FRAME; i++) e += res[i] * res[i];
      e = e / FRAME + 1e-3;
      this.frames++;
      this.floor2 = this.frames < 30 ? Math.max(this.floor2, 0) + (e - this.floor2) / this.frames : e < this.floor2 ? e : this.floor2 * 1.004;
      // porteira com "segura": abre na hora quando tem voz (o RNNoise acha que é voz E o som passa bem do piso de ruído),
      // fecha devagar 250 ms depois do fim da fala. Chiado constante engana o detector de voz, mas não passa do piso.
      const loud = e > this.floor2 * this.margin;
      if (vad >= this.thr && loud) this.hold = 25; else if (this.hold > 0) this.hold--;
      const target = !this.gateOn || this.hold > 0 ? 1 : this.floor;
      const out = new Float32Array(this.x.c.buffer, this.outPtr, FRAME);
      for (let i = 0; i < FRAME; i++) {
        this.gain += (target - this.gain) * (target > this.gain ? 0.02 : 0.0015);   // sobe rápido (~1 ms), desce suave (~15 ms)
        let v = (out[i] / SCALE) * this.gain;
        v = v > 1 ? 1 : v < -1 ? -1 : v;
        this.fout[this.wr] = v; this.wr = (this.wr + 1) % this.fout.length; this.cnt++;
      }
      void heap;
    }
    // entrada e saída de qualquer tamanho (128 no AudioWorklet, 512 no reserva); atraso fixo de um quadro
    run(input, output) {
      for (let i = 0; i < input.length; i++) {
        this.fin[this.nin++] = input[i];
        if (this.nin === FRAME) { this.frame(); this.nin = 0; }
      }
      for (let i = 0; i < output.length; i++) {
        if (this.cnt > 0) { output[i] = this.fout[this.rd]; this.rd = (this.rd + 1) % this.fout.length; this.cnt--; }
        else output[i] = 0;
      }
    }
  }

  // ---------------------------------------------------------------- dentro do AudioWorklet
  if (typeof registerProcessor === "function" && typeof AudioWorkletProcessor === "function") {
    registerProcessor("holo-denoise", class extends AudioWorkletProcessor {
      constructor(o) {
        super();
        this.d = Denoiser.sync(o.processorOptions.wasm, o.processorOptions);
        this.t = 0;
        this.port.onmessage = (e) => this.d.set(e.data || {});
      }
      process(inputs, outputs) {
        const inp = inputs[0] && inputs[0][0], out = outputs[0] && outputs[0][0];
        if (!out) return true;
        if (inp) this.d.run(inp, out); else out.fill(0);
        if (++this.t % 25 === 0) this.port.postMessage({ vad: this.d.vad, open: this.d.gain > 0.5 });     // ~15 vezes por segundo
        return true;
      }
    });
    return;
  }

  // ---------------------------------------------------------------- na página
  const SELF = (root.document && root.document.currentScript && root.document.currentScript.src) || "js/denoise.js";
  let bytes = null;
  const wasm = () => {
    if (!bytes) { const b = atob(root.HOLO_RNNOISE_WASM || ""); bytes = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) bytes[i] = b.charCodeAt(i); }
    return bytes;
  };
  // devolve { stream (o som limpo), kind, set(opções), close(), vad() }
  async function chain(stream, opts = {}) {
    if (!root.HOLO_RNNOISE_WASM) throw new Error("supressor não carregado");
    const AC = root.AudioContext || root.webkitAudioContext;
    const ctx = new AC({ sampleRate: 48000, latencyHint: "interactive" });
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    const dst = ctx.createMediaStreamDestination();
    const state = { vad: 0, open: true };
    let node, kind, setFn;
    try {
      await ctx.audioWorklet.addModule(SELF);
      node = new AudioWorkletNode(ctx, "holo-denoise", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: "explicit",
        processorOptions: { wasm: wasm(), gate: opts.gate !== false, thr: opts.thr } });
      node.port.onmessage = (e) => Object.assign(state, e.data);
      setFn = (o) => node.port.postMessage(o);
      kind = "worklet";
    } catch (e) {
      // reserva: o mesmo RNNoise, na página (se o AudioWorklet não abrir, por ex. dentro da Central)
      const d = await Denoiser.create(wasm(), { gate: opts.gate !== false, thr: opts.thr });
      node = ctx.createScriptProcessor(512, 1, 1);
      node.onaudioprocess = (ev) => { d.run(ev.inputBuffer.getChannelData(0), ev.outputBuffer.getChannelData(0)); state.vad = d.vad; state.open = d.gain > 0.5; };
      setFn = (o) => d.set(o);
      kind = "pagina";
    }
    src.connect(node).connect(dst);
    return { stream: dst.stream, kind, set: setFn, state, close: () => { try { src.disconnect(); node.disconnect(); } catch {} ctx.close().catch(() => {}); } };
  }
  root.HoloDenoise = { chain, Denoiser, wasm };
})(typeof self !== "undefined" ? self : globalThis);
