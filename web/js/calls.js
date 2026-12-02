/* ARASAKA HOLO // calls de voz e compartilhamento de tela (WebRTC do navegador, par a par).
 *
 * O áudio e a tela vão direto entre os participantes, cifrados por DTLS-SRTP. A oferta e a resposta (com a impressão
 * digital DTLS) viajam dentro de mensagens diretas cifradas e assinadas do HOLO: o servidor não consegue entrar no meio.
 * Em sala, cada par de participantes tem a própria conexão (malha, até 6 pessoas). Nada é gravado.
 *
 * Sinais (campo "d" das mensagens, sempre "live": o servidor não guarda):
 *   direta:  invite -> accept | decline ; offer -> answer ; screen ; bye
 *   sala:    here (mensagem na sala: "entrei na call") -> quem já está manda offer por direta ; leave
 */
(function (root) {
  "use strict";
  const MAX_PEERS = 5;          // + você = 6
  const ICE_WAIT = 3000;        // espera juntar os caminhos de rede antes de mandar a oferta (sem "trickle")
  const QUALITY = { leve: { w: 1280, h: 720, fps: 15, br: 1200000 }, normal: { w: 1920, h: 1080, fps: 30, br: 3000000 }, nitido: { w: 2560, h: 1440, fps: 30, br: 6000000 } };
  // mesmo armazenamento da tela (app.js define window.HoloStore: no módulo da Central é um arquivo, não o localStorage)
  const store = { get: (k, d) => root.HoloStore.get(k, d), set: (k, v) => root.HoloStore.set(k, v) };
  // opções do microfone: nr = "ia" (RNNoise, padrão), "nav" (o do navegador) ou "off"; gate = silêncio entre as falas
  const audioOpts = () => { const o = { ec: true, agc: true, gate: true, ...store.get("holo.audioOpts", {}) }; if (!o.nr) o.nr = o.ns === false ? "off" : "ia"; return o; };
  const rnd = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

  class Calls {
    // o: { me(), ice(), sendDm(nick, data), sendRoom(rid, data), canRing(nick), onChange(), onIncoming(nick, cid), onEnded(text), pickScreen() }
    constructor(o) {
      Object.assign(this, o);
      this.call = null;           // { cid, kind: "dm"|"room", target (nick ou rid), peers: Map, mic, muted, screen, quality, ringing }
      this.incoming = null;       // { nick, cid, at }
      this.roomCalls = new Map(); // rid -> Set(nicks na call da sala)
      this.vols = store.get("holo.vol", {});
      this.master = store.get("holo.master", 1);
      this.audio = null;
    }
    supported() { return !!(root.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }
    active() { return this.call; }

    // ------------------------------------------------------------ começar e sair
    async startDm(nick) {
      if (this.call) throw new Error("você já está numa call");
      const cid = rnd();
      await this.open({ cid, kind: "dm", target: nick, ringing: nick });
      this.sendDm(nick, { call: "invite", cid });
      this.ringTimer = setTimeout(() => { if (this.call && this.call.cid === cid && this.call.ringing) this.hangup(`${nick} não atendeu`); }, 40000);
    }
    async accept() {
      const inc = this.incoming; if (!inc) return;
      this.incoming = null;
      if (this.call) this.hangup();
      await this.open({ cid: inc.cid, kind: "dm", target: inc.nick });
      this.sendDm(inc.nick, { call: "accept", cid: inc.cid });
    }
    decline(reason = "recusou") { const inc = this.incoming; if (!inc) return; this.incoming = null; this.sendDm(inc.nick, { call: "decline", cid: inc.cid, reason }); this.onChange(); }
    // canal de voz de uma sala: quem já está no canal recebe o aviso do servidor e manda a oferta (app.js chama offerTo)
    async joinRoom(rid, chan = "voz") {
      if (this.call) throw new Error("você já está numa call");
      const cid = "room:" + rid + ":" + chan;
      await this.open({ cid, kind: "room", target: rid, chan });
      if (this.onVoiceJoin) this.onVoiceJoin(rid, chan);
    }
    async open(c) {
      const ao = audioOpts();
      const raw = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: ao.ec, noiseSuppression: ao.nr === "nav", autoGainControl: ao.agc, channelCount: 1 }, video: false });
      // supressor forte (RNNoise + porteira): o que vai para a call é o som já limpo
      let mic = raw, chain = null;
      if (ao.nr === "ia" && root.HoloDenoise) {
        try { chain = await root.HoloDenoise.chain(raw, { gate: ao.gate }); mic = chain.stream; }
        catch (e) { console.warn("supressor", e); }
      }
      this.audio = this.audio || new (root.AudioContext || root.webkitAudioContext)();
      if (this.audio.state === "suspended") this.audio.resume().catch(() => {});
      const ptt = !!store.get("holo.ptt", false);
      this.call = { ...c, peers: new Map(), mic, raw, chain, muted: false, screen: null, cam: false, ptt, talking: false, quality: store.get("holo.quality", "normal"), since: Date.now() };
      if (ptt) mic.getAudioTracks().forEach((t) => { t.enabled = false; });
      this.meter(mic, (lvl) => { if (this.call) this.call.level = lvl; });
      this.onChange();
    }
    hangup(text) {
      const c = this.call; if (!c) return;
      clearTimeout(this.ringTimer);
      if (c.kind === "room" && this.onVoiceLeave) this.onVoiceLeave(c.target, c.chan);
      for (const p of c.peers.values()) { if (c.kind === "dm") this.sendDm(p.nick, { call: "bye", cid: c.cid }); this.closePeer(p); }
      if (c.kind === "dm" && c.ringing) this.sendDm(c.ringing, { call: "bye", cid: c.cid });
      c.mic.getTracks().forEach((t) => t.stop());
      if (c.raw && c.raw !== c.mic) c.raw.getTracks().forEach((t) => t.stop());
      if (c.chain) c.chain.close();
      if (c.screen) c.screen.getTracks().forEach((t) => t.stop());
      this.call = null;
      if (text) this.onEnded(text);
      this.onChange();
    }
    toggleMute() { const c = this.call; if (!c) return; c.muted = !c.muted; c.mic.getAudioTracks().forEach((t) => { t.enabled = !c.muted && (!c.ptt || c.talking); }); this.onChange(); }
    // apertar para falar: o microfone só abre enquanto a tecla está apertada
    setPtt(on) { const c = this.call; if (!c) return; c.ptt = !!on; c.talking = false; c.mic.getAudioTracks().forEach((t) => { t.enabled = !c.muted && !c.ptt; }); this.onChange(); }
    talk(on) { const c = this.call; if (!c || !c.ptt || c.talking === !!on) return; c.talking = !!on; c.mic.getAudioTracks().forEach((t) => { t.enabled = !c.muted && c.talking; }); this.onChange(); }

    // ------------------------------------------------------------ câmera (usa o mesmo espaço de vídeo da tela: uma coisa por vez)
    async shareCamera() {
      const c = this.call; if (!c) return;
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } }, audio: false });
      const track = s.getVideoTracks()[0];
      if ("contentHint" in track) track.contentHint = "motion";
      track.onended = () => this.stopScreen();
      if (c.screen) c.screen.getTracks().forEach((t) => t.stop());
      c.screen = s; c.cam = true;
      for (const p of c.peers.values()) this.sendVideo(p, track, 1500000);
      this.signalAll({ call: "screen", cid: c.cid, on: true, cam: true });
      this.onChange();
    }

    // ------------------------------------------------------------ tela
    async shareScreen(quality) {
      const c = this.call; if (!c) return;
      const q = QUALITY[quality] || QUALITY[c.quality] || QUALITY.normal;
      if (quality) { c.quality = quality; store.set("holo.quality", quality); }
      if (this.pickScreen && !(await this.pickScreen())) return;
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: q.fps, max: q.fps } }, audio: false });
      const track = s.getVideoTracks()[0];
      if ("contentHint" in track) track.contentHint = "detail";
      track.onended = () => this.stopScreen();
      if (c.screen) c.screen.getTracks().forEach((t) => t.stop());
      c.screen = s; c.cam = false;
      for (const p of c.peers.values()) this.sendVideo(p, track, q.br);
      this.signalAll({ call: "screen", cid: c.cid, on: true });
      this.onChange();
    }
    stopScreen() {
      const c = this.call; if (!c || !c.screen) return;
      c.screen.getTracks().forEach((t) => t.stop());
      c.screen = null; c.cam = false;
      for (const p of c.peers.values()) this.sendVideo(p, null);
      this.signalAll({ call: "screen", cid: c.cid, on: false });
      this.onChange();
    }
    sendVideo(p, track, br) {
      const tr = p.pc.getTransceivers().find((t) => t.receiver.track && t.receiver.track.kind === "video");
      if (!tr) return;
      tr.sender.replaceTrack(track).catch(() => {});
      if (track && br) { const prm = tr.sender.getParameters(); prm.encodings = prm.encodings && prm.encodings.length ? prm.encodings : [{}]; prm.encodings[0].maxBitrate = br; tr.sender.setParameters(prm).catch(() => {}); }
    }
    signalAll(d) { const c = this.call; for (const p of c.peers.values()) this.sendDm(p.nick, { ...d, room: c.kind === "room" ? c.target : undefined }); }

    // ------------------------------------------------------------ volume
    setVolume(nick, v) { this.vols[nick] = v; store.set("holo.vol", this.vols); const p = this.call && this.call.peers.get(nick); if (p && p.gain) p.gain.gain.value = this.gainOf(nick); this.onChange(); }
    setMaster(v) { this.master = v; store.set("holo.master", v); if (this.call) for (const p of this.call.peers.values()) if (p.gain) p.gain.gain.value = this.gainOf(p.nick); this.onChange(); }
    gainOf(nick) { const v = this.vols[nick]; return (v == null ? 1 : v) * this.master; }
    meter(stream, cb) {
      try {
        const src = this.audio.createMediaStreamSource(stream), an = this.audio.createAnalyser();
        an.fftSize = 512; src.connect(an);
        const buf = new Uint8Array(an.fftSize);
        let lvl = 0;   // cai aos poucos: o indicador de "falando" não pisca entre uma sílaba e outra
        const tick = () => { if (!stream.active) return; an.getByteTimeDomainData(buf); let s = 0; for (const x of buf) s += (x - 128) ** 2; lvl = Math.max(lvl * 0.8, Math.sqrt(s / buf.length) / 128); cb(lvl); setTimeout(tick, 60); };
        tick();
      } catch {}
    }

    // ------------------------------------------------------------ conexões
    newPeer(nick, offerer) {
      const c = this.call;
      const pc = new RTCPeerConnection({ iceServers: this.ice(), bundlePolicy: "max-bundle", iceTransportPolicy: store.get("holo.relayOnly", false) ? "relay" : "all" });
      const p = { nick, pc, offerer, state: "conectando", screen: null, sharing: false, level: 0 };
      c.peers.set(nick, p);
      if (offerer) {
        pc.addTransceiver(c.mic.getAudioTracks()[0], { direction: "sendrecv", streams: [c.mic] });
        pc.addTransceiver("video", { direction: "sendrecv" });
      }
      pc.ontrack = (e) => {
        const tr = e.track;
        if (tr.kind === "audio") {
          const stream = e.streams[0] || new MediaStream([tr]);
          const el = new Audio(); el.srcObject = stream; el.muted = true; el.play().catch(() => {}); // o Chrome só entrega o áudio ao WebAudio com um elemento tocando
          p.el = el;
          const src = this.audio.createMediaStreamSource(stream);
          p.gain = this.audio.createGain(); p.gain.gain.value = this.gainOf(nick);
          src.connect(p.gain).connect(this.audio.destination);
          this.meter(stream, (lvl) => { p.level = lvl; });
        } else {
          p.screen = new MediaStream([tr]);
          tr.onunmute = () => this.onChange();
        }
        this.onChange();
      };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        p.state = s === "connected" ? "conectado" : s === "failed" ? "falhou" : s === "disconnected" ? "instável" : s === "closed" ? "saiu" : "conectando";
        if (s === "failed") { this.closePeer(p); if (this.call && this.call.kind === "dm") this.hangup(`a conexão com ${nick} falhou (a rede de um dos dois bloqueia calls diretas: precisa de TURN no servidor)`); }
        this.onChange();
      };
      return p;
    }
    closePeer(p) {
      try { p.pc.close(); } catch {}
      if (p.el) { p.el.srcObject = null; }
      if (this.call) this.call.peers.delete(p.nick);
    }
    async localDescription(pc) {
      await new Promise((r) => { if (pc.iceGatheringState === "complete") return r(); const t = setTimeout(r, ICE_WAIT); pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); r(); } }); });
      return pc.localDescription.sdp;
    }
    async offerTo(nick) {
      const c = this.call;
      if (!c || c.peers.has(nick) || c.peers.size >= MAX_PEERS) return;
      const p = this.newPeer(nick, true);
      await p.pc.setLocalDescription(await p.pc.createOffer());
      const sdp = await this.localDescription(p.pc);
      if (c.screen) this.sendVideo(p, c.screen.getVideoTracks()[0], (QUALITY[c.quality] || QUALITY.normal).br);
      this.sendDm(nick, { call: "offer", cid: c.cid, sdp, room: c.kind === "room" ? c.target : undefined, screen: !!c.screen, cam: !!c.cam });
    }
    async answer(nick, sdp, screenOn) {
      const c = this.call;
      const p = this.newPeer(nick, false);
      p.sharing = !!screenOn;
      await p.pc.setRemoteDescription({ type: "offer", sdp });
      for (const t of p.pc.getTransceivers()) {
        t.direction = "sendrecv";
        if (t.receiver.track.kind === "audio") await t.sender.replaceTrack(c.mic.getAudioTracks()[0]);
        else if (c.screen) await t.sender.replaceTrack(c.screen.getVideoTracks()[0]);
      }
      await p.pc.setLocalDescription(await p.pc.createAnswer());
      this.sendDm(nick, { call: "answer", cid: c.cid, sdp: await this.localDescription(p.pc), screen: !!c.screen, cam: !!c.cam });
      this.onChange();
    }

    // ------------------------------------------------------------ sinais recebidos (já conferidos: cifrados e assinados)
    async onSignal(nick, d, viaRoom) {
      const c = this.call;
      try {
        if (viaRoom) {  // mensagem na sala: quem está na call dela
          const set = this.roomCalls.get(viaRoom) || new Set();
          if (d.call === "here") set.add(nick); else if (d.call === "leave") set.delete(nick);
          this.roomCalls.set(viaRoom, set);
          if (c && c.kind === "room" && c.target === viaRoom && nick !== this.me()) {
            if (d.call === "here") await this.offerTo(nick);
            else if (d.call === "leave") { const p = c.peers.get(nick); if (p) this.closePeer(p); }
          }
          this.onChange();
          return;
        }
        switch (d.call) {
          case "invite":
            if (c || this.incoming) return this.sendDm(nick, { call: "decline", cid: d.cid, reason: "ocupado" });
            if (!this.canRing(nick)) return this.sendDm(nick, { call: "decline", cid: d.cid, reason: "não recebe calls de quem não conhece" });
            this.incoming = { nick, cid: d.cid, at: Date.now() };
            this.onIncoming(nick, d.cid);
            setTimeout(() => { if (this.incoming && this.incoming.cid === d.cid) { this.incoming = null; this.onChange(); } }, 40000);
            return this.onChange();
          case "accept":
            if (c && c.cid === d.cid && c.ringing === nick) { c.ringing = null; clearTimeout(this.ringTimer); await this.offerTo(nick); }
            return;
          case "decline":
            if (c && c.cid === d.cid && c.ringing === nick) this.hangup(`${nick} ${d.reason || "recusou"}`);
            return;
          case "offer": {
            if (!c || c.cid !== d.cid) return;                      // só para a call em que eu estou
            const old = c.peers.get(nick);
            if (old) {                                              // os dois ofereceram ao mesmo tempo: o nick "menor" manda
              if (old.offerer && this.me() < nick) return;
              this.closePeer(old);
            }
            if (c.peers.size >= MAX_PEERS) return;
            await this.answer(nick, d.sdp, d.screen);
            { const p = c.peers.get(nick); if (p) p.cam = !!d.cam; }
            return;
          }
          case "answer": {
            const p = c && c.cid === d.cid && c.peers.get(nick);
            if (p && p.offerer && p.pc.signalingState === "have-local-offer") { p.sharing = !!d.screen; p.cam = !!d.cam; await p.pc.setRemoteDescription({ type: "answer", sdp: d.sdp }); }
            return this.onChange();
          }
          case "screen": { const p = c && c.cid === d.cid && c.peers.get(nick); if (p) { p.sharing = !!d.on; p.cam = !!d.cam; this.onChange(); } return; }
          case "bye": {
            if (this.incoming && this.incoming.cid === d.cid) { this.incoming = null; return this.onChange(); }
            const p = c && c.cid === d.cid && c.peers.get(nick);
            if (p) { this.closePeer(p); if (c.kind === "dm") this.hangup(`${nick} desligou`); else this.onChange(); }
            return;
          }
        }
      } catch (e) { console.warn("call", e); }
    }
    // alguém saiu da sala ou ficou offline
    gone(nick, rid) {
      if (rid) { const s = this.roomCalls.get(rid); if (s) s.delete(nick); }
      const c = this.call;
      if (c && c.kind === "room" && (!rid || c.target === rid)) { const p = c.peers.get(nick); if (p) this.closePeer(p); }
      this.onChange();
    }
  }
  root.HoloCalls = { Calls, QUALITY, audioOpts };
})(typeof self !== "undefined" ? self : globalThis);
