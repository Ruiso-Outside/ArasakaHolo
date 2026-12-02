// Teste do supressor de ruído (web/js/denoise.js): mistura uma fala com ruído de ventilador (ronco grave, zumbido de
// 120 Hz e chiado) e mede quanto o RNNoise + porteira tira do ruído e quanto preserva da voz.
// Uso: node tests/denoise_test.js [fala.wav (48 kHz, 16 bits, mono)]
// Sem o arquivo, no Windows a fala é gerada pela voz do sistema (System.Speech); em outro sistema, o teste é pulado.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

globalThis.self = globalThis;
require(path.join(__dirname, "..", "web", "vendor", "rnnoise-wasm.js"));
require(path.join(__dirname, "..", "web", "js", "denoise.js"));
const { Denoiser, wasm } = globalThis.HoloDenoise;
const RATE = 48000;
let failed = 0;
const ok = (c, what, extra = "") => { console.log((c ? "  ok  " : "  FALHOU ") + what + (extra ? ` (${extra})` : "")); if (!c) failed++; };

function speech() {
  let f = process.argv[2];
  if (!f) {
    if (process.platform !== "win32") return null;
    f = path.join(os.tmpdir(), "holo-fala-" + process.pid + ".wav");
    const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); $s.SetOutputToWaveFile('${f}', $f); $s.Speak('Testing the noise suppressor. One, two, three. This is a voice call with a fan running in the background.'); $s.Dispose()`;
    try { execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], { stdio: "ignore" }); } catch { return null; }
  }
  const b = fs.readFileSync(f);
  const data = b.indexOf("data") + 8;
  const n = (b.length - data) >> 1, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(data + i * 2) / 32768;
  return out;
}
const rms = (a, s = 0, e = a.length) => { let t = 0; for (let i = s; i < e; i++) t += a[i] * a[i]; return Math.sqrt(t / Math.max(1, e - s)); };
const db = (x) => 20 * Math.log10(x + 1e-12);

(async () => {
  const voice = speech();
  if (!voice) { console.log("  (sem fala de teste neste sistema: pulado)"); return; }
  const pad = RATE * 2;                                   // 2 s só de ruído antes e depois da fala
  const n = voice.length + pad * 2;
  const clean = new Float32Array(n); clean.set(voice.map((v) => v * 0.6), pad);
  // ventilador: ruído marrom (grave), zumbido de 120 Hz e chiado branco
  let seed = 7, brown = 0;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296 * 2 - 1; };
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) { brown = (brown + rnd() * 0.02) * 0.995; noise[i] = brown * 0.9 + Math.sin(2 * Math.PI * 120 * i / RATE) * 0.015 + rnd() * 0.02; }
  const vr = rms(clean, pad, pad + voice.length), nr0 = rms(noise);
  const k = (vr / Math.pow(10, 12 / 20)) / nr0;            // ruído 12 dB abaixo da voz (bem audível)
  const mixed = new Float32Array(n); for (let i = 0; i < n; i++) mixed[i] = clean[i] + noise[i] * k;

  const run = async (opts) => {
    const d = await Denoiser.create(wasm(), opts);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 128) d.run(mixed.subarray(i, Math.min(n, i + 128)), out.subarray(i, Math.min(n, i + 128)));
    return out;
  };
  const quiet = [Math.floor(RATE * 0.5), pad - RATE * 0.2];   // trecho só de ruído (depois do aquecimento)
  const talk = [pad + RATE * 0.1, pad + voice.length];
  // contraste = volume da fala / volume do ruído nas pausas (quanto maior, mais limpo soa)
  const measure = (out) => ({
    quietDrop: db(rms(mixed, ...quiet)) - db(rms(out, ...quiet)),
    voiceKeep: db(rms(out, ...talk)) - db(rms(mixed, ...talk)),
    contrast: db(rms(out, ...talk)) - db(rms(out, ...quiet)),
  });
  const before = db(rms(mixed, ...talk)) - db(rms(mixed, ...quiet));
  const gate = measure(await run({ gate: true })), nogate = measure(await run({ gate: false }));
  console.log(`    ruído nas pausas: cai ${nogate.quietDrop.toFixed(1)} dB só com filtro + RNNoise; com a porteira, ${gate.quietDrop > 120 ? "silêncio total" : gate.quietDrop.toFixed(1) + " dB"}`);
  console.log(`    contraste fala/ruído: ${before.toFixed(1)} dB antes -> ${nogate.contrast.toFixed(1)} dB (filtro + RNNoise) -> ${gate.contrast > 120 ? "sem ruído nas pausas" : gate.contrast.toFixed(1) + " dB"} (com porteira); voz ${gate.voiceKeep.toFixed(1)} dB`);
  ok(nogate.quietDrop > 6, "filtro + RNNoise já tiram boa parte do ventilador e do chiado (mais de 6 dB)", nogate.quietDrop.toFixed(1) + " dB");
  ok(nogate.contrast > before + 6, "filtro + RNNoise: a fala se destaca mais do ruído", `${before.toFixed(1)} -> ${nogate.contrast.toFixed(1)} dB`);
  ok(gate.quietDrop > 40, "com a porteira, entre as falas fica silêncio (mais de 40 dB a menos)", gate.quietDrop > 120 ? "silêncio total" : gate.quietDrop.toFixed(1) + " dB");
  ok(gate.voiceKeep > -6, "a voz continua com o volume de antes (perde menos de 6 dB)", gate.voiceKeep.toFixed(1) + " dB");
  if (process.env.HOLO_DENOISE_WAV) {                     // para ouvir: grava antes/depois
    const wav = (a, f) => { const b = Buffer.alloc(44 + a.length * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + a.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(a.length * 2, 40); for (let i = 0; i < a.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a[i] * 32767))), 44 + i * 2); fs.writeFileSync(f, b); };
    wav(mixed, path.join(process.env.HOLO_DENOISE_WAV, "antes.wav")); wav(await run({ gate: true }), path.join(process.env.HOLO_DENOISE_WAV, "depois.wav"));
  }
  console.log(failed ? `FALHOU: ${failed} item(ns)` : "OK: supressor de ruído");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
