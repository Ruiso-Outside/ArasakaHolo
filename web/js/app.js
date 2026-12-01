/* ARASAKA HOLO // interface do chat. A mesma tela roda no site (fetch para o próprio servidor) e no módulo da
 * Arasaka Central (window.piphin: o motor do módulo faz as requisições). */
(async function () {
  "use strict";
  const VERSION = "2.1.1";
  const C = window.HoloCrypto, AV = window.HoloAvatars;
  const MODULE = !!window.piphin;
  const DEFAULT_SERVER = "https://piphin.online/";
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Onde ficam a chave, as salas e as conversas deste aparelho:
  //   site: localStorage (o navegador separa cada site)
  //   Central: arquivo na pasta de dados do módulo, pelo motor. As telas dos módulos abrem como arquivo e dividiriam
  //            o mesmo localStorage: outro módulo conseguiria ler a chave.
  const cache = MODULE ? await window.piphin.invoke("storeAll").then((r) => (r.ok && r.data) || {}).catch(() => ({})) : null;
  const store = MODULE ? {
    get: (k, d) => (cache[k] == null ? d : JSON.parse(JSON.stringify(cache[k]))),
    set: (k, v) => { cache[k] = v; window.piphin.invoke("storeSet", k, v); },
    del: (k) => { delete cache[k]; window.piphin.invoke("storeSet", k, null); },
  } : { get: (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }, del: (k) => localStorage.removeItem(k) };
  window.HoloStore = store;
  const low = (s) => String(s).toLowerCase();
  const fmtTime = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const fmtDay = (t) => new Date(t).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });

  // ------------------------------------------------------------------ servidor e transporte
  const SERVER = MODULE ? (store.get("holo.server", "") || DEFAULT_SERVER) : location.href.split(/[?#]/)[0];
  const HOST = C.hostId(new URL(SERVER).host);
  const transport = MODULE
    ? async (data, timeout = 15000) => { const r = await window.piphin.invoke("post", SERVER, data, timeout); if (!r.ok) throw new Error(r.error); return r.data; }
    : window.HoloNet.fetchTransport(SERVER);

  // ------------------------------------------------------------------ estado
  const S = {
    id: null, profile: store.get("holo.profile", { a: Math.floor(Math.random() * AV.count), c: AV.COLORS[Math.floor(Math.random() * AV.COLORS.length)] }),
    net: null, state: "offline", online: 0, ice: [], chans: new Map(), cur: "lobby", rooms: [], roomsAt: 0,
    keys: store.get("holo.pins", {}),       // nick (minúsculo) -> chave pública conferida
    pendingWhois: new Map(), replay: new C.Replay(),
    settings: { sound: true, notify: false, calls: "contacts", ...store.get("holo.settings", {}) },
    unreadTotal: 0, membersOpen: store.get("holo.members", null),
  };
  const saveSettings = () => store.set("holo.settings", S.settings);
  const savePins = () => store.set("holo.pins", S.keys);

  // ------------------------------------------------------------------ utilidades da tela
  function toast(text, kind = "") {
    const t = document.createElement("div"); t.className = "toast " + kind; t.textContent = text;
    $("#toasts").appendChild(t); setTimeout(() => t.remove(), 5000);
  }
  function modal(html, bind, opts = {}) {
    const box = $("#modalBox"); box.className = "modal-box " + (opts.wide ? "wide" : "");
    box.innerHTML = html; $("#modal").hidden = false;
    const close = () => { $("#modal").hidden = true; box.innerHTML = ""; if (opts.onClose) opts.onClose(); };
    box.querySelectorAll("[data-close]").forEach((b) => b.onclick = close);
    $("#modal").onclick = (e) => { if (e.target.id === "modal" && !opts.sticky) close(); };
    if (bind) bind(box, close);
    const f = box.querySelector("input:not([type=checkbox]):not([type=range]), textarea"); if (f) f.focus();
    return close;
  }
  const avatar = (a, c, nick) => `<span class="av" style="--c:${esc(AV.colorOf(nick || "", c))}">${AV.svg(a, AV.colorOf(nick || "", c))}</span>`;
  function linkify(t) {
    return esc(t).replace(/\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer nofollow">${u}</a>`).replace(/\n/g, "<br>");
  }
  function download(name, text) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function readFile() {
    return new Promise((resolve) => { const i = document.createElement("input"); i.type = "file"; i.accept = ".key,.json,.txt,application/json"; i.onchange = () => { const f = i.files[0]; if (!f) return resolve(null); f.text().then(resolve); }; i.click(); });
  }
  let beepCtx = null;
  function beep(kind = "msg") {
    if (!S.settings.sound) return;
    try {
      beepCtx = beepCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = beepCtx.createOscillator(), g = beepCtx.createGain(), t = beepCtx.currentTime;
      o.type = "square"; o.frequency.value = kind === "ring" ? 660 : 880; g.gain.value = 0.0001;
      g.gain.exponentialRampToValueAtTime(0.06, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === "ring" ? 0.5 : 0.12));
      o.connect(g).connect(beepCtx.destination); o.start(t); o.stop(t + 0.6);
    } catch {}
  }
  function notify(title, body) {
    if (!document.hidden) return;
    beep();
    if (S.settings.notify && window.Notification && Notification.permission === "granted") { try { new Notification(title, { body, icon: "assets/arasaka-holo.svg", silent: true }); } catch {} }
  }
  function setTitle() {
    let n = 0; for (const ch of S.chans.values()) n += ch.unread;
    S.unreadTotal = n;
    document.title = (n ? `(${n}) ` : "") + "ARASAKA HOLO";
  }

  // ------------------------------------------------------------------ canais (salas e privadas)
  // sala: { cid, kind: "room", name, pw, key, rid, pub, topic, members: Map(nick -> perfil), msgs, unread }
  // privada: { cid, kind: "dm", name (nick), pk, msgs, unread }
  function saveRooms() { store.set("holo.rooms", [...S.chans.values()].filter((c) => c.kind === "room").map((c) => ({ name: c.name, pw: c.pw, pub: !!c.pub, topic: c.topic || "" }))); }
  function saveDms() {
    const list = [...S.chans.values()].filter((c) => c.kind === "dm");
    store.set("holo.dms", list.map((c) => ({ nick: c.name, pk: c.pk })));
    const log = {}; for (const c of list) log[low(c.name)] = c.msgs.filter((m) => !m.sys && !m.exp).slice(-200);
    store.set("holo.dmlog", log);
  }
  function roomChannel(name, pw, pub) {
    const key = C.roomKey(name, pw), rid = C.roomId(key), cid = "r:" + rid;
    if (S.chans.has(cid)) return S.chans.get(cid);
    const ch = { cid, kind: "room", name: name.trim(), pw: pw || "", key, rid, pub: !!pub, topic: "", members: new Map(), msgs: [], unread: 0, loaded: false };
    S.chans.set(cid, ch);
    return ch;
  }
  function dmChannel(nick, pk) {
    const cid = "d:" + low(nick);
    let ch = S.chans.get(cid);
    if (!ch) { ch = { cid, kind: "dm", name: nick, pk: pk || "", msgs: [], unread: 0 }; S.chans.set(cid, ch); }
    if (pk) ch.pk = pk;
    return ch;
  }
  const byRid = (rid) => S.chans.get("r:" + rid);
  function addMsg(ch, m) {
    if (m.id && ch.msgs.some((x) => x.id === m.id && x.n === m.n)) return;
    ch.msgs.push(m);
    if (ch.msgs.length > 500) ch.msgs.splice(0, ch.msgs.length - 500);
    if (m.ttl) m.exp = (m.ts * 1000 || Date.now()) + m.ttl * 1000;
    if (ch.cid !== S.cur || document.hidden) { if (!m.sys && !m.mine && !m.hist) { ch.unread++; notify(ch.kind === "dm" ? `${m.n} (privada)` : `${m.n} em ${ch.name}`, m.t.slice(0, 120)); } }
    if (ch.kind === "dm" && !m.sys) saveDms();
    setTitle();
    if (ch.cid === S.cur) appendMsg(ch, m); else renderLists();
  }
  const sys = (ch, text) => addMsg(ch, { sys: true, t: text, at: Date.now() });

  // ------------------------------------------------------------------ chaves: o nick de cada mensagem confere com a chave registrada
  function trust(nick, pk) {
    const k = S.keys[low(nick)];
    if (k) { if (k === pk) return "ok"; keyChanged(nick, pk); return "pending"; }
    if (!S.pendingWhois.has(low(nick))) { S.pendingWhois.set(low(nick), []); S.net && S.net.send({ op: "whois", nick }); }
    return "pending";
  }
  function onWhois(ev) {
    const n = low(ev.nick);
    const waiters = S.pendingWhois.get(n) || [];
    S.pendingWhois.delete(n);
    if (ev.pk && !S.keys[n]) { S.keys[n] = ev.pk; savePins(); }
    for (const w of waiters) w(ev);
    // revalida as mensagens que estavam esperando
    let changed = false;
    for (const ch of S.chans.values()) for (const m of ch.msgs) if (m.trust === "pending" && low(m.n) === n) { m.trust = S.keys[n] === m.k ? "ok" : "bad"; changed = true; }
    if (changed) renderView();
  }
  // a chave de alguém mudou: só aceita se o servidor confirma que a conta foi recuperada (e avisa nas conversas)
  const rechecked = new Map();
  async function keyChanged(nick, pk) {
    const n = low(nick);
    if (Date.now() - (rechecked.get(n) || 0) < 5000) return S.keys[n] === pk;
    rechecked.set(n, Date.now());
    const w = await whois(nick);
    if (!w.pk || w.pk !== pk || !w.changed) return false;
    S.keys[n] = pk; savePins();
    for (const ch of S.chans.values()) {
      if ((ch.kind === "dm" && low(ch.name) === n) || (ch.kind === "room" && ch.members.has(w.nick))) sys(ch, `${w.nick} recuperou a conta pelo e-mail: a chave mudou (impressão digital nova ${C.fingerprint(C.ub64(pk))}).`);
      if (ch.kind === "dm" && low(ch.name) === n) ch.pk = pk;
      for (const m of ch.msgs) if (low(m.n || "") === n && m.k === pk) m.trust = "ok";
    }
    renderView();
    return true;
  }
  function whois(nick) {
    return new Promise((resolve) => {
      const n = low(nick);
      if (!S.pendingWhois.has(n)) { S.pendingWhois.set(n, []); S.net.send({ op: "whois", nick }); }
      S.pendingWhois.get(n).push(resolve);
      setTimeout(() => resolve({ nick, pk: null, timeout: true }), 10000);
    });
  }

  // ------------------------------------------------------------------ eventos do servidor
  const HIST = { off: "sem histórico", "1d": "histórico de 1 dia", "7d": "histórico de 7 dias", "30d": "histórico de 30 dias", forever: "histórico permanente" };
  function onEvent(ev) {
    if (answer(ev)) return;           // resposta de uma pergunta (convites, painel, configurações da sala)
    switch (ev.op) {
      case "welcome":
        S.online = ev.online; S.ice = ev.ice || []; S.myNick = ev.nick; S.admin = !!ev.admin;
        $("#navAdmin").hidden = !S.admin;
        setTimeout(checkAccount, 500);
        if (ev.motd && ev.motd !== store.get("holo.motdSeen", "")) showBanner(`<span>📢 ${esc(ev.motd)}</span>`, "info"), store.set("holo.motdSeen", ev.motd);
        if (ev.nick !== S.id.nick) { S.id.nick = ev.nick; store.set("holo.id", { nick: ev.nick, seed: C.b64(S.id.seed) }); }
        S.net.send({ op: "rooms" });
        for (const ch of S.chans.values()) if (ch.kind === "room") ch.members.clear();
        renderMe(); renderLists();
        return;
      case "motd": if (ev.text) showBanner(`<span>📢 ${esc(ev.text)}</span>`, "info"); store.set("holo.motdSeen", ev.text); return;
      case "kicked": {
        const ch = byRid(ev.room); if (!ch) return;
        if (calls.active() && calls.active().target === ch.rid) calls.hangup();
        S.chans.delete(ch.cid); saveRooms();
        toast(`${ev.by} ${ev.ban ? "baniu você" : "tirou você"} da sala ${ch.name}`, "err");
        if (S.cur === ch.cid) select("lobby"); else renderLists();
        return;
      }
      case "room_settings": {
        const ch = byRid(ev.room); if (!ch) return;
        const before = ch.settings || {};
        ch.settings = { owner: ev.owner, history: ev.history, bans: ev.bans || [] };
        if (ev.kicked) sys(ch, `${ev.by} ${ev.ban ? "baniu" : "tirou"} ${ev.kicked} da sala`);
        else if (ev.cleared) { sys(ch, `${ev.by} apagou o histórico guardado da sala`); }
        else if (before.history && before.history !== ev.history) sys(ch, `${ev.by} mudou a sala para ${HIST[ev.history] || ev.history}`);
        if (ev.unlisted) { ch.pub = false; saveRooms(); }
        if (ch.cid === S.cur) { renderTop(); renderMembers(); }
        return;
      }
      case "rooms": S.rooms = ev.rooms || []; S.online = ev.online || S.online; S.roomsAt = Date.now(); if (S.cur === "lobby") renderView(); renderLists(); return;
      case "published": return;
      case "joined": {
        const ch = byRid(ev.room); if (!ch) return;
        ch.members = new Map(Object.entries(ev.profiles || {}));
        for (const n of ev.members || []) if (!ch.members.has(n)) ch.members.set(n, { a: 0, c: "" });
        const first = !ch.loaded;
        ch.settings = ev.settings || { owner: "", history: "off", bans: [] };
        ch.manager = !!ev.manager;
        if (ev.history && ev.history.length && first) {
          for (const h of ev.history) handleRoomBlob(ch, h.blob, h.t, true);
          sys(ch, `— acima: ${HIST[ch.settings.history] || "histórico"} —`);
        } else if (first && ch.settings.history === "off") sys(ch, "Esta sala não guarda histórico: só vê as mensagens quem está aqui na hora.");
        ch.loaded = true;
        if (ch.pub && ch.manager) S.net.send({ op: "publish", room: ch.rid, name: ch.name, topic: ch.topic || "" });
        if (ch.cid === S.cur) { renderView(); renderTop(); } renderLists(); renderMembers();
        return;
      }
      case "presence": {
        const ch = byRid(ev.room); if (!ch) return;
        if (ev.on) { ch.members.set(ev.nick, { a: ev.a | 0, c: ev.c || "" }); sys(ch, `${ev.nick} entrou na sala`); }
        else { ch.members.delete(ev.nick); sys(ch, `${ev.nick} saiu da sala`); calls.gone(ev.nick, ev.room); }
        if (ch.cid === S.cur) renderMembers(); renderTop();
        return;
      }
      case "msg": { const ch = byRid(ev.room); if (ch) handleRoomBlob(ch, ev.blob, ev.t, false); return; }
      case "dm": return handleDm(ev);
      case "dm_ok": {
        for (const ch of S.chans.values()) if (ch.kind === "dm") for (const m of ch.msgs) if (m.ref === ev.ref) { m.status = ev.stored ? "guardada: chega quando entrar" : "entregue"; if (ch.cid === S.cur) renderView(); }
        return;
      }
      case "whois": return onWhois(ev);
      case "error":
        if (ev.code === "offline") { const ch = S.chans.get("d:" + low(ev.to || "")); if (ch && !calls.active()) sys(ch, `${ev.to} está offline.`); return; }
        if (ev.code === "rate") return toast("Devagar: muitas mensagens seguidas", "err");
        if (ev.code === "banned") { const ch = byRid(ev.room); if (ch) { S.chans.delete(ch.cid); saveRooms(); if (S.cur === ch.cid) select("lobby"); else renderLists(); } return toast("Você foi banido dessa sala", "err"); }
        return toast(ev.msg || "erro do servidor", "err");
    }
  }
  function handleRoomBlob(ch, blob, t, hist) {
    const b = C.openRoom(ch.key, blob);
    if (!b || !S.replay.fresh(b)) return;
    const mine = b.k === S.id.pkB64;
    if (b.d) { if (!hist && !mine && b.d.call) calls.onSignal(b.n, b.d, ch.rid); return; }
    if (hist && b.ttl && Date.now() / 1000 - b.ts > b.ttl) return;
    addMsg(ch, { id: b.id, n: b.n, k: b.k, t: b.t, ts: b.ts, ttl: b.ttl, p: b.p || {}, mine, hist, at: (t || b.ts) * 1000, trust: mine ? "ok" : trust(b.n, b.k), late: !hist && !C.Replay.onTime(b) });
  }
  function handleDm(ev) {
    const b = C.openDm(S.id, ev.from_pk, ev.blob);
    if (!b || low(b.n) !== low(ev.from)) return;
    const pin = S.keys[low(ev.from)];
    if (pin && pin !== ev.from_pk) { keyChanged(ev.from, ev.from_pk).then((okk) => { if (okk) handleDm(ev); else toast(`A chave de ${ev.from} mudou sem recuperação registrada: mensagem ignorada.`, "err"); }); return; }
    if (!pin) { S.keys[low(ev.from)] = ev.from_pk; savePins(); }
    if (!S.replay.fresh(b)) return;   // depois da chave: a mensagem que esperou a confirmação da chave nova não conta como repetida
    if (b.d) { if (b.d.call) calls.onSignal(ev.from, b.d, null); return; }
    const ch = dmChannel(ev.from, ev.from_pk);
    addMsg(ch, { id: b.id, n: b.n, k: b.k, t: b.t, ts: b.ts, ttl: b.ttl, p: b.p || {}, at: ev.stored ? b.ts * 1000 : Date.now(), trust: "ok", stored: !!ev.stored, late: !ev.stored && !C.Replay.onTime(b) });
    renderLists();
  }

  // ------------------------------------------------------------------ ações
  async function joinRoom(name, pw, pub, topic, history) {
    name = String(name || "").trim();
    if (name.length < 2) throw new Error("O nome da sala precisa de pelo menos 2 letras");
    if (pub && pw) throw new Error("Sala com senha não aparece na lista");
    const wait = toast.bind(null, "Gerando a chave da sala...");
    const t = setTimeout(wait, 400);
    await new Promise((r) => setTimeout(r, 20));
    const ch = roomChannel(name, pw, pub);
    clearTimeout(t);
    if (topic) ch.topic = topic;
    if (pub) ch.pub = true;
    saveRooms();
    S.net.join(ch.rid, true, history ? { history } : undefined);
    select(ch.cid);
    return ch;
  }
  function leaveRoom(ch) {
    if (calls.active() && calls.active().target === ch.rid) calls.hangup();
    S.net.leave(ch.rid);
    S.chans.delete(ch.cid);
    saveRooms();
    select("lobby");
  }
  async function openDm(nick) {
    nick = String(nick || "").trim();
    if (!C.validNick(nick) && !/^[A-Z][A-Za-z]{2,24}[A-Z][A-Za-z]{1,24}-[0-9A-F]{4}$/.test(nick)) throw new Error("Nick inválido");
    if (low(nick) === low(S.id.nick)) throw new Error("Esse é você");
    let ch = S.chans.get("d:" + low(nick));
    if (!ch || !ch.pk) {
      const w = await whois(nick);
      if (!w.pk) throw new Error(w.timeout ? "O servidor não respondeu" : `${nick} não existe neste servidor`);
      const pin = S.keys[low(nick)];
      if (pin && pin !== w.pk) throw new Error(`A chave de ${nick} mudou. Confira com a pessoa por outro meio antes de conversar.`);
      ch = dmChannel(w.nick || nick, w.pk);
      saveDms();
    }
    select(ch.cid);
  }
  function send(text) {
    const ch = S.chans.get(S.cur); if (!ch || !text.trim()) return;
    const ttl = +$("#ttl").value || 0;
    const extra = { p: { a: S.profile.a, c: S.profile.c } };
    if (ch.kind === "room") {
      S.net.send({ op: "msg", room: ch.rid, blob: C.sealRoom(ch.key, S.id, text, ttl, extra), ttl });
    } else {
      if (!ch.pk) return toast("Ainda buscando a chave dessa pessoa", "err");
      const blob = C.sealDm(S.id, ch.pk, text, ttl, extra);
      const ref = S.net.send({ op: "dm", to: ch.name, blob });
      addMsg(ch, { id: "me" + ref + Date.now(), n: S.id.nick, k: S.id.pkB64, t: text, ts: Math.floor(Date.now() / 1000), ttl, p: extra.p, mine: true, at: Date.now(), trust: "ok", ref, status: "enviando" });
    }
  }
  function sendSignalDm(nick, d) {
    const pk = S.keys[low(nick)] || (S.chans.get("d:" + low(nick)) || {}).pk;
    if (pk) return S.net.send({ op: "dm", to: nick, blob: C.sealDm(S.id, pk, "", 0, { d }), live: true });
    whois(nick).then((w) => { if (w.pk) { if (!S.keys[low(nick)]) { S.keys[low(nick)] = w.pk; savePins(); } S.net.send({ op: "dm", to: nick, blob: C.sealDm(S.id, w.pk, "", 0, { d }), live: true }); } });
  }
  function sendSignalRoom(rid, d) { const ch = byRid(rid); if (ch) S.net.send({ op: "msg", room: rid, blob: C.sealRoom(ch.key, S.id, "", 0, { d }), live: true }); }
  function panic() {
    calls.hangup();
    for (const ch of [...S.chans.values()]) if (ch.kind === "room") S.net.send({ op: "leave", room: ch.rid });
    S.chans.clear(); S.net.rooms.clear();
    for (const k of ["holo.rooms", "holo.dms", "holo.dmlog"]) store.del(k);
    try { navigator.clipboard.writeText(""); } catch {}
    select("lobby"); toast("PÂNICO: saiu de tudo e apagou as conversas deste aparelho", "ok");
  }

  // ------------------------------------------------------------------ chamadas
  const calls = new window.HoloCalls.Calls({
    me: () => S.id.nick, ice: () => S.ice, sendDm: sendSignalDm, sendRoom: sendSignalRoom,
    canRing: (nick) => S.settings.calls === "all" || (S.settings.calls === "contacts" && (S.chans.has("d:" + low(nick)) || [...S.chans.values()].some((c) => c.kind === "room" && [...c.members.keys()].some((n) => low(n) === low(nick))))),
    onChange: () => { renderCallbar(); renderTop(); renderLists(); },
    onIncoming: (nick) => incomingCall(nick),
    onEnded: (t) => toast(t),
    pickScreen: MODULE ? pickScreenModule : null,
  });
  let ringTimer = null;
  function incomingCall(nick) {
    clearInterval(ringTimer); beep("ring"); ringTimer = setInterval(() => { if (calls.incoming) beep("ring"); else clearInterval(ringTimer); }, 1500);
    notify("Chamada", `${nick} está ligando`);
    const p = (S.chans.get("d:" + low(nick)) || {}).p;
    modal(`<div class="ring">${avatar(0, "", nick)}<h2>${esc(nick)}</h2><p>está ligando para você</p>
      <div class="row center"><button class="btn primary" id="acc">ATENDER</button><button class="btn danger" id="dec">RECUSAR</button></div></div>`, (box, close) => {
      $("#acc", box).onclick = async () => { close(); clearInterval(ringTimer); try { await calls.accept(); const ch = dmChannel(nick); select(ch.cid); } catch (e) { toast(micError(e), "err"); calls.decline("não conseguiu abrir o microfone"); } };
      $("#dec", box).onclick = () => { close(); clearInterval(ringTimer); calls.decline(); };
      const watch = setInterval(() => { if (!calls.incoming) { clearInterval(watch); clearInterval(ringTimer); close(); } }, 500);
    }, { sticky: true });
    void p;
  }
  const micError = (e) => (e && e.name === "NotAllowedError" ? "O microfone foi bloqueado: libere nas permissões do navegador" : e && e.name === "NotFoundError" ? "Nenhum microfone encontrado" : "Não deu para abrir o microfone: " + (e && e.message || e));
  async function pickScreenModule() {
    let list = [];
    try { const r = await window.piphin.invoke("screens"); if (r.ok) list = r.data || []; } catch {}
    if (list.length <= 1) { if (list[0]) await window.piphin.invoke("setScreen", list[0].id); return true; }
    return new Promise((resolve) => {
      modal(`<h2>Compartilhar qual tela?</h2><div class="pick">${list.map((s, i) => `<button class="btn" data-i="${i}">${esc(s.name || "Tela " + (i + 1))}</button>`).join("")}</div><div class="row end"><button class="btn ghost" data-close>Cancelar</button></div>`, (box, close) => {
        box.querySelectorAll("[data-i]").forEach((b) => b.onclick = async () => { await window.piphin.invoke("setScreen", list[+b.dataset.i].id); close(); resolve(true); });
      }, { onClose: () => resolve(false) });
    });
  }

  // ------------------------------------------------------------------ desenho: lista lateral
  function renderMe() {
    $("#meAv").outerHTML = `<span class="av" id="meAv" style="--c:${esc(S.profile.c)}">${AV.svg(S.profile.a, S.profile.c)}</span>`;
    $("#meNick").textContent = S.id.nick;
    $("#meNick").style.color = S.profile.c;
  }
  function renderConn() {
    const t = { online: "online", connecting: "conectando...", login: "entrando...", offline: "sem conexão", refused: "recusado" }[S.state] || S.state;
    $("#meState").textContent = t + (S.state === "online" && S.online ? ` · ${S.online} online` : "");
    $("#conn").className = "conn " + S.state;
    $("#onlineCount").textContent = S.online ? S.online + " online" : "";
  }
  function renderLists() {
    const rooms = [...S.chans.values()].filter((c) => c.kind === "room").sort((a, b) => a.name.localeCompare(b.name));
    const dms = [...S.chans.values()].filter((c) => c.kind === "dm").sort((a, b) => ((b.msgs.at(-1) || {}).at || 0) - ((a.msgs.at(-1) || {}).at || 0));
    const inCall = calls.active();
    const item = (c) => `<button class="item ${c.cid === S.cur ? "active" : ""}" data-cid="${esc(c.cid)}">
      ${c.kind === "room" ? `<span class="ic">${c.pw ? "🔒" : "#"}</span>` : avatar(((c.msgs.filter((m) => !m.mine && m.p).at(-1) || {}).p || {}).a, ((c.msgs.filter((m) => !m.mine && m.p).at(-1) || {}).p || {}).c, c.name)}
      <span class="grow">${esc(c.name)}</span>${inCall && ((inCall.kind === "room" && inCall.target === c.rid) || (inCall.kind === "dm" && low(inCall.target) === low(c.name))) ? '<span class="live">●</span>' : ""}${c.unread ? `<em>${c.unread}</em>` : ""}</button>`;
    $("#roomList").innerHTML = rooms.map(item).join("") || '<p class="empty-s">Nenhuma ainda</p>';
    $("#dmList").innerHTML = dms.map(item).join("") || '<p class="empty-s">Nenhuma ainda</p>';
    $("#navLobby").classList.toggle("active", S.cur === "lobby");
    $("#navAdmin").classList.toggle("active", S.cur === "admin");
    $("#meCard").classList.toggle("active", S.cur === "settings");
    document.querySelectorAll("#side [data-cid]").forEach((b) => b.onclick = () => { select(b.dataset.cid); closeDrawers(); });
    setTitle();
  }

  // ------------------------------------------------------------------ desenho: topo, conversa, membros
  function select(cid) {
    S.cur = S.chans.has(cid) ? cid : cid === "admin" && S.admin ? "admin" : cid === "settings" ? "settings" : "lobby";
    const ch = S.chans.get(S.cur);
    if (ch) ch.unread = 0;
    $("#composer").hidden = !ch;
    if (ch) $("#input").placeholder = ch.kind === "room" ? `Mensagem em ${ch.name}` : `Mensagem privada para ${ch.name}`;
    renderLists(); renderTop(); renderView(); renderMembers();
    if (ch && window.innerWidth > 700) $("#input").focus();
    if (S.cur === "lobby" && Date.now() - S.roomsAt > 10000 && S.net) S.net.send({ op: "rooms" });
  }
  function renderTop() {
    const ch = S.chans.get(S.cur);
    const c = calls.active();
    const burger = '<button class="mini burger" id="burger" title="Menu">☰</button>';
    if (S.cur === "settings") { $("#top").innerHTML = `${burger}<div class="grow"><h2>Configurações</h2><small>${esc(S.id.nick)} · conta, segurança, perfil e avisos</small></div>`; bindTop(); return; }
    if (S.cur === "admin") { $("#top").innerHTML = `${burger}<div class="grow"><h2>Administração</h2><small>contas, convites, salas públicas e aviso para todos</small></div>`; bindTop(); return; }
    if (!ch) { $("#top").innerHTML = `${burger}<div class="grow"><h2>Salas públicas</h2><small>${S.online ? S.online + " pessoas online agora" : ""}</small></div>`; bindTop(); return; }
    if (ch.kind === "room") {
      const inCall = (calls.roomCalls.get(ch.rid) || new Set()).size;
      const mine = c && c.kind === "room" && c.target === ch.rid;
      $("#top").innerHTML = `${burger}<div class="grow"><h2>${ch.pw ? "🔒 " : "# "}${esc(ch.name)}</h2><small>${ch.members.size} na sala${ch.pub || S.rooms.some((r) => low(r.name) === low(ch.name)) ? " · pública" : ch.pw ? " · com senha" : " · fora da lista"} · ${esc(HIST[(ch.settings || {}).history] || "sem histórico")}${ch.settings && ch.settings.owner ? " · dono: " + esc(ch.settings.owner) : ""}${ch.topic ? " · " + esc(ch.topic) : ""}</small></div>
        ${calls.supported() ? `<button class="btn ${mine ? "danger" : ""}" id="callBtn">${mine ? "SAIR DA CALL" : inCall ? `ENTRAR NA CALL (${inCall})` : "CALL"}</button>` : ""}
        <button class="mini" id="membersBtn" title="Quem está na sala">👥</button><button class="mini" id="roomMenu" title="Opções da sala">⋯</button>`;
    } else {
      const mine = c && c.kind === "dm" && low(c.target) === low(ch.name);
      const fp = ch.pk ? C.fingerprint(C.ub64(ch.pk)) : "";
      $("#top").innerHTML = `${burger}<div class="grow"><h2>${esc(ch.name)}</h2><small title="Confira com a pessoa por outro meio">chave ${esc(fp)}</small></div>
        ${calls.supported() ? `<button class="btn ${mine ? "danger" : ""}" id="callBtn">${mine ? (c.ringing ? "CANCELAR" : "DESLIGAR") : "LIGAR"}</button>` : ""}
        <button class="mini" id="dmMenu" title="Opções">⋯</button>`;
    }
    bindTop();
  }
  function bindTop() {
    const ch = S.chans.get(S.cur);
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    on("#burger", () => { $("#side").classList.add("open"); $("#scrim").hidden = false; });
    on("#membersBtn", () => { S.membersOpen = !membersVisible(); store.set("holo.members", S.membersOpen); renderMembers(); });
    on("#callBtn", async () => {
      const c = calls.active();
      if (c && ((ch.kind === "room" && c.target === ch.rid) || (ch.kind === "dm" && low(c.target) === low(ch.name)))) return calls.hangup();
      if (c) return toast("Saia da call atual antes", "err");
      try { if (ch.kind === "room") await calls.joinRoom(ch.rid); else await calls.startDm(ch.name); } catch (e) { toast(micError(e), "err"); }
    });
    on("#roomMenu", () => roomOptions(ch));
    on("#dmMenu", () => modal(`<h2>${esc(ch.name)}</h2><p>Impressão digital da chave:</p><p class="fp">${esc(ch.pk ? C.fingerprint(C.ub64(ch.pk)) : "?")}</p>
      <p class="mute">Peça para a pessoa ler a dela (em Configurações) por outro meio. Se bater, ninguém está no meio.</p>
      <div class="row end"><button class="btn danger" id="delDm">Apagar conversa</button><button class="btn" data-close>Fechar</button></div>`, (box, close) => {
      $("#delDm", box).onclick = () => { S.chans.delete(ch.cid); saveDms(); close(); select("lobby"); };
    }));
  }
  function roomOptions(ch) {
    const st = ch.settings || {}, mg = ch.manager;
    const listed = ch.pub || S.rooms.some((r) => low(r.name) === low(ch.name));
    modal(`<h2>${esc(ch.name)}</h2>
      <p class="mute">${ch.pw ? "Sala com senha: só quem souber o nome e a senha encontra e lê." : listed ? "Sala pública: aparece na lista. Quem souber o nome lê." : "Sala sem senha fora da lista: quem souber o nome entra e lê."}
      Dono: <b>${esc(st.owner || "?")}</b> · ${esc(HIST[st.history] || "sem histórico")}.</p>
      ${mg ? `<div class="side-title" style="padding-left:0">${low(st.owner) === low(S.id.nick) ? "VOCÊ É O DONO" : "ADMINISTRADOR"}</div>
        <label class="field">Histórico<select id="hist"><option value="off">Sem histórico</option><option value="1d">Guardar 1 dia</option><option value="7d">Guardar 7 dias</option><option value="30d">Guardar 30 dias</option><option value="forever">Guardar sempre (últimas 1000)</option></select></label>
        ${!ch.pw ? `<label class="field">Assunto (aparece na lista)<input id="topic" maxlength="140" value="${esc(ch.topic)}"></label>
        <label class="check"><input type="checkbox" id="pubChk" ${listed ? "checked" : ""}> Mostrar na lista de salas públicas</label>` : ""}
        ${(st.bans || []).length ? `<div class="field">Banidos<div class="bans">${st.bans.map((n) => `<span class="ban">${esc(n)} <button class="link inline" data-unban="${esc(n)}">desbanir</button></span>`).join("")}</div></div>` : ""}
        <div class="row"><button class="btn danger" id="clear">APAGAR O HISTÓRICO GUARDADO</button></div>` : ""}
      <div class="row end"><button class="btn danger" id="leave">Sair da sala</button>${mg ? '<button class="btn primary" id="save">SALVAR</button>' : '<button class="btn" data-close>Fechar</button>'}</div>`, (box, close) => {
      $("#leave", box).onclick = () => { close(); leaveRoom(ch); };
      if (!mg) return;
      $("#hist", box).value = st.history || "off";
      box.querySelectorAll("[data-unban]").forEach((b) => b.onclick = async () => { await ask({ op: "room_unban", room: ch.rid, nick: b.dataset.unban }, "room_done"); close(); toast(b.dataset.unban + " pode entrar de novo", "ok"); });
      $("#clear", box).onclick = async () => { if (!confirm("Apagar todas as mensagens guardadas desta sala? Quem entrar depois não verá nada do que já foi dito.")) return; const r = await ask({ op: "room_clear", room: ch.rid }, "room_done"); if (r.op === "error") return toast(r.msg, "err"); close(); };
      $("#save", box).onclick = async () => {
        try {
          const h = $("#hist", box).value;
          if (h !== st.history) { const r = await ask({ op: "room_set", room: ch.rid, history: h }, "room_done"); if (r.op === "error") throw new Error(r.msg); }
          if (!ch.pw) {
            ch.topic = $("#topic", box).value.trim();
            const want = $("#pubChk", box).checked;
            if (want) { ch.pub = true; S.net.send({ op: "publish", room: ch.rid, name: ch.name, topic: ch.topic }); }
            else if (listed) { ch.pub = false; await ask({ op: "unpublish", room: ch.rid }, "unpublished"); }
            saveRooms(); S.net.send({ op: "rooms" });
          }
          close(); renderTop();
        } catch (e) { toast(e.message, "err"); }
      };
    });
  }
  function msgHtml(m) {
    if (m.sys) return `<div class="sys">${esc(m.t)}</div>`;
    const color = AV.colorOf(m.n, m.p && m.p.c);
    const left = m.exp ? Math.max(0, Math.ceil((m.exp - Date.now()) / 1000)) : 0;
    const warn = m.trust === "bad" ? '<span class="warn" title="Essa mensagem foi assinada com uma chave diferente da registrada para esse nick">⚠ NICK FALSO</span>' : m.trust === "pending" ? '<span class="pend" title="Conferindo a chave">…</span>' : "";
    return `<div class="msg ${m.mine ? "mine" : ""} ${m.trust === "bad" ? "fake" : ""}" data-id="${esc(m.id)}">
      ${avatar(m.p && m.p.a, color, m.n)}
      <div class="body"><div class="who"><b style="color:${esc(color)}" data-nick="${esc(m.n)}">${esc(m.n)}</b>${warn}<time title="${esc(new Date(m.at).toLocaleString("pt-BR"))}">${m.hist || m.stored ? fmtDay(m.at) + " " : ""}${fmtTime(m.at)}</time>
      ${m.exp ? `<span class="ttl" data-exp="${m.exp}">⏳ ${left}s</span>` : ""}${m.late ? '<span class="pend" title="A hora da mensagem está muito diferente da atual">hora estranha</span>' : ""}${m.status ? `<span class="st">${esc(m.status)}</span>` : ""}</div>
      <div class="text">${linkify(m.t)}</div></div></div>`;
  }
  function renderView() {
    const v = $("#view");
    const ch = S.chans.get(S.cur);
    if (S.cur === "admin") return renderAdmin(v);
    if (S.cur === "settings") return renderSettings(v);
    if (!ch) return renderLobby(v);
    const atBottom = v.scrollHeight - v.scrollTop - v.clientHeight < 80;
    v.innerHTML = `<div class="log" id="log">${ch.msgs.length ? ch.msgs.map(msgHtml).join("") : `<div class="sys">${ch.kind === "room" ? `Você entrou em ${esc(ch.name)}. As mensagens são cifradas: o servidor guarda o histórico por 3 dias sem conseguir ler.` : `Conversa privada com ${esc(ch.name)}. Só vocês dois leem; se ${esc(ch.name)} estiver offline, a mensagem fica guardada (cifrada) até entrar.`}</div>`}</div>`;
    bindLog(v);
    if (atBottom || true) v.scrollTop = v.scrollHeight;
  }
  function appendMsg(ch, m) {
    const v = $("#view"), log = $("#log");
    if (!log) return renderView();
    const atBottom = v.scrollHeight - v.scrollTop - v.clientHeight < 120;
    log.insertAdjacentHTML("beforeend", msgHtml(m));
    bindLog(v);
    if (atBottom || m.mine) v.scrollTop = v.scrollHeight;
  }
  function bindLog(v) {
    v.querySelectorAll("[data-nick]").forEach((b) => b.onclick = () => personMenu(b.dataset.nick));
  }
  function renderLobby(v) {
    const list = S.rooms;
    v.innerHTML = `<div class="lobby">
      <div class="lobby-actions"><button class="btn primary" id="lbNew">+ CRIAR SALA</button><button class="btn" id="lbPriv">ENTRAR EM SALA COM SENHA</button><button class="btn ghost" id="lbRefresh">Atualizar</button></div>
      ${list.length ? `<div class="rooms">${list.map((r) => `<div class="room-card ${S.chans.has("r:" + C.roomId(C.roomKey(r.name, ""))) ? "in" : ""}" data-room="${esc(r.name)}">
        <div class="rc-head"><b># ${esc(r.name)}</b><span class="count">${r.count} ${r.count === 1 ? "pessoa" : "pessoas"}</span></div>
        <p>${esc(r.topic || "sem assunto")}</p><small>criada por ${esc(r.by || "?")}${r.last ? " · ativa " + fmtDay(r.last * 1000) : ""}</small></div>`).join("")}</div>`
        : `<div class="empty"><h3>Nenhuma sala pública aberta agora</h3><p>Crie a primeira: escolha um nome, marque "Mostrar na lista" e chame o pessoal.</p></div>`}
      <p class="mute small">Salas públicas: o nome aparece na lista e quem entrar lê as mensagens. Para conversas reservadas, use uma sala com senha ou uma mensagem privada.</p></div>`;
    $("#lbNew", v).onclick = () => roomDialog(true);
    $("#lbPriv", v).onclick = () => roomDialog(false);
    $("#lbRefresh", v).onclick = () => S.net.send({ op: "rooms" });
    v.querySelectorAll("[data-room]").forEach((c) => c.onclick = async () => { try { await joinRoom(c.dataset.room, "", false); } catch (e) { toast(e.message, "err"); } });
  }
  function renderMembers() {
    const ch = S.chans.get(S.cur);
    const el = $("#members");
    el.hidden = !(ch && ch.kind === "room" && membersVisible());
    document.body.classList.toggle("with-members", !el.hidden);
    if (el.hidden) return;
    const inCall = calls.roomCalls.get(ch.rid) || new Set();
    const list = [...ch.members.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    el.innerHTML = `<div class="side-title">NA SALA (${list.length})</div>${list.map(([n, p]) => `<button class="item member" data-nick="${esc(n)}">${avatar(p.a, p.c, n)}<span class="grow" style="color:${esc(AV.colorOf(n, p.c))}">${esc(n)}${low(n) === low(S.id.nick) ? " (você)" : ""}</span>${inCall.has(n) ? '<span class="live" title="na call">●</span>' : ""}</button>`).join("")}`;
    el.querySelectorAll("[data-nick]").forEach((b) => b.onclick = () => personMenu(b.dataset.nick));
  }
  function personMenu(nick) {
    if (low(nick) === low(S.id.nick)) return settingsDialog();
    const room = S.chans.get(S.cur) && S.chans.get(S.cur).kind === "room" ? S.chans.get(S.cur) : null;
    const pk = S.keys[low(nick)];
    modal(`<h2>${esc(nick)}</h2><p class="mute">Impressão digital: <span class="fp">${esc(pk ? C.fingerprint(C.ub64(pk)) : "conferindo...")}</span></p>
      <div class="row"><button class="btn primary" id="pmDm">MENSAGEM PRIVADA</button>${calls.supported() ? '<button class="btn" id="pmCall">LIGAR</button>' : ""}<button class="btn ghost" data-close>Fechar</button></div>
      ${room && room.manager && low((room.settings || {}).owner || "") !== low(nick) ? `<div class="side-title" style="padding-left:0">NA SALA ${esc(room.name.toUpperCase())}</div><div class="row"><button class="btn" id="pmKick">TIRAR DA SALA</button><button class="btn danger" id="pmBan">BANIR DA SALA</button></div>` : ""}`, (box, close) => {
      if (!pk) whois(nick).then((w) => { const f = box.querySelector(".fp"); if (f && w.pk) f.textContent = C.fingerprint(C.ub64(w.pk)); });
      const kick = async (ban) => { const r = await ask({ op: "room_kick", room: room.rid, nick, ban }, "room_done"); close(); if (r.op === "error") toast(r.msg, "err"); };
      if ($("#pmKick", box)) { $("#pmKick", box).onclick = () => kick(false); $("#pmBan", box).onclick = () => { if (confirm(`Banir ${nick} da sala ${room.name}? A pessoa não consegue entrar de novo até você desbanir.`)) kick(true); }; }
      $("#pmDm", box).onclick = async () => { close(); try { await openDm(nick); } catch (e) { toast(e.message, "err"); } };
      const c = $("#pmCall", box);
      if (c) c.onclick = async () => { close(); try { await openDm(nick); await calls.startDm(S.chans.get("d:" + low(nick)).name); } catch (e) { toast(e.message.includes("microfone") ? e.message : micError(e), "err"); } };
    });
  }
  function membersVisible() { return S.membersOpen == null ? window.innerWidth > 1100 : S.membersOpen; }
  function closeDrawers() { $("#side").classList.remove("open"); $("#scrim").hidden = true; }

  // ------------------------------------------------------------------ desenho: call
  function renderCallbar() {
    const c = calls.active(), bar = $("#callbar");
    bar.hidden = !c;
    if (!c) return;
    const where = c.kind === "room" ? (byRid(c.target) || {}).name || "sala" : c.target;
    const peers = [...c.peers.values()];
    const vol = (n) => Math.round(((calls.vols[n] == null ? 1 : calls.vols[n])) * 100);
    bar.innerHTML = `<div class="cb-head"><span class="live">●</span><b>CALL · ${esc(where)}</b><small>${c.ringing ? `chamando ${esc(c.ringing)}...` : peers.length ? `${peers.length + 1} na call` : "esperando alguém entrar"}</small>
        <span class="grow"></span>
        <button class="btn sm ${c.muted ? "danger" : ""}" id="cbMic" title="Microfone (Ctrl+M)">${c.muted ? "MIC DESLIGADO" : "MIC"}</button>
        ${navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia ? (c.screen ? '<button class="btn sm danger" id="cbScr">PARAR TELA</button>' : '<button class="btn sm" id="cbScr">TELA</button>') : ""}
        <button class="btn sm" id="cbVol" title="Volume geral">SOM ${Math.round(calls.master * 100)}%</button>
        <button class="btn sm danger" id="cbEnd">SAIR</button></div>
      <div class="cb-peers"><div class="peer me ${c.level > 0.04 && !c.muted ? "talk" : ""}">${avatar(S.profile.a, S.profile.c, S.id.nick)}<span>você${c.screen ? " · compartilhando" : ""}</span></div>
      ${peers.map((p) => `<div class="peer ${p.level > 0.04 ? "talk" : ""} ${p.state !== "conectado" ? "dim" : ""}" data-peer="${esc(p.nick)}">${avatar(0, "", p.nick)}<span>${esc(p.nick)} <small>${p.state}${vol(p.nick) !== 100 ? ` · ${vol(p.nick)}%` : ""}</small></span>
        ${p.screen && p.sharing ? `<button class="btn sm primary" data-view="${esc(p.nick)}">VER TELA</button>` : ""}</div>`).join("")}</div>`;
    $("#cbMic").onclick = () => calls.toggleMute();
    $("#cbEnd").onclick = () => calls.hangup();
    const scr = $("#cbScr");
    if (scr) scr.onclick = () => c.screen ? calls.stopScreen() : modal(`<h2>Compartilhar a tela</h2><label class="field">Qualidade<select id="q">
        <option value="leve">Leve (720p, 15 qps): internet fraca</option><option value="normal" selected>Normal (1080p, 30 qps)</option><option value="nitido">Nítida (1440p, 30 qps): texto pequeno</option></select></label>
        <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">COMPARTILHAR</button></div>`, (box, close) => {
        $("#q", box).value = c.quality || "normal";
        $("#go", box).onclick = async () => { const q = $("#q", box).value; close(); try { await calls.shareScreen(q); } catch (e) { if (e && e.name !== "NotAllowedError") toast("Não deu para compartilhar: " + (e.message || e), "err"); } };
      });
    $("#cbVol").onclick = () => volumeDialog();
    bar.querySelectorAll("[data-peer]").forEach((el) => el.onclick = (e) => { if (!e.target.closest("[data-view]")) volumeDialog(el.dataset.peer); });
    bar.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => viewScreen(b.dataset.view));
  }
  function volumeDialog(nick) {
    const v = nick ? (calls.vols[nick] == null ? 1 : calls.vols[nick]) : calls.master;
    modal(`<h2>${nick ? "Volume de " + esc(nick) : "Volume geral"}</h2>
      <input type="range" id="vol" min="0" max="200" step="5" value="${Math.round(v * 100)}"><div class="row"><b id="volT">${Math.round(v * 100)}%</b><span class="grow"></span>${nick ? '<button class="btn" id="mute">SILENCIAR</button>' : ""}<button class="btn" data-close>OK</button></div>
      <p class="mute small">${nick ? "Vale só no seu aparelho: a pessoa não fica sabendo. É lembrado nas próximas calls." : "Volume de todos na call."}</p>`, (box) => {
      const r = $("#vol", box);
      r.oninput = () => { $("#volT", box).textContent = r.value + "%"; nick ? calls.setVolume(nick, r.value / 100) : calls.setMaster(r.value / 100); };
      const m = $("#mute", box); if (m) m.onclick = () => { r.value = 0; r.oninput(); };
    });
  }
  function viewScreen(nick) {
    const p = calls.active() && calls.active().peers.get(nick);
    if (!p || !p.screen) return;
    modal(`<div class="screen-view"><div class="row"><b>Tela de ${esc(nick)}</b><span class="grow"></span><button class="btn sm" id="fs">TELA CHEIA</button><button class="btn sm" data-close>FECHAR</button></div><video id="vid" autoplay playsinline muted></video></div>`, (box) => {
      const vid = $("#vid", box); vid.srcObject = p.screen;
      $("#fs", box).onclick = () => vid.requestFullscreen && vid.requestFullscreen();
      vid.ondblclick = () => vid.requestFullscreen && vid.requestFullscreen();
    }, { wide: true });
  }

  // ------------------------------------------------------------------ painel de administração
  async function renderAdmin(v) {
    const tab = S.adminTab || "users";
    v.innerHTML = `<div class="lobby"><div class="tabs-row">${[["users", "Contas"], ["invites", "Convites"], ["rooms", "Salas públicas"], ["motd", "Aviso para todos"]].map(([k, t]) => `<button class="btn ${k === tab ? "primary" : ""}" data-at="${k}">${t}</button>`).join("")}</div><div id="admBody"><p class="mute">carregando...</p></div></div>`;
    v.querySelectorAll("[data-at]").forEach((b) => b.onclick = () => { S.adminTab = b.dataset.at; renderAdmin(v); });
    const body = $("#admBody", v);
    try {
      if (tab === "users") {
        const r = await ask({ op: "adm_users" }, "adm_users");
        body.innerHTML = `<table class="adm"><thead><tr><th>Nick</th><th>Convidado por</th><th>Conta desde</th><th>Último acesso</th><th></th></tr></thead><tbody>${r.list.map((u) => `<tr class="${u.disabled ? "off" : ""}">
          <td><b>${esc(u.nick)}</b>${u.admin ? ' <span class="tag">ADMIN</span>' : ""}${u.online ? ' <span class="live">●</span>' : ""}${u.disabled ? ' <span class="tag bad">DESATIVADA</span>' : ""}${u.totp ? ' <span class="tag ok">2 ETAPAS</span>' : ""}<br><span class="mute small">${u.email ? esc(u.email) + (u.email_ok ? " ✓" : " (não confirmado)") : "sem e-mail"}</span></td><td>${esc(u.by || "")}</td><td>${u.created ? fmtDay(u.created * 1000) : ""}</td><td>${u.seen ? fmtDay(u.seen * 1000) + " " + fmtTime(u.seen * 1000) : "nunca"}</td>
          <td class="acts">${u.fixed || low(u.nick) === low(S.id.nick) ? '<span class="mute small">holo-config.php</span>' : `<button class="btn sm" data-dis="${esc(u.nick)}" data-v="${u.disabled ? 0 : 1}">${u.disabled ? "REATIVAR" : "DESATIVAR"}</button>
          <button class="btn sm" data-adm="${esc(u.nick)}" data-v="${u.admin ? 0 : 1}">${u.admin ? "TIRAR ADMIN" : "TORNAR ADMIN"}</button><button class="btn sm danger" data-del="${esc(u.nick)}">APAGAR</button>`}${u.totp && low(u.nick) !== low(S.id.nick) ? `<button class="btn sm" data-r2="${esc(u.nick)}">DESLIGAR 2 ETAPAS</button>` : ""}</td></tr>`).join("")}</tbody></table>
          <p class="mute small">${r.list.length} contas. Desativar derruba a pessoa na hora e impede o login. Apagar libera o nick (a pessoa perde a conta). Ninguém, nem o administrador, consegue ler as mensagens.</p>`;
        body.querySelectorAll("[data-dis]").forEach((b) => b.onclick = async () => { const r2 = await ask({ op: "adm_set", nick: b.dataset.dis, disabled: b.dataset.v === "1" }, "adm_done"); if (r2.op === "error") toast(r2.msg, "err"); renderAdmin(v); });
        body.querySelectorAll("[data-adm]").forEach((b) => b.onclick = async () => { const r2 = await ask({ op: "adm_set", nick: b.dataset.adm, admin: b.dataset.v === "1" }, "adm_done"); if (r2.op === "error") toast(r2.msg, "err"); renderAdmin(v); });
        body.querySelectorAll("[data-r2]").forEach((b) => b.onclick = async () => { if (!confirm(`Desligar as duas etapas de ${b.dataset.r2}? Use só se a pessoa perdeu o celular e os códigos reserva, e você confirmou que é ela.`)) return; const r2 = await ask({ op: "adm_set", nick: b.dataset.r2, reset_2fa: true }, "adm_done"); if (r2.op === "error") toast(r2.msg, "err"); renderAdmin(v); });
        body.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => { if (!confirm(`Apagar a conta ${b.dataset.del}? A pessoa perde o nick e a conta. Não dá para desfazer.`)) return; const r2 = await ask({ op: "adm_delete", nick: b.dataset.del }, "adm_done"); if (r2.op === "error") toast(r2.msg, "err"); renderAdmin(v); });
      } else if (tab === "invites") {
        const r = await ask({ op: "invites", all: true }, "invites");
        const st = { open: "aberto", used: "usado", revoked: "cancelado", expired: "expirou" };
        body.innerHTML = `<div class="row"><button class="btn primary" id="admNew">GERAR CONVITE</button></div><table class="adm"><thead><tr><th>Código</th><th>De</th><th>Situação</th><th>Criado</th><th></th></tr></thead><tbody>${r.list.map((i) => `<tr><td><code>${esc(i.code)}</code></td><td>${esc(i.by)}</td><td>${esc(st[i.state])}${i.usedBy ? " por <b>" + esc(i.usedBy) + "</b>" : ""}</td><td>${fmtDay(i.created * 1000)}</td>
          <td class="acts">${i.state === "open" ? `<button class="btn sm" data-cp="${esc(i.code)}">COPIAR LINK</button><button class="btn sm ghost" data-rv="${esc(i.code)}">CANCELAR</button>` : ""}</td></tr>`).join("")}</tbody></table>`;
        $("#admNew", body).onclick = () => invitesDialog();
        body.querySelectorAll("[data-cp]").forEach((b) => b.onclick = () => navigator.clipboard.writeText(inviteLink(b.dataset.cp)).then(() => toast("Link copiado", "ok")));
        body.querySelectorAll("[data-rv]").forEach((b) => b.onclick = async () => { await ask({ op: "invite_del", code: b.dataset.rv }, "invite_deleted"); renderAdmin(v); });
      } else if (tab === "rooms") {
        const r = await ask({ op: "adm_rooms" }, "adm_rooms");
        body.innerHTML = r.list.length ? `<table class="adm"><thead><tr><th>Sala</th><th>Dono</th><th>Histórico</th><th>Pessoas</th><th></th></tr></thead><tbody>${r.list.map((x) => `<tr><td><b># ${esc(x.name)}</b><br><span class="mute small">${esc(x.topic)}</span></td><td>${esc(x.owner)}</td><td>${esc(HIST[x.history] || x.history)}</td><td>${x.count}</td>
          <td class="acts"><button class="btn sm danger" data-rd="${esc(x.name)}">TIRAR DA LISTA E APAGAR O HISTÓRICO</button></td></tr>`).join("")}</tbody></table>` : '<p class="mute">Nenhuma sala pública.</p>';
        body.querySelectorAll("[data-rd]").forEach((b) => b.onclick = async () => { if (!confirm(`Tirar ${b.dataset.rd} da lista e apagar o histórico guardado dela?`)) return; await ask({ op: "adm_room_del", name: b.dataset.rd }, "adm_done"); renderAdmin(v); });
      } else {
        body.innerHTML = `<label class="field">Aviso que aparece para todos (deixe vazio para tirar)<textarea id="motd" rows="3" maxlength="300"></textarea></label><div class="row"><button class="btn primary" id="motdGo">PUBLICAR AVISO</button></div>`;
        $("#motd", body).value = store.get("holo.motdSeen", "");
        $("#motdGo", body).onclick = async () => { await ask({ op: "adm_motd", text: $("#motd", body).value.trim() }, "adm_done"); toast("Aviso publicado", "ok"); };
      }
    } catch (e) { body.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }

  // ------------------------------------------------------------------ diálogos
  function roomDialog(create) {
    modal(`<h2>${create ? "Criar sala" : "Entrar em sala com senha"}</h2>
      <label class="field">Nome da sala<input id="rn" maxlength="40" placeholder="ex.: Ikebukuro"></label>
      ${create ? '<label class="field">Assunto (opcional)<input id="rt" maxlength="140" placeholder="do que se fala aqui"></label>' : ""}
      <label class="field">Senha ${create ? "(opcional: com senha, a sala não aparece na lista)" : ""}<div class="row"><input id="rp" type="text" autocomplete="off" spellcheck="false" placeholder="${create ? "sem senha" : "senha da sala"}"><button class="btn" type="button" id="gen">GERAR</button></div></label>
      ${create ? '<label class="check"><input type="checkbox" id="rpub" checked> Mostrar na lista de salas públicas</label>' : ""}
      <label class="field">Histórico ${create ? "" : "(se a sala ainda não existir, você vira o dono)"}<select id="rh">
        <option value="off">Sem histórico: só vê quem está na sala na hora</option><option value="1d">Guardar 1 dia</option><option value="7d" selected>Guardar 7 dias</option>
        <option value="30d">Guardar 30 dias</option><option value="forever">Guardar sempre (as últimas 1000 mensagens)</option></select></label>
      <p class="mute small">Quem cria a sala é o dono: escolhe o histórico, pode mudar depois, e pode tirar ou banir pessoas. O histórico fica no servidor cifrado: ele não lê.</p>
      <p class="mute small">Todos que usarem o mesmo nome e a mesma senha se encontram. A senha nunca sai do seu aparelho: use o GERAR para uma senha forte.</p>
      <div class="err" id="re" hidden></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">${create ? "CRIAR" : "ENTRAR"}</button></div>`, (box, close) => {
      const pub = $("#rpub", box), pw = $("#rp", box);
      const sync = () => { if (pub) { pub.disabled = !!pw.value; if (pw.value) pub.checked = false; } };
      pw.oninput = sync;
      $("#gen", box).onclick = () => { pw.value = C.strongPassword(); sync(); };
      const go = async () => {
        try { await joinRoom($("#rn", box).value, pw.value, pub ? pub.checked : false, create ? $("#rt", box).value.trim() : "", $("#rh", box).value); close(); }
        catch (e) { const er = $("#re", box); er.textContent = e.message; er.hidden = false; }
      };
      $("#go", box).onclick = go;
      box.querySelectorAll("input").forEach((i) => i.onkeydown = (e) => { if (e.key === "Enter") go(); });
    });
  }
  function dmDialog() {
    modal(`<h2>Mensagem privada</h2><label class="field">Nick da pessoa<input id="dn" maxlength="40" spellcheck="false" autocapitalize="off"></label><div class="err" id="de" hidden></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">ABRIR</button></div>`, (box, close) => {
      const go = async () => { try { await openDm($("#dn", box).value); close(); } catch (e) { const er = $("#de", box); er.textContent = e.message; er.hidden = false; } };
      $("#go", box).onclick = go; $("#dn", box).onkeydown = (e) => { if (e.key === "Enter") go(); };
    });
  }
  function exportDialog() {
    modal(`<h2>Backup da chave</h2><p>A chave prova que o nick <b>${esc(S.id.nick)}</b> é seu. Sem ela (navegador limpo, outro aparelho) você perde o nick.</p>
      <label class="field">Senha do backup<input id="p1" type="password" autocomplete="new-password"></label><label class="field">Repita<input id="p2" type="password" autocomplete="new-password"></label>
      <p class="mute small">O arquivo sai protegido por essa senha (Argon2id). Ele também funciona no app antigo do Holo e no módulo da Arasaka Central.</p><div class="err" id="xe" hidden></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">SALVAR ARQUIVO</button></div>`, (box, close) => {
      $("#go", box).onclick = () => {
        const a = $("#p1", box).value, b = $("#p2", box).value, er = $("#xe", box);
        if (a.length < 8) { er.textContent = "Use pelo menos 8 caracteres"; er.hidden = false; return; }
        if (a !== b) { er.textContent = "As senhas não batem"; er.hidden = false; return; }
        $("#go", box).disabled = true; $("#go", box).textContent = "PROTEGENDO...";
        setTimeout(() => {
          try { download(`holo-${S.id.nick}.key`, C.exportKey(S.id, a)); store.set("holo.backupDone", true); $("#banner").hidden = true; close(); toast("Backup salvo. Guarde o arquivo e a senha.", "ok"); }
          catch (e) { er.textContent = "Não deu para proteger a chave neste navegador: " + e.message; er.hidden = false; $("#go", box).disabled = false; }
        }, 30);
      };
    });
  }
  // backup da chave (arquivo do app antigo ou exportado): devolve a identidade, sem gravar nada
  async function importFlow(text) {
    text = text || await readFile();
    if (!text) return null;
    let pw = "";
    if (C.needsPassword(text)) {
      pw = await new Promise((resolve) => modal(`<h2>Senha do backup</h2><label class="field">Senha<input id="ip" type="password"></label><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">ABRIR</button></div>`, (box, close) => {
        const go = () => { const v = $("#ip", box).value; close(); resolve(v); };
        $("#go", box).onclick = go; $("#ip", box).onkeydown = (e) => { if (e.key === "Enter") go(); };
      }, { onClose: () => resolve(pw || null) }));
      if (pw == null) return null;
    }
    return C.importKey(text, pw);
  }
  const working = (b, on, text) => { if (!b) return; if (on) { b.dataset.t = b.textContent; b.textContent = text || "AGUARDE..."; b.disabled = true; } else { b.textContent = b.dataset.t || b.textContent; b.disabled = false; } };
  const idle = () => new Promise((r) => setTimeout(r, 30));       // deixa a tela mostrar o "aguarde" antes do Argon2id
  // conta: troca de senha (a chave de conversa continua a mesma)
  function passwordDialog() {
    modal(`<h2>Trocar a senha</h2><label class="field">Senha atual<input id="p0" type="password" autocomplete="current-password"></label>
      <label class="field">Nova senha<input id="p1" type="password" autocomplete="new-password"></label><label class="field">Repita<input id="p2" type="password" autocomplete="new-password"></label>
      <div class="err" id="pe" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">TROCAR</button></div>`, (box, close) => {
      const er = (t) => { $("#pe", box).textContent = t; $("#pe", box).hidden = !t; };
      $("#go", box).onclick = async () => {
        const p0 = $("#p0", box).value, p1 = $("#p1", box).value;
        if (p1.length < 8) return er("A nova senha precisa de pelo menos 8 caracteres");
        if (p1 !== $("#p2", box).value) return er("As senhas não batem");
        working($("#go", box), true); await idle();
        try {
          const pre = await transport({ op: "prelogin", nick: S.id.nick });
          const old = C.accountKeys(p0, pre.salt), salt = C.newSalt(), nk = C.accountKeys(p1, salt);
          const r = await ask({ op: "set_password", old: old.auth, salt, auth: nk.auth, box: C.sealSeed(S.id.seed, nk.enc) }, "password_set");
          if (r.op === "error") throw new Error(r.msg);
          close(); toast("Senha trocada", "ok");
        } catch (e) { er(e.message); working($("#go", box), false); }
      };
    });
  }
  // pergunta ao servidor e espera a resposta (que chega como evento)
  const waiting = [];
  function ask(msg, op, ms = 10000) {
    return new Promise((resolve, reject) => {
      const w = { op, resolve };
      waiting.push(w);
      S.net.send(msg);
      setTimeout(() => { const i = waiting.indexOf(w); if (i >= 0) { waiting.splice(i, 1); reject(new Error("o servidor não respondeu")); } }, ms);
    });
  }
  function answer(ev) {
    const i = waiting.findIndex((w) => w.op === ev.op || (ev.op === "error" && !["offline", "rate", "banned"].includes(ev.code)));
    if (i < 0) return false;
    waiting.splice(i, 1)[0].resolve(ev);
    return true;
  }
  const inviteLink = (code) => SERVER.replace(/[?#].*$/, "") + "#convite=" + encodeURIComponent(code);
  function invitesDialog() {
    const draw = async (box) => {
      const list = $("#ivList", box);
      try {
        const r = await ask({ op: "invites" }, "invites");
        const st = { open: "aberto", used: "usado", revoked: "cancelado", expired: "expirou" };
        list.innerHTML = r.list.length ? r.list.map((i) => `<div class="inv ${i.state}"><code>${esc(i.code)}</code><span class="grow">${esc(st[i.state])}${i.usedBy ? " por <b>" + esc(i.usedBy) + "</b>" : ""}${i.state === "open" ? " · vale até " + fmtDay(i.exp * 1000) : ""}</span>
          ${i.state === "open" ? `<button class="btn sm" data-copy="${esc(i.code)}">COPIAR LINK</button><button class="btn sm ghost" data-del="${esc(i.code)}">CANCELAR</button>` : ""}</div>`).join("") : '<p class="mute">Nenhum convite ainda.</p>';
        list.querySelectorAll("[data-copy]").forEach((b) => b.onclick = () => navigator.clipboard.writeText(inviteLink(b.dataset.copy)).then(() => toast("Link do convite copiado", "ok")));
        list.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => { await ask({ op: "invite_del", code: b.dataset.del }, "invite_deleted"); draw(box); });
      } catch (e) { list.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    };
    modal(`<h2>Convites</h2><p class="mute">Só entra quem recebe um convite de quem já tem conta. Cada convite vale para uma pessoa, por 7 dias. Você responde por quem convida.</p>
      <div class="row"><button class="btn primary" id="ivNew">GERAR CONVITE</button><span class="mute small" id="ivLimit"></span></div>
      <div class="inv-new" id="ivShow" hidden></div><div class="side-title" style="padding-left:0">MEUS CONVITES</div><div id="ivList"><div class="spin-s">carregando...</div></div>
      <div class="row end"><button class="btn" data-close>Fechar</button></div>`, (box) => {
      if (!S.admin) $("#ivLimit", box).textContent = "até 5 abertos ao mesmo tempo";
      $("#ivNew", box).onclick = async () => {
        try {
          const r = await ask({ op: "invite_new" }, "invite");
          if (r.op === "error") return toast(r.msg, "err");
          const link = inviteLink(r.code);
          const show = $("#ivShow", box);
          show.hidden = false;
          show.innerHTML = `<div class="code">${esc(r.code)}</div><div class="row"><input readonly value="${esc(link)}"><button class="btn" id="ivCopy">COPIAR LINK</button></div><small class="mute">Mande o link (ou o código) para a pessoa. Ela abre, escolhe o nick e a senha e pronto.</small>`;
          $("#ivCopy", box).onclick = () => navigator.clipboard.writeText(link).then(() => toast("Link copiado", "ok"));
          draw(box);
        } catch (e) { toast(e.message, "err"); }
      };
      draw(box);
    }, { wide: true });
  }
  // ------------------------------------------------------------------ configurações (página com abas)
  function settingsDialog(tab) { if (tab) S.setTab = tab; select("settings"); closeDrawers(); }
  const SET_TABS = [["conta", "Conta e segurança"], ["perfil", "Perfil"], ["convites", "Convites"], ["avisos", "Avisos e calls"], ["privacidade", "Privacidade"]];
  async function renderSettings(v) {
    const tab = S.setTab || "conta";
    v.innerHTML = `<div class="settings"><nav class="set-tabs">${SET_TABS.map(([k, t]) => `<button class="${k === tab ? "on" : ""}" data-st="${k}">${t}</button>`).join("")}</nav><div class="set-body" id="setBody"></div></div>`;
    v.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => { S.setTab = b.dataset.st; renderSettings(v); });
    const body = $("#setBody", v);
    if (tab === "conta") return settingsAccount(body);
    if (tab === "perfil") return settingsProfile(body);
    if (tab === "convites") return settingsInvites(body);
    if (tab === "avisos") return settingsAlerts(body);
    return settingsPrivacy(body);
  }
  // Conta e segurança: e-mail (com o campo na tela), senha, duas etapas, backup da chave
  async function settingsAccount(body) {
    body.innerHTML = '<p class="mute">carregando...</p>';
    let me;
    try { me = S.me = await ask({ op: "me" }, "me"); } catch (e) { body.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const status = me.email_ok ? '<span class="pill ok">confirmado</span>' : me.email ? '<span class="pill warn">não confirmado</span>' : '<span class="pill bad">sem e-mail</span>';
    body.innerHTML = `
      <section class="set-card"><h3>E-mail ${status}</h3>
        <p class="mute">${me.email ? `Atual: <b>${esc(me.email_full || me.email)}</b>. ` : ""}É por ele que você recupera a conta em <b>Esqueci a senha</b>. ${me.email_ok ? "" : "Sem e-mail confirmado, quem esquece a senha perde a conta."}</p>
        <div class="row"><input id="setMail" type="email" maxlength="120" autocomplete="email" placeholder="${me.email ? "novo e-mail" : "seu@email.com"}"><button class="btn primary" id="setMailGo">${me.email ? "TROCAR E-MAIL" : "CADASTRAR E-MAIL"}</button></div>
        <div class="row" id="setCodeRow" ${me.email && !me.email_ok && me.email_pending ? "" : "hidden"}><input id="setCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="código de 6 dígitos que chegou no e-mail"><button class="btn primary" id="setCodeGo">CONFIRMAR</button>${me.email && !me.email_ok ? '<button class="btn ghost" id="setResend">REENVIAR CÓDIGO</button>' : ""}</div>
        <div class="err" id="setMailErr" hidden></div></section>
      <section class="set-card"><h3>Senha</h3>
        <p class="mute">A senha nunca sai deste aparelho: ela protege a sua chave de conversa, guardada cifrada no servidor.</p>
        <div class="grid3"><label class="field">Senha atual<input id="pw0" type="password" autocomplete="current-password"></label><label class="field">Nova senha<input id="pw1" type="password" autocomplete="new-password"></label><label class="field">Repita<input id="pw2" type="password" autocomplete="new-password"></label></div>
        <div class="row"><button class="btn" id="pwGo">TROCAR SENHA</button></div><div class="err" id="pwErr" hidden></div></section>
      <section class="set-card"><h3>Verificação em duas etapas ${me.totp ? '<span class="pill ok">ligada</span>' : '<span class="pill">desligada</span>'}</h3>
        <p class="mute">${me.totp ? `Ao entrar (e ao recuperar a conta), o HOLO pede o código do app autenticador. Restam <b>${me.backup_left}</b> códigos reserva.` : "Com ela ligada, quem descobrir a sua senha ainda precisa do código do seu celular (Google Authenticator, Microsoft Authenticator, Authy, 2FAS...)."}</p>
        <div class="row"><button class="btn ${me.totp ? "danger" : "primary"}" id="tfGo">${me.totp ? "DESLIGAR DUAS ETAPAS" : "LIGAR DUAS ETAPAS"}</button>${me.totp ? '<span class="mute small">Para gerar novos códigos reserva, desligue e ligue de novo.</span>' : ""}</div></section>
      <section class="set-card"><h3>Chave de conversa</h3>
        <p class="mute">Impressão digital: <span class="fp">${esc(S.id.fp)}</span>. Mostre para quem quiser conferir que fala com você.</p>
        <div class="row"><button class="btn" id="bkGo">BAIXAR BACKUP DA CHAVE</button><span class="mute small">Cópia extra, protegida por senha. Também abre no app antigo.</span></div></section>`;
    const mailErr = (t) => { $("#setMailErr", body).textContent = t || ""; $("#setMailErr", body).hidden = !t; };
    const sendCode = async (email) => {
      const r = await ask({ op: "email_set", email }, "email_sent");
      if (r.op === "error") return mailErr(r.msg);
      mailErr(""); $("#setCodeRow", body).hidden = false; $("#setCode", body).focus();
      toast("Código enviado para " + r.email + ". Veja também o spam.", "ok");
    };
    $("#setMailGo", body).onclick = async () => {
      const e = $("#setMail", body).value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return mailErr("Digite um e-mail válido");
      working($("#setMailGo", body), true, "ENVIANDO..."); try { await sendCode(e); } catch (x) { mailErr(x.message); } working($("#setMailGo", body), false);
    };
    $("#setMail", body).onkeydown = (e) => { if (e.key === "Enter") $("#setMailGo", body).click(); };
    $("#setCodeGo", body).onclick = async () => {
      const r = await ask({ op: "email_verify", code: $("#setCode", body).value.trim() }, "email_ok");
      if (r.op === "error") return mailErr(r.msg);
      toast("E-mail confirmado: " + r.email, "ok"); $("#banner").hidden = true; settingsAccount(body);
    };
    $("#setCode", body).onkeydown = (e) => { if (e.key === "Enter") $("#setCodeGo", body).click(); };
    const rs = $("#setResend", body);
    if (rs) rs.onclick = () => mailErr("Para reenviar, digite o e-mail de novo no campo acima e clique em " + (me.email ? "TROCAR E-MAIL" : "CADASTRAR E-MAIL") + ".");
    $("#pwGo", body).onclick = async () => {
      const er = (t) => { $("#pwErr", body).textContent = t || ""; $("#pwErr", body).hidden = !t; };
      const p0 = $("#pw0", body).value, p1 = $("#pw1", body).value;
      if (p1.length < 8) return er("A nova senha precisa de pelo menos 8 caracteres");
      if (p1 !== $("#pw2", body).value) return er("As senhas não batem");
      working($("#pwGo", body), true, "TROCANDO..."); await idle();
      try {
        const pre = await transport({ op: "prelogin", nick: S.id.nick });
        const old = C.accountKeys(p0, pre.salt), salt = C.newSalt(), nk = C.accountKeys(p1, salt);
        const r = await ask({ op: "set_password", old: old.auth, salt, auth: nk.auth, box: C.sealSeed(S.id.seed, nk.enc) }, "password_set");
        if (r.op === "error") throw new Error(r.msg);
        toast("Senha trocada", "ok"); ["#pw0", "#pw1", "#pw2"].forEach((i) => { $(i, body).value = ""; }); er("");
      } catch (e) { er(e.message); }
      working($("#pwGo", body), false);
    };
    $("#tfGo", body).onclick = () => totpDialog().catch((e) => toast(e.message, "err"));
    $("#bkGo", body).onclick = () => exportDialog();
  }
  function settingsProfile(body) {
    let prof = { ...S.profile };
    body.innerHTML = `<section class="set-card"><h3>Perfil</h3>
      <div class="me-big" id="pfPrev"></div>
      <div class="field">Avatar<div class="avatars" id="sAv"></div></div><div class="field">Cor do nick<div class="colors" id="sCo"></div></div>
      <div class="row"><button class="btn primary" id="sProf">SALVAR PERFIL</button><span class="mute small">Vale em qualquer aparelho em que você entrar.</span></div></section>`;
    const draw = () => {
      $("#pfPrev", body).innerHTML = `${avatar(prof.a, prof.c, S.id.nick)}<div><b style="color:${esc(prof.c)}">${esc(S.id.nick)}</b><small>${S.admin ? "ADMINISTRADOR" : "conta"}</small></div>`;
      $("#sAv", body).innerHTML = AV.list.map((n, i) => `<button type="button" class="avb ${i === prof.a ? "on" : ""}" data-a="${i}" title="${esc(n)}">${AV.svg(i, prof.c)}</button>`).join("");
      $("#sCo", body).innerHTML = AV.COLORS.map((c) => `<button type="button" class="cob ${c === prof.c ? "on" : ""}" data-c="${c}" style="--c:${c}"></button>`).join("");
      body.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => { prof.a = +b.dataset.a; draw(); });
      body.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => { prof.c = b.dataset.c; draw(); });
    };
    draw();
    $("#sProf", body).onclick = async () => {
      try { await ask({ op: "set_profile", a: prof.a, c: prof.c }, "profile_set"); S.profile = prof; store.set("holo.profile", prof); S.net.profile = prof; renderMe(); toast("Perfil salvo", "ok"); }
      catch (e) { toast(e.message, "err"); }
    };
  }
  function settingsInvites(body) {
    body.innerHTML = `<section class="set-card"><h3>Convites</h3><p class="mute">Só entra quem recebe um convite de quem já tem conta. Cada convite vale para uma pessoa, por 7 dias.${S.admin ? "" : " Até 5 abertos ao mesmo tempo."}</p>
      <div class="row"><button class="btn primary" id="ivOpen">GERAR E VER CONVITES</button></div></section>`;
    $("#ivOpen", body).onclick = () => invitesDialog();
  }
  function settingsAlerts(body) {
    body.innerHTML = `<section class="set-card"><h3>Avisos</h3>
        <label class="check"><input type="checkbox" id="sSound" ${S.settings.sound ? "checked" : ""}> Som de mensagem</label>
        <label class="check"><input type="checkbox" id="sNotif" ${S.settings.notify ? "checked" : ""}> Notificação quando a janela estiver em segundo plano</label></section>
      <section class="set-card"><h3>Calls</h3>
        <label class="field">Quem pode me ligar<select id="sCalls"><option value="contacts">Quem está nas minhas salas ou já falou comigo no privado</option><option value="all">Qualquer pessoa</option><option value="none">Ninguém</option></select></label>
        <label class="check"><input type="checkbox" id="sRelay" ${store.get("holo.relayOnly", false) ? "checked" : ""}> Esconder meu IP nas calls (só funciona se o servidor tiver TURN)</label></section>
      ${MODULE ? `<section class="set-card"><h3>Servidor</h3><div class="row"><input id="sSrv" value="${esc(SERVER)}" spellcheck="false"><button class="btn" id="sSrvGo">TROCAR</button></div></section>` : ""}`;
    $("#sCalls", body).value = S.settings.calls;
    $("#sSound", body).onchange = (e) => { S.settings.sound = e.target.checked; saveSettings(); };
    $("#sNotif", body).onchange = async (e) => { if (e.target.checked && window.Notification && Notification.permission !== "granted") { const p = await Notification.requestPermission(); if (p !== "granted") { e.target.checked = false; return toast("O navegador não permitiu notificações", "err"); } } S.settings.notify = e.target.checked; saveSettings(); };
    $("#sCalls", body).onchange = (e) => { S.settings.calls = e.target.value; saveSettings(); };
    $("#sRelay", body).onchange = (e) => store.set("holo.relayOnly", e.target.checked);
    const sg = $("#sSrvGo", body);
    if (sg) sg.onclick = () => { let u = $("#sSrv", body).value.trim(); if (!/^https?:\/\//.test(u)) u = "https://" + u; if (!u.endsWith("/")) u += "/"; store.set("holo.server", u); for (const k of ["holo.id", "holo.rooms", "holo.dms", "holo.dmlog"]) store.del(k); location.reload(); };
  }
  function settingsPrivacy(body) {
    body.innerHTML = `<section class="set-card"><h3>Sair da conta</h3><p class="mute">Apaga a chave, as salas salvas e as conversas deste aparelho. Para voltar, entre com nick e senha.</p>
        <div class="row"><button class="btn" id="sLogout">SAIR DA CONTA</button></div></section>
      <section class="set-card"><h3>Pânico</h3><p class="mute">Sai da call e de todas as salas e apaga as conversas e salas salvas neste aparelho, sem sair da conta. Atalho: <code>Ctrl+Shift+X</code>.</p>
        <div class="row"><button class="btn danger" id="sPanic">PÂNICO</button></div></section>
      <p class="mute small">ARASAKA HOLO ${VERSION}</p>`;
    $("#sLogout", body).onclick = () => logout();
    $("#sPanic", body).onclick = () => panic();
  }
  async function logout() {
    if (S.net) await S.net.stop();
    for (const k of ["holo.id", "holo.rooms", "holo.dms", "holo.dmlog", "holo.pins"]) store.del(k);
    location.hash = ""; location.reload();
  }
  function showBanner(html, kind = "") {
    const b = $("#banner");
    b.className = "banner " + kind;
    b.innerHTML = html + '<button class="mini" id="bnX" title="Fechar">✕</button>';
    b.hidden = false;
    $("#bnX").onclick = () => { b.hidden = true; };
  }
  async function reconnect() { if (S.net) { await S.net.stop(); S.net.start(); } }

  // ------------------------------------------------------------------ recuperar a conta pelo e-mail
  function recoverDialog(nick0, remember) {
    let nick = nick0 || "";
    const step1 = () => modal(`<h2>Esqueci a senha</h2><p class="mute">Enviamos um código para o e-mail confirmado da conta.</p>
      <label class="field">Nick<input id="rn" value="${esc(nick)}" spellcheck="false" autocapitalize="off"></label><div class="err" id="re" hidden></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">ENVIAR CÓDIGO</button></div>`, (box, close) => {
      $("#go", box).onclick = async () => {
        nick = $("#rn", box).value.trim();
        if (!nick) return;
        working($("#go", box), true, "ENVIANDO...");
        try { const r = await transport({ op: "recover_start", nick }); if (r.op === "error") throw new Error(r.msg); close(); step2(r.msg); }
        catch (e) { $("#re", box).textContent = e.message; $("#re", box).hidden = false; working($("#go", box), false); }
      };
    });
    const step2 = (msg) => modal(`<h2>Nova senha</h2><p class="mute">${esc(msg)} Veja também a caixa de spam.</p>
      <label class="field">Código do e-mail<input id="rc" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
      <label class="field">Nova senha<input id="rp1" type="password" autocomplete="new-password"></label><label class="field">Repita<input id="rp2" type="password" autocomplete="new-password"></label>
      <label class="field" id="roBox" hidden>Código de duas etapas<input id="ro" inputmode="numeric" maxlength="12" placeholder="6 dígitos do app (ou um código reserva)"></label>
      <p class="mute small">Ao recuperar, a conta ganha uma <b>chave de conversa nova</b>. O nick, as salas e os contatos continuam, mas as mensagens privadas antigas guardadas cifradas deixam de abrir, e os seus contatos veem o aviso de que você recuperou a conta.</p>
      <div class="err" id="re" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">RECUPERAR</button></div>`, (box, close) => {
      const er = (t) => { $("#re", box).textContent = t; $("#re", box).hidden = !t; };
      $("#go", box).onclick = async () => {
        const p1 = $("#rp1", box).value;
        if (p1.length < 8) return er("A senha precisa de pelo menos 8 caracteres");
        if (p1 !== $("#rp2", box).value) return er("As senhas não batem");
        working($("#go", box), true, "RECUPERANDO..."); await idle();
        try {
          const id = C.identityFromSeed(nick, C.newSeed()), salt = C.newSalt(), k = C.accountKeys(p1, salt);
          const otp = $("#roBox", box).hidden ? "" : $("#ro", box).value.trim();
          const r = await transport({ op: "recover_finish", nick, code: $("#rc", box).value.trim(), pk: id.pkB64, salt, auth: k.auth, box: C.sealSeed(id.seed, k.enc), sig: C.recoverSignature(id, HOST), ...(otp ? { otp } : {}) });
          if (r.op === "error" && r.code === "need_2fa") { $("#roBox", box).hidden = false; $("#ro", box).focus(); working($("#go", box), false); return er(r.msg); }
          if (r.op === "error") throw new Error(r.msg);
          const final = C.identityFromSeed(r.nick, id.seed);
          for (const key of ["holo.dms", "holo.dmlog"]) store.del(key);   // as privadas antigas eram da chave anterior
          close(); remember(final); start(final);
          toast("Conta recuperada: senha nova e chave nova", "ok");
        } catch (e) { er(e.message); working($("#go", box), false); }
      };
    }, { sticky: true });
    step1();
  }
  // e-mail: cadastrar ou trocar (confirma com o código enviado)
  function emailDialog(current) {
    modal(`<h2>E-mail da conta</h2><p class="mute">${current ? "Atual: <b>" + esc(current) + "</b>. " : ""}É por ele que você recupera a conta se esquecer a senha.</p>
      <label class="field">E-mail<input id="em" type="email" maxlength="120" autocomplete="email"></label>
      <div id="emCodeBox" hidden><label class="field">Código enviado<input id="emc" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label></div>
      <div class="err" id="ee" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">ENVIAR CÓDIGO</button></div>`, (box, close) => {
      let sent = false;
      const er = (t) => { $("#ee", box).textContent = t; $("#ee", box).hidden = !t; };
      $("#go", box).onclick = async () => {
        try {
          if (!sent) {
            const r = await ask({ op: "email_set", email: $("#em", box).value.trim() }, "email_sent");
            if (r.op === "error") return er(r.msg);
            sent = true; $("#emCodeBox", box).hidden = false; $("#emc", box).focus(); $("#go", box).textContent = "CONFIRMAR"; er(""); toast("Código enviado para " + r.email, "ok");
          } else {
            const r = await ask({ op: "email_verify", code: $("#emc", box).value.trim() }, "email_ok");
            if (r.op === "error") return er(r.msg);
            close(); toast("E-mail confirmado: " + r.email, "ok"); $("#banner").hidden = true;
          }
        } catch (e) { er(e.message); }
      };
    });
  }
  // depois de entrar: lembra de cadastrar ou confirmar o e-mail
  async function checkAccount() {
    try {
      const me = await ask({ op: "me" }, "me");
      S.me = me;
      if (!me.email || !me.email_ok) {
        showBanner(`<span>${me.email ? `Confirme o seu e-mail (<b>${esc(me.email)}</b>) com o código que enviamos.` : "Cadastre um <b>e-mail</b> para recuperar a conta se esquecer a senha."}</span>` +
          `${me.email && me.email_pending ? '<input id="bnCode" inputmode="numeric" maxlength="6" placeholder="código" style="width:110px"><button class="btn sm primary" id="bnOk">CONFIRMAR</button>' : ""}<button class="btn sm" id="bnMail">${me.email ? "TROCAR / REENVIAR" : "CADASTRAR E-MAIL"}</button>`);
        $("#bnMail").onclick = () => settingsDialog("conta");
        const ok = $("#bnOk");
        if (ok) ok.onclick = async () => { const r = await ask({ op: "email_verify", code: $("#bnCode").value.trim() }, "email_ok"); if (r.op === "error") return toast(r.msg, "err"); $("#banner").hidden = true; toast("E-mail confirmado", "ok"); };
      } else if (me.totp && me.backup_left <= 2) showBanner(`<span>Restam só <b>${me.backup_left}</b> códigos reserva das duas etapas: gere novos em Configurações (desligue e ligue de novo).</span>`);
    } catch {}
  }
  // duas etapas: ligar (QR do app autenticador + códigos reserva) e desligar
  async function totpDialog() {
    const me = await ask({ op: "me" }, "me").catch(() => S.me || {});
    if (me.totp) {
      return modal(`<h2>Desligar as duas etapas</h2><label class="field">Senha<input id="tp" type="password" autocomplete="current-password"></label><label class="field">Código do app (ou reserva)<input id="to" inputmode="numeric" maxlength="12"></label>
        <div class="err" id="te" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn danger" id="go">DESLIGAR</button></div>`, (box, close) => {
        $("#go", box).onclick = async () => {
          working($("#go", box), true); await idle();
          try {
            const pre = await transport({ op: "prelogin", nick: S.id.nick });
            const r = await ask({ op: "totp_disable", auth: C.accountKeys($("#tp", box).value, pre.salt).auth, otp: $("#to", box).value.trim() }, "totp_off");
            if (r.op === "error") throw new Error(r.msg);
            close(); toast("Verificação em duas etapas desligada", "ok");
          } catch (e) { $("#te", box).textContent = e.message; $("#te", box).hidden = false; working($("#go", box), false); }
        };
      });
    }
    const st = await ask({ op: "totp_setup" }, "totp_setup");
    if (st.op === "error") return toast(st.msg, "err");
    let qr = "";
    try { const q = window.qrcode(0, "M"); q.addData(st.uri); q.make(); qr = q.createSvgTag({ cellSize: 5, margin: 3, scalable: true }); } catch {}
    modal(`<h2>Verificação em duas etapas</h2><p class="mute">1. No celular, abra um app autenticador (Google Authenticator, Microsoft Authenticator, Authy, 2FAS...) e leia o QR code.</p>
      <div class="qr">${qr}</div><p class="mute small">Sem câmera? Digite a chave no app: <code class="sel">${esc(st.secret.match(/.{1,4}/g).join(" "))}</code></p>
      <label class="field">2. Digite o código de 6 dígitos que o app mostra<input id="tc" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
      <div class="err" id="te" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">LIGAR</button></div>`, (box, close) => {
      $("#go", box).onclick = async () => {
        const r = await ask({ op: "totp_enable", code: $("#tc", box).value.trim() }, "totp_on");
        if (r.op === "error") { $("#te", box).textContent = r.msg; $("#te", box).hidden = false; return; }
        close();
        modal(`<h2>Pronto: duas etapas ligadas</h2><p>Guarde estes <b>códigos reserva</b> num lugar seguro. Cada um vale uma vez, para entrar se você perder o celular:</p>
          <div class="backup">${r.backup.map((c) => `<code>${esc(c)}</code>`).join("")}</div>
          <div class="row end"><button class="btn" id="cp">COPIAR</button><button class="btn" id="dl">BAIXAR .TXT</button><button class="btn primary" data-close>JÁ GUARDEI</button></div>`, (b2) => {
          const txt = "ARASAKA HOLO - codigos reserva de " + S.id.nick + "\n\n" + r.backup.join("\n") + "\n\nCada codigo vale uma vez.\n";
          $("#cp", b2).onclick = () => navigator.clipboard.writeText(txt).then(() => toast("Copiados", "ok"));
          $("#dl", b2).onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt], { type: "text/plain" })); a.download = `holo-codigos-reserva-${S.id.nick}.txt`; document.body.appendChild(a); a.click(); a.remove(); };
        }, { sticky: true });
      };
    });
  }

  // ------------------------------------------------------------------ entrada: entrar com nick e senha, ou criar conta com convite
  function gate() {
    $("#gate").hidden = false; $("#app").hidden = true;
    $("#serverName").textContent = HOST;
    $("#statusLink").href = SERVER + "?status";
    if (MODULE) { $("#centralBox").hidden = true; $("#serverBtn").hidden = false; $("#statusLink").parentElement.hidden = true; document.body.classList.add("module"); }
    else centralDownload();
    const saved = store.get("holo.id", null);
    let prof = { ...S.profile }, imported = null, tab = "in";
    const err = (t) => { const e = $("#loginErr"); e.textContent = t || ""; e.hidden = !t; };
    const draw = () => {
      $("#avPick").innerHTML = AV.list.map((n, i) => `<button type="button" class="avb ${i === prof.a ? "on" : ""}" data-a="${i}" title="${esc(n)}">${AV.svg(i, prof.c)}</button>`).join("");
      $("#colorPick").innerHTML = AV.COLORS.map((c) => `<button type="button" class="cob ${c === prof.c ? "on" : ""}" data-c="${c}" style="--c:${c}" title="${c}"></button>`).join("");
      document.querySelectorAll("#avPick [data-a]").forEach((b) => b.onclick = () => { prof.a = +b.dataset.a; draw(); });
      document.querySelectorAll("#colorPick [data-c]").forEach((b) => b.onclick = () => { prof.c = b.dataset.c; draw(); });
      $("#upNick").style.color = prof.c;
    };
    const show = (t) => {
      tab = t; err("");
      document.querySelectorAll("#gateTabs [data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
      $("#known").hidden = t !== "known"; $("#paneIn").hidden = t !== "in"; $("#paneUp").hidden = t !== "up";
      $("#gateTabs").hidden = t === "known";
      const f = t === "in" ? (store.get("holo.lastNick", "") ? $("#inPass") : $("#inNick")) : t === "up" ? ($("#upInvite").value ? $("#upNick") : $("#upInvite")) : null;
      if (f && window.innerWidth > 700) f.focus();
    };
    document.querySelectorAll("#gateTabs [data-t]").forEach((b) => b.onclick = () => show(b.dataset.t));
    $("#inNick").value = store.get("holo.lastNick", "");
    // aparelho lembrado: entra direto
    if (saved) {
      const id = C.identityFromSeed(saved.nick, C.ub64(saved.seed));
      $("#knownNick").textContent = id.nick; $("#knownNick2").textContent = id.nick; $("#knownFp").textContent = id.fp;
      $("#knownAv").outerHTML = `<span class="av" id="knownAv" style="--c:${esc(prof.c)}">${AV.svg(prof.a, prof.c)}</span>`; $("#knownNick").style.color = prof.c;
      $("#goKnown").onclick = (e) => { e.preventDefault(); start(id); };
      $("#switchNick").onclick = () => { store.del("holo.id"); show("in"); };
    }
    // link de convite: ...#convite=CODIGO
    const inv = location.hash.match(/convite=([^&]+)/);
    if (inv) $("#upInvite").value = decodeURIComponent(inv[1]);
    draw();
    show(saved ? "known" : inv ? "up" : "in");
    $("#upNick").oninput = () => { const v = $("#upNick").value.trim(); err(v && !C.validNick(v) ? "Use de 2 a 24 letras ou números (pode ter . _ -), começando com letra ou número" : ""); };
    $("#forgotBtn").onclick = () => recoverDialog($("#inNick").value.trim(), remember);
    $("#importBtn").onclick = async () => {
      try { imported = await importFlow(); if (imported) { $("#upNick").value = imported.nick; $("#upNick").readOnly = true; show("up"); toast(`Chave de ${imported.nick} carregada: agora use um convite e crie a senha`, "ok"); } }
      catch (e) { err(e.message); }
    };
    $("#serverBtn").onclick = () => modal(`<h2>Servidor</h2><label class="field">Endereço<input id="sv" value="${esc(SERVER)}" spellcheck="false"></label><p class="mute small">A rede oficial é ${esc(DEFAULT_SERVER)}. Outro servidor precisa ser um servidor HOLO 2.</p>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">USAR</button></div>`, (box) => {
      $("#go", box).onclick = () => { let u = $("#sv", box).value.trim(); if (!/^https?:\/\//.test(u)) u = "https://" + u; if (!u.endsWith("/")) u += "/"; store.set("holo.server", u); store.del("holo.id"); location.reload(); };
    });
    if (MODULE) legacyOffer((id) => { imported = id; $("#upNick").value = id.nick; $("#upNick").readOnly = true; show("up"); });
    const remember = (id) => { if ($("#remember").checked) store.set("holo.id", { nick: id.nick, seed: C.b64(id.seed) }); store.set("holo.lastNick", id.nick); };
    $("#loginForm").onsubmit = async (e) => {
      e.preventDefault();
      if (tab === "known") return;
      const btn = $(tab === "in" ? "#inGo" : "#upGo");
      try {
        if (tab === "in") {
          const nick = $("#inNick").value.trim(), pw = $("#inPass").value;
          if (!nick || !pw) return err("Digite o nick e a senha");
          working(btn, true, "ENTRANDO..."); await idle();
          const pre = await transport({ op: "prelogin", nick });
          const k = C.accountKeys(pw, pre.salt);
          const otp = $("#inOtpBox").hidden ? "" : $("#inOtp").value.trim();
          const r = await transport({ op: "login", nick, auth: k.auth, ...(otp ? { otp } : {}) });
          if (r.op === "error" && r.code === "need_2fa") { $("#inOtpBox").hidden = false; $("#inOtp").focus(); working(btn, false); return err("Esta conta usa verificação em duas etapas: digite o código do app autenticador."); }
          if (r.op === "error") throw new Error(r.msg);
          let seed;
          try { seed = C.openSeed(r.box, k.enc); } catch { throw new Error("nick ou senha errados"); }
          const id = C.identityFromSeed(r.nick, seed);
          if (id.pkB64 !== r.pk) throw new Error("a chave guardada não confere: fale com um administrador");
          if (r.profile) { S.profile = { a: r.profile.a | 0, c: r.profile.c || S.profile.c }; store.set("holo.profile", S.profile); }
          remember(id); start(id);
        } else {
          const code = C.normInvite($("#upInvite").value), nick = $("#upNick").value.trim(), pw = $("#upPass").value;
          if (!code) return err("Cole o código do convite que você recebeu");
          if (!C.validNick(nick)) return err("Escolha um nick: 2 a 24 letras ou números (pode ter . _ -)");
          if (pw.length < 8) return err("A senha precisa de pelo menos 8 caracteres");
          if (pw !== $("#upPass2").value) return err("As senhas não batem");
          const email = $("#upEmail").value.trim();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err("Informe um e-mail: é por ele que você recupera a conta se esquecer a senha");
          working(btn, true, "CRIANDO A CONTA..."); await idle();
          const id = imported && low(imported.nick) === low(nick) ? imported : C.identityFromSeed(nick, C.newSeed());
          const salt = C.newSalt(), k = C.accountKeys(pw, salt);
          const r = await transport({ op: "register", invite: code, nick, pk: id.pkB64, salt, auth: k.auth, box: C.sealSeed(id.seed, k.enc), sig: C.registerSignature(id, code, HOST), avatar: prof.a, color: prof.c, email });
          if (r.op === "error") throw new Error(r.msg);
          S.profile = prof; store.set("holo.profile", prof);
          if (location.hash.includes("convite=")) history.replaceState(null, "", location.pathname);
          const final = C.identityFromSeed(r.nick, id.seed);
          remember(final); start(final);
          toast((r.admin ? "Conta criada. Você é administrador desta rede." : "Conta criada. Bem-vindo ao HOLO!") + (r.email_sent ? ` Enviamos um código para ${r.email}.` : ""), "ok");
        }
      } catch (x) { err(x.message); working(btn, false); }
    };
  }
  // módulo da Central: oferece o nick do app antigo (a chave do Holo 1.x neste PC)
  async function legacyOffer(use) {
    try {
      const r = await window.piphin.invoke("legacyIdentity");
      if (!r.ok || !r.data) return;
      const old = JSON.parse(r.data);
      const b = $("#legacyBtn");
      b.textContent = `Criar a conta com o meu nick do Holo antigo: ${old.nick}`; b.hidden = false;
      b.onclick = async () => { try { const id = await importFlow(r.data); if (id) use(id); } catch (e) { toast(e.message, "err"); } };
    } catch {}
  }
  // site: botão de download da Arasaka Central com o arquivo certo para o sistema
  async function centralDownload() {
    const os = /Windows/i.test(navigator.userAgent) ? "win" : /Linux|X11/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent) ? "linux" : /Mac/i.test(navigator.userAgent) ? "mac" : /Android|iPhone|iPad/i.test(navigator.userAgent) ? "phone" : "other";
    const main = $("#dlMain"), info = $("#dlInfo");
    if (os === "phone") { main.textContent = "A Central é para PC"; info.innerHTML = "No celular, use o Holo direto aqui pelo navegador. A Arasaka Central roda no Windows e no Linux."; }
    if (os === "mac") info.innerHTML = "Ainda não há versão para macOS: use o Holo aqui pelo navegador.";
    try {
      const r = await fetch("https://api.github.com/repos/Ruiso-Outside/ArasakaCentral/releases/latest", { headers: { accept: "application/vnd.github+json" }, credentials: "omit", referrerPolicy: "no-referrer" });
      if (!r.ok) return;
      const rel = await r.json();
      const asset = (re) => (rel.assets || []).find((a) => re.test(a.name));
      const win = asset(/win-x64\.zip$/i), lin = asset(/linux-x64\.tar\.gz$/i);
      const ver = String(rel.tag_name || "").replace(/^v/, "");
      if (os === "win" && win) { main.href = win.browser_download_url; main.textContent = `BAIXAR PARA WINDOWS · ${ver}`; info.innerHTML = `${(win.size / 1048576).toFixed(0)} MB · extraia o .zip e abra <b>Arasaka Central</b>. Depois, em Explorar, instale o <b>Holo</b>.`; }
      else if (os === "linux" && lin) { main.href = lin.browser_download_url; main.textContent = `BAIXAR PARA LINUX · ${ver}`; info.innerHTML = `${(lin.size / 1048576).toFixed(0)} MB · extraia e rode <code>./install.sh</code>. Depois, em Explorar, instale o <b>Holo</b>.`; }
      else if (ver && os !== "phone") main.textContent = `BAIXAR A CENTRAL · ${ver}`;
    } catch {}
  }

  async function start(id) {
    S.id = id;
    $("#gate").hidden = true; $("#app").hidden = false;
    document.body.classList.remove("booting");
    renderMe();
    for (const r of store.get("holo.rooms", [])) { try { const ch = roomChannel(r.name, r.pw, r.pub); ch.topic = r.topic || ""; } catch {} }
    const log = store.get("holo.dmlog", {});
    for (const d of store.get("holo.dms", [])) { const ch = dmChannel(d.nick, d.pk); ch.msgs = (log[low(d.nick)] || []).filter((m) => !m.exp || m.exp > Date.now()); }
    S.net = new window.HoloNet.HoloNet({
      transport, host: HOST, identity: id, profile: S.profile, registered: true,
      onEvent, onState: (state, info) => {
        S.state = state; renderConn();
        const b = $("#banner");
        if (state === "refused") {
          b.className = "banner"; b.innerHTML = `<span>${esc(info.text)}</span><button class="btn sm" id="bnOut">${info.code === "key_changed" ? "ENTRAR DE NOVO" : "SAIR"}</button>`;
          b.hidden = false; $("#bnOut").onclick = () => logout();
        } else if (state === "offline") { $("#meState").textContent = "sem conexão: " + (info && info.text || ""); }
        else if (state === "login" && info) toast(info.text);
      },
    });
    for (const ch of S.chans.values()) if (ch.kind === "room") { S.net.rooms.add(ch.rid); S.net.fresh.add(ch.rid); } // abrir a página traz o histórico das salas salvas
    S.net.start();
    select("lobby");
    const pending = store.get("holo.pendingRoom", "");
    if (pending) { store.del("holo.pendingRoom"); joinRoom(pending, "", false).catch((e) => toast(e.message, "err")); }
  }

  // ------------------------------------------------------------------ teclado, campo de mensagem, autodestruição
  function bindStatic() {
    const input = $("#input");
    $("#composer").onsubmit = (e) => { e.preventDefault(); const t = input.value; if (!t.trim()) return; send(t); input.value = ""; input.style.height = ""; };
    input.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#composer").requestSubmit(); } };
    input.oninput = () => { input.style.height = ""; input.style.height = Math.min(160, input.scrollHeight) + "px"; };
    $("#navLobby").onclick = () => { select("lobby"); closeDrawers(); };
    $("#navAdmin").onclick = () => { select("admin"); closeDrawers(); };
    $("#newRoomBtn").onclick = () => roomDialog(true);
    $("#newDmBtn").onclick = dmDialog;
    $("#meCard").onclick = () => settingsDialog("conta");
    $("#scrim").onclick = closeDrawers;
    document.addEventListener("keydown", (e) => {
      if (!S.net) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey && e.shiftKey && k === "x") { e.preventDefault(); panic(); }
      else if (e.ctrlKey && k === "j") { e.preventDefault(); roomDialog(true); }
      else if (e.ctrlKey && k === "d") { e.preventDefault(); dmDialog(); }
      else if (e.ctrlKey && k === "m" && calls.active()) { e.preventDefault(); calls.toggleMute(); }
      else if (e.key === "Escape" && !$("#modal").hidden) { $("#modal").hidden = true; }
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { const ch = S.chans.get(S.cur); if (ch) { ch.unread = 0; renderLists(); } } });
    // contagem da autodestruição e lista de salas atualizada
    setInterval(() => {
      const now = Date.now();
      let gone = false;
      for (const ch of S.chans.values()) { const before = ch.msgs.length; ch.msgs = ch.msgs.filter((m) => !m.exp || m.exp > now); if (ch.msgs.length !== before) { gone = true; if (ch.kind === "dm") saveDms(); } }
      if (gone) renderView();
      else document.querySelectorAll("[data-exp]").forEach((el) => { el.textContent = "⏳ " + Math.max(0, Math.ceil((+el.dataset.exp - now) / 1000)) + "s"; });
      if (calls.active()) renderCallbar();
    }, 1000);
    setInterval(() => { if (S.net && S.cur === "lobby" && !document.hidden) S.net.send({ op: "rooms" }); }, 30000);
    window.addEventListener("beforeunload", () => { if (S.net && S.net.token) { const body = JSON.stringify({ op: "bye", token: S.net.token }); if (!MODULE && navigator.sendBeacon) navigator.sendBeacon(SERVER, new Blob([body], { type: "application/json" })); } });
  }

  // ------------------------------------------------------------------ início
  C.ready().then(() => {
    bindStatic();
    $("#boot").remove();
    document.body.classList.remove("booting");
    // link direto para uma sala: ...#sala=Nome
    const m = location.hash.match(/sala=([^&]+)/);
    if (m) store.set("holo.pendingRoom", decodeURIComponent(m[1]));
    gate();
  }).catch((e) => { document.body.innerHTML = `<p style="color:#ff5560;padding:24px;font-family:sans-serif">O HOLO não conseguiu abrir a criptografia neste navegador: ${esc(e && e.message || e)}</p>`; });
  S.calls = calls; S.api = { openDm, joinRoom, send };
  window.__holo = S; // só para depuração e testes (tests/call_test.js)
})();
