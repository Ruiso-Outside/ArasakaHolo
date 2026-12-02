/* ARASAKA HOLO // conexão com o servidor (HTTP + long polling, o mesmo protocolo do relay PHP).
 *
 * transport(data, timeoutMs) -> Promise<resposta JSON>
 *   - no site: fetch para o próprio endereço do site
 *   - na Arasaka Central: o motor do módulo faz a requisição (piphin.invoke("post", ...))
 * Reconecta sozinho, entra de novo nas salas e reenvia o que não foi.
 */
(function (root) {
  "use strict";
  const C = () => root.HoloCrypto;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // "2.5.10" > "2.5.9": compara número a número
  const verLess = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };

  function fetchTransport(url) {
    return async (data, timeout = 15000) => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeout);
      try {
        const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data), signal: ctl.signal, cache: "no-store", credentials: "omit" });
        const text = await r.text();
        try { return JSON.parse(text); } catch { throw new Error(r.ok ? "o endereço não é um servidor HOLO" : `o servidor respondeu ${r.status}`); }
      } catch (e) {
        if (e.name === "AbortError") throw new Error("o servidor demorou demais para responder");
        if (e instanceof TypeError) throw new Error("sem conexão com o servidor");
        throw e;
      } finally { clearTimeout(t); }
    };
  }

  class HoloNet {
    // opts: { transport, host, identity, profile: {a, c}, version: "X.Y.Z", onEvent(ev), onState(state, info), registered: bool, onRegistered() }
    constructor(opts) {
      Object.assign(this, opts);
      this.rooms = new Set();      // ids das salas em que estou (para entrar de novo depois de reconectar)
      this.fresh = new Set();      // salas que ainda não receberam o histórico (abrir a página = pede; reconexão = não repete)
      this.queue = [];
      this.unsent = [];
      this.token = "";
      this.running = false;
      this.wake = null;
      this.ref = 0;
      this.gen = 0;
    }
    start() { if (!this.running) { this.running = true; this.loop(); } }
    async stop() {
      this.running = false;
      const t = this.token; this.token = "";
      if (this.wake) this.wake();
      if (t) { try { await this.transport({ op: "bye", token: t }, 3000); } catch {} }
    }
    send(msg) { if (msg.op === "msg" || msg.op === "dm") msg.ref = msg.ref || ++this.ref; this.queue.push(msg); if (this.wake) this.wake(); return msg.ref; }
    // create: { history } só na criação da sala (vale se a sala ainda não existir: quem entra primeiro é o dono)
    join(rid, history = true, create) { this.rooms.add(rid); if (history) this.fresh.add(rid); this.send({ op: "join", room: rid, history, ...(create ? { create } : {}) }); }
    leave(rid) { this.rooms.delete(rid); this.send({ op: "leave", room: rid }); }

    async login() {
      const hello = await this.transport({ op: "hello" });
      if (!hello || hello.op === "error") throw new Error((hello && hello.msg) || "resposta inválida do servidor");
      if (hello.op !== "hello" || hello.auth !== 2) throw new Error("este servidor é de uma versão antiga do HOLO");
      const bits = +hello.pow;
      if (!(bits >= 0 && bits <= 24)) throw new Error("o servidor pediu uma prova de trabalho fora do normal");
      if (hello.min_client && verLess(this.version, hello.min_client) && !(hello.min_at && hello.now < hello.min_at)) { const e = new Error("Saiu uma versão nova do Holo e esta ficou desatualizada. Atualize para continuar."); e.code = "old_client"; throw e; }
      const id = this.identity;
      const auth = (pow) => ({ op: "auth", v: 2, cv: this.version, did: this.did || "", dev: this.dev || "", challenge: hello.challenge, nick: id.nick, pk: id.pkB64, pow, sig: C().authSignature(id, hello.challenge, this.host), avatar: this.profile.a | 0, color: this.profile.c || "" });
      let r;
      if (this.registered) r = await this.transport(auth(-1));
      if (!r || (r.op === "error" && r.code === "pow")) {
        this.onState("login", { text: "Registrando o seu nick (prova de trabalho, ~1 s)..." });
        const n = await C().solvePow(hello.challenge, id.nick, id.pkB64, bits);
        r = await this.transport(auth(n));
      }
      if (r.op === "error") { const e = new Error(r.msg || "login recusado"); e.code = r.code; throw e; }
      if (r.op !== "welcome") throw new Error("resposta inesperada do servidor");
      if (r.new || !this.registered) { this.registered = true; if (this.onRegistered) this.onRegistered(); }
      this.token = r.token;
      this.nick = r.nick;
      r.motd = hello.motd || "";
      r.server = hello.server || "";
      this.onEvent(r);
    }

    async loop() {
      let delay = 1000;
      while (this.running) {
        try {
          this.onState("connecting");
          await this.login();
          this.onState("online");
          delay = 1000;
          // depois de reconectar: entra de novo nas salas (sem repetir o histórico) e reenvia o que falhou
          this.queue.unshift(...[...this.rooms].filter((rid) => !this.queue.some((m) => m.op === "join" && m.room === rid)).map((rid) => ({ op: "join", room: rid, history: this.fresh.has(rid) })), ...this.unsent);
          this.unsent = [];
          const gen = ++this.gen, p1 = this.poller(gen), p2 = this.writer(gen);
          p1.catch(() => {}); p2.catch(() => {});
          try { await Promise.race([p1, p2]); } finally { this.gen++; if (this.wake) this.wake(); }
        } catch (e) {
          if (!this.running) break;
          if (["nick_taken", "bad_auth", "bad_nick", "disabled", "key_changed", "old_client", "revoked"].includes(e.code)) { this.running = false; this.onState("refused", { text: e.message, code: e.code }); break; }
          this.onState("offline", { text: e.message, retry: delay });
          await sleep(delay);
          delay = Math.min(delay * 2, 30000);
        }
      }
    }
    dispatch(r) {
      if (r && r.op === "error" && r.code === "session") { const e = new Error("sessão expirada"); e.session = true; throw e; }
      if (r && r.op === "error" && (r.code === "disabled" || r.code === "revoked")) { const e = new Error(r.msg); e.code = r.code; throw e; }
      for (const ev of (r && r.events) || []) if (ev && typeof ev === "object") { if (ev.op === "joined") this.fresh.delete(ev.room); if (ev.op === "kicked") this.rooms.delete(ev.room); if (ev.op === "error" && ev.code === "banned") this.rooms.delete(ev.room); if (ev.op === "error" && (ev.code === "disabled" || ev.code === "revoked")) { const e = new Error(ev.msg); e.code = ev.code; throw e; } this.onEvent(ev); }
    }
    async poller(gen) {
      let fails = 0;
      while (this.running && this.gen === gen) {
        try {
          const r = await this.transport({ op: "poll", token: this.token }, 40000);
          fails = 0;
          if (this.gen !== gen) break;
          this.dispatch(r);
          // servidor cheio: ele entrega o que tem e pede para voltar daqui a alguns segundos (não segura um processo)
          if (r && r.retry > 0) await sleep(Math.min(10, r.retry) * 1000);
        } catch (e) {
          if (e.session || e.code === "disabled" || e.code === "revoked" || ++fails >= 3) throw e;
          await sleep(1000 * fails);
        }
      }
      throw new Error("desconectado");
    }
    async writer(gen) {
      while (this.running && this.gen === gen) {
        if (!this.queue.length) { await new Promise((r) => { this.wake = r; setTimeout(r, 25000); }); this.wake = null; continue; }
        const batch = [];
        let size = 0;
        while (this.queue.length && batch.length < 20 && size < 60000) { const m = this.queue.shift(); batch.push(m); size += JSON.stringify(m).length; }
        try {
          const r = await this.transport({ op: "send", token: this.token, msgs: batch });
          this.dispatch(r);
        } catch (e) {
          this.unsent = [...this.unsent, ...batch.filter((m) => m.op === "msg" || m.op === "dm")].slice(-30);
          throw e;
        }
      }
      throw new Error("desconectado");
    }
  }

  root.HoloNet = { HoloNet, fetchTransport, verLess };
})(typeof self !== "undefined" ? self : globalThis);
