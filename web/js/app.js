/* Fogueira // interface do chat. A mesma tela roda no site (fetch para o próprio servidor) e no módulo da
 * Central (window.piphin: o motor do módulo faz as requisições). */
(async function () {
  "use strict";
  const VERSION = "2.8.1";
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
    unreadTotal: 0, membersOpen: store.get("holo.members", null), userTags: {}, perms: [], myTags: [], tagDefs: [], photos: {},
    replyTo: null, editing: null, pres: "on", autoAway: false, lastAct: Date.now(), vapid: "", search: "", fileUrls: new Map(), fileMeta: new Map(), typingSent: 0,
  };
  if (S.settings.typing === undefined) S.settings.typing = true;
  if (S.settings.receipts === undefined) S.settings.receipts = true;
  S.settings.muted = S.settings.muted || {};
  S.blocked = new Set();
  S.thread = null;
  S.pre = {};                                   // nick -> chave semanal (conferida) para privadas com sigilo futuro
  S.verified = store.get("holo.verified", {});  // nick -> chave conferida pessoalmente (QR ou números)
  S.drafts = store.get("holo.drafts", {});      // rascunho por conversa
  S.settings.folders = S.settings.folders || []; // pastas de salas: [{ name, rids: [], open }]
  // aparência: tema escolhido (vale antes de entrar também)
  const THEMES = { fogueira: "Fogueira (laranja)", luar: "Luar (azul)", mata: "Mata (verde)", contraste: "Alto contraste" };
  const OLD_THEMES = { arasaka: "fogueira", militech: "luar", netrunner: "mata" };   // nomes de antes
  if (OLD_THEMES[S.settings.theme]) S.settings.theme = OLD_THEMES[S.settings.theme];
  document.documentElement.dataset.theme = THEMES[S.settings.theme] ? S.settings.theme : "fogueira";
  // este aparelho: um id próprio (para poder ser desconectado da conta) e um nome legível
  let DID = store.get("holo.did", "");
  if (!/^[0-9a-f]{16,32}$/.test(DID)) { DID = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join(""); store.set("holo.did", DID); }
  const DEV = MODULE ? "Central" : (() => {
    const u = navigator.userAgent;
    const b = /Edg\//.test(u) ? "Edge" : /OPR\//.test(u) ? "Opera" : /Firefox\//.test(u) ? "Firefox" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : "navegador";
    const o = /Android/.test(u) ? "Android" : /iPhone|iPad/.test(u) ? "iPhone/iPad" : /Windows/.test(u) ? "Windows" : /Mac OS/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "";
    return `Site · ${b}${o ? " no " + o : ""}`;
  })();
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
  const mediaUrl = (kind, nick, v) => `${SERVER}?media=${kind}&u=${encodeURIComponent(nick)}&v=${encodeURIComponent(v)}`;
  const photoOf = (nick) => (nick && S.photos && S.photos[low(nick)]) || "";
  function notePhoto(nick, ph) { if (!nick || ph == null || !S.photos) return; if (ph) S.photos[low(nick)] = ph; else delete S.photos[low(nick)]; }
  const avatar = (a, c, nick) => { const ph = photoOf(nick); return ph ? `<span class="av photo" style="--c:${esc(AV.colorOf(nick || "", c))}"><img src="${esc(mediaUrl("photo", nick, ph))}" alt="" loading="lazy" decoding="async"></span>` : `<span class="av" style="--c:${esc(AV.colorOf(nick || "", c))}">${AV.svg(a, AV.colorOf(nick || "", c))}</span>`; };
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
    if (!S.settings.sound || (S.pres === "dnd" && kind !== "ring")) return;
    try {
      beepCtx = beepCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = beepCtx.createOscillator(), g = beepCtx.createGain(), t = beepCtx.currentTime;
      o.type = "square"; o.frequency.value = kind === "ring" ? 660 : 880; g.gain.value = 0.0001;
      g.gain.exponentialRampToValueAtTime(0.06, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === "ring" ? 0.5 : 0.12));
      o.connect(g).connect(beepCtx.destination); o.start(t); o.stop(t + 0.6);
    } catch {}
  }
  function notify(title, body) {
    if (!document.hidden || S.pres === "dnd") return;
    beep();
    if (S.settings.notify && window.Notification && Notification.permission === "granted") { try { new Notification(title, { body, icon: "assets/fogueira.svg", silent: true }); } catch {} }
  }
  function setTitle() {
    let n = 0; for (const ch of S.chans.values()) n += ch.unread;
    S.unreadTotal = n;
    document.title = (n ? `(${n}) ` : "") + "Fogueira";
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
    syncSoon();
  }
  function roomChannel(name, pw, pub) {
    const key = C.roomKey(name, pw), rid = C.roomId(key), cid = "r:" + rid;
    if (S.chans.has(cid)) return S.chans.get(cid);
    const ch = { cid, kind: "room", name: name.trim(), pw: pw || "", key, rid, pub: !!pub, topic: "", members: new Map(), msgs: [], unread: 0, loaded: false,
      cur: "main", cunread: {}, histLoaded: new Set(), voice: {}, struct: null };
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
    if (ch.msgs.length > 1500) ch.msgs.splice(0, ch.msgs.length - 1500);
    if (m.ttl) m.exp = (m.ts * 1000 || Date.now()) + m.ttl * 1000;
    const here = ch.kind !== "room" || (m.chan || "main") === ch.cur;
    if (ch.cid !== S.cur || document.hidden || !here) {
      if (!m.sys && !m.mine && !m.hist && !m.blk) {
        if (ch.kind === "room") ch.cunread[m.chan || "main"] = (ch.cunread[m.chan || "main"] || 0) + 1;
        ch.unread++; if (!isMuted(ch) || mentionsMe(m)) notify(ch.kind === "dm" ? `${m.n} (privada)` : `${m.n} em ${ch.name}`, preview(m));
      }
    }
    if (!m.hist && !m.blk && mentionsMe(m)) {
      if (ch.cid !== S.cur || !here) { toast(`${m.n} mencionou você em ${ch.kind === "room" ? ch.name : "privado"}`, "ok"); ch.ment = (ch.ment || 0) + 1; }
      if (document.hidden) notify(`${m.n} mencionou você`, preview(m));
    }
    if (ch.typing) ch.typing.delete(m.n);
    if (ch.kind === "dm" && !m.sys) saveDms();
    if (m.evt) scheduleReminder(ch, m);
    setTitle();
    if (m.th) { threadReply(ch, m); if (ch.cid !== S.cur || !here) renderLists(); }
    else if (ch.cid === S.cur && here) appendMsg(ch, m); else { renderLists(); if (ch.cid === S.cur) renderChanbar(); }
  }
  const sys = (ch, text) => addMsg(ch, { sys: true, t: text, at: Date.now() });
  const preview = (m) => (m.t || (m.f ? "📎 " + m.f.nm : "")).slice(0, 120);

  // ------------------------------------------------------------------ 2.6: resposta, reação, edição, exclusão, digitando, arquivo
  // Tudo vai dentro da mensagem assinada e cifrada (campo x). Edição e exclusão só valem se vierem da mesma chave.
  const REACTS = ["👍", "❤️", "😂", "😮", "😢", "🔥", "👀", "🎉"];
  const PRES_NAMES = { on: "online", away: "ausente", dnd: "não perturbe" };
  function findMsg(ch, id) { if (!id) return null; for (let i = ch.msgs.length - 1; i >= 0; i--) if (ch.msgs[i].id === id && !ch.msgs[i].sys) return ch.msgs[i]; return null; }
  const cleanRe = (x) => x && x.re && typeof x.re === "object" && typeof x.re.id === "string" ? { id: x.re.id.slice(0, 64), n: String(x.re.n || "").slice(0, 40), t: String(x.re.t || "").slice(0, 140) } : null;
  const cleanFile = (x) => x && x.f && typeof x.f === "object" && /^[0-9a-f]{32}$/.test(String(x.f.id)) && typeof x.f.k === "string" && x.f.k.length < 80
    ? { id: x.f.id, k: x.f.k, nm: String(x.f.nm || "arquivo").slice(0, 120), ty: String(x.f.ty || "").slice(0, 80), sz: Math.max(0, x.f.sz | 0), w: Math.max(0, x.f.w | 0), h: Math.max(0, x.f.h | 0), du: Math.max(0, Math.min(600, x.f.du | 0)) } : null;
  function applyX(ch, b, o) {
    const x = b.x;
    if (x.ty) { if (!o.mine && !o.hist) setTyping(ch, b.n, o.chan); return true; }
    if (x.rx && typeof x.rx === "object") {
      const m = findMsg(ch, String(x.rx.id || "")), e = String(x.rx.e || "");
      if (m && !m.deleted && REACTS.includes(e)) {
        m.rx = m.rx || {};
        const l = (m.rx[e] || []).filter((n) => low(n) !== low(b.n));
        if (x.rx.on) l.push(b.n);
        if (l.length) m.rx[e] = l; else delete m.rx[e];
        msgChanged(ch, m);
        if (x.rx.on && m.mine && !o.mine && !o.hist && document.hidden) notify(`${b.n} reagiu ${e}`, preview(m));
      }
      return true;
    }
    if (x.vote && typeof x.vote === "object") {
      const m = findMsg(ch, String(x.vote.id || ""));
      if (m && m.poll && !m.deleted && Array.isArray(x.vote.c)) {
        let c = [...new Set(x.vote.c.map((i) => i | 0).filter((i) => i >= 0 && i < m.poll.o.length))];
        if (!m.poll.m) c = c.slice(0, 1);
        m.votes = m.votes || {};
        for (const k of Object.keys(m.votes)) if (low(k) === low(b.n)) delete m.votes[k];
        if (c.length) m.votes[b.n] = c;
        msgChanged(ch, m);
      }
      return true;
    }
    if (x.rsvp && typeof x.rsvp === "object") {
      const m = findMsg(ch, String(x.rsvp.id || ""));
      if (m && m.evt && ["sim", "talvez", "nao"].includes(x.rsvp.s)) {
        m.rsvp = m.rsvp || {};
        for (const k of Object.keys(m.rsvp)) if (low(k) === low(b.n)) delete m.rsvp[k];
        m.rsvp[b.n] = x.rsvp.s;
        msgChanged(ch, m); scheduleReminder(ch, m);
      }
      return true;
    }
    if (typeof x.rd === "string") {     // "lida": a outra pessoa viu até a minha mensagem x.rd
      if (ch.kind === "dm" && !o.mine) {
        const i = ch.msgs.findIndex((m) => m.id === x.rd && m.mine);
        if (i >= 0) { let any = false; for (let j = 0; j <= i; j++) { const m = ch.msgs[j]; if (m.mine && !m.sys && m.status !== "lida") { m.status = "lida"; any = true; } } if (any) { saveDms(); if (ch.cid === S.cur) renderView(); } }
      }
      return true;
    }
    if (typeof x.ed === "string") { const m = findMsg(ch, x.ed); if (m && m.k === b.k && !m.deleted) { m.t = String(b.t || ""); m.edited = true; msgChanged(ch, m); } return true; }
    if (typeof x.del === "string") { const m = findMsg(ch, x.del); if (m && m.k === b.k) { Object.assign(m, { deleted: true, t: "", f: null, re: null, rx: null }); msgChanged(ch, m); } return true; }
    return false;
  }
  const shownMsgs = (ch) => ch.kind === "room" ? ch.msgs.filter((x) => (x.chan || "main") === ch.cur && !x.th) : ch.msgs.filter((x) => !x.th);
  function msgChanged(ch, m) {
    if (ch.kind === "dm") saveDms();
    if (S.thread && S.thread.ch === ch && (m.th === S.thread.id || m.id === S.thread.id)) renderThread();
    if (ch.cid !== S.cur || (ch.kind === "room" && (m.chan || "main") !== ch.cur) || m.th) return;
    const el = document.querySelector(`#log [data-id="${CSS.escape(m.id)}"]`);
    if (!el || S.search) return;
    const list = shownMsgs(ch), i = list.indexOf(m);
    el.outerHTML = msgHtml(m, i > 0 ? list[i - 1] : null, true);
    bindLog($("#view"));
    loadImages();
  }
  // manda uma mensagem (texto, extra x) para a conversa; live = não fica guardada (digitando)
  function sendRaw(ch, text, ttl, x, opts = {}) {
    const extra = { p: { a: S.profile.a, c: S.profile.c }, id: C.newMsgId() };
    if (x) extra.x = x;
    if (ch.kind === "room") {
      const chan = opts.chan || curChan(ch).id;
      S.net.send({ op: "msg", room: ch.rid, chan, blob: C.sealRoom(ch.key, S.id, text, ttl, extra, chan), ttl, ...(opts.live ? { live: true } : {}), ...(opts.act ? { act: 1 } : {}) });
      return { id: extra.id, p: extra.p };
    }
    if (!ch.pk) { if (!opts.live) toast("Ainda buscando a chave dessa pessoa", "err"); return null; }
    const pre = S.pre[low(ch.name)];
    const blob = pre && pre.pk === ch.pk && !opts.live ? C.sealDm3(S.id, ch.pk, pre, text, ttl, extra) : C.sealDm(S.id, ch.pk, text, ttl, extra);
    const ref = S.net.send({ op: "dm", to: ch.name, blob, ...(opts.live ? { live: true, quiet: true } : {}), ...(x && !x.f && !x.poll && !x.re && !x.th && !x.evt ? { act: 1 } : {}) });
    return { id: extra.id, p: extra.p, ref };
  }
  // reação, edição e exclusão: na privada o servidor não devolve a minha cópia, então aplico aqui também
  function act(ch, m, x, text = "") {
    const r = sendRaw(ch, text, 0, x, { chan: m.chan || "main", act: true });
    if (r && ch.kind === "dm") applyX(ch, { x, n: S.id.nick, k: S.id.pkB64, t: text }, { mine: true, chan: "main" });
  }
  function toggleReact(ch, m, e) {
    const on = !((m.rx || {})[e] || []).some((n) => low(n) === low(S.id.nick));
    act(ch, m, { rx: { id: m.id, e, on } });
  }
  function startReply(m) {
    S.editing = null;
    S.replyTo = { id: m.id, n: m.n, t: (m.t || (m.f ? "📎 " + m.f.nm : "")).slice(0, 140) };
    renderReplyBar(); $("#input").focus();
  }
  function startEdit(m) {
    S.replyTo = null; S.editing = m;
    const i = $("#input"); i.value = m.t; i.dispatchEvent(new Event("input")); renderReplyBar(); i.focus();
  }
  function delMsg(ch, m) {
    if (!confirm("Apagar esta mensagem para todos?")) return;
    act(ch, m, { del: m.id });
    if (m.f && m.mine) S.net.send({ op: "file_del", id: m.f.id });
  }
  function renderReplyBar() {
    const b = $("#replyBar");
    if (S.editing) b.innerHTML = `<span class="grow">✎ Editando a mensagem <span class="mute">(Esc cancela)</span></span><button class="mini" id="rbX" type="button" title="Cancelar">✕</button>`;
    else if (S.replyTo) b.innerHTML = `<span class="grow">↩ Respondendo a <b>${esc(S.replyTo.n)}</b>: <span class="mute">${esc(S.replyTo.t)}</span></span><button class="mini" id="rbX" type="button" title="Cancelar">✕</button>`;
    b.hidden = !S.editing && !S.replyTo;
    const x = $("#rbX"); if (x) x.onclick = cancelReply;
  }
  function cancelReply() { if (S.editing) { $("#input").value = ""; $("#input").style.height = ""; } S.editing = null; S.replyTo = null; renderReplyBar(); }

  // digitando: aviso que some sozinho em 6 s (ou quando a mensagem chega)
  function setTyping(ch, nick, chan) {
    ch.typing = ch.typing || new Map();
    ch.typing.set(nick, { until: Date.now() + 6000, chan: chan || "main" });
    if (ch.cid === S.cur) renderTyping();
  }
  function renderTyping() {
    const el = $("#typing"), ch = S.chans.get(S.cur);
    const now = Date.now();
    const list = ch && ch.typing ? [...ch.typing].filter(([, v]) => v.until > now && (ch.kind === "dm" || v.chan === ch.cur)).map(([n]) => n) : [];
    const t = !list.length ? "" : list.length === 1 ? `${list[0]} está digitando…` : list.length <= 3 ? `${list.slice(0, -1).join(", ")} e ${list.at(-1)} estão digitando…` : "Várias pessoas estão digitando…";
    if (el.textContent !== t) el.textContent = t;
    el.classList.toggle("on", !!t);
  }
  function typed() {
    const ch = S.chans.get(S.cur);
    if (!ch || !S.net || !S.settings.typing || S.editing || !$("#input").value.trim() || Date.now() - S.typingSent < 3500) return;
    if (ch.kind === "room") { const c = curChan(ch); if (c.ro && !can(ch, "announce")) return; }
    S.typingSent = Date.now();
    sendRaw(ch, "", 0, { ty: 1 }, { live: true });
  }

  // presença: online, ausente, não perturbe (ausente sozinho depois de 10 min sem mexer)
  function setPres(pr, manual) {
    S.pres = pr; if (manual) S.autoAway = false;
    if (S.net) S.net.send({ op: "set_presence", pr, manual: !!manual });
    renderMe();
  }
  function presMenu() {
    modal(`<h2>Seu status</h2><div class="pres-opts">${Object.entries(PRES_NAMES).map(([k, t]) => `<button class="item ${S.pres === k ? "active" : ""}" data-pr="${k}"><i class="pdot pr-${k}"></i><span class="grow">${t}</span>${k === "dnd" ? '<small class="mute">sem som e sem notificação</small>' : ""}</button>`).join("")}</div>
      <label class="field">Recado (aparece para quem vê você)<input id="prTxt" maxlength="60" placeholder="ex.: jogando, volto às 20h" value="${esc(S.myStatus || "")}"></label>
      <div class="row end"><button class="btn" data-close>Fechar</button><button class="btn primary" id="prSave">Salvar recado</button></div>`, (box, close) => {
      box.querySelectorAll("[data-pr]").forEach((b) => b.onclick = () => { setPres(b.dataset.pr, true); close(); toast("Status: " + PRES_NAMES[b.dataset.pr], "ok"); });
      $("#prSave", box).onclick = async () => {
        const v = $("#prTxt", box).value.trim();
        const r = await ask({ op: "set_profile", a: S.profile.a, c: S.profile.c, status: v }, "profile_set");
        if (r.op === "error") return toast(r.msg, "err");
        S.myStatus = v; close(); toast("Recado salvo", "ok");
      };
    });
  }
  function activity() {
    S.lastAct = Date.now();
    if (S.autoAway && S.pres === "away") { S.autoAway = false; setPres("on", false); }
  }

  // arquivos: cifrados no aparelho com uma chave nova; o servidor guarda só os bytes cifrados (até 4 MB, 30 dias)
  const MAX_UP = 4 * 1024 * 1024;
  const IMG_RE = /^image\/(png|jpeg|gif|webp)$/;
  const fmtSize = (n) => n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  function fileHtml(f) {
    S.fileMeta.set(f.id, f);
    if (/^audio\//.test(f.ty)) {
      const u = S.fileUrls.get(f.id);
      return `<div class="faudio" data-faud="${esc(f.id)}">${u ? `<audio controls preload="metadata" src="${esc(u)}"></audio>` : `<button type="button" class="btn sm" data-play="${esc(f.id)}">▶ Ouvir${f.du ? ` · ${Math.floor(f.du / 60)}:${String(f.du % 60).padStart(2, "0")}` : ""}</button>`}</div>`;
    }
    if (IMG_RE.test(f.ty)) {
      const u = S.fileUrls.get(f.id);
      return `<div class="fimg" data-fid="${esc(f.id)}" style="${f.w && f.h ? `aspect-ratio:${f.w | 0}/${f.h | 0};` : ""}">${u ? `<img src="${esc(u)}" alt="${esc(f.nm)}">` : '<span class="mute small">carregando imagem…</span>'}</div>`;
    }
    return `<div class="fcard"><span class="ficon">📄</span><div class="grow"><b>${esc(f.nm)}</b><small class="mute">${fmtSize(f.sz)}</small></div><button class="btn sm" type="button" data-fdl="${esc(f.id)}">Baixar</button></div>`;
  }
  const fileLoads = new Map();
  function fetchFile(f) {
    if (!fileLoads.has(f.id)) {
      const p = (async () => {
        const r = await transport({ op: "file_get", token: S.net.token, id: f.id }, 120000);
        if (!r || r.op === "error") throw new Error((r && r.msg) || "não consegui baixar o arquivo");
        return C.openFile(r.data, f.k);
      })();
      fileLoads.set(f.id, p); p.catch(() => fileLoads.delete(f.id));
    }
    return fileLoads.get(f.id);
  }
  function loadImages(root) {
    (root || document).querySelectorAll(".fimg[data-fid]:not([data-busy])").forEach((el) => {
      const id = el.dataset.fid;
      if (S.fileUrls.has(id)) { if (!el.querySelector("img")) el.innerHTML = `<img src="${esc(S.fileUrls.get(id))}" alt="">`; return; }
      const f = S.fileMeta.get(id); if (!f || !S.net || !S.net.token) return;
      el.dataset.busy = 1;
      fetchFile(f).then((bytes) => {
        S.fileUrls.set(id, URL.createObjectURL(new Blob([bytes], { type: f.ty })));
        document.querySelectorAll(`.fimg[data-fid="${id}"]`).forEach((x) => { x.innerHTML = `<img src="${esc(S.fileUrls.get(id))}" alt="${esc(f.nm)}">`; });
      }).catch((e) => { el.innerHTML = `<span class="mute small">imagem indisponível: ${esc(e.message)}</span>`; });
    });
  }
  async function saveFile(f) {
    try {
      toast("Baixando " + f.nm + "...");
      const bytes = await fetchFile(f);
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes], { type: f.ty || "application/octet-stream" })); a.download = f.nm;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    } catch (e) { toast(e.message, "err"); }
  }
  function viewImage(f) {
    const u = S.fileUrls.get(f.id); if (!u) return;
    modal(`<div class="imgview"><img src="${esc(u)}" alt="${esc(f.nm)}"></div><div class="row end"><span class="grow mute small">${esc(f.nm)} · ${fmtSize(f.sz)}</span><button class="btn" id="ivDl">Baixar</button><button class="btn" data-close>Fechar</button></div>`, (box) => { $("#ivDl", box).onclick = () => saveFile(f); }, { wide: true });
  }
  const loadImg = (blob) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("imagem inválida")); i.src = URL.createObjectURL(blob); });
  async function shrinkForUpload(img) {
    for (const [side, q] of [[2560, 0.85], [2048, 0.8], [1600, 0.75], [1280, 0.7]]) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      const b = await new Promise((res) => c.toBlob(res, "image/jpeg", q));
      if (b && b.size <= MAX_UP) return { bytes: new Uint8Array(await b.arrayBuffer()), w: c.width, h: c.height };
    }
    return null;
  }
  async function sendFile(file, meta = {}) {
    const ch = S.chans.get(S.cur);
    if (!ch || !S.net || !S.net.token) return toast("Sem conexão com o servidor", "err");
    if (ch.kind === "room") { const c = curChan(ch); if (c.ro && !can(ch, "announce")) return toast("Canal só de leitura: você não tem cargo para escrever aqui", "err"); }
    if (ch.kind === "dm" && !ch.pk) return toast("Ainda buscando a chave dessa pessoa", "err");
    if (S.editing) cancelReply();
    let bytes = new Uint8Array(await file.arrayBuffer()), ty = file.type || "application/octet-stream", nm = (file.name || "arquivo").slice(0, 120), w = 0, h = 0;
    if (IMG_RE.test(ty)) {
      const img = await loadImg(file).catch(() => null);
      if (img) {
        w = img.naturalWidth; h = img.naturalHeight; URL.revokeObjectURL(img.src);
        if (bytes.length > MAX_UP && ty !== "image/gif") { const s2 = await shrinkForUpload(img); if (s2) { bytes = s2.bytes; w = s2.w; h = s2.h; ty = "image/jpeg"; nm = nm.replace(/\.[^.]+$/, "") + ".jpg"; } }
      }
    }
    if (bytes.length > MAX_UP) return toast("Arquivo grande demais: o máximo é 4 MB", "err");
    const sealed = C.sealFile(bytes);
    const fb = $("#fileBtn"); fb.disabled = true; fb.classList.add("busy");
    toast(`Enviando ${nm} (${fmtSize(bytes.length)})...`);
    try {
      const r = await transport({ op: "file_put", token: S.net.token, data: sealed.data, ttl: +$("#ttl").value || 0, ...(ch.kind === "room" ? { room: ch.rid } : {}) }, 180000);
      if (!r || r.op === "error") throw new Error((r && r.msg) || "o servidor recusou o arquivo");
      const input = $("#input"), cap = input.value; input.value = ""; input.style.height = "";
      if (IMG_RE.test(ty)) S.fileUrls.set(r.id, URL.createObjectURL(new Blob([bytes], { type: ty })));
      if (/^audio\//.test(ty)) S.fileUrls.set(r.id, URL.createObjectURL(new Blob([bytes], { type: ty })));
      send(cap, { id: r.id, k: sealed.key, nm, ty, sz: bytes.length, w, h, ...(meta.du ? { du: meta.du } : {}) });
    } catch (e) { toast(e.message, "err"); }
    finally { fb.disabled = false; fb.classList.remove("busy"); }
  }

  // busca nas mensagens que estão neste aparelho (o servidor não consegue ler, então não busca por você)
  function openSearch() {
    const ch = S.chans.get(S.cur); if (!ch) return;
    $("#searchBar").hidden = false; const q = $("#searchQ"); q.focus(); q.select();
  }
  function closeSearch() { $("#searchBar").hidden = true; $("#searchQ").value = ""; if (S.search) { S.search = ""; renderView(); } }
  function highlight(root, q) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), hits = [];
    while (w.nextNode()) { const n = w.currentNode; if (n.parentElement.closest(".who,.acts")) continue; if (low(n.nodeValue).includes(q)) hits.push(n); }
    for (const n of hits) {
      const t = n.nodeValue, f = document.createDocumentFragment(); let i = 0, j;
      while ((j = low(t).indexOf(q, i)) >= 0) { f.append(t.slice(i, j)); const mk = document.createElement("mark"); mk.textContent = t.slice(j, j + q.length); f.append(mk); i = j + q.length; }
      f.append(t.slice(i)); n.replaceWith(f);
    }
  }
  function scrollToMsg(id) {
    const el = document.querySelector(`#log [data-id="${CSS.escape(id)}"]`);
    if (!el) return toast("A mensagem original não está mais aqui", "err");
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600);
  }

  // aviso de versão nova: alguns minutos para atualizar antes de bloquear
  function versionCheck(r) {
    if (!r || !r.min_client || !window.HoloNet.verLess(VERSION, r.min_client)) { $("#updWarn").hidden = true; document.body.classList.remove("upd"); return; }
    const left = r.min_at && r.now ? r.min_at - r.now : 0;
    if (left <= 0) return mustUpdate();
    S.updDeadline = Date.now() + left * 1000; S.updMin = r.min_client;
    renderUpdWarn();
    if (!S.updNotified) { S.updNotified = true; beep("ring"); if (S.settings.notify && window.Notification && Notification.permission === "granted") { try { new Notification("Fogueira", { body: `Saiu o Holo ${r.min_client}: atualize nos próximos minutos.`, icon: "assets/fogueira.svg" }); } catch {} } }
    clearTimeout(S.updTimer); S.updTimer = setTimeout(checkUpdate, (left + 3) * 1000);
  }
  function renderUpdWarn() {
    const el = $("#updWarn"); if (!S.updDeadline) return;
    const min = Math.max(1, Math.ceil((S.updDeadline - Date.now()) / 60000));
    el.innerHTML = `<span class="grow">⬆ Saiu a Fogueira <b>${esc(S.updMin)}</b>. Atualize: esta versão para de funcionar em <b>${min} min</b>.</span><button class="btn sm primary" id="updGo">${MODULE ? "Como atualizar" : "Atualizar agora"}</button>`;
    el.hidden = false; document.body.classList.add("upd");
    $("#updGo").onclick = () => MODULE ? modal(`<h2>Atualizar a Fogueira</h2><p>Na <b>Central</b>, vá em <b>Apps</b> e clique em <b>Atualizar</b> na Fogueira. Depois, abra a Fogueira de novo.</p><div class="row end"><button class="btn" data-close>Ok</button></div>`) : location.reload();
  }

  // ------------------------------------------------------------------ 2.7
  const isMuted = (ch) => !!(ch && ch.kind === "room" && S.settings.muted[ch.rid]);
  const cleanTh = (ch, x) => x && typeof x.th === "string" && x.th.length <= 64 && findMsg(ch, x.th) ? x.th : null;
  const cleanPoll = (x) => {
    const p = x && x.poll;
    if (!p || typeof p !== "object" || !Array.isArray(p.o)) return null;
    const o = p.o.map((t) => String(t || "").slice(0, 80)).filter(Boolean).slice(0, 10);
    return o.length >= 2 ? { q: String(p.q || "").slice(0, 200), o, m: !!p.m } : null;
  };
  // lida: aviso (sem guardar) para a outra pessoa de até onde eu vi
  function sendRead(ch) {
    if (!ch || ch.kind !== "dm" || !S.settings.receipts || document.hidden || !S.net || !ch.pk) return;
    const last = ch.msgs.filter((m) => !m.mine && !m.sys && m.id && !String(m.id).startsWith("me")).at(-1);
    if (!last || ch.readSent === last.id) return;
    ch.readSent = last.id;
    sendRaw(ch, "", 0, { rd: last.id }, { live: true });
  }
  // fixadas
  const pinsOf = (ch, chan) => ch && ch.kind === "room" ? (st(ch).pins || []).filter((p) => !chan || (p.chan || "main") === chan) : [];
  const isPinned = (ch, m) => pinsOf(ch).some((p) => p.id === m.id && (p.chan || "main") === (m.chan || "main"));
  async function pinMsg(ch, m, on) {
    const blob = on ? C.sealRoom(ch.key, S.id, (m.t || "").slice(0, 2000), 0, { p: m.p || {}, x: { pin: { n: m.n, at: m.at, f: m.f ? { nm: m.f.nm, ty: m.f.ty } : undefined } } }, m.chan || "main") : "";
    const rr = await ask({ op: "room_pin", room: ch.rid, chan: m.chan || "main", id: m.id, blob, on }, "room_done");
    if (rr.op === "error") return toast(rr.msg, "err");
    toast(on ? "Mensagem fixada 📌" : "Mensagem desafixada", "ok");
  }
  function pinsDialog(ch) {
    const list = pinsOf(ch, ch.cur).slice().reverse();
    modal(`<h2>📌 Fixadas em #${esc(chName(ch, curChan(ch)))}</h2><div class="pins">${list.map((pn) => {
      const b = C.openRoom(ch.key, pn.b, pn.chan || "main"), pp = b && b.x && b.x.pin || {};
      return `<div class="pin"><div class="row"><b>${esc(pp.n || "?")}</b><span class="mute small">${pp.at ? esc(new Date(pp.at).toLocaleString("pt-BR")) : ""} · fixada por ${esc(pn.by)}</span><span class="grow"></span>
        <button class="btn sm" data-go="${esc(pn.id)}">Ir</button>${can(ch, "announce") ? `<button class="btn sm ghost" data-unpin="${esc(pn.id)}">Desafixar</button>` : ""}</div>
        <div class="text">${b ? textHtml(b.t, ch) + (pp.f ? ` <span class="mute">📎 ${esc(pp.f.nm || "")}</span>` : "") : '<span class="mute">não deu para abrir</span>'}</div></div>`; }).join("") || '<p class="mute">Nada fixado neste canal ainda. Passe o mouse numa mensagem e clique em 📌.</p>'}</div>
      <div class="row end"><button class="btn" data-close>Fechar</button></div>`, (box, close) => {
      box.querySelectorAll("[data-go]").forEach((x) => x.onclick = () => { close(); scrollToMsg(x.dataset.go); });
      box.querySelectorAll("[data-unpin]").forEach((x) => x.onclick = async () => { const rr = await ask({ op: "room_pin", room: ch.rid, chan: ch.cur, id: x.dataset.unpin, on: false }, "room_done"); if (rr.op === "error") return toast(rr.msg, "err"); close(); pinsDialog(ch); });
    }, { wide: true });
  }
  // tópicos: respostas que ficam num painel próprio, sem encher o canal
  function threadReply(ch, m) {
    const root = findMsg(ch, m.th); if (!root) return;
    root.replies = (root.replies || 0) + 1; root.lastReply = m.at;
    msgChanged(ch, root);
    if (S.thread && S.thread.ch === ch && S.thread.id === m.th) renderThread();
  }
  function openThread(ch, m) {
    S.thread = { ch, id: m.id };
    modal(`<h2>🧵 Tópico</h2><div class="thr-log" id="thrLog"></div>
      <form class="thr-form" id="thrForm"><textarea id="thrIn" rows="2" maxlength="4000" placeholder="Responder no tópico"></textarea><button class="btn primary" type="submit">Enviar</button></form>`, (box) => {
      const inp = $("#thrIn", box);
      $("#thrForm", box).onsubmit = (e) => { e.preventDefault(); const t = inp.value; if (!t.trim()) return; inp.value = ""; sendThread(ch, m, t); };
      inp.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#thrForm", box).requestSubmit(); } };
      renderThread();
    }, { wide: true, onClose: () => { S.thread = null; } });
  }
  function renderThread() {
    const t = S.thread, el = $("#thrLog"); if (!t || !el) return;
    const root = findMsg(t.ch, t.id); if (!root) return;
    const list = [root, ...t.ch.msgs.filter((x) => x.th === t.id)];
    el.innerHTML = list.map((x, i) => msgHtml(x, i ? list[i - 1] : null, true)).join("") + (list.length === 1 ? '<p class="mute small">Ninguém respondeu ainda.</p>' : "");
    el.querySelectorAll(".thr").forEach((x) => x.remove());
    bindLog(el); loadImages(el);
    el.scrollTop = el.scrollHeight;
  }
  function sendThread(ch, root, text) {
    if (ch.kind === "room") { const c = st(ch).channels.find((x) => x.id === (root.chan || "main")); if (c && c.ro && !can(ch, "announce")) return toast("Canal só de leitura", "err"); }
    const rr = sendRaw(ch, text, 0, { th: root.id }, { chan: root.chan || "main" });
    if (rr && ch.kind === "dm") addMsg(ch, { id: rr.id, n: S.id.nick, k: S.id.pkB64, t: text, ts: Math.floor(Date.now() / 1000), ttl: 0, p: rr.p, mine: true, at: Date.now(), trust: "ok", ref: rr.ref, status: "enviando", th: root.id });
  }
  // enquetes
  function pollHtml(m) {
    const votes = m.votes || {}, tot = Object.keys(votes).length;
    const mine = (Object.entries(votes).find(([k]) => low(k) === low(S.id.nick)) || [null, []])[1];
    const count = m.poll.o.map((_, i) => Object.values(votes).filter((v) => v.includes(i)).length);
    const who = m.poll.o.map((_, i) => Object.entries(votes).filter(([, v]) => v.includes(i)).map(([k]) => k));
    return `<div class="poll"><div class="poll-q">📊 ${esc(m.poll.q || m.t)}</div>${m.poll.o.map((o, i) => { const pc = tot ? Math.round(count[i] * 100 / tot) : 0;
      return `<button type="button" class="poll-o ${mine.includes(i) ? "me" : ""}" data-vote="${i}" title="${esc(who[i].join(", ") || "ninguém ainda")}"><span class="poll-bar" style="width:${pc}%"></span><span class="poll-t">${mine.includes(i) ? "✔ " : ""}${esc(o)}</span><span class="poll-n">${count[i]} · ${pc}%</span></button>`; }).join("")}
      <div class="mute small">${tot} ${tot === 1 ? "voto" : "votos"}${m.poll.m ? " · pode escolher mais de uma" : ""} · clique para votar ou tirar o voto</div></div>`;
  }
  function vote(ch, m, i) {
    const cur = (Object.entries(m.votes || {}).find(([k]) => low(k) === low(S.id.nick)) || [null, []])[1];
    const c = m.poll.m ? (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]) : (cur.includes(i) ? [] : [i]);
    act(ch, m, { vote: { id: m.id, c } });
  }
  function pollDialog() {
    const ch = S.chans.get(S.cur); if (!ch) return;
    if (!mayPost(ch, "polls")) return toast("Nesta sala, só cargos com permissão criam enquetes", "err");
    modal(`<h2>📊 Nova enquete</h2><label class="field">Pergunta<input id="pq" maxlength="200" placeholder="Que horas a gente joga?"></label>
      <div id="pos">${[0, 1, 2].map((i) => `<label class="field">Opção ${i + 1}<input class="po" maxlength="80"></label>`).join("")}</div>
      <div class="row"><button class="btn sm" id="padd">+ Opção</button><label class="check"><input type="checkbox" id="pm"> Pode escolher mais de uma</label></div>
      <div class="row end"><button class="btn" data-close>Cancelar</button><button class="btn primary" id="pgo">Criar</button></div>`, (box, close) => {
      $("#padd", box).onclick = () => { const n = box.querySelectorAll(".po").length; if (n >= 10) return; $("#pos", box).insertAdjacentHTML("beforeend", `<label class="field">Opção ${n + 1}<input class="po" maxlength="80"></label>`); };
      $("#pgo", box).onclick = () => {
        const q = $("#pq", box).value.trim(), o = [...box.querySelectorAll(".po")].map((x) => x.value.trim()).filter(Boolean);
        if (!q || o.length < 2) return toast("Escreva a pergunta e pelo menos 2 opções", "err");
        const ch2 = S.chans.get(S.cur); if (!ch2) return;
        if (ch2.kind === "room") { const c = curChan(ch2); if (c.ro && !can(ch2, "announce")) return toast("Canal só de leitura", "err"); }
        const poll = { q, o, m: $("#pm", box).checked };
        const rr = sendRaw(ch2, q, 0, { poll });
        if (rr && ch2.kind === "dm") addMsg(ch2, { id: rr.id, n: S.id.nick, k: S.id.pkB64, t: q, ts: Math.floor(Date.now() / 1000), ttl: 0, p: rr.p, mine: true, at: Date.now(), trust: "ok", ref: rr.ref, status: "enviando", poll });
        close();
      };
    });
  }
  // mensagem de voz
  let rec = null;
  async function recToggle() {
    if (rec) return recStop(true);
    const ch = S.chans.get(S.cur); if (!ch) return;
    if (!window.MediaRecorder) return toast("Este navegador não grava áudio", "err");
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { return toast(micError(e), "err"); }
    const type = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t)) || "";
    const mr = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : {});
    const chunks = [];
    rec = { mr, stream, chunks, at: Date.now(), send: true, timer: setInterval(recTick, 250), max: setTimeout(() => recStop(true), 120000) };
    mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    mr.onstop = () => {
      const r0 = rec; rec = null; clearInterval(r0.timer); clearTimeout(r0.max); stream.getTracks().forEach((t) => t.stop()); renderRec();
      if (!r0.send || !chunks.length) return;
      const ty = (mr.mimeType || "audio/webm").split(";")[0];
      const du = Math.round((Date.now() - r0.at) / 1000);
      if (du < 1) return toast("Áudio curto demais", "err");
      const file = new File(chunks, `audio-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${ty.includes("mp4") ? "m4a" : ty.includes("ogg") ? "ogg" : "webm"}`, { type: ty });
      sendFile(file, { du }).catch((e) => toast(e.message, "err"));
    };
    mr.start(500);
    renderRec();
  }
  function recStop(send) { if (!rec) return; rec.send = send; try { rec.mr.stop(); } catch {} }
  function recTick() { const el = $("#recT"); if (el && rec) { const s2 = Math.floor((Date.now() - rec.at) / 1000); el.textContent = `${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, "0")}`; } }
  function renderRec() {
    const b = $("#recBar"), mic = $("#micBtn");
    mic.classList.toggle("rec", !!rec);
    mic.title = rec ? "Enviar o áudio" : "Gravar mensagem de voz (até 2 min)";
    b.hidden = !rec;
    if (rec) { b.innerHTML = `<span class="live">●</span><span class="grow">Gravando… <b id="recT">0:00</b> <span class="mute">(até 2 min)</span></span><button class="btn sm" type="button" id="recX">Cancelar</button><button class="btn sm primary" type="button" id="recGo">Enviar</button>`; $("#recX").onclick = () => recStop(false); $("#recGo").onclick = () => recStop(true); }
  }
  // emojis próprios da sala: nome e imagem cifrados com a chave da sala
  const EMO_RE = /:([a-z0-9_]{2,24}):/g;
  async function loadEmojis(ch) {
    if (!ch || ch.kind !== "room") return;
    const ev = st(ch).ev | 0;
    if (ch.emojiEv === ev) return;
    ch.emojiEv = ev;
    if (!st(ch).emoji_n) { ch.emojis = new Map(); return; }
    const rr = await ask({ op: "room_emojis", room: ch.rid }, "room_emojis");
    const map = new Map();
    for (const e of (rr && rr.list) || []) {
      const name = C.openName(ch.key, e.n), bytes = C.openKeyed(ch.key, e.d);
      if (!/^[a-z0-9_]{2,24}$/.test(name) || !bytes) continue;
      const ty = bytes[0] === 0x89 ? "image/png" : bytes[0] === 0xff ? "image/jpeg" : bytes[0] === 0x47 ? "image/gif" : "image/webp";
      map.set(name, { id: e.id, url: `data:${ty};base64,${C.b64(bytes)}` });
    }
    ch.emojis = map;
    if (ch.cid === S.cur) renderView();
  }
  const emoHtml = (html, ch) => ch && ch.emojis && ch.emojis.size ? html.replace(EMO_RE, (all, n) => { const e = ch.emojis.get(n); return e ? `<img class="emo" src="${e.url}" alt=":${n}:" title=":${n}:">` : all; }) : html;
  function emojiPick() {
    const ch = S.chans.get(S.cur); if (!ch) return;
    document.querySelectorAll(".rxpop").forEach((x) => x.remove());
    const pop = document.createElement("div"); pop.className = "rxpop emopop";
    const mine = ch.emojis ? [...ch.emojis] : [];
    pop.innerHTML = REACTS.map((e) => `<button type="button" data-ins="${e}">${e}</button>`).join("") + mine.map(([n, e]) => `<button type="button" data-ins=":${n}:" title=":${n}:"><img class="emo" src="${e.url}" alt=":${n}:"></button>`).join("")
      + '<button type="button" data-poll="1" title="Criar enquete">📊</button><button type="button" data-evt="1" title="Criar evento">📅</button>'
      + (ch.kind === "room" && can(ch, "room") ? '<button type="button" data-addemo="1" title="Adicionar emoji da sala">＋</button>' : "");
    document.body.appendChild(pop);
    const rc = $("#emoBtn").getBoundingClientRect();
    pop.style.top = Math.max(8, rc.top - pop.offsetHeight - 6) + "px";
    pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, rc.left)) + "px";
    pop.querySelectorAll("[data-ins]").forEach((x) => x.onclick = () => { const i = $("#input"), pos = i.selectionStart ?? i.value.length; i.value = i.value.slice(0, pos) + x.dataset.ins + " " + i.value.slice(pos); i.focus(); i.selectionStart = i.selectionEnd = pos + x.dataset.ins.length + 1; pop.remove(); });
    pop.querySelector("[data-poll]").onclick = () => { if (!mayPost(ch, "polls")) { pop.remove(); return toast("Nesta sala, só cargos com permissão criam enquetes", "err"); } pop.remove(); pollDialog(); };
    pop.querySelector("[data-evt]").onclick = () => { pop.remove(); eventDialog(); };
    const ad = pop.querySelector("[data-addemo]"); if (ad) ad.onclick = () => { pop.remove(); roomSettings(ch, "emojis"); };
    setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!pop.contains(ev.target) && ev.target.id !== "emoBtn") { pop.remove(); document.removeEventListener("pointerdown", off); } }), 0);
  }
  async function addEmoji(ch, file, name) {
    if (!/^[a-z0-9_]{2,24}$/.test(name)) throw new Error("Nome: 2 a 24 letras minúsculas, números ou _");
    const img = await loadImg(file);
    const cv = document.createElement("canvas"); cv.width = cv.height = 96;
    const k = Math.min(96 / img.naturalWidth, 96 / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    cv.getContext("2d").drawImage(img, (96 - w) / 2, (96 - h) / 2, w, h);
    let blob = await new Promise((res) => cv.toBlob(res, "image/webp", 0.85));
    if (!blob || blob.type !== "image/webp") blob = await new Promise((res) => cv.toBlob(res, "image/png"));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length > 19000) throw new Error("Imagem complicada demais para emoji: tente uma mais simples");
    const rr = await ask({ op: "room_emoji", room: ch.rid, id: C.newMsgId(), n: C.sealName(ch.key, name), d: C.sealKeyed(ch.key, bytes), on: true }, "room_done");
    if (rr.op === "error") throw new Error(rr.msg);
  }
  // cópia das privadas entre aparelhos (cifrada com a chave da conta)
  let syncTimer = 0, syncing = false;
  function syncSoon() { if (!S.settings.sync || !S.net) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncPush, 15000); }
  async function syncPush() {
    if (!S.settings.sync || !S.net || !S.net.token || syncing) return;
    const dms = store.get("holo.dms", []), log = store.get("holo.dmlog", {});
    const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, dms, log }));
    const rr = await transport({ op: "sync_put", token: S.net.token, data: C.sealKeyed(C.syncKey(S.id), bytes) }, 60000).catch((e) => ({ op: "error", msg: e.message }));
    if (rr.op === "error") toast("Cópia das privadas: " + rr.msg, "err");
  }
  async function syncPull() {
    if (!S.settings.sync || !S.net || !S.net.token) return;
    syncing = true;
    try {
      const rr = await transport({ op: "sync_get", token: S.net.token }, 60000);
      if (!rr || rr.op !== "sync" || !rr.data) return;
      const bytes = C.openKeyed(C.syncKey(S.id), rr.data); if (!bytes) return;
      const d = JSON.parse(new TextDecoder().decode(bytes));
      let added = 0;
      for (const x of d.dms || []) {
        if (!x || !x.nick || S.blocked.has(low(x.nick))) continue;
        const ch = dmChannel(x.nick, x.pk || "");
        const have = new Set(ch.msgs.map((m) => m.id));
        for (const m of (d.log || {})[low(x.nick)] || []) if (m && m.id && !have.has(m.id)) { ch.msgs.push(m); added++; }
        ch.msgs.sort((a, b) => (a.at || 0) - (b.at || 0));
      }
      if (added) { saveDms(); renderLists(); if (S.chans.get(S.cur) && S.chans.get(S.cur).kind === "dm") renderView(); toast(`${added} mensagens privadas copiadas de outro aparelho`, "ok"); }
    } catch {} finally { syncing = false; }
  }
  // bloquear
  async function setBlock(nick, on) {
    const rr = await ask({ op: "block", nick, on }, "blocked");
    if (rr.op === "error") return toast(rr.msg, "err");
    S.blocked = new Set((rr.list || []).map(low)); S.blockedList = rr.list || [];
    for (const ch of S.chans.values()) for (const m of ch.msgs) if (low(m.n || "") === low(nick)) m.blk = on;
    toast(on ? `${nick} bloqueado: você não recebe mais mensagens, calls nem pedidos dessa pessoa` : `${nick} desbloqueado`, "ok");
    renderView(); refreshFriends();
  }
  // moderação com tempo
  function muteDialog(room, nick) {
    modal(`<h2>Silenciar ${esc(nick)}</h2><p class="mute">A pessoa continua lendo a sala, mas não consegue escrever.</p>
      <div class="row">${[[10, "10 min"], [60, "1 hora"], [1440, "1 dia"], [10080, "7 dias"]].map(([m, t]) => `<button class="btn" data-m="${m}">${t}</button>`).join("")}<button class="btn ghost" data-m="0">Tirar o silêncio</button></div>
      <div class="row end"><button class="btn" data-close>Cancelar</button></div>`, (box, close) => {
      box.querySelectorAll("[data-m]").forEach((b) => b.onclick = async () => { const rr = await ask({ op: "room_mute", room: room.rid, nick, mins: +b.dataset.m }, "room_done"); close(); if (rr.op === "error") toast(rr.msg, "err"); else toast(+b.dataset.m ? `${nick} silenciado` : `${nick} pode escrever de novo`, "ok"); });
    });
  }
  const mutedUntil = (ch, nick) => { if (!ch || ch.kind !== "room") return 0; const u = (st(ch).mutes || {})[low(nick)]; return u && u.until * 1000 > Date.now() ? u.until * 1000 : 0; };
  // quem está falando na call: atualiza só as classes, rápido
  function updateTalk() {
    const c = calls.active(); if (!c) return;
    const me = document.querySelector("#callbar .peer.me"); if (me) me.classList.toggle("talk", c.level > 0.04 && !c.muted && (!c.ptt || c.talking));
    document.querySelectorAll("#callbar [data-peer]").forEach((el) => { const p = c.peers.get(el.dataset.peer); el.classList.toggle("talk", !!p && p.level > 0.04); });
    document.querySelectorAll("#chanbar .vm[data-vn]").forEach((el) => { const n = el.dataset.vn; const lv = low(n) === low(S.id.nick) ? (c.muted || (c.ptt && !c.talking) ? 0 : c.level) : ((c.peers.get(n) || {}).level || 0); el.classList.toggle("talk", lv > 0.04); });
  }

  // ------------------------------------------------------------------ 2.8
  // chaves semanais (sigilo futuro): as minhas ficam no servidor cifradas com a chave da conta; uma nova por semana
  async function loadPrekeys() {
    const rr = await ask({ op: "prekeys_mine" }, "prekeys_mine");
    if (!rr || rr.op !== "prekeys_mine") return;
    const sk = C.syncKey(S.id), map = new Map();
    let newest = 0;
    for (const k of rr.list || []) { const b = C.openKeyed(sk, k.box); if (b && b.length === 32) { map.set(k.id, b); newest = Math.max(newest, k.at || 0); } }
    if (Date.now() / 1000 - newest > 7 * 86400) {
      const nk = C.newPrekey(S.id);
      const put = await ask({ op: "prekey_put", id: nk.id, pub: nk.pub, sig: nk.sig, box: C.sealKeyed(sk, nk.sk) }, "prekey_set");
      if (put.op !== "error") map.set(nk.id, nk.sk);
      // só as 3 últimas valem (o servidor apaga as outras): esquece aqui também
      const keep = new Set([...((rr.list || []).slice(-2)).map((k) => k.id), nk.id]);
      for (const id of [...map.keys()]) if (!keep.has(id)) map.delete(id);
    }
    C.setPrekeys(map);
  }
  const fpOf = (pk) => C.fingerprint(C.ub64(pk));
  const isVerified = (nick) => { const n = low(nick); return !!S.verified[n] && S.verified[n] === S.keys[n]; };
  function verifyDialog(ch) {
    const mine = C.fingerprint(S.id.pk), theirs = ch.pk ? fpOf(ch.pk) : "?";
    const base = MODULE ? DEFAULT_SERVER : location.origin + "/";
    const link = `${base}#verificar=${encodeURIComponent(S.id.nick)}:${mine.replace(/ /g, "")}`;
    let qr = ""; try { const q = window.qrcode(0, "M"); q.addData(link); q.make(); qr = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch {}
    modal(`<h2>Verificar ${esc(ch.name)}</h2>
      <p class="mute">Confira pessoalmente (ou por vídeo) que ninguém está no meio. Dois jeitos:</p>
      <div class="verify"><div><h4>1. QR code</h4><div class="qr">${qr}</div><p class="mute small">Peça para ${esc(ch.name)} apontar a câmera do celular para este código (com a Fogueira aberta e logado no celular de ${esc(ch.name)}). A Fogueira do outro lado confere sozinho.</p></div>
      <div><h4>2. Números</h4><p class="mute small">A sua impressão digital:</p><p class="fp">${esc(mine)}</p><p class="mute small">A de ${esc(ch.name)} (como chegou aqui):</p><p class="fp">${esc(theirs)}</p><p class="mute small">Leiam um para o outro. Se a de ${esc(ch.name)} bater com o que aparece no aparelho de ${esc(ch.name)}, marque abaixo.</p></div></div>
      <div class="row end">${isVerified(ch.name) ? '<span class="verified">✔ verificado</span><button class="btn ghost" id="vfOff">Desmarcar</button>' : '<button class="btn primary" id="vfOn">Os números batem: marcar como verificado</button>'}<button class="btn" data-close>Fechar</button></div>`, (box, close) => {
      const on = $("#vfOn", box); if (on) on.onclick = () => { S.verified[low(ch.name)] = ch.pk; store.set("holo.verified", S.verified); close(); renderTop(); toast(`${ch.name} verificado ✔`, "ok"); };
      const off = $("#vfOff", box); if (off) off.onclick = () => { delete S.verified[low(ch.name)]; store.set("holo.verified", S.verified); close(); renderTop(); };
    }, { wide: true });
  }
  async function verifyFromLink(nick, fpHex) {
    try {
      const w = await whois(nick);
      if (!w.pk) return toast(`${nick} não existe neste servidor`, "err");
      const fp = fpOf(w.pk).replace(/ /g, "");
      if (fp.toLowerCase() !== String(fpHex).toLowerCase()) return modal(`<h2>⚠ A chave NÃO bate</h2><p>O código lido diz que a chave de <b>${esc(nick)}</b> é outra. Não confie nesta conversa até entender o porquê (a conta pode ter sido recuperada, ou alguém está no meio).</p><div class="row end"><button class="btn" data-close>Entendi</button></div>`);
      const pin = S.keys[low(nick)];
      if (pin && pin !== w.pk) return toast(`A chave de ${nick} mudou: confira antes`, "err");
      S.keys[low(nick)] = w.pk; savePins();
      S.verified[low(nick)] = w.pk; store.set("holo.verified", S.verified);
      toast(`${nick} verificado ✔ (a chave bate)`, "ok"); renderTop();
    } catch (e) { toast(e.message, "err"); }
  }

  // formatação: **negrito**, *itálico*, ~~riscado~~, `código`, ```bloco```, ||spoiler||
  function fmt(t) {
    const parts = [];
    const keep = (html) => { parts.push(html); return `\u0000${parts.length - 1}\u0000`; };
    let x = String(t);
    x = x.replace(/```([\s\S]{1,3000}?)```/g, (_, c) => keep(`<pre class="code">${esc(c.replace(/^\n/, ""))}</pre>`));
    x = x.replace(/`([^`\n]{1,300})`/g, (_, c) => keep(`<code>${esc(c)}</code>`));
    x = x.replace(/\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g, (u) => keep(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer nofollow">${esc(u)}</a>`));
    x = esc(x);
    x = x.replace(/\|\|(.{1,500}?)\|\|/g, '<span class="spoiler" title="Spoiler: clique para ver">$1</span>')
      .replace(/\*\*(?!\s)(.{1,500}?)(?<!\s)\*\*/g, "<b>$1</b>")
      .replace(/~~(?!\s)(.{1,500}?)(?<!\s)~~/g, "<s>$1</s>")
      .replace(/(^|[\s(])\*(?![\s*])([^*\n]{1,300}?)(?<!\s)\*(?=$|[\s.,!?)])/g, "$1<i>$2</i>")
      .replace(/(^|[\s(])_(?![\s_])([^_\n]{1,300}?)(?<!\s)_(?=$|[\s.,!?)])/g, "$1<i>$2</i>")
      .replace(/\n/g, "<br>");
    return x.replace(/\u0000(\d+)\u0000/g, (_, i) => parts[+i]);
  }

  // galeria: setas para passar entre as imagens da conversa
  function galleryList() {
    const ch = S.chans.get(S.cur); if (!ch) return [];
    return shownMsgs(ch).filter((m) => m.f && IMG_RE.test(m.f.ty) && !m.deleted).map((m) => m.f);
  }
  async function viewImageAt(f) {
    const list = galleryList(); let i = Math.max(0, list.findIndex((x) => x.id === f.id));
    const show = async (box) => {
      const cur = list[i]; if (!cur) return;
      if (!S.fileUrls.has(cur.id)) { try { const bytes = await fetchFile(cur); S.fileUrls.set(cur.id, URL.createObjectURL(new Blob([bytes], { type: cur.ty }))); } catch {} }
      $("#gImg", box).src = S.fileUrls.get(cur.id) || "";
      $("#gInfo", box).textContent = `${i + 1} de ${list.length} · ${cur.nm} · ${fmtSize(cur.sz)}`;
      $("#gPrev", box).disabled = i <= 0; $("#gNext", box).disabled = i >= list.length - 1;
    };
    modal(`<div class="imgview gallery"><button class="gnav" id="gPrev" title="Anterior (←)">‹</button><img id="gImg" alt=""><button class="gnav" id="gNext" title="Próxima (→)">›</button></div>
      <div class="row end"><span class="grow mute small" id="gInfo"></span><button class="btn" id="gDl">Baixar</button><button class="btn" data-close>Fechar</button></div>`, (box, close) => {
      $("#gPrev", box).onclick = () => { if (i > 0) { i--; show(box); } };
      $("#gNext", box).onclick = () => { if (i < list.length - 1) { i++; show(box); } };
      $("#gDl", box).onclick = () => saveFile(list[i]);
      const key = (e) => { if ($("#modal").hidden) return document.removeEventListener("keydown", key); if (e.key === "ArrowLeft") $("#gPrev", box).click(); if (e.key === "ArrowRight") $("#gNext", box).click(); };
      document.addEventListener("keydown", key);
      let sx = null; const im = $("#gImg", box);
      im.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; }, { passive: true });
      im.addEventListener("touchend", (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (dx > 50) $("#gPrev", box).click(); else if (dx < -50) $("#gNext", box).click(); });
      show(box);
    }, { wide: true });
  }

  // rascunho por conversa
  function saveDraft() {
    const cid = S.cur; if (!S.chans.has(cid)) return;
    const v = $("#input").value;
    if (v && !S.editing) S.drafts[cid] = v; else delete S.drafts[cid];
    store.set("holo.drafts", S.drafts);
  }

  // eventos da sala: data, hora e quem vai; lembrete 15 min antes (com a Fogueira aberta)
  const cleanEvt = (x) => { const e = x && x.evt; if (!e || typeof e !== "object") return null; const at = +e.at; return at > 0 ? { t: String(e.t || "").slice(0, 120), at, d: String(e.d || "").slice(0, 500) } : null; };
  function evtHtml(m) {
    const r0 = m.rsvp || {}, yes = Object.keys(r0).filter((k) => r0[k] === "sim"), maybe = Object.keys(r0).filter((k) => r0[k] === "talvez");
    const mine = (Object.entries(r0).find(([k]) => low(k) === low(S.id.nick)) || [])[1] || "";
    const past = m.evt.at < Date.now();
    return `<div class="evt ${past ? "past" : ""}"><div class="evt-when">📅 ${esc(new Date(m.evt.at).toLocaleString("pt-BR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }))}</div>
      <div class="evt-t">${esc(m.evt.t)}</div>${m.evt.d ? `<div class="evt-d">${fmt(m.evt.d)}</div>` : ""}
      <div class="evt-who"><span title="${esc(yes.join(", "))}">✔ ${yes.length} vão</span> · <span title="${esc(maybe.join(", "))}">? ${maybe.length} talvez</span></div>
      ${past ? '<div class="mute small">já aconteceu</div>' : `<div class="row">${[["sim", "VOU"], ["talvez", "TALVEZ"], ["nao", "NÃO VOU"]].map(([k, t]) => `<button type="button" class="btn sm ${mine === k ? "primary" : ""}" data-rsvp="${k}">${t}</button>`).join("")}</div>`}</div>`;
  }
  const reminders = new Map();
  function scheduleReminder(ch, m) {
    const mine = (Object.entries(m.rsvp || {}).find(([k]) => low(k) === low(S.id.nick)) || [])[1];
    clearTimeout(reminders.get(m.id)); reminders.delete(m.id);
    const when = m.evt.at - 15 * 60000 - Date.now();
    if ((mine === "sim" || mine === "talvez") && when > 0 && when < 2 ** 31 - 1) reminders.set(m.id, setTimeout(() => { toast(`Em 15 min: ${m.evt.t}`, "ok"); beep("ring"); if (S.settings.notify && window.Notification && Notification.permission === "granted") { try { new Notification("Evento em 15 min", { body: m.evt.t, icon: "assets/holo-192.png" }); } catch {} } }, when));
  }
  function eventDialog() {
    const ch = S.chans.get(S.cur); if (!ch) return;
    const d0 = new Date(Date.now() + 86400000); d0.setMinutes(0, 0, 0);
    const local = new Date(d0.getTime() - d0.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    modal(`<h2>📅 Novo evento</h2><label class="field">O quê<input id="et" maxlength="120" placeholder="Jogatina de sexta"></label>
      <label class="field">Quando<input id="ea" type="datetime-local" value="${local}"></label>
      <label class="field">Detalhes (opcional)<textarea id="ed" rows="2" maxlength="500"></textarea></label>
      <div class="row end"><button class="btn" data-close>Cancelar</button><button class="btn primary" id="ego">Criar</button></div>`, (box, close) => {
      $("#ego", box).onclick = () => {
        const t = $("#et", box).value.trim(), at = new Date($("#ea", box).value).getTime();
        if (!t || !(at > Date.now())) return toast("Dê um nome e uma data no futuro", "err");
        const ch2 = S.chans.get(S.cur); if (!ch2) return;
        const evt = { t, at, d: $("#ed", box).value.trim() };
        const rr = sendRaw(ch2, `📅 ${t}`, 0, { evt });
        if (rr && ch2.kind === "dm") addMsg(ch2, { id: rr.id, n: S.id.nick, k: S.id.pkB64, t: `📅 ${t}`, ts: Math.floor(Date.now() / 1000), ttl: 0, p: rr.p, mine: true, at: Date.now(), trust: "ok", ref: rr.ref, status: "enviando", evt });
        close();
      };
    });
  }

  // denúncias: cópia cifrada (com a chave da sala) para quem modera
  async function reportMsg(ch, m) {
    const why = prompt(`Denunciar a mensagem de ${m.n} para quem modera ${ch.name}. Motivo:`, "");
    if (why === null) return;
    const blob = C.sealRoom(ch.key, S.id, why.slice(0, 300), 0, { x: { rep: { id: m.id, n: m.n, k: m.k, t: (m.t || (m.f ? "📎 " + m.f.nm : "")).slice(0, 1500), at: m.at, chan: m.chan || "main" } } }, "main");
    const rr = await ask({ op: "room_report", room: ch.rid, blob }, "room_done");
    if (rr.op === "error") return toast(rr.msg, "err");
    toast("Denúncia enviada para a moderação da sala", "ok");
  }
  async function reportsTab(ch, body, err) {
    const rr = await ask({ op: "room_reports", room: ch.rid }, "room_reports");
    if (err(rr)) return;
    const list = (rr.list || []).slice().reverse();
    body.innerHTML = list.length ? list.map((q) => {
      const b = C.openRoom(ch.key, q.b, "main"), rp = b && b.x && b.x.rep || {};
      return `<div class="pin"><div class="row"><b>${esc(rp.n || "?")}</b><span class="mute small">denunciado por ${esc(q.by)} · ${esc(new Date(q.at * 1000).toLocaleString("pt-BR"))}</span></div>
        <div class="text">${b ? fmt(rp.t || "") : '<span class="mute">não deu para abrir</span>'}</div><p class="small">Motivo: ${b ? esc(b.t || "(sem motivo)") : ""}</p>
        <div class="row"><button class="btn sm" data-pf="${esc(rp.n || "")}">Ver perfil / moderar</button><button class="btn sm ghost" data-rdel="${esc(q.id)}">Resolvida (apagar)</button></div></div>`; }).join("") : '<p class="mute">Nenhuma denúncia.</p>';
    body.querySelectorAll("[data-rdel]").forEach((x) => x.onclick = async () => { await ask({ op: "room_report_del", room: ch.rid, id: x.dataset.rdel }, "room_reports"); reportsTab(ch, body, err); });
    body.querySelectorAll("[data-pf]").forEach((x) => x.onclick = () => { if (x.dataset.pf) personMenu(x.dataset.pf); });
  }

  // quem pode o quê na sala (arquivos, enquetes) e modo lento
  const restricted = (ch, what) => !!(ch && ch.kind === "room" && (st(ch).restrict || {})[what]);
  const mayPost = (ch, what, nick = S.id.nick) => !restricted(ch, what) || roomPerms(ch, nick).includes(what);
  function composerPerms() {
    const ch = S.chans.get(S.cur);
    const files = !ch || mayPost(ch, "files"), polls = !ch || mayPost(ch, "polls");
    $("#fileBtn").hidden = !files; $("#micBtn").hidden = !files;
    $("#pollBtn").classList.toggle("off", !polls);
    const c = ch && ch.kind === "room" ? curChan(ch) : null;
    $("#slowTag").hidden = !(c && c.slow > 0 && !can(ch, "slow"));
    if (c && c.slow) $("#slowTag").textContent = `🐢 ${c.slow >= 60 ? Math.round(c.slow / 60) + " min" : c.slow + " s"}`;
  }

  // pastas de salas (só neste aparelho)
  function folderOf(rid) { return S.settings.folders.find((f) => f.rids.includes(rid)) || null; }
  function setFolder(rid, name) {
    for (const f of S.settings.folders) f.rids = f.rids.filter((x) => x !== rid);
    if (name) { let f = S.settings.folders.find((x) => low(x.name) === low(name)); if (!f) { f = { name: name.slice(0, 30), rids: [], open: true }; S.settings.folders.push(f); } f.rids.push(rid); }
    S.settings.folders = S.settings.folders.filter((f) => f.rids.length);
    saveSettings(); renderLists();
  }

  // trava com PIN (e digital/Windows Hello, quando o aparelho deixa): a chave fica cifrada no aparelho
  async function lockSet(pin) {
    const salt = C.newSalt();
    const key = C.pinKey(pin, salt);
    const id = S.id;
    store.set("holo.lock", { nick: id.nick, salt, box: C.sealKeyed(key, id.seed), tries: 0, mins: (store.get("holo.lock", {}) || {}).mins || 5 });
    store.del("holo.id");
  }
  function lockOff() { store.del("holo.lock"); if (S.id) store.set("holo.id", { nick: S.id.nick, seed: C.b64(S.id.seed) }); }
  const bioOk = () => !MODULE && window.PublicKeyCredential && window.isSecureContext;
  async function bioEnroll() {
    const L = store.get("holo.lock", null); if (!L) throw new Error("Ligue o PIN primeiro");
    const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
    const cred = await navigator.credentials.create({ publicKey: { challenge: rnd(32), rp: { name: "Fogueira" }, user: { id: rnd(16), name: S.id.nick, displayName: S.id.nick },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred" }, extensions: { prf: {} }, timeout: 60000 } });
    if (!cred || !(cred.getClientExtensionResults().prf || {}).enabled) throw new Error("Este aparelho não deixa usar a digital/Windows Hello para guardar a chave (falta a extensão PRF). Use só o PIN.");
    const salt = rnd(32);
    const key = await bioKey(new Uint8Array(cred.rawId), salt);
    L.bio = { cid: C.b64(new Uint8Array(cred.rawId)), salt: C.b64(salt), box: C.sealKeyed(key, S.id.seed) };
    store.set("holo.lock", L);
  }
  async function bioKey(cid, salt) {
    const a = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: "public-key", id: cid }], userVerification: "required", extensions: { prf: { eval: { first: salt } } }, timeout: 60000 } });
    const out = (((a && a.getClientExtensionResults().prf) || {}).results || {}).first;
    if (!out) throw new Error("a digital não devolveu a chave");
    return new Uint8Array(out).slice(0, 32);
  }
  function lockScreen(L) {
    $("#gate").hidden = true; $("#app").hidden = true;
    const el = document.createElement("div"); el.className = "lockscreen"; el.id = "lock";
    el.innerHTML = `<form class="lock-box" id="lockForm"><div class="lock-ic">🔒</div><h2>Fogueira bloqueada</h2><p class="mute">${esc(L.nick)} · digite o PIN</p>
      <input id="lockPin" type="password" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="PIN">
      <div class="err" id="lockErr" hidden></div>
      <button class="btn primary" type="submit">Desbloquear</button>
      ${L.bio && bioOk() ? '<button class="btn" type="button" id="lockBio">Usar digital / Windows Hello</button>' : ""}
      <button class="link" type="button" id="lockForgot">Esqueci o PIN (entrar com nick e senha)</button></form>`;
    document.body.appendChild(el);
    const go = (seed) => { el.remove(); L.tries = 0; store.set("holo.lock", L); start(C.identityFromSeed(L.nick, seed)); };
    const errT = (t) => { const e = $("#lockErr"); e.textContent = t; e.hidden = !t; };
    $("#lockForm").onsubmit = (e) => {
      e.preventDefault();
      const pin = $("#lockPin").value;
      const seed = C.openKeyed(C.pinKey(pin, L.salt), L.box);
      if (seed && seed.length === 32) return go(seed);
      L.tries = (L.tries || 0) + 1; store.set("holo.lock", L);
      if (L.tries >= 10) { store.del("holo.lock"); store.set("holo.notice", "PIN errado 10 vezes: a chave guardada neste aparelho foi apagada. Entre com nick e senha."); return location.reload(); }
      errT(`PIN errado (${10 - L.tries} tentativas antes de apagar a chave deste aparelho)`); $("#lockPin").value = "";
    };
    const bb = $("#lockBio"); if (bb) bb.onclick = async () => { try { const seed = C.openKeyed(await bioKey(C.ub64(L.bio.cid), C.ub64(L.bio.salt)), L.bio.box); if (seed) go(seed); else errT("Não deu: use o PIN"); } catch (e) { errT(e.message || "Não deu: use o PIN"); } };
    $("#lockForgot").onclick = () => { if (!confirm("Apagar a chave guardada neste aparelho e entrar com nick e senha?")) return; store.del("holo.lock"); el.remove(); gate(); };
    setTimeout(() => $("#lockPin").focus(), 50);
  }
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    const L = store.get("holo.lock", null);
    if (!L || !S.id) return;
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > (L.mins || 5) * 60000) location.reload();   // a chave sai da memória: volta a pedir o PIN
  });

  // prévia de link (só na Central: o motor busca a página no seu PC; o servidor não vê o link)
  async function linkPreview(text) {
    if (!MODULE) return null;
    const u = (String(text).match(/\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/) || [])[0];
    if (!u) return null;
    try {
      const rr = await Promise.race([window.piphin.invoke("preview", u), new Promise((res) => setTimeout(() => res(null), 4000))]);
      const d = rr && rr.ok && rr.data; if (!d || !d.t) return null;
      let i = "";
      if (d.img) { try { const img = await loadImg(new Blob([C.ub64(d.img)], { type: d.imgType || "image/jpeg" })); const k = Math.min(1, 160 / Math.max(img.naturalWidth, img.naturalHeight)); const cv = document.createElement("canvas"); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k); cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height); i = cv.toDataURL("image/jpeg", 0.7); if (i.length > 12000) i = ""; } catch {} }
      return { u, t: String(d.t).slice(0, 140), d: String(d.d || "").slice(0, 240), s: String(d.s || "").slice(0, 60), i };
    } catch { return null; }
  }
  const cleanLp = (x) => { const l = x && x.lp; if (!l || typeof l !== "object" || !/^https?:\/\//.test(String(l.u))) return null; return { u: String(l.u).slice(0, 500), t: String(l.t || "").slice(0, 140), d: String(l.d || "").slice(0, 240), s: String(l.s || "").slice(0, 60), i: /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(String(l.i || "")) ? String(l.i) : "" }; };
  const lpHtml = (l) => `<a class="lp" href="${esc(l.u)}" target="_blank" rel="noopener noreferrer nofollow">${l.i ? `<img src="${l.i}" alt="">` : ""}<div><small>${esc(l.s || new URL(l.u).host)}</small><b>${esc(l.t)}</b>${l.d ? `<span>${esc(l.d)}</span>` : ""}</div></a>`;

  // notificação no celular/PC mesmo com a Fogueira fechada (Web Push sem conteúdo: só "chegou mensagem privada")
  const pushOk = () => !MODULE && "serviceWorker" in navigator && "PushManager" in window && window.isSecureContext && !!S.vapid;
  const ub64u = (t) => { const b = atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  async function pushSet(on) {
    const reg = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (on) {
      if (Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted") throw new Error("O navegador não permitiu notificações");
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: ub64u(S.vapid) });
      const r = await ask({ op: "push_sub", endpoint: sub.endpoint, on: true }, "push_set");
      if (r.op === "error") { await sub.unsubscribe().catch(() => {}); throw new Error(r.msg); }
    } else if (sub) {
      await ask({ op: "push_sub", endpoint: sub.endpoint, on: false }, "push_set");
      await sub.unsubscribe().catch(() => {});
    }
    store.set("holo.push", !!on);
  }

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
    if (ev.pk && ev.pre && C.verifyPrekey(ev.pk, ev.pre)) S.pre[n] = { ...ev.pre, pk: ev.pk, got: Date.now() }; else if (ev.pk) delete S.pre[n];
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
        S.perms = ev.perms || []; S.myTags = ev.tags || []; S.tagDefs = ev.tag_defs || S.tagDefs; notePhoto(ev.nick, ev.ph || ""); S.gif = ev.gif || null; $("#gifBtn").hidden = !S.gif; setTimeout(refreshFriends, 300);
        $("#navAdmin").hidden = !S.admin;
        S.pres = ev.pr || "on"; S.vapid = ev.vapid || ""; versionCheck(ev);
        S.blocked = new Set((ev.blocked || []).map(low)); S.blockedList = ev.blocked || [];
        setTimeout(syncPull, 1500);
        setTimeout(() => loadPrekeys().catch(() => {}), 800);
        if (pushOk() && store.get("holo.push", false)) pushSet(true).catch(() => {});
        setTimeout(checkAccount, 500);
        if (ev.motd && ev.motd !== store.get("holo.motdSeen", "")) showBanner(`<span>📢 ${esc(ev.motd)}</span>`, "info"), store.set("holo.motdSeen", ev.motd);
        if (ev.nick !== S.id.nick) { S.id.nick = ev.nick; if (!store.get("holo.lock", null)) store.set("holo.id", { nick: ev.nick, seed: C.b64(S.id.seed) }); }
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
        if (ev.cleared) sys(ch, `${ev.by} apagou o histórico guardado da sala`);
        if (ev.unlisted) { ch.pub = false; saveRooms(); }
        return;
      }
      case "room_structure": {
        const ch = byRid(ev.room); if (!ch) return;
        ch.struct = ev.structure;
        ch.settings = { owner: ev.structure.owner, history: ev.structure.history, bans: ev.structure.bans || [] };
        loadEmojis(ch); if (ch.cid === S.cur) composerPerms();
        if (ev.muted && low(ev.muted) === low(S.id.nick)) toast(ev.mins ? `Você foi silenciado em ${ch.name} por ${ev.mins >= 1440 ? Math.round(ev.mins / 1440) + " dia(s)" : ev.mins >= 60 ? Math.round(ev.mins / 60) + " h" : ev.mins + " min"}` : `Você pode escrever de novo em ${ch.name}`, ev.mins ? "err" : "ok");
        if (ev.kicked) sys(ch, `${ev.by} ${ev.ban ? "baniu" : "tirou"} ${ev.kicked} da sala`);
        else if (ev.cleared) { const c = st(ch).channels.find((x) => x.id === ev.chan); addMsg(ch, { sys: true, chan: ev.chan === "*" ? ch.cur : ev.chan, t: `${ev.by} apagou o histórico guardado ${ev.chan === "*" ? "de todos os canais" : c ? "de #" + chName(ch, c) : ""}`, at: Date.now() }); }
        const cur = st(ch).channels.find((c) => c.id === ch.cur);
        if (!cur || !chanVisible(ch, cur)) ch.cur = (st(ch).channels.find((c) => c.type === "text" && chanVisible(ch, c)) || { id: "main" }).id;
        const a = calls.active();
        if (a && a.kind === "room" && a.target === ch.rid) { const vc = st(ch).channels.find((c) => c.id === a.chan); if (!vc || !chanVisible(ch, vc)) calls.hangup("o canal de voz foi apagado ou fechado para você"); }
        if (ch.cid === S.cur) { renderChanbar(); renderTop(); renderMembers(); renderView(); }
        if (!$("#modal").hidden && $("#rsBody") && S.rsOpen && S.rsOpen.ch === ch) roomSettings(ch, S.rsOpen.tab);   // configurações abertas: mostra o que mudou
        return;
      }
      case "voice": {
        const ch = byRid(ev.room); if (!ch) return;
        const l = new Set(ch.voice[ev.chan] || []);
        if (ev.on) { for (const k of Object.keys(ch.voice)) ch.voice[k] = (ch.voice[k] || []).filter((n) => n !== ev.nick); l.add(ev.nick); } else l.delete(ev.nick);
        ch.voice[ev.chan] = [...l];
        const a = calls.active();
        if (a && a.kind === "room" && a.target === ch.rid && a.chan === ev.chan && low(ev.nick) !== low(S.id.nick)) { if (ev.on) calls.offerTo(ev.nick); else calls.gone(ev.nick, ch.rid); }
        if (ch.cid === S.cur) { renderChanbar(); renderMembers(); }
        return;
      }
      case "friend": {
        const msg = { request: `${ev.nick} quer ser seu amigo`, accepted: `${ev.nick} aceitou a sua amizade`, best: `${ev.nick} colocou você nos melhores amigos ★` }[ev.kind];
        if (msg) { toast(msg, "ok"); notify("Fogueira", msg); }
        refreshFriends();
        return;
      }
      case "user_profile_upd": {
        const ch = byRid(ev.room); if (!ch) return;
        const p = ch.members.get(ev.nick); if (p) Object.assign(p, ev.p || {});
        notePhoto(ev.nick, (ev.p || {}).ph || "");
        if (ch.cid === S.cur) { renderMembers(); renderView(); renderChanbar(); }
        return;
      }
      case "user_tags": {
        const ch = byRid(ev.room); if (!ch) return;
        const p = ch.members.get(ev.nick); if (p) p.t = ev.t;
        S.userTags[low(ev.nick)] = ev.t;
        if (ch.cid === S.cur) { renderMembers(); renderView(); }
        return;
      }
      case "my_tags": {
        S.myTags = ev.tags || []; S.perms = ev.perms || []; S.admin = !!ev.admin;
        $("#navAdmin").hidden = !S.admin;
        toast("As suas tags mudaram", "ok");
        if (S.cur === "admin" && !S.admin) select("lobby"); else { renderChanbar(); renderTop(); }
        return;
      }
      case "rooms": S.rooms = ev.rooms || []; S.online = ev.online || S.online; S.roomsAt = Date.now(); if (S.cur === "lobby") renderView(); renderLists(); return;
      case "published": return;
      case "joined": {
        const ch = byRid(ev.room); if (!ch) return;
        ch.members = new Map(Object.entries(ev.profiles || {}));
        for (const [n, p] of ch.members) notePhoto(n, p.ph || "");
        for (const n of ev.members || []) if (!ch.members.has(n)) ch.members.set(n, { a: 0, c: "" });
        const first = !ch.loaded;
        ch.settings = ev.settings || { owner: "", history: "off", bans: [] };
        ch.struct = ev.structure || ch.struct;
        loadEmojis(ch);
        ch.voice = ev.voice || {};
        ch.manager = !!ev.manager;
        const mainC = st(ch).channels.find((c) => c.id === "main") || { history: ch.settings.history };
        ch.histLoaded.add("main");
        if (ev.history && ev.history.length && first) {
          for (const h of ev.history) handleRoomBlob(ch, h.blob, h.t, true, "main");
          sys(ch, `— acima: ${HIST[mainC.history] || "histórico"} —`);
        } else if (first && (mainC.history || "off") === "off") sys(ch, "Este canal não guarda histórico: só vê as mensagens quem está aqui na hora.");
        ch.loaded = true;
        if (ch.cur !== "main" && !ch.histLoaded.has(ch.cur)) selectChan(ch, ch.cur);
        if (ch.pub && ch.manager) S.net.send({ op: "publish", room: ch.rid, name: ch.name, topic: ch.topic || "" });
        if (ch.cid === S.cur) { renderView(); renderTop(); renderChanbar(); } renderLists(); renderMembers();
        return;
      }
      case "presence": {
        const ch = byRid(ev.room); if (!ch) return;
        if (ev.on) { ch.members.set(ev.nick, { a: ev.a | 0, c: ev.c || "", t: ev.t || [], ph: ev.ph || "", pr: ev.pr || "on", sx: ev.sx || "" }); notePhoto(ev.nick, ev.ph || ""); sys(ch, `${ev.nick} entrou na sala`); }
        else { ch.members.delete(ev.nick); sys(ch, `${ev.nick} saiu da sala`); calls.gone(ev.nick, ev.room); }
        if (ch.cid === S.cur) { renderMembers(); renderChanbar(); } renderTop();
        return;
      }
      case "msg": { const ch = byRid(ev.room); if (ch) handleRoomBlob(ch, ev.blob, ev.t, false, ev.chan || "main"); return; }
      case "dm": return handleDm(ev);
      case "dm_ok": {
        for (const ch of S.chans.values()) if (ch.kind === "dm") for (const m of ch.msgs) if (m.ref === ev.ref) { m.status = ev.stored ? "guardada: chega quando entrar" : "entregue"; if (ch.cid === S.cur) renderView(); }
        return;
      }
      case "whois": return onWhois(ev);
      case "presence_set": S.pres = ev.pr || "on"; renderMe(); return;
      case "report_new": { const ch = byRid(ev.room); if (ch) toast(`Nova denúncia em ${ch.name}: ⚙ da sala › Denúncias`, "err"); return; }
      case "gif_cfg": S.gif = ev.gif || null; $("#gifBtn").hidden = !S.gif; return;
      case "file_gone": return;
      case "error":
        if (ev.code === "offline") { const ch = S.chans.get("d:" + low(ev.to || "")); if (ch && !calls.active()) sys(ch, `${ev.to} está offline.`); return; }
        if (ev.code === "rate") return toast("Devagar: muitas mensagens seguidas", "err");
        if (ev.code === "slow") return toast(`Modo lento: uma mensagem a cada ${ev.secs >= 60 ? Math.round(ev.secs / 60) + " min" : ev.secs + " s"} neste canal`, "err");
        if (ev.code === "muted") return toast(ev.until ? `Você está silenciado nesta sala até ${fmtTime(ev.until * 1000)}` : ev.msg, "err");
        if (ev.code === "banned") { const ch = byRid(ev.room); if (ch) { S.chans.delete(ch.cid); saveRooms(); if (S.cur === ch.cid) select("lobby"); else renderLists(); } return toast("Você foi banido dessa sala", "err"); }
        return toast(ev.msg || "erro do servidor", "err");
    }
  }
  function handleRoomBlob(ch, blob, t, hist, chan = "main") {
    const b = C.openRoom(ch.key, blob, chan);
    if (!b || !S.replay.fresh(b)) return;
    const mine = b.k === S.id.pkB64;
    if (b.d) { if (!hist && !mine && b.d.call) calls.onSignal(b.n, b.d, ch.rid); return; }
    if (b.x && (mine || trust(b.n, b.k) !== "bad") && applyX(ch, b, { hist, chan, mine })) return;
    if (!mine && S.blocked.has(low(b.n)) && b.x && b.x.ty) return;
    if (hist && b.ttl && Date.now() / 1000 - b.ts > b.ttl) return;
    const f = cleanFile(b.x);
    if (!b.t && !f) return;
    addMsg(ch, { id: b.id, n: b.n, k: b.k, t: b.t, ts: b.ts, ttl: b.ttl, p: b.p || {}, mine, hist, chan, re: cleanRe(b.x), f, th: cleanTh(ch, b.x), poll: mine || mayPost(ch, "polls", b.n) ? cleanPoll(b.x) : null, evt: cleanEvt(b.x), lp: cleanLp(b.x), blk: !mine && S.blocked.has(low(b.n)), at: (t || b.ts) * 1000, trust: mine ? "ok" : trust(b.n, b.k), late: !hist && !C.Replay.onTime(b) });
  }
  function handleDm(ev) {
    const b = C.openDm(S.id, ev.from_pk, ev.blob);
    if (b && b.gone) { if (!S.blocked.has(low(ev.from))) { const ch = dmChannel(ev.from, ev.from_pk); addMsg(ch, { sys: true, t: `Uma privada antiga de ${ev.from} não abre mais: a chave semanal dela já foi apagada (sigilo futuro).`, at: Date.now() }); } return; }
    if (!b || low(b.n) !== low(ev.from)) return;
    const pin = S.keys[low(ev.from)];
    if (pin && pin !== ev.from_pk) { keyChanged(ev.from, ev.from_pk).then((okk) => { if (okk) handleDm(ev); else toast(`A chave de ${ev.from} mudou sem recuperação registrada: mensagem ignorada.`, "err"); }); return; }
    if (!pin) { S.keys[low(ev.from)] = ev.from_pk; savePins(); }
    if (!S.replay.fresh(b)) return;   // depois da chave: a mensagem que esperou a confirmação da chave nova não conta como repetida
    if (b.d) { if (b.d.call) calls.onSignal(ev.from, b.d, null); return; }
    if (S.blocked.has(low(ev.from))) return;
    if (b.x && (b.x.ty || b.x.rx || b.x.ed || b.x.del || b.x.vote || b.x.rd || b.x.rsvp)) { const ch0 = S.chans.get("d:" + low(ev.from)); if (ch0) applyX(ch0, b, { hist: !!ev.stored, chan: "main", mine: false }); return; }
    const f = cleanFile(b.x);
    if (!b.t && !f) return;
    const ch = dmChannel(ev.from, ev.from_pk);
    addMsg(ch, { id: b.id, n: b.n, k: b.k, t: b.t, ts: b.ts, ttl: b.ttl, p: b.p || {}, re: cleanRe(b.x), f, th: cleanTh(ch, b.x), poll: cleanPoll(b.x), evt: cleanEvt(b.x), lp: cleanLp(b.x), at: ev.stored ? b.ts * 1000 : Date.now(), trust: "ok", stored: !!ev.stored, late: !ev.stored && !C.Replay.onTime(b) });
    renderLists();
    if (ch.cid === S.cur) sendRead(ch);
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
  function send(text, file) {
    const ch = S.chans.get(S.cur); if (!ch || (!text.trim() && !file)) return;
    if (ch.kind === "room") { const c = curChan(ch); if (c.ro && !can(ch, "announce")) return toast("Canal só de leitura: você não tem cargo para escrever aqui", "err"); }
    if (S.editing) {
      const m = S.editing; S.editing = null; renderReplyBar();
      if (text.trim() && text !== m.t && findMsg(ch, m.id) === m) act(ch, m, { ed: m.id }, text);
      return;
    }
    const ttl = +$("#ttl").value || 0;
    const x = {};
    if (S.replyTo) x.re = S.replyTo;
    if (file) x.f = file;
    S.replyTo = null; renderReplyBar();
    S.typingSent = 0;
    delete S.drafts[ch.cid]; store.set("holo.drafts", S.drafts);
    if (MODULE && !file && /https?:\/\//.test(text) && !x.lp) {
      linkPreview(text).then((lp) => { if (lp) x.lp = lp; const r2 = sendRaw(ch, text, ttl, Object.keys(x).length ? x : null); if (r2 && ch.kind === "dm") addMsg(ch, { id: r2.id, n: S.id.nick, k: S.id.pkB64, t: text, ts: Math.floor(Date.now() / 1000), ttl, p: r2.p, mine: true, at: Date.now(), trust: "ok", ref: r2.ref, status: "enviando", re: x.re || null, lp: x.lp || null }); });
      return;
    }
    const r = sendRaw(ch, text, ttl, Object.keys(x).length ? x : null);
    if (r && ch.kind === "dm") addMsg(ch, { id: r.id, n: S.id.nick, k: S.id.pkB64, t: text, ts: Math.floor(Date.now() / 1000), ttl, p: r.p, mine: true, at: Date.now(), trust: "ok", ref: r.ref, status: "enviando", re: x.re || null, f: x.f || null });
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
    onChange: () => { renderCallbar(); renderTop(); renderLists(); renderChanbar(); },
    onVoiceJoin: (rid, chan) => S.net.send({ op: "voice", room: rid, chan, on: true }),
    onVoiceLeave: (rid, chan) => S.net.send({ op: "voice", room: rid, chan, on: false }),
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
      <div class="row center"><button class="btn primary" id="acc">Atender</button><button class="btn danger" id="dec">Recusar</button></div></div>`, (box, close) => {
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

  // ------------------------------------------------------------------ tags globais e cargos das salas
  const GPERM_NAMES = { banner: "Banner no perfil", public_rooms: "Criar salas públicas (na lista)", users: "Gerenciar contas (desativar, apagar, duas etapas)", invites: "Convites sem limite e ver todos",
    moderate: "Moderar qualquer sala", motd: "Aviso para todos", tags: "Criar tags e dar tags" };
  const RPERM_NAMES = { room: "Configurar a sala", channels: "Criar e editar canais", roles: "Criar e dar cargos", kick: "Expulsar, silenciar e ver denúncias", ban: "Banir", history: "Histórico (mudar e apagar)", announce: "Escrever em canais só de leitura", pin: "Fixar mensagens", files: "Mandar arquivos e áudios (quando a sala restringe)", polls: "Criar enquetes (quando a sala restringe)", slow: "Ignorar o modo lento" };
  const RPERMS = Object.keys(RPERM_NAMES);
  const tagDef = (id) => (S.tagDefs || []).find((t) => t.id === id);
  const myRank = () => Math.max(0, ...(S.myTags || []).map((i) => (tagDef(i) || {}).pos || 0));
  function topTag(ids) { const t = (ids || []).map(tagDef).filter(Boolean).sort((a, b) => b.pos - a.pos)[0]; return t || null; }
  const tagPill = (ids) => { const t = topTag(ids); return t ? `<span class="gtag" style="--c:${esc(t.color)}" title="Tag ${esc(t.name)}">${esc(t.name)}</span>` : ""; };
  function tagsOf(nick) { for (const c of S.chans.values()) if (c.kind === "room") { const p = c.members.get(nick); if (p && p.t) return p.t; } return S.userTags[low(nick)] || []; }

  // nomes de canais e cargos chegam cifrados com a chave da sala
  function chName(ch, c) { const n = c.n ? C.openName(ch.key, c.n) : ""; return n || (c.id === "main" ? "geral" : c.type === "voice" ? "Voz" : "canal"); }
  const roleName = (ch, r) => C.openName(ch.key, r.n) || "cargo";
  const st = (ch) => ch.struct || { owner: "", history: "off", bans: [], channels: [{ id: "main", type: "text", n: "", history: "off", roles: [] }], roles: [], mroles: {} };
  const memberRoles = (ch, nick) => ((st(ch).mroles || {})[low(nick)] || {}).roles || [];
  const isOwner = (ch, nick) => low(st(ch).owner || "") === low(nick);
  function roomPerms(ch, nick = S.id.nick) {
    if (isOwner(ch, nick) || (low(nick) === low(S.id.nick) && (S.perms || []).includes("moderate"))) return RPERMS;
    const mine = memberRoles(ch, nick), p = new Set();
    for (const r of st(ch).roles) if (mine.includes(r.id)) for (const x of r.perms || []) p.add(x);
    return [...p];
  }
  const can = (ch, perm) => roomPerms(ch).includes(perm);
  function roomRank(ch, nick = S.id.nick) {
    if (isOwner(ch, nick)) return 1001;
    if (low(nick) === low(S.id.nick) && (S.perms || []).includes("moderate")) return 1000;
    const mine = memberRoles(ch, nick);
    return Math.max(0, ...st(ch).roles.filter((r) => mine.includes(r.id)).map((r) => r.pos));
  }
  const topRole = (ch, nick) => st(ch).roles.filter((r) => memberRoles(ch, nick).includes(r.id)).sort((a, b) => b.pos - a.pos)[0] || null;
  const chanVisible = (ch, c) => !c.roles || !c.roles.length || can(ch, "room") || c.roles.some((r) => memberRoles(ch, S.id.nick).includes(r));
  const curChan = (ch) => st(ch).channels.find((c) => c.id === ch.cur) || st(ch).channels.find((c) => c.type === "text") || { id: "main", type: "text" };
  const nickColor = (ch, nick, p) => { const r = ch && ch.kind === "room" ? topRole(ch, nick) : null; return r ? r.color : AV.colorOf(nick, p && p.c); };

  // ------------------------------------------------------------------ canais: trocar, histórico, voz
  async function selectChan(ch, id) {
    const c = st(ch).channels.find((x) => x.id === id);
    if (!c || !chanVisible(ch, c)) return;
    if (c.type === "voice") return joinVoice(ch, id);
    ch.cur = id;
    ch.cunread[id] = 0;
    ch.unread = Object.values(ch.cunread).reduce((a, b) => a + b, 0);
    renderChanbar(); renderTop(); renderView(); renderLists();
    $("#input").placeholder = `Mensagem em #${chName(ch, c)}`;
    if (!ch.histLoaded.has(id) && S.net) {
      ch.histLoaded.add(id);
      try {
        const r = await ask({ op: "chan_history", room: ch.rid, chan: id }, "chan_history");
        if (r.op === "error") return;
        for (const h of r.history || []) handleRoomBlob(ch, h.blob, h.t, true, id);
        if ((r.history || []).length) addMsg(ch, { sys: true, chan: id, t: `— acima: ${HIST[c.history] || "histórico"} —`, at: Date.now() });
        else if ((c.history || "off") === "off") addMsg(ch, { sys: true, chan: id, t: "Este canal não guarda histórico: só vê as mensagens quem está aqui na hora.", at: Date.now() });
      } catch {}
    }
  }
  async function joinVoice(ch, id) {
    const a = calls.active();
    if (a && a.kind === "room" && a.target === ch.rid && a.chan === id) return;
    if (a) calls.hangup();
    try { await calls.joinRoom(ch.rid, id); } catch (e) { toast(micError(e), "err"); }
  }

  // ------------------------------------------------------------------ barra de canais da sala
  function renderChanbar() {
    const ch = S.chans.get(S.cur), el = $("#chanbar");
    const show = !!(ch && ch.kind === "room");
    el.hidden = !show;
    document.body.classList.toggle("with-chanbar", show);
    if (!show) return;
    const s = st(ch), a = calls.active();
    const texts = s.channels.filter((c) => c.type === "text" && chanVisible(ch, c));
    const voices = s.channels.filter((c) => c.type === "voice" && chanVisible(ch, c));
    const manageAny = ["room", "channels", "roles", "kick", "ban", "history"].some((p) => can(ch, p));
    el.innerHTML = `<div class="cbar-head"><div class="grow"><b>${ch.pw ? "🔒 " : ""}${esc(ch.name)}</b><small>${ch.members.size} na sala · dono: ${esc(s.owner || "?")}</small></div>
        <button class="mini" id="rsBtn" title="${manageAny ? "Configurar a sala" : "Sobre a sala"}">⚙</button></div>
      <div class="side-title">Canais de texto ${can(ch, "channels") ? '<button class="mini" data-newchan="text" title="Criar canal de texto">+</button>' : ""}</div>
      ${texts.map((c) => `<button class="item chan ${ch.cur === c.id ? "active" : ""}" data-chan="${esc(c.id)}"><span class="ic">${c.ro ? "📢" : "#"}</span><span class="grow">${esc(chName(ch, c))}</span>${c.roles && c.roles.length ? '<span title="Só alguns cargos veem">🔒</span>' : ""}${ch.cunread[c.id] ? `<em>${ch.cunread[c.id]}</em>` : ""}</button>`).join("")}
      <div class="side-title">Canais de voz ${can(ch, "channels") ? '<button class="mini" data-newchan="voice" title="Criar canal de voz">+</button>' : ""}</div>
      ${voices.map((c) => { const inIt = a && a.kind === "room" && a.target === ch.rid && a.chan === c.id; const people = (ch.voice[c.id] || []);
        return `<button class="item chan voice ${inIt ? "active" : ""}" data-chan="${esc(c.id)}" title="${inIt ? "Você está aqui" : "Entrar na voz"}"><span class="ic">🔊</span><span class="grow">${esc(chName(ch, c))}</span>${people.length ? `<small>${people.length}</small>` : ""}</button>
        ${people.length ? `<div class="vmembers">${people.map((n) => { const p = ch.members.get(n) || {}; const peer = inIt && a.peers.get(n); return `<div class="vm ${peer && peer.level > 0.04 ? "talk" : ""}" data-vn="${esc(n)}">${avatar(p.a, p.c, n)}<span style="color:${esc(nickColor(ch, n, p))}">${esc(n)}</span></div>`; }).join("")}</div>` : ""}`; }).join("") || '<p class="empty-s">Nenhum canal de voz</p>'}
      ${a && a.kind === "room" && a.target === ch.rid ? `<div class="vnow"><span class="live">●</span><span class="grow">Na voz: <b>${esc(chName(ch, s.channels.find((c) => c.id === a.chan) || { id: a.chan, type: "voice" }))}</b></span><button class="btn sm danger" id="vLeave">Sair</button></div>` : ""}`;
    el.querySelectorAll("[data-chan]").forEach((b) => b.onclick = () => { selectChan(ch, b.dataset.chan); el.classList.remove("open"); $("#scrim").hidden = true; });
    el.querySelectorAll("[data-newchan]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); chanDialog(ch, null, b.dataset.newchan); });
    $("#rsBtn", el).onclick = () => roomSettings(ch);
    const vl = $("#vLeave", el); if (vl) vl.onclick = () => calls.hangup();
  }

  // ------------------------------------------------------------------ configurações da sala (abas)
  const HIST_OPTS = `<option value="off">Sem histórico</option><option value="1d">Guardar 1 dia</option><option value="7d">Guardar 7 dias</option><option value="30d">Guardar 30 dias</option><option value="forever">Guardar sempre (últimas 1000)</option>`;
  function roomSettings(ch, tab) {
    const s = st(ch);
    const tabs = [["geral", "Geral"], ["canais", "Canais"], ["cargos", "Cargos"], ["membros", "Membros"], ["banidos", "Banidos"], ["emojis", "Emojis"], ["denuncias", `Denúncias${st(ch).reports_n ? ` (${st(ch).reports_n})` : ""}`]].filter(([k]) =>
      k === "geral" || k === "emojis" || (k === "denuncias" && (can(ch, "kick") || can(ch, "ban"))) || (k === "canais" && can(ch, "channels")) || (k === "cargos" && can(ch, "roles")) || (k === "membros" && ["roles", "kick", "ban"].some((p) => can(ch, p))) || (k === "banidos" && can(ch, "ban")));
    tab = tab || "geral";
    S.rsOpen = { ch, tab };
    const listed = ch.pub || S.rooms.some((r) => low(r.name) === low(ch.name));
    const close = modal(`<h2>${esc(ch.name)}</h2><div class="tabs-row">${tabs.map(([k, t]) => `<button class="btn sm ${k === tab ? "primary" : ""}" data-rt="${k}">${t}</button>`).join("")}</div><div id="rsBody" class="rs-body"></div>
      <div class="row end"><button class="btn danger" id="leave">Sair da sala</button><button class="btn" data-close>Fechar</button></div>`, (box, close) => {
      box.querySelectorAll("[data-rt]").forEach((b) => b.onclick = () => { close(); roomSettings(ch, b.dataset.rt); });
      $("#leave", box).onclick = () => { close(); leaveRoom(ch); };
      const body = $("#rsBody", box);
      const err = (r) => { if (r && r.op === "error") { toast(r.msg, "err"); return true; } return false; };
      if (tab === "denuncias") { body.innerHTML = '<p class="mute">carregando...</p>'; reportsTab(ch, body, err); return; }
      if (tab === "emojis") {
        const list = ch.emojis ? [...ch.emojis] : [];
        body.innerHTML = `<p class="mute">Emojis desta sala: escreva <code>:nome:</code> na mensagem ou use o botão 😀. O nome e a imagem vão cifrados com a chave da sala.</p>
          <div class="emo-grid">${list.map(([n, e]) => `<div class="emo-it"><img class="emo big" src="${e.url}" alt=":${esc(n)}:"><code>:${esc(n)}:</code>${can(ch, "room") ? `<button class="mini" data-delemo="${esc(e.id)}" title="Apagar">✕</button>` : ""}</div>`).join("") || '<p class="mute small">Nenhum emoji ainda.</p>'}</div>
          ${can(ch, "room") ? `<div class="row"><input id="emoName" maxlength="24" placeholder="nome (ex.: kekw)" spellcheck="false" autocapitalize="off"><input type="file" id="emoFile" accept="image/png,image/jpeg,image/webp,image/gif"><button class="btn primary" id="emoAdd">Adicionar</button></div><p class="mute small">A imagem é reduzida para 96×96. Até 60 emojis por sala.</p>` : ""}`;
        body.querySelectorAll("[data-delemo]").forEach((b) => b.onclick = async () => { if (err(await ask({ op: "room_emoji", room: ch.rid, id: b.dataset.delemo, on: false }, "room_done"))) return; ch.emojiEv = -1; await loadEmojis(ch); roomSettings(ch, "emojis"); });
        const ea = $("#emoAdd", body);
        if (ea) ea.onclick = async () => { const f = $("#emoFile", body).files[0]; if (!f) return toast("Escolha uma imagem", "err"); ea.disabled = true; try { await addEmoji(ch, f, $("#emoName", body).value.trim().toLowerCase()); ch.emojiEv = -1; await loadEmojis(ch); toast("Emoji adicionado", "ok"); roomSettings(ch, "emojis"); } catch (e) { toast(e.message, "err"); ea.disabled = false; } };
        return;
      }
      if (tab === "geral") {
        const pubOk = (S.perms || []).includes("public_rooms") && can(ch, "room") && !ch.pw;
        body.innerHTML = `<label class="check"><input type="checkbox" id="muteChk" ${isMuted(ch) ? "checked" : ""}> 🔕 Silenciar esta sala neste aparelho (sem som e sem notificação; menções a você continuam avisando)</label>
          <label class="field">📁 Pasta (só neste aparelho)<input id="foldIn" list="foldList" maxlength="30" placeholder="sem pasta" value="${esc((folderOf(ch.rid) || {}).name || "")}"><datalist id="foldList">${S.settings.folders.map((f) => `<option value="${esc(f.name)}">`).join("")}</datalist></label>
          ${can(ch, "room") ? `<label class="check"><input type="checkbox" id="rsFiles" ${restricted(ch, "files") ? "checked" : ""}> Só cargos com a permissão "Mandar arquivos e áudios" mandam arquivos aqui</label>
          <label class="check"><input type="checkbox" id="rsPolls" ${restricted(ch, "polls") ? "checked" : ""}> Só cargos com a permissão "Criar enquetes" criam enquetes aqui</label>` : ""}
          <div class="row"><button class="btn sm" id="invLink">Copiar link de convite</button><span class="mute small">${ch.pw ? "O link leva a senha da sala: mande só para quem pode entrar." : "Quem abrir o link entra direto na sala."}</span></div>
          <p class="mute">${ch.pw ? "Sala com senha: só quem souber o nome e a senha encontra." : listed ? "Sala pública: aparece na lista." : "Sala sem senha fora da lista."} Dono: <b>${esc(s.owner)}</b>. Você: <b>${roomPerms(ch).length === RPERMS.length ? "pode tudo aqui" : roomPerms(ch).map((p) => RPERM_NAMES[p]).join(", ") || "membro"}</b>.</p>
          ${can(ch, "room") && !ch.pw ? `<label class="field">Assunto (aparece na lista)<input id="topic" maxlength="140" value="${esc(ch.topic)}"></label>` : ""}
          ${pubOk ? `<label class="check"><input type="checkbox" id="pubChk" ${listed ? "checked" : ""}> Mostrar na lista de salas públicas</label>` : (!ch.pw && can(ch, "room") ? '<p class="mute small">Colocar na lista pública: só quem tem tag com a permissão de salas públicas.</p>' : "")}
          ${can(ch, "history") ? `<label class="field">Histórico padrão (canais novos e o #geral)<select id="hist">${HIST_OPTS}</select></label><div class="row"><button class="btn danger" id="clearAll">Apagar o histórico de todos os canais</button></div>` : ""}
          ${can(ch, "room") || can(ch, "history") ? '<div class="row end"><button class="btn primary" id="save">Salvar</button></div>' : ""}`;
        const h = $("#hist", body); if (h) h.value = s.history || "off";
        $("#foldIn", body).onchange = (e) => { setFolder(ch.rid, e.target.value.trim()); toast(e.target.value.trim() ? `Sala na pasta ${e.target.value.trim()}` : "Sala fora das pastas", "ok"); };
        const rsSave = async () => { if (err(await ask({ op: "room_restrict", room: ch.rid, files: $("#rsFiles", body).checked, polls: $("#rsPolls", body).checked }, "room_done"))) return; toast("Salvo", "ok"); };
        if ($("#rsFiles", body)) { $("#rsFiles", body).onchange = rsSave; $("#rsPolls", body).onchange = rsSave; }
        $("#muteChk", body).onchange = (e) => { if (e.target.checked) S.settings.muted[ch.rid] = true; else delete S.settings.muted[ch.rid]; saveSettings(); renderLists(); };
        $("#invLink", body).onclick = async () => {
          const base = MODULE ? SERVER : location.origin + "/";
          const url = `${base}#sala=${encodeURIComponent(ch.name)}${ch.pw ? "&senha=" + encodeURIComponent(ch.pw) : ""}`;
          try { await navigator.clipboard.writeText(url); toast("Link copiado", "ok"); } catch { prompt("Copie o link:", url); }
        };
        const ca = $("#clearAll", body); if (ca) ca.onclick = async () => { if (!confirm("Apagar as mensagens guardadas de todos os canais desta sala?")) return; if (!err(await ask({ op: "room_clear", room: ch.rid, chan: "*" }, "room_done"))) toast("Histórico apagado", "ok"); };
        const sv = $("#save", body);
        if (sv) sv.onclick = async () => {
          if (h && h.value !== s.history && err(await ask({ op: "room_set", room: ch.rid, history: h.value }, "room_done"))) return;
          const t = $("#topic", body); if (t) ch.topic = t.value.trim();
          const p = $("#pubChk", body);
          if (p && p.checked) { ch.pub = true; S.net.send({ op: "publish", room: ch.rid, name: ch.name, topic: ch.topic }); }
          else if (p && listed) { ch.pub = false; if (err(await ask({ op: "unpublish", room: ch.rid }, "unpublished"))) return; }
          saveRooms(); S.net.send({ op: "rooms" }); toast("Sala salva", "ok"); close();
        };
      } else if (tab === "canais") {
        body.innerHTML = `<div class="row"><button class="btn primary" id="newT">+ Canal de texto</button><button class="btn" id="newV">+ Canal de voz</button></div>
          <table class="adm"><tbody>${s.channels.map((c) => `<tr><td>${c.type === "voice" ? "🔊" : c.ro ? "📢" : "#"} <b>${esc(chName(ch, c))}</b><br><span class="mute small">${c.type === "voice" ? "voz" : esc(HIST[c.history] || "sem histórico") + (c.ro ? " · só leitura" : "")}${c.roles && c.roles.length ? " · só: " + c.roles.map((id) => esc(roleName(ch, s.roles.find((r) => r.id === id) || { n: "" }))).join(", ") : ""}</span></td>
            <td class="acts"><button class="btn sm" data-ec="${esc(c.id)}">Editar</button><button class="btn sm danger" data-dc="${esc(c.id)}">Apagar</button></td></tr>`).join("")}</tbody></table>`;
        $("#newT", body).onclick = () => { close(); chanDialog(ch, null, "text"); };
        $("#newV", body).onclick = () => { close(); chanDialog(ch, null, "voice"); };
        body.querySelectorAll("[data-ec]").forEach((b) => b.onclick = () => { close(); chanDialog(ch, s.channels.find((c) => c.id === b.dataset.ec)); });
        body.querySelectorAll("[data-dc]").forEach((b) => b.onclick = async () => { const c = s.channels.find((x) => x.id === b.dataset.dc); if (!confirm(`Apagar o canal ${chName(ch, c)}? As mensagens guardadas dele somem.`)) return; if (!err(await ask({ op: "room_chan_del", room: ch.rid, chan: c.id }, "room_done"))) { close(); roomSettings(ch, "canais"); } });
      } else if (tab === "cargos") {
        const mine = roomRank(ch);
        body.innerHTML = `<p class="mute small">Cargos mais altos ficam em cima. Você só cria, edita e dá cargos abaixo do seu (posição menor que ${mine > 1000 ? "a do dono" : mine}).</p>
          <div class="row"><button class="btn primary" id="newR">+ Novo cargo</button></div>
          <table class="adm"><tbody>${s.roles.map((r) => `<tr><td><span class="rolepill" style="--c:${esc(r.color)}">${esc(roleName(ch, r))}</span> <span class="mute small">posição ${r.pos}</span><br><span class="mute small">${(r.perms || []).map((p) => RPERM_NAMES[p]).join(", ") || "sem permissões (só identifica)"}</span></td>
            <td class="acts">${r.pos < mine ? `<button class="btn sm" data-er="${esc(r.id)}">Editar</button><button class="btn sm danger" data-dr="${esc(r.id)}">Apagar</button>` : '<span class="mute small">acima de você</span>'}</td></tr>`).join("") || '<tr><td class="mute">Nenhum cargo ainda.</td></tr>'}</tbody></table>`;
        $("#newR", body).onclick = () => { close(); roleDialog(ch, null); };
        body.querySelectorAll("[data-er]").forEach((b) => b.onclick = () => { close(); roleDialog(ch, s.roles.find((r) => r.id === b.dataset.er)); });
        body.querySelectorAll("[data-dr]").forEach((b) => b.onclick = async () => { if (!confirm("Apagar este cargo? Quem tem ele perde as permissões.")) return; if (!err(await ask({ op: "room_role_del", room: ch.rid, id: b.dataset.dr }, "room_done"))) { close(); roomSettings(ch, "cargos"); } });
      } else if (tab === "membros") {
        const nicks = [...new Set([...ch.members.keys(), ...Object.values(s.mroles || {}).map((m) => m.nick)])].sort((a, b) => roomRank(ch, b) - roomRank(ch, a) || a.localeCompare(b));
        body.innerHTML = `<table class="adm"><tbody>${nicks.map((n) => { const roles = memberRoles(ch, n).map((id) => s.roles.find((r) => r.id === id)).filter(Boolean);
          const below = low(n) !== low(S.id.nick) && roomRank(ch, n) < roomRank(ch);
          return `<tr><td><b style="color:${esc(nickColor(ch, n, ch.members.get(n)))}">${esc(n)}</b>${isOwner(ch, n) ? ' <span class="tag">Dono</span>' : ""}${ch.members.has(n) ? ' <span class="live">●</span>' : ""}<br>${roles.map((r) => `<span class="rolepill" style="--c:${esc(r.color)}">${esc(roleName(ch, r))}</span>`).join(" ") || '<span class="mute small">sem cargo</span>'}</td>
            <td class="acts">${below && can(ch, "roles") ? `<button class="btn sm" data-mr="${esc(n)}">Cargos</button>` : ""}${below && can(ch, "kick") && ch.members.has(n) ? `<button class="btn sm" data-kick="${esc(n)}">Expulsar</button>` : ""}${below && can(ch, "ban") ? `<button class="btn sm danger" data-ban="${esc(n)}">Banir</button>` : ""}</td></tr>`; }).join("")}</tbody></table>`;
        body.querySelectorAll("[data-mr]").forEach((b) => b.onclick = () => { close(); memberRolesDialog(ch, b.dataset.mr); });
        body.querySelectorAll("[data-kick]").forEach((b) => b.onclick = async () => { if (!err(await ask({ op: "room_kick", room: ch.rid, nick: b.dataset.kick }, "room_done"))) { close(); roomSettings(ch, "membros"); } });
        body.querySelectorAll("[data-ban]").forEach((b) => b.onclick = async () => { if (!confirm(`Banir ${b.dataset.ban} desta sala?`)) return; if (!err(await ask({ op: "room_kick", room: ch.rid, nick: b.dataset.ban, ban: true }, "room_done"))) { close(); roomSettings(ch, "membros"); } });
      } else {
        body.innerHTML = (s.bans || []).length ? `<div class="bans">${s.bans.map((n) => `<span class="ban">${esc(n)} <button class="link inline" data-unban="${esc(n)}">desbanir</button></span>`).join("")}</div>` : '<p class="mute">Ninguém banido.</p>';
        body.querySelectorAll("[data-unban]").forEach((b) => b.onclick = async () => { if (!err(await ask({ op: "room_unban", room: ch.rid, nick: b.dataset.unban }, "room_done"))) { close(); roomSettings(ch, "banidos"); } });
      }
    }, { wide: true });
    return close;
  }
  function chanDialog(ch, c, type) {
    const s = st(ch);
    type = c ? c.type : type;
    modal(`<h2>${c ? "Editar canal" : type === "voice" ? "Novo canal de voz" : "Novo canal de texto"}</h2>
      <label class="field">Nome<input id="cn" maxlength="40" value="${esc(c ? chName(ch, c) : "")}" placeholder="${type === "voice" ? "ex.: Bate-papo" : "ex.: anúncios"}"></label>
      ${type === "text" ? `<label class="field">Histórico<select id="ch">${HIST_OPTS}</select></label><label class="check"><input type="checkbox" id="cro" ${c && c.ro ? "checked" : ""}> Só leitura (só escreve quem tem cargo com essa permissão, e o dono)</label>
        <label class="field">🐢 Modo lento (uma mensagem por pessoa a cada…)<select id="cslow"><option value="0">Desligado</option><option value="5">5 s</option><option value="10">10 s</option><option value="30">30 s</option><option value="60">1 min</option><option value="300">5 min</option><option value="900">15 min</option></select></label>` : ""}
      ${s.roles.length ? `<div class="field">Quem vê este canal<div class="rolechecks">${s.roles.map((r) => `<label class="check"><input type="checkbox" data-role="${esc(r.id)}" ${c && (c.roles || []).includes(r.id) ? "checked" : ""}> <span class="rolepill" style="--c:${esc(r.color)}">${esc(roleName(ch, r))}</span></label>`).join("")}</div><small class="mute">Nenhum marcado: todos da sala veem.</small></div>` : ""}
      <p class="mute small">O nome vai cifrado com a chave da sala: o servidor não lê.</p>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">${c ? "Salvar" : "Criar"}</button></div>`, (box, close) => {
      const h = $("#ch", box); if (h) h.value = c ? (c.history || "off") : (s.history || "off");
      const sl = $("#cslow", box); if (sl) sl.value = String((c && c.slow) || 0);
      $("#go", box).onclick = async () => {
        const name = $("#cn", box).value.trim();
        if (!name) return toast("Dê um nome ao canal", "err");
        const roles = [...box.querySelectorAll("[data-role]")].filter((x) => x.checked).map((x) => x.dataset.role);
        const chan = { ...(c ? { id: c.id } : { type }), n: C.sealName(ch.key, name), roles, ...(type === "text" ? { history: h.value, ro: $("#cro", box).checked, slow: +$("#cslow", box).value } : {}) };
        const r = await ask({ op: "room_chan_save", room: ch.rid, chan }, "room_done");
        if (r.op === "error") return toast(r.msg, "err");
        close(); toast(c ? "Canal salvo" : "Canal criado", "ok");
      };
    });
  }
  function roleDialog(ch, r) {
    const mine = roomRank(ch), myPerms = roomPerms(ch);
    modal(`<h2>${r ? "Editar cargo" : "Novo cargo"}</h2>
      <div class="two"><label class="field">Nome<input id="rn2" maxlength="30" value="${esc(r ? roleName(ch, r) : "")}" placeholder="ex.: Moderador"></label>
        <label class="field">Posição (1 a ${Math.min(999, mine - 1)})<input id="rp2" type="number" min="1" max="${mine - 1}" value="${r ? r.pos : Math.max(1, Math.min(10, mine - 1))}"></label></div>
      <div class="field">Cor<div class="colors" id="rc2"></div></div>
      <div class="field">Permissões<div class="rolechecks">${RPERMS.map((p) => `<label class="check ${myPerms.includes(p) ? "" : "dim"}"><input type="checkbox" data-p="${p}" ${r && (r.perms || []).includes(p) ? "checked" : ""} ${myPerms.includes(p) ? "" : "disabled"}> ${RPERM_NAMES[p]}</label>`).join("")}</div></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">${r ? "Salvar" : "Criar"}</button></div>`, (box, close) => {
      let color = r ? r.color : AV.COLORS[4];
      const draw = () => { $("#rc2", box).innerHTML = AV.COLORS.map((c) => `<button type="button" class="cob ${c === color ? "on" : ""}" data-c="${c}" style="--c:${c}"></button>`).join(""); box.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => { color = b.dataset.c; draw(); }); };
      draw();
      $("#go", box).onclick = async () => {
        const name = $("#rn2", box).value.trim();
        if (!name) return toast("Dê um nome ao cargo", "err");
        const role = { ...(r ? { id: r.id } : {}), n: C.sealName(ch.key, name), color, pos: +$("#rp2", box).value, perms: [...box.querySelectorAll("[data-p]")].filter((x) => x.checked).map((x) => x.dataset.p) };
        const res = await ask({ op: "room_role_save", room: ch.rid, role }, "room_done");
        if (res.op === "error") return toast(res.msg, "err");
        close(); roomSettings(ch, "cargos");
      };
    });
  }
  function memberRolesDialog(ch, nick) {
    const s = st(ch), mine = roomRank(ch), has = memberRoles(ch, nick);
    modal(`<h2>Cargos de ${esc(nick)}</h2><div class="rolechecks">${s.roles.map((r) => `<label class="check ${r.pos < mine ? "" : "dim"}"><input type="checkbox" data-role="${esc(r.id)}" ${has.includes(r.id) ? "checked" : ""} ${r.pos < mine ? "" : "disabled"}> <span class="rolepill" style="--c:${esc(r.color)}">${esc(roleName(ch, r))}</span> <span class="mute small">${(r.perms || []).map((p) => RPERM_NAMES[p]).join(", ")}</span></label>`).join("") || '<p class="mute">Crie cargos primeiro (aba Cargos).</p>'}</div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Salvar</button></div>`, (box, close) => {
      $("#go", box).onclick = async () => {
        const roles = [...box.querySelectorAll("[data-role]")].filter((x) => x.checked).map((x) => x.dataset.role);
        const r = await ask({ op: "room_member_roles", room: ch.rid, nick, roles }, "room_done");
        if (r.op === "error") return toast(r.msg, "err");
        close(); toast("Cargos salvos", "ok");
      };
    });
  }

  // ------------------------------------------------------------------ painel: tags
  async function renderAdminTags(body, v) {
    const r = await ask({ op: "tags" }, "tags");
    S.tagDefs = r.tags || S.tagDefs;
    const mine = myRank();
    body.innerHTML = `<p class="mute small">Tags dão poderes na Fogueira inteira e aparecem ao lado do nick. Posição maior manda mais: você só cria, edita e dá tags abaixo da sua (${mine}).</p>
      <div class="row"><button class="btn primary" id="newTag">+ Nova tag</button></div>
      <table class="adm"><tbody>${S.tagDefs.map((t) => `<tr><td><span class="gtag" style="--c:${esc(t.color)}">${esc(t.name)}</span> <span class="mute small">posição ${t.pos}</span><br><span class="mute small">${(t.perms || []).map((p) => GPERM_NAMES[p]).join(", ") || "sem permissões (só identifica)"}</span></td>
        <td class="acts">${t.fixed ? '<span class="mute small">holo-config.php</span>' : t.pos < mine ? `<button class="btn sm" data-et="${esc(t.id)}">Editar</button><button class="btn sm danger" data-dt="${esc(t.id)}">Apagar</button>` : '<span class="mute small">acima de você</span>'}</td></tr>`).join("")}</tbody></table>`;
    $("#newTag", body).onclick = () => tagDialog(null, () => renderAdmin(v));
    body.querySelectorAll("[data-et]").forEach((b) => b.onclick = () => tagDialog(S.tagDefs.find((t) => t.id === b.dataset.et), () => renderAdmin(v)));
    body.querySelectorAll("[data-dt]").forEach((b) => b.onclick = async () => { if (!confirm("Apagar esta tag? Quem tem ela perde as permissões.")) return; const x = await ask({ op: "adm_tag_del", id: b.dataset.dt }, "tags_done"); if (x.op === "error") return toast(x.msg, "err"); S.tagDefs = x.tags; renderAdmin(v); });
  }
  function tagDialog(t, done) {
    const mine = myRank(), myPerms = S.perms || [];
    modal(`<h2>${t ? "Editar tag" : "Nova tag"}</h2>
      <div class="two"><label class="field">Nome<input id="tn" maxlength="20" value="${esc(t ? t.name : "")}" placeholder="ex.: Mod, VIP, Staff"></label><label class="field">Posição (1 a ${mine - 1})<input id="tp" type="number" min="1" max="${mine - 1}" value="${t ? t.pos : Math.min(50, mine - 1)}"></label></div>
      <div class="field">Cor<div class="colors" id="tc"></div></div>
      <label class="check"><input type="checkbox" id="tauto" ${t && t.auto ? "checked" : ""}> Dar automaticamente para quem criar conta</label>
      <div class="field">Permissões<div class="rolechecks">${Object.keys(GPERM_NAMES).map((p) => `<label class="check ${myPerms.includes(p) ? "" : "dim"}"><input type="checkbox" data-p="${p}" ${t && (t.perms || []).includes(p) ? "checked" : ""} ${myPerms.includes(p) ? "" : "disabled"}> ${GPERM_NAMES[p]}</label>`).join("")}</div></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">${t ? "Salvar" : "Criar"}</button></div>`, (box, close) => {
      let color = t ? t.color : AV.COLORS[6];
      const draw = () => { $("#tc", box).innerHTML = AV.COLORS.map((c) => `<button type="button" class="cob ${c === color ? "on" : ""}" data-c="${c}" style="--c:${c}"></button>`).join(""); box.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => { color = b.dataset.c; draw(); }); };
      draw();
      $("#go", box).onclick = async () => {
        const tag = { ...(t ? { id: t.id } : {}), name: $("#tn", box).value.trim(), color, pos: +$("#tp", box).value, auto: $("#tauto", box).checked, perms: [...box.querySelectorAll("[data-p]")].filter((x) => x.checked).map((x) => x.dataset.p) };
        const r = await ask({ op: "adm_tag_save", tag }, "tags_done");
        if (r.op === "error") return toast(r.msg, "err");
        S.tagDefs = r.tags; close(); done();
      };
    });
  }
  function userTagsDialog(u, done) {
    const mine = myRank();
    modal(`<h2>Tags de ${esc(u.nick)}</h2><div class="rolechecks">${(S.tagDefs || []).filter((t) => !t.fixed).map((t) => `<label class="check ${t.pos < mine ? "" : "dim"}"><input type="checkbox" data-t="${esc(t.id)}" ${(u.tags || []).includes(t.id) ? "checked" : ""} ${t.pos < mine ? "" : "disabled"}> <span class="gtag" style="--c:${esc(t.color)}">${esc(t.name)}</span> <span class="mute small">${(t.perms || []).map((p) => GPERM_NAMES[p]).join(", ")}</span></label>`).join("")}</div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Salvar</button></div>`, (box, close) => {
      $("#go", box).onclick = async () => {
        const tags = [...box.querySelectorAll("[data-t]")].filter((x) => x.checked).map((x) => x.dataset.t);
        const r = await ask({ op: "adm_user_tags", nick: u.nick, tags }, "adm_done");
        if (r.op === "error") return toast(r.msg, "err");
        close(); toast("Tags salvas", "ok"); done();
      };
    });
  }

  // ------------------------------------------------------------------ 2.5: enquadrar foto e banner
  // Mostra a imagem num quadro (círculo para a foto, faixa 3:1 para o banner): arrastar posiciona, zoom aproxima.
  function cropDialog(img, kind, url) {
    return new Promise((resolve, reject) => {
      let done = false;
      const W = kind === "photo" ? 260 : Math.max(240, Math.min(540, window.innerWidth - 80)), H = kind === "photo" ? 260 : Math.round(W / 3);
      modal(`<h2>${kind === "photo" ? "Enquadrar a foto" : "Enquadrar o banner"}</h2>
        <p class="mute small">Arraste a imagem para posicionar. Use o controle ou a rodinha do mouse para aproximar.</p>
        <div class="crop-wrap"><div class="crop-stage ${kind}" id="cs" style="width:${W}px;height:${H}px"><img src="${esc(url)}" alt="" draggable="false"><div class="crop-mask"></div></div></div>
        <label class="field">Zoom<input type="range" id="cz" min="1" max="4" step="0.01" value="1"></label>
        <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="cok">Usar ${kind === "photo" ? "foto" : "banner"}</button></div>`, (box, close) => {
        const cs = $("#cs", box), im = $("img", cs), zr = $("#cz", box);
        const nw = img.naturalWidth, nh = img.naturalHeight, base = Math.max(W / nw, H / nh);
        let z = 1, x = 0, y = 0;
        const sc = () => base * z;
        const clamp = () => { x = Math.min(0, Math.max(W - nw * sc(), x)); y = Math.min(0, Math.max(H - nh * sc(), y)); };
        const draw = () => { clamp(); im.style.width = nw * sc() + "px"; im.style.height = nh * sc() + "px"; im.style.transform = `translate(${x}px, ${y}px)`; };
        const zoomTo = (nz, cx = W / 2, cy = H / 2) => { const old = sc(); z = Math.min(4, Math.max(1, nz)); const ns = sc(); x = cx - (cx - x) * ns / old; y = cy - (cy - y) * ns / old; zr.value = z; draw(); };
        x = (W - nw * sc()) / 2; y = (H - nh * sc()) / 2; draw();
        let drag = null;
        cs.onpointerdown = (e) => { cs.setPointerCapture(e.pointerId); drag = { px: e.clientX, py: e.clientY, x, y }; cs.classList.add("drag"); };
        cs.onpointermove = (e) => { if (!drag) return; x = drag.x + e.clientX - drag.px; y = drag.y + e.clientY - drag.py; draw(); };
        cs.onpointerup = cs.onpointercancel = () => { drag = null; cs.classList.remove("drag"); };
        cs.addEventListener("wheel", (e) => { e.preventDefault(); const r = cs.getBoundingClientRect(); zoomTo(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
        zr.oninput = () => zoomTo(+zr.value);
        $("#cok", box).onclick = () => { done = true; const s = sc(); resolve({ sx: -x / s, sy: -y / s, sw: W / s, sh: H / s }); close(); };
      }, { wide: kind === "banner", onClose: () => { if (!done) reject(new Error("")); } });
    });
  }

  // ------------------------------------------------------------------ 2.5: amigos
  const FR_OPS = { request: "friend_request", accept: "friend_accept", decline: "friend_decline", remove: "friend_remove" };
  async function friendAct(act, nick) {
    if (act === "remove" && !confirm(`Desfazer a amizade com ${nick}?`)) return null;
    const msg = act === "best" || act === "unbest" ? { op: "friend_best", nick, on: act === "best" } : { op: FR_OPS[act], nick };
    const r = await ask(msg, "friends").catch((e) => ({ op: "error", msg: e.message }));
    if (r.op === "error") { toast(r.msg, "err"); return null; }
    S.friends = r; friendBadge();
    if (act === "request") toast(r.friends.some((f) => low(f.nick) === low(nick)) ? `Agora você e ${nick} são amigos` : `Pedido enviado para ${nick}`, "ok");
    if (S.cur === "friends") renderView();
    return r;
  }
  async function refreshFriends() {
    try { const r = await ask({ op: "friends" }, "friends"); if (r.op === "friends") { S.friends = r; friendBadge(); if (S.cur === "friends") renderView(); } } catch {}
  }
  function friendBadge() {
    const n = ((S.friends || {}).incoming || []).length, b = $("#friendBadge");
    if (b) { b.hidden = !n; b.textContent = n; }
  }
  const relOf = (nick) => { const f = S.friends || {}; const hit = (l) => (l || []).find((x) => low(x.nick) === low(nick)); const fr = hit(f.friends); return fr ? (fr.best ? "best" : "friend") : hit(f.incoming) ? "incoming" : hit(f.outgoing) ? "outgoing" : "none"; };
  function friendBtns(rel) {
    if (rel === "none") return '<button class="btn" data-fr="request">+ Adicionar amigo</button>';
    if (rel === "outgoing") return '<button class="btn ghost" data-fr="decline" title="Cancelar o pedido">Pedido enviado ✕</button>';
    if (rel === "incoming") return '<button class="btn primary" data-fr="accept">Aceitar amizade</button><button class="btn ghost" data-fr="decline">Recusar</button>';
    if (rel === "friend") return '<button class="btn" data-fr="best" title="Até 4 melhores amigos aparecem em destaque no seu perfil">☆ Melhor amigo</button><button class="btn ghost" data-fr="remove">Desfazer amizade</button>';
    if (rel === "best") return '<button class="btn best-on" data-fr="unbest" title="Tirar dos melhores amigos">★ Melhor amigo</button><button class="btn ghost" data-fr="remove">Desfazer amizade</button>';
    return "";
  }
  function bestHtml(list) {
    if (!list || !list.length) return "";
    return `<div class="prof-sec prof-best"><h4>★ Melhores amigos</h4><div class="best-grid">${list.map((b) => `<button class="best-card" data-pf="${esc(b.nick)}" title="Ver o perfil de ${esc(b.nick)}">${avatar(b.a, b.c, b.nick)}<span style="color:${esc(AV.colorOf(b.nick, b.c))}">${esc(b.nick)}</span>${b.online ? '<i class="on-dot"></i>' : ""}</button>`).join("")}</div></div>`;
  }
  function renderFriends(v) {
    const f = S.friends;
    if (!f) { v.innerHTML = '<div class="lobby"><p class="mute">carregando...</p></div>'; refreshFriends(); return; }
    for (const x of [...f.friends, ...f.incoming, ...f.outgoing]) notePhoto(x.nick, x.ph || "");
    const tab = S.frTab || (f.incoming.length ? "pedidos" : "online");
    const online = f.friends.filter((x) => x.online), best = f.friends.filter((x) => x.best).length;
    const row = (x, acts) => `<div class="fr-row">${avatar(x.a, x.c, x.nick)}<div class="grow"><button class="link inline fr-name" data-pf="${esc(x.nick)}" style="color:${esc(AV.colorOf(x.nick, x.c))}">${esc(x.nick)}</button>${tagPill(x.t)}${x.best ? ' <span class="best-star" title="Melhor amigo">★</span>' : ""}<small>${x.online ? `<i class="pdot pr-${esc(x.pr || "on")}"></i> ${esc(PRES_NAMES[x.pr || "on"] || "online")}` : "offline"}${x.sx ? ` · <span class="sx">${esc(x.sx)}</span>` : ""}</small></div><div class="fr-acts">${acts}</div></div>`;
    const friendActs = (x) => `<button class="btn sm" data-dm="${esc(x.nick)}">Mensagem</button><button class="btn sm ${x.best ? "best-on" : ""}" data-fa="${x.best ? "unbest" : "best"}" data-n="${esc(x.nick)}" title="${x.best ? "Tirar dos melhores amigos" : "Marcar como melhor amigo (até 4)"}">${x.best ? "★" : "☆"}</button><button class="btn sm ghost" data-fa="remove" data-n="${esc(x.nick)}" title="Desfazer amizade">✕</button>`;
    let body = "";
    if (tab === "online" || tab === "todos") {
      const list = tab === "online" ? online : f.friends;
      body = list.length ? list.sort((a, b) => (b.best - a.best) || (b.online - a.online) || a.nick.localeCompare(b.nick)).map((x) => row(x, friendActs(x))).join("")
        : `<p class="empty-s">${tab === "online" ? "Nenhum amigo online agora." : "Você ainda não tem amigos aqui. Clique no nome de alguém e em ADICIONAR AMIGO, ou use a aba Adicionar."}</p>`;
    } else if (tab === "pedidos") {
      body = `<div class="side-title" style="padding-left:0">Recebidos (${f.incoming.length})</div>${f.incoming.map((x) => row(x, `<button class="btn sm primary" data-fa="accept" data-n="${esc(x.nick)}">Aceitar</button><button class="btn sm ghost" data-fa="decline" data-n="${esc(x.nick)}">Recusar</button>`)).join("") || '<p class="empty-s">Nenhum pedido recebido.</p>'}
        <div class="side-title" style="padding-left:0">Enviados (${f.outgoing.length})</div>${f.outgoing.map((x) => row(x, `<button class="btn sm ghost" data-fa="decline" data-n="${esc(x.nick)}">Cancelar</button>`)).join("") || '<p class="empty-s">Nenhum pedido enviado.</p>'}`;
    } else {
      body = `<section class="set-card"><h3>Adicionar amigo</h3><p class="mute">Digite o nick exato da pessoa. Ela recebe o pedido na hora e decide se aceita.</p>
        <div class="row"><input id="frNick" maxlength="24" placeholder="nick" spellcheck="false" autocapitalize="off"><button class="btn primary" id="frGo">Enviar pedido</button></div></section>`;
    }
    v.innerHTML = `<div class="lobby"><div class="tabs-row">${[["online", `Online (${online.length})`], ["todos", `Todos (${f.friends.length})`], ["pedidos", `Pedidos${f.incoming.length ? ` (${f.incoming.length})` : ""}`], ["adicionar", "Adicionar"]].map(([k, t]) => `<button class="btn sm ${k === tab ? "primary" : ""}" data-ft="${k}">${t}</button>`).join("")}<span class="grow"></span><span class="mute small">★ melhores amigos: ${best}/${f.max_best || 4}</span></div><div class="fr-list">${body}</div></div>`;
    v.querySelectorAll("[data-ft]").forEach((b) => b.onclick = () => { S.frTab = b.dataset.ft; renderView(); });
    v.querySelectorAll("[data-pf]").forEach((b) => b.onclick = () => personMenu(b.dataset.pf));
    v.querySelectorAll("[data-dm]").forEach((b) => b.onclick = async () => { try { await openDm(b.dataset.dm); } catch (e) { toast(e.message, "err"); } });
    v.querySelectorAll("[data-fa]").forEach((b) => b.onclick = () => friendAct(b.dataset.fa, b.dataset.n));
    const go = $("#frGo", v);
    if (go) { const inp = $("#frNick", v); const send = async () => { const n = inp.value.trim(); if (!n) return; if (await friendAct("request", n)) inp.value = ""; }; go.onclick = send; inp.onkeydown = (e) => { if (e.key === "Enter") send(); }; inp.focus(); }
  }

  // ------------------------------------------------------------------ 2.5: GIFs (GIPHY)
  const GIF_RE = /^https:\/\/(media\d*|i)\.giphy\.com\/media\/[A-Za-z0-9_./-]+\.(gif|webp)(\?[A-Za-z0-9=&._-]*)?$/;
  const textHtml = (t, ch) => { const u = String(t || "").trim(); return GIF_RE.test(u) ? `<img class="gif" src="${esc(u)}" alt="GIF" loading="lazy" decoding="async">` : emoHtml(fmt(t), ch); };
  const gifState = { q: "", off: 0, busy: false, timer: 0 };
  function gifToggle(force) {
    const pop = $("#gifPop");
    const open = force == null ? pop.hidden : force;
    pop.hidden = !open;
    if (!open) return;
    pop.innerHTML = `<div class="gif-head"><input id="gifQ" placeholder="Buscar GIFs" maxlength="50" autocomplete="off"><button type="button" class="mini" id="gifX" title="Fechar">✕</button></div>
      <div class="gif-grid" id="gifGrid"></div><div class="gif-foot"><button type="button" class="link inline" id="gifMore" hidden>carregar mais</button><span class="grow"></span><span class="mute small">Powered by GIPHY</span></div>`;
    const q = $("#gifQ", pop);
    q.oninput = () => { clearTimeout(gifState.timer); gifState.timer = setTimeout(() => gifSearch(q.value.trim(), true), 350); };
    q.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); gifToggle(false); $("#input").focus(); } };
    $("#gifX", pop).onclick = () => gifToggle(false);
    $("#gifMore", pop).onclick = () => gifSearch(gifState.q, false);
    q.focus();
    gifSearch("", true);
  }
  async function gifSearch(q, fresh) {
    const g = S.gif; if (!g || gifState.busy) return;
    if (fresh) { gifState.q = q; gifState.off = 0; }
    gifState.busy = true;
    const grid = $("#gifGrid"); if (!grid) { gifState.busy = false; return; }
    if (fresh) grid.innerHTML = '<p class="mute small">carregando...</p>';
    try {
      const url = `https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}?api_key=${encodeURIComponent(g.giphy)}&limit=24&offset=${gifState.off}&rating=${encodeURIComponent(g.rating || "pg-13")}${q ? "&lang=pt&q=" + encodeURIComponent(q) : ""}`;
      const r = await fetch(url, { referrerPolicy: "no-referrer", credentials: "omit" });
      if (!r.ok) throw new Error(r.status === 429 ? "Muitas buscas de GIF agora: tente daqui a pouco" : "O GIPHY não respondeu");
      const d = await r.json();
      const items = (d.data || []).map((x) => {
        const im = x.images || {}, pv = im.fixed_width_small || im.fixed_width || {}, sd = im.fixed_height || im.downsized || {};
        return { prev: pv.webp || pv.url, send: sd.webp || sd.url, title: x.title || "GIF" };
      }).filter((x) => x.prev && GIF_RE.test(x.prev) && x.send && GIF_RE.test(x.send));
      if (fresh) grid.innerHTML = "";
      grid.insertAdjacentHTML("beforeend", items.map((x) => `<button type="button" class="gif-it" data-u="${esc(x.send)}" title="${esc(x.title)}"><img src="${esc(x.prev)}" alt="${esc(x.title)}" loading="lazy"></button>`).join("") || (fresh ? '<p class="mute small">Nada encontrado.</p>' : ""));
      gifState.off += items.length;
      const more = $("#gifMore"); if (more) more.hidden = !items.length;
      grid.querySelectorAll(".gif-it:not([data-b])").forEach((b) => { b.dataset.b = 1; b.onclick = () => { send(b.dataset.u); gifToggle(false); $("#input").focus(); }; });
    } catch (e) { if (fresh) grid.innerHTML = `<p class="err">${esc(e.message)}</p>`; else toast(e.message, "err"); }
    gifState.busy = false;
  }

  // ------------------------------------------------------------------ desenho: lista lateral
  function renderMe() {
    $("#meAv").outerHTML = `<span class="av" id="meAv" style="--c:${esc(S.profile.c)}">${AV.svg(S.profile.a, S.profile.c)}</span>`;
    const pd = $("#mePres"); if (pd) { pd.className = "pdot big pr-" + S.pres; pd.title = "Seu status: " + PRES_NAMES[S.pres] + " (clique para mudar)"; }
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
      <span class="grow">${esc(c.name)}</span>${isMuted(c) ? '<span class="mute" title="Sala silenciada">🔕</span>' : ""}${c.ment ? '<em class="ment" title="Mencionaram você">@</em>' : ""}${inCall && ((inCall.kind === "room" && inCall.target === c.rid) || (inCall.kind === "dm" && low(inCall.target) === low(c.name))) ? '<span class="live">●</span>' : ""}${c.unread ? `<em>${c.unread}</em>` : ""}</button>`;
    const loose = rooms.filter((c) => !folderOf(c.rid));
    $("#roomList").innerHTML = (S.settings.folders.map((f, fi) => { const rs = rooms.filter((c) => f.rids.includes(c.rid)); if (!rs.length) return ""; const un = rs.reduce((a, c) => a + c.unread, 0);
      return `<button class="folder" data-fold="${fi}"><span>${f.open ? "▾" : "▸"} 📁 ${esc(f.name)}</span>${!f.open && un ? `<em>${un}</em>` : ""}</button>${f.open ? `<div class="folder-in">${rs.map(item).join("")}</div>` : ""}`; }).join("")
      + loose.map(item).join("")) || '<p class="empty-s">Nenhuma ainda</p>';
    document.querySelectorAll("#roomList [data-fold]").forEach((b) => b.onclick = () => { const f = S.settings.folders[+b.dataset.fold]; f.open = !f.open; saveSettings(); renderLists(); });
    $("#dmList").innerHTML = dms.map(item).join("") || '<p class="empty-s">Nenhuma ainda</p>';
    $("#navLobby").classList.toggle("active", S.cur === "lobby");
    $("#navAdmin").classList.toggle("active", S.cur === "admin");
    $("#navFriends").classList.toggle("active", S.cur === "friends");
    $("#meCard").classList.toggle("active", S.cur === "settings");
    document.querySelectorAll("#side [data-cid]").forEach((b) => b.onclick = () => { select(b.dataset.cid); closeDrawers(); });
    setTitle();
  }

  // ------------------------------------------------------------------ desenho: topo, conversa, membros
  function select(cid) {
    if (S.cur !== cid) saveDraft();
    S.cur = S.chans.has(cid) ? cid : cid === "admin" && S.admin ? "admin" : cid === "settings" ? "settings" : cid === "friends" ? "friends" : "lobby";
    const ch = S.chans.get(S.cur);
    if (ch) { ch.unread = 0; ch.ment = 0; }
    $("#composer").hidden = !ch;
    S.replyTo = null; S.editing = null; renderReplyBar();
    $("#searchBar").hidden = true; $("#searchQ").value = ""; S.search = "";
    $("#mentionPop").hidden = true;
    if (ch) $("#input").placeholder = ch.kind === "room" ? `Mensagem em #${chName(ch, curChan(ch))}` : `Mensagem privada para ${ch.name}`;
    if (ch && ch.kind === "room") { ch.cunread[ch.cur] = 0; ch.unread = Object.values(ch.cunread).reduce((a, b) => a + b, 0); }
    renderLists(); renderTop(); renderView(); renderMembers(); renderChanbar();
    renderTyping();
    $("#input").value = (ch && S.drafts[ch.cid]) || ""; $("#input").style.height = ""; if ($("#input").value) $("#input").dispatchEvent(new Event("input"));
    composerPerms();
    if (ch && ch.kind === "dm" && ch.pk && (!S.pre[low(ch.name)] || Date.now() - S.pre[low(ch.name)].got > 30 * 60000)) whois(ch.name).then(() => { if (S.cur === ch.cid) renderTop(); });
    if (ch) { sendRead(ch); loadEmojis(ch); const mu = mutedUntil(ch, S.id.nick); if (mu) $("#input").placeholder = `Você está silenciado nesta sala até ${fmtTime(mu)}`; }
    if (ch && window.innerWidth > 700) $("#input").focus();
    if (S.cur === "lobby" && Date.now() - S.roomsAt > 10000 && S.net) S.net.send({ op: "rooms" });
  }
  function renderTop() {
    const ch = S.chans.get(S.cur);
    const c = calls.active();
    const burger = '<button class="mini burger" id="burger" title="Menu">☰</button>';
    if (S.cur === "friends") { $("#top").innerHTML = `${burger}<div class="grow"><h2>Amigos</h2><small>quem você adicionou, pedidos e melhores amigos</small></div>`; bindTop(); return; }
    if (S.cur === "settings") { $("#top").innerHTML = `${burger}<div class="grow"><h2>Configurações</h2><small>${esc(S.id.nick)} · conta, segurança, perfil e avisos</small></div>`; bindTop(); return; }
    if (S.cur === "admin") { $("#top").innerHTML = `${burger}<div class="grow"><h2>Administração</h2><small>${tagPill(S.myTags)} o que a sua tag permite: ${(S.perms || []).map((p) => GPERM_NAMES[p]).join(", ").toLowerCase()}</small></div>`; bindTop(); return; }
    if (!ch) { $("#top").innerHTML = `${burger}<div class="grow"><h2>Salas públicas</h2><small>${S.online ? S.online + " pessoas online agora" : ""}</small></div>`; bindTop(); return; }
    if (ch.kind === "room") {
      const cc = curChan(ch);
      $("#top").innerHTML = `${burger}<button class="mini chanbtn" id="chanBtn" title="Canais">☷</button><div class="grow"><h2>${cc.ro ? "📢 " : "# "}${esc(chName(ch, cc))}</h2><small>${esc(ch.name)}${ch.pub || S.rooms.some((r) => low(r.name) === low(ch.name)) ? " · pública" : ch.pw ? " · com senha" : " · fora da lista"} · ${esc(HIST[cc.history] || "sem histórico")}${cc.ro ? " · só leitura" : ""}${ch.topic ? " · " + esc(ch.topic) : ""}</small></div>
        ${pinsOf(ch, ch.cur).length ? `<button class="mini" id="pinsBtn" title="Mensagens fixadas">📌<small>${pinsOf(ch, ch.cur).length}</small></button>` : ""}<button class="mini" id="searchBtn" title="Buscar nas mensagens (Ctrl+F)">🔍</button><button class="mini" id="membersBtn" title="Quem está na sala">👥</button><button class="mini" id="roomMenu" title="Configurações da sala">⚙</button>`;
    } else {
      const mine = c && c.kind === "dm" && low(c.target) === low(ch.name);
      const fp = ch.pk ? C.fingerprint(C.ub64(ch.pk)) : "";
      const fsOn = S.pre[low(ch.name)] && S.pre[low(ch.name)].pk === ch.pk;
      $("#top").innerHTML = `${burger}<div class="grow"><h2>${esc(ch.name)}${isVerified(ch.name) ? ' <span class="verified" title="Chave conferida pessoalmente">✔</span>' : ""}</h2><small title="Confira com a pessoa por outro meio">${fsOn ? '<span title="Sigilo futuro: estas privadas usam uma chave que troca toda semana">🔒 sigilo futuro</span> · ' : ""}chave ${esc(fp)} · <button class="link inline" id="vfBtn">${isVerified(ch.name) ? "verificado" : "verificar"}</button></small></div>
        ${calls.supported() ? `<button class="btn ${mine ? "danger" : ""}" id="callBtn">${mine ? (c.ringing ? "Cancelar" : "Desligar") : "Ligar"}</button>` : ""}
        <button class="mini" id="searchBtn" title="Buscar nas mensagens (Ctrl+F)">🔍</button><button class="mini" id="dmMenu" title="Opções">⋯</button>`;
    }
    bindTop();
  }
  function bindTop() {
    const ch = S.chans.get(S.cur);
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    on("#burger", () => { $("#side").classList.add("open"); $("#scrim").hidden = false; });
    on("#searchBtn", () => $("#searchBar").hidden ? openSearch() : closeSearch());
    on("#pinsBtn", () => pinsDialog(ch));
    on("#vfBtn", () => verifyDialog(ch));
    on("#membersBtn", () => { S.membersOpen = !membersVisible(); store.set("holo.members", S.membersOpen); renderMembers(); });
    on("#callBtn", async () => {
      const c = calls.active();
      if (c && ((ch.kind === "room" && c.target === ch.rid) || (ch.kind === "dm" && low(c.target) === low(ch.name)))) return calls.hangup();
      if (c) return toast("Saia da call atual antes", "err");
      try { if (ch.kind === "room") await calls.joinRoom(ch.rid); else await calls.startDm(ch.name); } catch (e) { toast(micError(e), "err"); }
    });
    on("#roomMenu", () => roomSettings(ch));
    on("#chanBtn", () => { $("#chanbar").classList.add("open"); $("#scrim").hidden = false; });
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
      ${mg ? `<div class="side-title" style="padding-left:0">${low(st.owner) === low(S.id.nick) ? "Você é o dono" : "Administrador"}</div>
        <label class="field">Histórico<select id="hist"><option value="off">Sem histórico</option><option value="1d">Guardar 1 dia</option><option value="7d">Guardar 7 dias</option><option value="30d">Guardar 30 dias</option><option value="forever">Guardar sempre (últimas 1000)</option></select></label>
        ${!ch.pw ? `<label class="field">Assunto (aparece na lista)<input id="topic" maxlength="140" value="${esc(ch.topic)}"></label>
        <label class="check"><input type="checkbox" id="pubChk" ${listed ? "checked" : ""}> Mostrar na lista de salas públicas</label>` : ""}
        ${(st.bans || []).length ? `<div class="field">Banidos<div class="bans">${st.bans.map((n) => `<span class="ban">${esc(n)} <button class="link inline" data-unban="${esc(n)}">desbanir</button></span>`).join("")}</div></div>` : ""}
        <div class="row"><button class="btn danger" id="clear">Apagar o histórico guardado</button></div>` : ""}
      <div class="row end"><button class="btn danger" id="leave">Sair da sala</button>${mg ? '<button class="btn primary" id="save">Salvar</button>' : '<button class="btn" data-close>Fechar</button>'}</div>`, (box, close) => {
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
  const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + "-" + d.getMonth() + "-" + d.getDate(); };
  function dayLabel(t) {
    const k = dayKey(t), now = Date.now();
    if (k === dayKey(now)) return "Hoje";
    if (k === dayKey(now - 864e5)) return "Ontem";
    return new Date(t).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  }
  const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function mentionsMe(m) {
    if (m.sys || m.mine || !S.id || !m.t) return false;
    return new RegExp("(^|[^\\w.-])@?" + reEsc(S.id.nick) + "(?![\\w-])", "i").test(m.t);
  }
  const quoteHtml = (m) => m.re ? `<button class="quote" type="button" data-goto="${esc(m.re.id)}" title="Ir para a mensagem"><b>↩ ${esc(m.re.n)}</b> ${esc(m.re.t || "")}</button>` : "";
  const bodyHtml = (m) => m.deleted ? '<div class="text deleted">mensagem apagada</div>'
    : m.blk ? `<div class="text deleted blkmsg" data-unblk="1">mensagem de pessoa bloqueada <span class="link inline">mostrar</span></div>`
    : m.poll ? pollHtml(m)
    : m.evt ? evtHtml(m)
    : `${m.f ? fileHtml(m.f) : ""}${m.t ? `<div class="text">${textHtml(m.t, S.chans.get(S.cur))}${m.edited ? ' <span class="edited" title="Mensagem editada">(editada)</span>' : ""}</div>` : ""}${m.lp ? lpHtml(m.lp) : ""}`
      + (m.replies ? `<button type="button" class="thr" data-thr="1">💬 ${m.replies} ${m.replies === 1 ? "resposta" : "respostas"} no tópico</button>` : "");
  const reactHtml = (m) => m.rx && Object.keys(m.rx).length ? `<div class="reacts">${Object.entries(m.rx).map(([e, l]) => `<button class="react ${l.some((n) => low(n) === low(S.id.nick)) ? "me" : ""}" type="button" data-rx="${esc(e)}" title="${esc(l.join(", "))}">${esc(e)} <span>${l.length}</span></button>`).join("")}</div>` : "";
  const actsHtml = (m) => m.deleted || m.blk ? "" : `<div class="acts"><button type="button" data-act="reply" title="Responder">↩</button><button type="button" data-act="react" title="Reagir">☺</button>${m.th ? "" : '<button type="button" data-act="thread" title="Responder num tópico">🧵</button>'}${(() => { const ch = S.chans.get(S.cur); return ch && ch.kind === "room" && !m.mine ? '<button type="button" data-act="report" title="Denunciar para a moderação">⚑</button>' : ""; })()}${(() => { const ch = S.chans.get(S.cur); return ch && ch.kind === "room" && (can(ch, "pin") || can(ch, "announce")) ? `<button type="button" data-act="pin" title="${isPinned(ch, m) ? "Desafixar" : "Fixar no canal"}">📌</button>` : ""; })()}${m.mine && m.k === S.id.pkB64 && !m.exp ? `${m.t || !m.f ? '<button type="button" data-act="edit" title="Editar">✎</button>' : ""}<button type="button" data-act="del" title="Apagar para todos">🗑</button>` : ""}</div>`;
  function msgHtml(m, prev, noSep) {
    const newDay = !prev || dayKey(prev.at || 0) !== dayKey(m.at || Date.now());
    const sep = newDay && !noSep ? `<div class="daysep"><span>${esc(dayLabel(m.at || Date.now()))}</span></div>` : "";
    if (m.sys) return sep + `<div class="sys">${esc(m.t)}</div>`;
    const pch = S.chans.get(S.cur);
    const inner = (pch && pch.kind === "room" && isPinned(pch, m) ? '<span class="pinned" title="Fixada">📌</span>' : "") + quoteHtml(m) + bodyHtml(m) + reactHtml(m);
    // mensagens seguidas da mesma pessoa (até 5 min) ficam juntas, sem repetir nome e avatar
    if (!newDay && prev && !prev.sys && prev.n === m.n && prev.trust === m.trust && m.at - prev.at < 300000 && !m.exp && !prev.exp && !m.re) {
      return `<div class="msg cont ${m.mine ? "mine" : ""} ${mentionsMe(m) ? "mention" : ""}" data-id="${esc(m.id)}"><time class="side-time" title="${esc(new Date(m.at).toLocaleString("pt-BR"))}">${fmtTime(m.at)}</time>
        <div class="body">${m.status ? `<span class="st">${esc(m.status)}</span>` : ""}${inner}</div>${actsHtml(m)}</div>`;
    }
    return sep + msgFull(m, inner);
  }
  function msgFull(m, inner) {
    const room = S.chans.get(S.cur);
    const color = room && room.kind === "room" ? nickColor(room, m.n, m.p) : AV.colorOf(m.n, m.p && m.p.c);
    const left = m.exp ? Math.max(0, Math.ceil((m.exp - Date.now()) / 1000)) : 0;
    const warn = m.trust === "bad" ? '<span class="warn" title="Essa mensagem foi assinada com uma chave diferente da registrada para esse nick">⚠ Nick falso</span>' : m.trust === "pending" ? '<span class="pend" title="Conferindo a chave">…</span>' : "";
    return `<div class="msg ${m.mine ? "mine" : ""} ${m.trust === "bad" ? "fake" : ""} ${mentionsMe(m) ? "mention" : ""}" data-id="${esc(m.id)}">
      ${avatar(m.p && m.p.a, color, m.n)}
      <div class="body"><div class="who"><b style="color:${esc(color)}" data-nick="${esc(m.n)}">${esc(m.n)}</b>${tagPill(tagsOf(m.n))}${warn}<time title="${esc(new Date(m.at).toLocaleString("pt-BR"))}">${m.hist || m.stored ? fmtDay(m.at) + " " : ""}${fmtTime(m.at)}</time>
      ${m.exp ? `<span class="ttl" data-exp="${m.exp}">⏳ ${left}s</span>` : ""}${m.late ? '<span class="pend" title="A hora da mensagem está muito diferente da atual">hora estranha</span>' : ""}${m.status ? `<span class="st">${esc(m.status)}</span>` : ""}</div>
      ${inner}</div>${actsHtml(m)}</div>`;
  }
  function renderView() {
    const v = $("#view");
    const ch = S.chans.get(S.cur);
    if (S.cur === "admin") return renderAdmin(v);
    if (S.cur === "friends") return renderFriends(v);
    if (S.cur === "settings") return renderSettings(v);
    if (!ch) return renderLobby(v);
    const atBottom = v.scrollHeight - v.scrollTop - v.clientHeight < 80;
    let shown = shownMsgs(ch);
    const q = S.search;
    if (q) {
      shown = shown.filter((m) => !m.sys && !m.deleted && low(`${m.t} ${m.f ? m.f.nm : ""} ${m.n}`).includes(q));
      $("#searchN").textContent = shown.length ? `${shown.length} ${shown.length === 1 ? "resultado" : "resultados"}` : "nada encontrado";
      v.innerHTML = `<div class="log searching" id="log">${shown.map((m, i) => msgHtml(m, shown[i - 1])).join("") || '<div class="sys">Nenhuma mensagem com esse texto (a busca olha as mensagens que estão neste aparelho).</div>'}</div>`;
      bindLog(v); loadImages(); highlight($("#log"), q);
      v.querySelectorAll("#log .msg").forEach((el) => el.onclick = () => { const id = el.dataset.id; closeSearch(); setTimeout(() => scrollToMsg(id), 50); });
      return;
    }
    v.innerHTML = `<div class="log" id="log">${shown.length ? shown.map((m, i) => msgHtml(m, shown[i - 1])).join("") : `<div class="sys">${ch.kind === "room" ? `Início de #${esc(chName(ch, curChan(ch)))} em ${esc(ch.name)}. As mensagens são cifradas: o servidor guarda o histórico (se o canal tiver) sem conseguir ler.` : `Conversa privada com ${esc(ch.name)}. Só vocês dois leem; se ${esc(ch.name)} estiver offline, a mensagem fica guardada (cifrada) até entrar.`}</div>`}</div>`;
    bindLog(v); loadImages();
    const jn = $("#jumpNew"); if (jn) { jn.hidden = true; jn.dataset.n = 0; }
    if (atBottom || true) v.scrollTop = v.scrollHeight;
  }
  function appendMsg(ch, m) {
    const v = $("#view"), log = $("#log");
    if (!log) return renderView();
    const atBottom = v.scrollHeight - v.scrollTop - v.clientHeight < 120;
    if (S.search) return;
    const list = shownMsgs(ch);
    const i = list.indexOf(m);
    log.insertAdjacentHTML("beforeend", msgHtml(m, i > 0 ? list[i - 1] : null));
    bindLog(v); loadImages();
    if (atBottom || m.mine) v.scrollTop = v.scrollHeight;
    else if (!m.sys) { const j = $("#jumpNew"); if (j) { j.hidden = false; j.dataset.n = (+(j.dataset.n || 0) + 1); j.textContent = `↓ ${j.dataset.n} ${j.dataset.n === "1" ? "mensagem nova" : "mensagens novas"}`; } }
  }
  function bindLog(v) {
    v.querySelectorAll("[data-nick]").forEach((b) => b.onclick = () => personMenu(b.dataset.nick));
    const ch = S.chans.get(S.cur); if (!ch) return;
    const msgOf = (el) => findMsg(ch, (el.closest(".msg") || {}).dataset ? el.closest(".msg").dataset.id : "");
    v.querySelectorAll("[data-goto]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); scrollToMsg(b.dataset.goto); });
    v.querySelectorAll("[data-thr]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); const m = msgOf(b); if (m) openThread(ch, m); });
    v.querySelectorAll("[data-vote]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); const m = msgOf(b); if (m && m.poll) vote(ch, m, +b.dataset.vote); });
    v.querySelectorAll("[data-unblk]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); const m = msgOf(b); if (m) { m.blk = false; msgChanged(ch, m); } });
    v.querySelectorAll("[data-play]").forEach((b) => b.onclick = async (e) => {
      e.stopPropagation(); const f = S.fileMeta.get(b.dataset.play); if (!f) return;
      b.disabled = true; b.textContent = "carregando…";
      try { const bytes = await fetchFile(f); S.fileUrls.set(f.id, URL.createObjectURL(new Blob([bytes], { type: f.ty }))); const box = b.parentElement; box.innerHTML = `<audio controls autoplay src="${esc(S.fileUrls.get(f.id))}"></audio>`; }
      catch (err) { b.textContent = "indisponível"; toast(err.message, "err"); }
    });
    v.querySelectorAll("[data-rx]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); const m = msgOf(b); if (m) toggleReact(ch, m, b.dataset.rx); });
    v.querySelectorAll("[data-fdl]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); const f = S.fileMeta.get(b.dataset.fdl); if (f) saveFile(f); });
    v.querySelectorAll(".fimg[data-fid]").forEach((b) => b.onclick = () => { const f = S.fileMeta.get(b.dataset.fid); if (f) viewImageAt(f); });
    v.querySelectorAll("[data-rsvp]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); const m = msgOf(b); if (m && m.evt) act(ch, m, { rsvp: { id: m.id, s: b.dataset.rsvp } }); });
    v.querySelectorAll(".spoiler").forEach((b) => b.onclick = (e) => { e.stopPropagation(); b.classList.add("open"); });
    // celular: arrastar a mensagem para a direita responde
    v.querySelectorAll(".msg[data-id]").forEach((el) => {
      if (el.dataset.sw) return; el.dataset.sw = 1;
      let x0 = null, y0 = 0;
      el.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
      el.addEventListener("touchmove", (e) => { if (x0 == null) return; const dx = e.touches[0].clientX - x0; if (Math.abs(e.touches[0].clientY - y0) > 30) { x0 = null; el.style.transform = ""; return; } if (dx > 0) el.style.transform = `translateX(${Math.min(70, dx)}px)`; }, { passive: true });
      el.addEventListener("touchend", (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; el.style.transform = ""; if (dx > 60) { const m = msgOf(el); if (m && !m.deleted) startReply(m); } });
    });
    v.querySelectorAll("[data-act]").forEach((b) => b.onclick = (e) => {
      e.stopPropagation();
      const m = msgOf(b); if (!m) return;
      const a = b.dataset.act;
      if (a === "thread") openThread(ch, m);
      else if (a === "pin") pinMsg(ch, m, !isPinned(ch, m));
      else if (a === "report") reportMsg(ch, m);
      else if (a === "reply") startReply(m);
      else if (a === "edit") startEdit(m);
      else if (a === "del") delMsg(ch, m);
      else if (a === "react") {
        document.querySelectorAll(".rxpop").forEach((x) => x.remove());
        const pop = document.createElement("div"); pop.className = "rxpop";
        pop.innerHTML = REACTS.map((em) => `<button type="button" data-e="${em}">${em}</button>`).join("");
        document.body.appendChild(pop);
        const rc = b.getBoundingClientRect();
        pop.style.top = Math.max(8, rc.top - pop.offsetHeight - 6) + "px";
        pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, rc.right - pop.offsetWidth)) + "px";
        pop.querySelectorAll("[data-e]").forEach((x) => x.onclick = () => { pop.remove(); toggleReact(ch, m, x.dataset.e); });
        setTimeout(() => document.addEventListener("pointerdown", function off(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener("pointerdown", off); } }), 0);
      }
    });
  }
  function renderLobby(v) {
    const list = S.rooms;
    v.innerHTML = `<div class="lobby">
      <div class="lobby-actions"><button class="btn primary" id="lbNew">+ Criar sala</button><button class="btn" id="lbPriv">Entrar em sala com senha</button><button class="btn ghost" id="lbRefresh">Atualizar</button></div>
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
    const inVoice = new Set(Object.values(ch.voice || {}).flat());
    const groups = new Map();
    for (const [n, p] of [...ch.members.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const r = isOwner(ch, n) ? { id: "__dono", pos: 2000, n: "", color: "#ff2e40", dono: true } : topRole(ch, n) || { id: "__m", pos: -1 };
      if (!groups.has(r.id)) groups.set(r.id, { r, list: [] });
      groups.get(r.id).list.push([n, p]);
    }
    el.innerHTML = [...groups.values()].sort((a, b) => b.r.pos - a.r.pos).map((g) => `<div class="side-title">${g.r.dono ? "DONO" : g.r.id === "__m" ? "Na sala" : esc(roleName(ch, g.r).toUpperCase())} (${g.list.length})</div>${g.list.map(([n, p]) => `<button class="item member" data-nick="${esc(n)}"><span class="pwrap">${avatar(p.a, p.c, n)}<i class="pdot pr-${esc(p.pr || "on")}" title="${esc(PRES_NAMES[p.pr || "on"] || "")}"></i></span><span class="grow"><span style="color:${esc(nickColor(ch, n, p))}">${esc(n)}${low(n) === low(S.id.nick) ? " (você)" : ""}</span>${p.sx ? `<small class="sx">${esc(p.sx)}</small>` : ""}</span>${mutedUntil(ch, n) ? `<span title="Silenciado até ${esc(fmtTime(mutedUntil(ch, n)))}">🔇</span>` : ""}${tagPill(p.t)}${inVoice.has(n) ? '<span title="na voz">🔊</span>' : ""}</button>`).join("")}`).join("");
    el.querySelectorAll("[data-nick]").forEach((b) => b.onclick = () => personMenu(b.dataset.nick));
  }
  const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const since = (t) => { if (!t) return ""; const d = new Date(t * 1000); return `${MONTHS[d.getMonth()]} de ${d.getFullYear()}`; };
  const tagChips = (ids) => (ids || []).map(tagDef).filter(Boolean).map((t) => `<span class="gtag big" style="--c:${esc(t.color)}" title="${esc((t.perms || []).map((p) => GPERM_NAMES[p]).filter(Boolean).join(" · ") || "sem permissões extras")}">${esc(t.name)}</span>`).join("");
  // perfil de qualquer conta: avatar, status, tags, bio, cargos na sala atual e ações
  function personMenu(nick) {
    const self = low(nick) === low(S.id.nick);
    const room = S.chans.get(S.cur) && S.chans.get(S.cur).kind === "room" ? S.chans.get(S.cur) : null;
    const pk = S.keys[low(nick)];
    const inRoom = room && room.members.has(nick);
    const known = (room && room.members.get(nick)) || {};
    const head = (p) => {
      const color = AV.colorOf(p.nick || nick, p.c);
      return `<div class="prof-banner" style="--c:${esc(color)}">${p.bh ? `<img src="${esc(mediaUrl("banner", p.nick || nick, p.bh))}" alt="">` : ""}</div>
        <div class="prof-head">${avatar(p.a | 0, p.c || "", p.nick || nick)}<div class="grow"><h2 style="color:${esc(color)}">${esc(p.nick || nick)}${p.online ? '<span class="on-dot" title="online agora"></span>' : ""}</h2>
          <div class="prof-status">${p.status ? esc(p.status) : p.online ? "online" : '<span class="mute">offline</span>'}</div></div></div>`;
    };
    const roomHtml = () => {
      if (!inRoom) return "";
      const roles = memberRoles(room, nick).map((id) => (st(room).roles || []).find((r) => r.id === id)).filter(Boolean).sort((x, y) => y.pos - x.pos);
      const tags = isOwner(room, nick) ? '<span class="rolepill" style="--c:#ff2e40">Dono da sala</span>' : "";
      return `<div class="prof-sec"><h4>Na sala ${esc(room.name.toUpperCase())}</h4><div>${tags}${roles.map((r) => `<span class="rolepill" style="--c:${esc(r.color || "#888")}">${esc(roleName(room, r))}</span>`).join("") || (tags ? "" : '<span class="mute small">sem cargo</span>')}</div></div>`;
    };
    const body = (p) => `${head(p)}
      <div class="prof-body">
        ${p.disabled ? '<p class="err">Esta conta está desativada.</p>' : ""}
        ${bestHtml(p.best)}
        ${(p.t || []).length ? `<div class="prof-sec"><h4>Tags</h4><div class="prof-tags">${tagChips(p.t)}</div></div>` : ""}
        <div class="prof-sec"><h4>Sobre</h4>${p.bio ? `<p class="prof-bio">${linkify(p.bio)}</p>` : `<p class="mute small">${self ? "Você ainda não escreveu nada sobre você." : "Nada escrito ainda."}</p>`}</div>
        ${roomHtml()}
        <div class="prof-sec prof-facts">
          ${p.created ? `<div><span class="mute">Membro desde</span><b>${since(p.created)}</b></div>` : ""}
          ${p.friends != null ? `<div><span class="mute">Amigos</span><b>${p.friends}</b></div>` : ""}
          ${p.by ? `<div><span class="mute">Convidado por</span>${C.validNick(p.by) ? `<button class="link inline" data-by="${esc(p.by)}">${esc(p.by)}</button>` : `<b>${esc(p.by)}</b>`}</div>` : ""}
          <div><span class="mute">Impressão digital</span><b class="fp">${esc(pk ? C.fingerprint(C.ub64(pk)) : self ? C.fingerprint(S.id.pk) : "conferindo...")}</b></div>
        </div>
        <div class="row">${self ? '<button class="btn primary" id="pmEdit">Editar perfil</button>' : `<button class="btn primary" id="pmDm">Mensagem privada</button>${calls.supported() ? '<button class="btn" id="pmCall">Ligar</button>' : ""}`}${self ? "" : friendBtns(p.rel || relOf(nick))}${self ? "" : `<button class="btn ghost" id="pmBlock">${S.blocked.has(low(nick)) ? "Desbloquear" : "Bloquear"}</button>`}<button class="btn ghost" data-close>Fechar</button></div>
        ${!self && room && inRoom && roomRank(room, nick) < roomRank(room) && ["kick", "ban", "roles"].some((x) => can(room, x)) ? `<div class="prof-sec"><h4>Moderar na sala</h4><div class="row">${can(room, "roles") ? '<button class="btn" id="pmRoles">Cargos</button>' : ""}${can(room, "kick") ? '<button class="btn" id="pmMute">Silenciar</button><button class="btn" id="pmKick">Tirar da sala</button>' : ""}${can(room, "ban") ? '<button class="btn danger" id="pmBan">Banir da sala</button>' : ""}</div></div>` : ""}
      </div>`;
    const bind = (box, close) => {
      const ed = $("#pmEdit", box); if (ed) ed.onclick = () => { close(); settingsDialog("perfil"); };
      box.querySelectorAll("[data-pf]").forEach((x) => x.onclick = () => personMenu(x.dataset.pf));
      box.querySelectorAll("[data-fr]").forEach((x) => x.onclick = async () => { x.disabled = true; if (await friendAct(x.dataset.fr, nick)) personMenu(nick); else x.disabled = false; });
      box.querySelectorAll("[data-by]").forEach((x) => x.onclick = () => { close(); personMenu(x.dataset.by); });
      const pr = $("#pmRoles", box); if (pr) pr.onclick = () => { close(); memberRolesDialog(room, nick); };
      const kick = async (ban) => { const r = await ask({ op: "room_kick", room: room.rid, nick, ban }, "room_done"); close(); if (r.op === "error") toast(r.msg, "err"); };
      if ($("#pmKick", box)) $("#pmKick", box).onclick = () => kick(false);
      if ($("#pmMute", box)) $("#pmMute", box).onclick = () => { close(); muteDialog(room, nick); };
      if ($("#pmBan", box)) $("#pmBan", box).onclick = () => { close(); modal(`<h2>Banir ${esc(nick)} de ${esc(room.name)}</h2><p class="mute">A pessoa sai da sala e não consegue entrar de novo durante o prazo.</p>
        <div class="row">${[[60, "1 hora"], [1440, "1 dia"], [10080, "7 dias"], [0, "Para sempre"]].map(([m, t]) => `<button class="btn ${m ? "" : "danger"}" data-bm="${m}">${t}</button>`).join("")}</div><div class="row end"><button class="btn" data-close>Cancelar</button></div>`, (b2, c2) => {
        b2.querySelectorAll("[data-bm]").forEach((x) => x.onclick = async () => { const rr = await ask({ op: "room_kick", room: room.rid, nick, ban: true, mins: +x.dataset.bm }, "room_done"); c2(); if (rr.op === "error") toast(rr.msg, "err"); });
      }); };
      const blk = $("#pmBlock", box); if (blk) blk.onclick = async () => { const on = !S.blocked.has(low(nick)); if (on && !confirm(`Bloquear ${nick}? Você deixa de receber mensagens privadas, calls e pedidos de amizade dessa pessoa, e as mensagens dela nas salas ficam escondidas. A amizade é desfeita.`)) return; close(); await setBlock(nick, on); };
      const dm = $("#pmDm", box); if (dm) dm.onclick = async () => { close(); try { await openDm(nick); } catch (e) { toast(e.message, "err"); } };
      const c = $("#pmCall", box);
      if (c) c.onclick = async () => { close(); try { await openDm(nick); await calls.startDm(S.chans.get("d:" + low(nick)).name); } catch (e) { toast(e.message.includes("microfone") ? e.message : micError(e), "err"); } };
    };
    // abre na hora com o que já se sabe e completa quando o servidor responde
    const first = { nick, a: known.a, c: known.c, t: tagsOf(nick), online: inRoom || self };
    let closeFn = modal(`<div class="prof">${body(first)}</div>`, bind, { wide: false });
    ask({ op: "user_profile", nick }, "user_profile").then((p) => {
      const box = $("#modalBox"), cur = box && box.querySelector(".prof");
      if (!cur || $("#modal").hidden) return;
      if (p.op === "error") { cur.insertAdjacentHTML("afterbegin", `<p class="err">${esc(p.msg)}</p>`); return; }
      S.userTags[low(p.nick)] = p.t; notePhoto(p.nick, p.ph || "");
      closeFn = modal(`<div class="prof">${body(p)}</div>`, bind);
      if (!pk && !self) whois(nick).then((w) => { const fp = $("#modalBox .fp"); if (fp && w.pk) fp.textContent = C.fingerprint(C.ub64(w.pk)); });
    }).catch(() => {});
  }
  function membersVisible() { return S.membersOpen == null ? window.innerWidth > 1100 : S.membersOpen; }
  function closeDrawers() { $("#side").classList.remove("open"); $("#chanbar").classList.remove("open"); $("#scrim").hidden = true; }

  // ------------------------------------------------------------------ desenho: call
  function renderCallbar() {
    const c = calls.active(), bar = $("#callbar");
    bar.hidden = !c;
    if (!c) return;
    const vr = c.kind === "room" ? byRid(c.target) : null;
    const where = vr ? `${vr.name} · 🔊 ${chName(vr, st(vr).channels.find((x) => x.id === c.chan) || { id: c.chan, type: "voice" })}` : c.kind === "room" ? "sala" : c.target;
    const peers = [...c.peers.values()];
    const vol = (n) => Math.round(((calls.vols[n] == null ? 1 : calls.vols[n])) * 100);
    bar.innerHTML = `<div class="cb-head"><span class="live">●</span><b>Call · ${esc(where)}</b><small>${c.ringing ? `chamando ${esc(c.ringing)}...` : peers.length ? `${peers.length + 1} na call` : "esperando alguém entrar"}</small>
        <span class="grow"></span>
        <button class="btn sm ${c.muted ? "danger" : ""}" id="cbMic" title="Microfone (Ctrl+M)">${c.muted ? "Mic desligado" : "MIC"}</button>
        ${c.screen && c.cam ? '<button class="btn sm danger" id="cbCam">Desligar câmera</button>' : c.screen ? "" : '<button class="btn sm" id="cbCam">Câmera</button>'}
        ${navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia && !c.cam ? (c.screen ? '<button class="btn sm danger" id="cbScr">Parar tela</button>' : '<button class="btn sm" id="cbScr">Tela</button>') : ""}
        <button class="btn sm" id="cbVol" title="Volume geral">SOM ${Math.round(calls.master * 100)}%</button>
        <button class="btn sm danger" id="cbEnd">Sair</button></div>
      <div class="cb-peers"><div class="peer me ${c.level > 0.04 && !c.muted ? "talk" : ""}">${avatar(S.profile.a, S.profile.c, S.id.nick)}<span>você${c.screen ? (c.cam ? " · câmera ligada" : " · compartilhando") : ""}${c.ptt ? ` · ${c.talking ? "falando" : `aperte ${esc(store.get("holo.pttKey", "F9"))} para falar`}` : ""}</span></div>
      ${peers.map((p) => `<div class="peer ${p.level > 0.04 ? "talk" : ""} ${p.state !== "conectado" ? "dim" : ""}" data-peer="${esc(p.nick)}">${(() => { const pr = (vr && vr.members.get(p.nick)) || {}; return avatar(pr.a, pr.c, p.nick); })()}<span>${esc(p.nick)} <small>${p.state}${vol(p.nick) !== 100 ? ` · ${vol(p.nick)}%` : ""}</small></span>
        ${p.screen && p.sharing ? `<button class="btn sm primary" data-view="${esc(p.nick)}">${p.cam ? "Ver câmera" : "Ver tela"}</button>` : ""}</div>`).join("")}</div>`;
    const cam = $("#cbCam");
    if (cam) cam.onclick = async () => { if (c.cam) return calls.stopScreen(); try { await calls.shareCamera(); } catch (e) { toast("Não deu para ligar a câmera: " + (e && e.name === "NotAllowedError" ? "o navegador não deixou" : (e.message || e)), "err"); } };
    $("#cbMic").onclick = () => calls.toggleMute();
    $("#cbEnd").onclick = () => calls.hangup();
    const scr = $("#cbScr");
    if (scr) scr.onclick = () => c.screen ? calls.stopScreen() : modal(`<h2>Compartilhar a tela</h2><label class="field">Qualidade<select id="q">
        <option value="leve">Leve (720p, 15 qps): internet fraca</option><option value="normal" selected>Normal (1080p, 30 qps)</option><option value="nitido">Nítida (1440p, 30 qps): texto pequeno</option></select></label>
        <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Compartilhar</button></div>`, (box, close) => {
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
      <input type="range" id="vol" min="0" max="200" step="5" value="${Math.round(v * 100)}"><div class="row"><b id="volT">${Math.round(v * 100)}%</b><span class="grow"></span>${nick ? '<button class="btn" id="mute">Silenciar</button>' : ""}<button class="btn" data-close>OK</button></div>
      <p class="mute small">${nick ? "Vale só no seu aparelho: a pessoa não fica sabendo. É lembrado nas próximas calls." : "Volume de todos na call."}</p>`, (box) => {
      const r = $("#vol", box);
      r.oninput = () => { $("#volT", box).textContent = r.value + "%"; nick ? calls.setVolume(nick, r.value / 100) : calls.setMaster(r.value / 100); };
      const m = $("#mute", box); if (m) m.onclick = () => { r.value = 0; r.oninput(); };
    });
  }
  function viewScreen(nick) {
    const p = calls.active() && calls.active().peers.get(nick);
    if (!p || !p.screen) return;
    modal(`<div class="screen-view"><div class="row"><b>${p.cam ? "Câmera" : "Tela"} de ${esc(nick)}</b><span class="grow"></span><button class="btn sm" id="fs">Tela cheia</button><button class="btn sm" data-close>Fechar</button></div><video id="vid" autoplay playsinline muted></video></div>`, (box) => {
      const vid = $("#vid", box); vid.srcObject = p.screen;
      $("#fs", box).onclick = () => vid.requestFullscreen && vid.requestFullscreen();
      vid.ondblclick = () => vid.requestFullscreen && vid.requestFullscreen();
    }, { wide: true });
  }

  // ------------------------------------------------------------------ painel de administração
  async function renderAdmin(v) {
    const P = S.perms || [];
    const tabsA = [["users", "Contas", P.includes("users") || P.includes("tags")], ["tags", "Tags", P.includes("tags")], ["invites", "Convites", P.includes("invites")], ["rooms", "Salas públicas", P.includes("moderate")], ["motd", "Aviso para todos", P.includes("motd")], ["gif", "GIFs", P.includes("motd") || P.includes("users")], ["saude", "Saúde e backup", P.some((x) => ["users", "motd", "moderate", "tags"].includes(x))]].filter((x) => x[2]);
    const tab = tabsA.some((x) => x[0] === S.adminTab) ? S.adminTab : (tabsA[0] || ["users"])[0];
    v.innerHTML = `<div class="lobby"><div class="tabs-row">${tabsA.map(([k, t]) => `<button class="btn ${k === tab ? "primary" : ""}" data-at="${k}">${t}</button>`).join("")}</div><div id="admBody"><p class="mute">carregando...</p></div></div>`;
    v.querySelectorAll("[data-at]").forEach((b) => b.onclick = () => { S.adminTab = b.dataset.at; renderAdmin(v); });
    const body = $("#admBody", v);
    try {
      if (tab === "tags") return renderAdminTags(body, v);
      if (tab === "users") {
        const r = await ask({ op: "adm_users" }, "adm_users");
        const mine = myRank(), canUsers = P.includes("users"), canTags = P.includes("tags");
        body.innerHTML = `<table class="adm"><thead><tr><th>Nick</th><th>Convidado por</th><th>Conta desde</th><th>Último acesso</th><th></th></tr></thead><tbody>${r.list.map((u) => `<tr class="${u.disabled ? "off" : ""}">
          <td><b>${esc(u.nick)}</b> ${(u.tags || []).map((id) => tagDef(id)).filter(Boolean).map((t) => `<span class="gtag" style="--c:${esc(t.color)}">${esc(t.name)}</span>`).join(" ")}${u.online ? ' <span class="live">●</span>' : ""}${u.disabled ? ' <span class="tag bad">Desativada</span>' : ""}${u.totp ? ' <span class="tag ok">2 Etapas</span>' : ""}<br><span class="mute small">${u.email ? esc(u.email) + (u.email_ok ? " ✓" : " (não confirmado)") : "sem e-mail"}</span></td><td>${esc(u.by || "")}</td><td>${u.created ? fmtDay(u.created * 1000) : ""}</td><td>${u.seen ? fmtDay(u.seen * 1000) + " " + fmtTime(u.seen * 1000) : "nunca"}</td>
          <td class="acts">${low(u.nick) === low(S.id.nick) ? '<span class="mute small">você</span>' : (u.rank || 0) >= mine ? '<span class="mute small">acima de você</span>' : `${canTags ? `<button class="btn sm" data-tg="${esc(u.nick)}">Tags</button>` : ""}${canUsers ? `<button class="btn sm" data-dis="${esc(u.nick)}" data-v="${u.disabled ? 0 : 1}">${u.disabled ? "Reativar" : "Desativar"}</button><button class="btn sm danger" data-del="${esc(u.nick)}">Apagar</button>${u.totp ? `<button class="btn sm" data-r2="${esc(u.nick)}">Desligar 2 etapas</button>` : ""}` : ""}`}</td></tr>`).join("")}</tbody></table>
          <p class="mute small">${r.list.length} contas. Desativar derruba a pessoa na hora e impede o login. Apagar libera o nick (a pessoa perde a conta). Ninguém, nem o administrador, consegue ler as mensagens.</p>`;
        body.querySelectorAll("[data-dis]").forEach((b) => b.onclick = async () => { const r2 = await ask({ op: "adm_set", nick: b.dataset.dis, disabled: b.dataset.v === "1" }, "adm_done"); if (r2.op === "error") toast(r2.msg, "err"); renderAdmin(v); });
        body.querySelectorAll("[data-tg]").forEach((b) => b.onclick = () => userTagsDialog(r.list.find((u) => u.nick === b.dataset.tg), () => renderAdmin(v)));
        body.querySelectorAll("[data-r2]").forEach((b) => b.onclick = async () => { if (!confirm(`Desligar as duas etapas de ${b.dataset.r2}? Use só se a pessoa perdeu o celular e os códigos reserva, e você confirmou que é ela.`)) return; const r2 = await ask({ op: "adm_set", nick: b.dataset.r2, reset_2fa: true }, "adm_done"); if (r2.op === "error") toast(r2.msg, "err"); renderAdmin(v); });
        body.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => { if (!confirm(`Apagar a conta ${b.dataset.del}? A pessoa perde o nick e a conta. Não dá para desfazer.`)) return; const r2 = await ask({ op: "adm_delete", nick: b.dataset.del }, "adm_done"); if (r2.op === "error") toast(r2.msg, "err"); renderAdmin(v); });
      } else if (tab === "invites") {
        const r = await ask({ op: "invites", all: true }, "invites");
        const st = { open: "aberto", used: "usado", revoked: "cancelado", expired: "expirou" };
        body.innerHTML = `<div class="row"><button class="btn primary" id="admNew">Gerar convite</button></div><table class="adm"><thead><tr><th>Código</th><th>De</th><th>Situação</th><th>Criado</th><th></th></tr></thead><tbody>${r.list.map((i) => `<tr><td><code>${esc(i.code)}</code></td><td>${esc(i.by)}</td><td>${esc(st[i.state])}${i.usedBy ? " por <b>" + esc(i.usedBy) + "</b>" : ""}</td><td>${fmtDay(i.created * 1000)}</td>
          <td class="acts">${i.state === "open" ? `<button class="btn sm" data-cp="${esc(i.code)}">Copiar link</button><button class="btn sm ghost" data-rv="${esc(i.code)}">Cancelar</button>` : ""}</td></tr>`).join("")}</tbody></table>`;
        $("#admNew", body).onclick = () => invitesDialog();
        body.querySelectorAll("[data-cp]").forEach((b) => b.onclick = () => navigator.clipboard.writeText(inviteLink(b.dataset.cp)).then(() => toast("Link copiado", "ok")));
        body.querySelectorAll("[data-rv]").forEach((b) => b.onclick = async () => { await ask({ op: "invite_del", code: b.dataset.rv }, "invite_deleted"); renderAdmin(v); });
      } else if (tab === "rooms") {
        const r = await ask({ op: "adm_rooms" }, "adm_rooms");
        body.innerHTML = r.list.length ? `<table class="adm"><thead><tr><th>Sala</th><th>Dono</th><th>Histórico</th><th>Pessoas</th><th></th></tr></thead><tbody>${r.list.map((x) => `<tr><td><b># ${esc(x.name)}</b><br><span class="mute small">${esc(x.topic)}</span></td><td>${esc(x.owner)}</td><td>${esc(HIST[x.history] || x.history)}</td><td>${x.count}</td>
          <td class="acts"><button class="btn sm danger" data-rd="${esc(x.name)}">Tirar da lista e apagar o histórico</button></td></tr>`).join("")}</tbody></table>` : '<p class="mute">Nenhuma sala pública.</p>';
        body.querySelectorAll("[data-rd]").forEach((b) => b.onclick = async () => { if (!confirm(`Tirar ${b.dataset.rd} da lista e apagar o histórico guardado dela?`)) return; await ask({ op: "adm_room_del", name: b.dataset.rd }, "adm_done"); renderAdmin(v); });
      } else if (tab === "saude") {
        const h = await ask({ op: "adm_health" }, "adm_health");
        if (h.op === "error") throw new Error(h.msg);
        const mb = (b) => b >= 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.round(b / 1024) + " KB";
        const NAMES = { accounts: "Contas", history: "Histórico das salas", files: "Arquivos da conversa", media: "Fotos e banners", mail: "Privadas guardadas", sync: "Cópia das privadas", rooms: "Quem está em cada sala", roommeta: "Configuração das salas" };
        const okc = (b) => b ? '<span class="ok-dot">✔</span>' : '<span class="bad-dot">✖</span>';
        body.innerHTML = `<div class="health">
          <section class="set-card"><h3>Agora</h3><div class="hgrid">
            <div><b>${h.online}</b><span>pessoas online</span></div><div><b>${h.waiting}/${h.max_espera}</b><span>esperando mensagens (limite)</span></div>
            <div><b>${h.peak}</b><span>pico de espera hoje</span></div><div><b>${h.short}</b><span>vezes que lotou hoje</span></div></div>
            <p class="mute small">Quando lota, quem chega passa a buscar a cada 2–4 s (não derruba o site). Se lotar sempre, aumente <code>max_espera</code> no holo-config.php (com cuidado: cada um é um processo do PHP) ou diminua <code>poll_wait</code>.</p></section>
          <section class="set-card"><h3>Servidor</h3><p>Fogueira ${esc(h.version)} (app mínimo ${esc(h.min_client)}) · PHP ${esc(h.php)} · memória ${esc(h.memory)} · envio máximo ${esc(h.post_max)}</p>
            <p>${Object.entries(h.ext).map(([k, v]) => `${okc(v)} ${k}`).join(" &nbsp; ")} &nbsp; ${okc(h.push)} aviso no celular &nbsp; ${okc(h.gif)} GIFs</p></section>
          <section class="set-card"><h3>Espaço</h3><table class="adm"><tbody>${Object.entries(h.disk).map(([k, [n, b]]) => `<tr><td>${esc(NAMES[k] || k)}</td><td>${n} arquivos</td><td>${mb(b)}</td></tr>`).join("")}</tbody></table>${h.free != null ? `<p class="mute small">Livre no disco: ${mb(h.free)}</p>` : ""}</section>
          <section class="set-card"><h3>Erros recentes do servidor</h3>${h.errors.length ? `<pre class="code errlog">${esc(h.errors.slice().reverse().join("\n"))}</pre><div class="row"><button class="btn sm ghost" id="errClr">Limpar</button></div>` : '<p class="mute">Nenhum erro registrado. 👍</p>'}</section>
          ${P.includes("users") ? `<section class="set-card"><h3>Backup</h3><p class="mute">Baixa contas, salas, histórico (cifrado), convites e configurações, num arquivo cifrado com a senha abaixo. Ficam de fora: sessões e os arquivos da conversa. Guarde o arquivo e a senha em lugares diferentes.</p>
            <div class="row"><input id="bkPass" type="password" placeholder="senha do backup (10+ caracteres)" autocomplete="new-password"><button class="btn primary" id="bkGo">Baixar backup</button></div>
            <p class="mute small">Para restaurar: <code>node scripts/restaurar-backup.js arquivo.holobak pasta</code> (no repositório do servidor) e envie a pasta para a pasta de dados da hospedagem.</p></section>` : ""}</div>`;
        const ec = $("#errClr", body); if (ec) ec.onclick = async () => { await ask({ op: "adm_errors_clear" }, "adm_done"); renderAdmin(v); };
        const bk = $("#bkGo", body);
        if (bk) bk.onclick = async () => {
          const pass = $("#bkPass", body).value; if (pass.length < 10) return toast("Use uma senha de pelo menos 10 caracteres", "err");
          bk.disabled = true; toast("Montando o backup...");
          try {
            const x = await transport({ op: "backup", token: S.net.token, pass }, 180000);
            if (x.op === "error") throw new Error(x.msg);
            const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([C.ub64(x.data)], { type: "application/octet-stream" })); a.download = x.name;
            document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
            toast(`Backup baixado (${x.files} arquivos)`, "ok");
          } catch (e) { toast(e.message, "err"); } finally { bk.disabled = false; }
        };
      } else if (tab === "gif") {
        const g = await ask({ op: "adm_gif_get" }, "adm_gif");
        body.innerHTML = `<section class="set-card"><h3>GIFs (GIPHY)</h3>
          <p>${g.on ? '<span class="gtag" style="--c:#19e6a4">Ligado</span> o botão GIF aparece no chat.' : '<span class="gtag" style="--c:#ff2e40">Desligado</span> falta a chave do GIPHY.'}</p>
          ${g.file ? '<p class="mute small">A chave está no holo-config.php da hospedagem (ela vale antes desta). Para trocar aqui, tire a de lá.</p>' : ""}
          <ol class="mute small"><li>Entre em <b>developers.giphy.com/dashboard</b> e faça login.</li><li><b>Create an App</b> › <b>API</b> › dê um nome (ex.: Fogueira).</li><li>Copie a <b>API Key</b> e cole abaixo.</li></ol>
          <label class="field">Chave do GIPHY<input id="gk" maxlength="64" placeholder="${g.on ? "(já configurada: cole outra para trocar)" : "cole a API Key aqui"}" spellcheck="false" autocomplete="off"></label>
          <label class="field">Classificação<select id="gr"><option value="g">Livre (G)</option><option value="pg">PG</option><option value="pg-13">PG-13</option><option value="r">R (adulto)</option></select></label>
          <div class="row"><button class="btn primary" id="gGo">Salvar</button>${g.on && !g.file ? '<button class="btn ghost" id="gOff">DESLIGAR OS GIFs</button>' : ""}</div></section>`;
        $("#gr", body).value = g.rating || "pg-13";
        $("#gGo", body).onclick = async () => { const k = $("#gk", body).value.trim(); const x = await ask({ op: "adm_gif", rating: $("#gr", body).value, ...(k ? { key: k } : {}) }, "adm_gif"); if (x.op === "error") return toast(x.msg, "err"); toast(x.on ? "GIFs ligados para todos" : "Salvo", "ok"); renderAdmin(v); };
        const off = $("#gOff", body); if (off) off.onclick = async () => { await ask({ op: "adm_gif", key: "", rating: $("#gr", body).value }, "adm_gif"); toast("GIFs desligados", "ok"); renderAdmin(v); };
      } else {
        body.innerHTML = `<label class="field">Aviso que aparece para todos (deixe vazio para tirar)<textarea id="motd" rows="3" maxlength="300"></textarea></label><div class="row"><button class="btn primary" id="motdGo">Publicar aviso</button></div>`;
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
      <label class="field">Senha ${create ? ((S.perms || []).includes("public_rooms") ? "(opcional: com senha, a sala não aparece na lista)" : "(obrigatória: só quem tem tag com permissão cria sala pública)") : ""}<div class="row"><input id="rp" type="text" autocomplete="off" spellcheck="false" placeholder="${create ? "sem senha" : "senha da sala"}"><button class="btn" type="button" id="gen">Gerar</button></div></label>
      ${create && (S.perms || []).includes("public_rooms") ? '<label class="check"><input type="checkbox" id="rpub" checked> Mostrar na lista de salas públicas</label>' : ""}
      <label class="field">Histórico ${create ? "" : "(se a sala ainda não existir, você vira o dono)"}<select id="rh">
        <option value="off">Sem histórico: só vê quem está na sala na hora</option><option value="1d">Guardar 1 dia</option><option value="7d" selected>Guardar 7 dias</option>
        <option value="30d">Guardar 30 dias</option><option value="forever">Guardar sempre (as últimas 1000 mensagens)</option></select></label>
      <p class="mute small">Quem cria a sala é o dono: cria canais de texto e de voz, cargos, escolhe o histórico e pode tirar ou banir pessoas. O histórico fica no servidor cifrado: ele não lê.</p>
      <p class="mute small">Todos que usarem o mesmo nome e a mesma senha se encontram. A senha nunca sai do seu aparelho: use o GERAR para uma senha forte.</p>
      <div class="err" id="re" hidden></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">${create ? "Criar" : "Entrar"}</button></div>`, (box, close) => {
      const pub = $("#rpub", box), pw = $("#rp", box);
      const sync = () => { if (pub) { pub.disabled = !!pw.value; if (pw.value) pub.checked = false; } };
      pw.oninput = sync;
      $("#gen", box).onclick = () => { pw.value = C.strongPassword(); sync(); };
      const go = async () => {
        try {
          if (create && !pw.value && !(S.perms || []).includes("public_rooms")) throw new Error("Coloque uma senha: sala sem senha é pública, e só quem tem tag com permissão cria sala pública");
          await joinRoom($("#rn", box).value, pw.value, pub ? pub.checked : false, create ? $("#rt", box).value.trim() : "", $("#rh", box).value); close();
        }
        catch (e) { const er = $("#re", box); er.textContent = e.message; er.hidden = false; }
      };
      $("#go", box).onclick = go;
      box.querySelectorAll("input").forEach((i) => i.onkeydown = (e) => { if (e.key === "Enter") go(); });
    });
  }
  function dmDialog() {
    modal(`<h2>Mensagem privada</h2><label class="field">Nick da pessoa<input id="dn" maxlength="40" spellcheck="false" autocapitalize="off"></label><div class="err" id="de" hidden></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Abrir</button></div>`, (box, close) => {
      const go = async () => { try { await openDm($("#dn", box).value); close(); } catch (e) { const er = $("#de", box); er.textContent = e.message; er.hidden = false; } };
      $("#go", box).onclick = go; $("#dn", box).onkeydown = (e) => { if (e.key === "Enter") go(); };
    });
  }
  function exportDialog() {
    modal(`<h2>Backup da chave</h2><p>A chave prova que o nick <b>${esc(S.id.nick)}</b> é seu. Sem ela (navegador limpo, outro aparelho) você perde o nick.</p>
      <label class="field">Senha do backup<input id="p1" type="password" autocomplete="new-password"></label><label class="field">Repita<input id="p2" type="password" autocomplete="new-password"></label>
      <p class="mute small">O arquivo sai protegido por essa senha (Argon2id). Ele também abre no módulo Fogueira da Central.</p><div class="err" id="xe" hidden></div>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Salvar arquivo</button></div>`, (box, close) => {
      $("#go", box).onclick = () => {
        const a = $("#p1", box).value, b = $("#p2", box).value, er = $("#xe", box);
        if (a.length < 8) { er.textContent = "Use pelo menos 8 caracteres"; er.hidden = false; return; }
        if (a !== b) { er.textContent = "As senhas não batem"; er.hidden = false; return; }
        $("#go", box).disabled = true; $("#go", box).textContent = "Protegendo...";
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
      pw = await new Promise((resolve) => modal(`<h2>Senha do backup</h2><label class="field">Senha<input id="ip" type="password"></label><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Abrir</button></div>`, (box, close) => {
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
      <div class="err" id="pe" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Trocar</button></div>`, (box, close) => {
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
          ${i.state === "open" ? `<button class="btn sm" data-copy="${esc(i.code)}">Copiar link</button><button class="btn sm ghost" data-del="${esc(i.code)}">Cancelar</button>` : ""}</div>`).join("") : '<p class="mute">Nenhum convite ainda.</p>';
        list.querySelectorAll("[data-copy]").forEach((b) => b.onclick = () => navigator.clipboard.writeText(inviteLink(b.dataset.copy)).then(() => toast("Link do convite copiado", "ok")));
        list.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => { await ask({ op: "invite_del", code: b.dataset.del }, "invite_deleted"); draw(box); });
      } catch (e) { list.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    };
    modal(`<h2>Convites</h2><p class="mute">Só entra quem recebe um convite de quem já tem conta. Cada convite vale para uma pessoa, por 7 dias. Você responde por quem convida.</p>
      <div class="row"><button class="btn primary" id="ivNew">Gerar convite</button><span class="mute small" id="ivLimit"></span></div>
      <div class="inv-new" id="ivShow" hidden></div><div class="side-title" style="padding-left:0">Meus convites</div><div id="ivList"><div class="spin-s">carregando...</div></div>
      <div class="row end"><button class="btn" data-close>Fechar</button></div>`, (box) => {
      if (!S.admin) $("#ivLimit", box).textContent = "até 5 abertos ao mesmo tempo";
      $("#ivNew", box).onclick = async () => {
        try {
          const r = await ask({ op: "invite_new" }, "invite");
          if (r.op === "error") return toast(r.msg, "err");
          const link = inviteLink(r.code);
          const show = $("#ivShow", box);
          show.hidden = false;
          show.innerHTML = `<div class="code">${esc(r.code)}</div><div class="row"><input readonly value="${esc(link)}"><button class="btn" id="ivCopy">Copiar link</button></div><small class="mute">Mande o link (ou o código) para a pessoa. Ela abre, escolhe o nick e a senha e pronto.</small>`;
          $("#ivCopy", box).onclick = () => navigator.clipboard.writeText(link).then(() => toast("Link copiado", "ok"));
          draw(box);
        } catch (e) { toast(e.message, "err"); }
      };
      draw(box);
    }, { wide: true });
  }
  // ------------------------------------------------------------------ configurações (página com abas)
  function settingsDialog(tab) { if (tab) S.setTab = tab; select("settings"); closeDrawers(); }
  const SET_TABS = [["conta", "Conta e segurança"], ["aparelhos", "Aparelhos"], ["perfil", "Perfil"], ["aparencia", "Aparência"], ["convites", "Convites"], ["avisos", "Avisos e calls"], ["privacidade", "Privacidade"]];
  async function renderSettings(v) {
    const tab = S.setTab || "conta";
    v.innerHTML = `<div class="settings"><nav class="set-tabs">${SET_TABS.map(([k, t]) => `<button class="${k === tab ? "on" : ""}" data-st="${k}">${t}</button>`).join("")}</nav><div class="set-body" id="setBody"></div></div>`;
    v.querySelectorAll("[data-st]").forEach((b) => b.onclick = () => { S.setTab = b.dataset.st; renderSettings(v); });
    const body = $("#setBody", v);
    if (tab === "conta") return settingsAccount(body);
    if (tab === "perfil") return settingsProfile(body);
    if (tab === "convites") return settingsInvites(body);
    if (tab === "avisos") return settingsAlerts(body);
    if (tab === "aparelhos") return settingsDevices(body);
    if (tab === "aparencia") return settingsLook(body);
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
        <div class="row" id="setCodeRow" ${me.email && !me.email_ok && me.email_pending ? "" : "hidden"}><input id="setCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="código de 6 dígitos que chegou no e-mail"><button class="btn primary" id="setCodeGo">Confirmar</button>${me.email && !me.email_ok ? '<button class="btn ghost" id="setResend">Reenviar código</button>' : ""}</div>
        <div class="err" id="setMailErr" hidden></div></section>
      <section class="set-card"><h3>Senha</h3>
        <p class="mute">A senha nunca sai deste aparelho: ela protege a sua chave de conversa, guardada cifrada no servidor.</p>
        <div class="grid3"><label class="field">Senha atual<input id="pw0" type="password" autocomplete="current-password"></label><label class="field">Nova senha<input id="pw1" type="password" autocomplete="new-password"></label><label class="field">Repita<input id="pw2" type="password" autocomplete="new-password"></label></div>
        <div class="row"><button class="btn" id="pwGo">Trocar senha</button></div><div class="err" id="pwErr" hidden></div></section>
      <section class="set-card"><h3>Verificação em duas etapas ${me.totp ? '<span class="pill ok">ligada</span>' : '<span class="pill">desligada</span>'}</h3>
        <p class="mute">${me.totp ? `Ao entrar (e ao recuperar a conta), a Fogueira pede o código do app autenticador. Restam <b>${me.backup_left}</b> códigos reserva.` : "Com ela ligada, quem descobrir a sua senha ainda precisa do código do seu celular (Google Authenticator, Microsoft Authenticator, Authy, 2FAS...)."}</p>
        <div class="row"><button class="btn ${me.totp ? "danger" : "primary"}" id="tfGo">${me.totp ? "Desligar duas etapas" : "Ligar duas etapas"}</button>${me.totp ? '<span class="mute small">Para gerar novos códigos reserva, desligue e ligue de novo.</span>' : ""}</div></section>
      <section class="set-card"><h3>Chave de conversa</h3>
        <p class="mute">Impressão digital: <span class="fp">${esc(S.id.fp)}</span>. Mostre para quem quiser conferir que fala com você.</p>
        <div class="row"><button class="btn" id="bkGo">Baixar backup da chave</button><span class="mute small">Cópia extra, protegida por senha.</span></div></section>`;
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
  async function settingsProfile(body) {
    let prof = { ...S.profile };
    const me = await ask({ op: "me" }, "me").catch(() => S.me || {});
    body.innerHTML = `<section class="set-card"><h3>Perfil <button class="btn sm" id="pfView">Ver como os outros veem</button></h3>
      <div class="me-big" id="pfPrev"></div>
      <div class="field">Foto de perfil <small class="mute">(no lugar do avatar; JPG, PNG ou WebP)</small>
        <div class="row"><button class="btn" id="pfPhoto">Escolher foto</button><button class="btn ghost" id="pfPhotoDel" ${me.ph ? "" : "hidden"}>Tirar foto</button><input type="file" id="pfPhotoFile" accept="image/jpeg,image/png,image/webp" hidden></div></div>
      <div class="field">Banner do perfil ${(S.perms || []).includes("banner") ? '<small class="mute">(imagem larga no topo do seu perfil)</small>' : '<small class="mute">(só para quem tem tag com essa permissão, como Tester)</small>'}
        ${(S.perms || []).includes("banner") ? `<div class="pf-banner" id="pfBan">${me.bh ? `<img src="${esc(mediaUrl("banner", S.id.nick, me.bh))}" alt="">` : '<span class="mute small">sem banner</span>'}</div>
        <div class="row"><button class="btn" id="pfBanBtn">Escolher banner</button><button class="btn ghost" id="pfBanDel" ${me.bh ? "" : "hidden"}>Tirar banner</button><input type="file" id="pfBanFile" accept="image/jpeg,image/png,image/webp" hidden></div>` : ""}</div>
      <label class="field">Status <small class="mute">(frase curta que aparece embaixo do nome)</small><input id="pfStatus" maxlength="60" placeholder="ex.: jogando, estudando, ausente..."></label>
      <label class="field">Sobre você <small class="mute" id="pfBioN"></small><textarea id="pfBio" maxlength="300" rows="4" placeholder="Conte um pouco sobre você. Aparece no seu perfil para quem clicar no seu nome."></textarea></label>
      <div class="field">Avatar<div class="avatars" id="sAv"></div></div><div class="field">Cor do nick<div class="colors" id="sCo"></div></div>
      <div class="row"><button class="btn primary" id="sProf">Salvar perfil</button><span class="mute small">Vale em qualquer aparelho em que você entrar.</span></div></section>`;
    const draw = () => {
      $("#pfPrev", body).innerHTML = `${avatar(prof.a, prof.c, S.id.nick)}<div><b style="color:${esc(prof.c)}">${esc(S.id.nick)}</b><small>${tagChips(S.myTags) || "conta"}</small></div>`;
      $("#sAv", body).innerHTML = AV.list.map((n, i) => `<button type="button" class="avb ${i === prof.a ? "on" : ""}" data-a="${i}" title="${esc(n)}">${AV.svg(i, prof.c)}</button>`).join("");
      $("#sCo", body).innerHTML = AV.COLORS.map((c) => `<button type="button" class="cob ${c === prof.c ? "on" : ""}" data-c="${c}" style="--c:${c}"></button>`).join("");
      body.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => { prof.a = +b.dataset.a; draw(); });
      body.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => { prof.c = b.dataset.c; draw(); });
    };
    draw();
    const bio = $("#pfBio", body), stt = $("#pfStatus", body);
    bio.value = me.bio || ""; stt.value = me.status || ""; S.myStatus = me.status || "";
    const count = () => { $("#pfBioN", body).textContent = `(${bio.value.length}/300)`; };
    bio.oninput = count; count();
    $("#pfView", body).onclick = () => personMenu(S.id.nick);
    const upload = async (kind, file) => {
      try {
        const data = file ? await shrinkImage(file, kind) : "";
        const r = await ask({ op: "set_photo", kind, data }, "photo_set", 30000);
        if (r.op === "error") throw new Error(r.msg);
        if (kind === "photo") { notePhoto(S.id.nick, r.v); renderMe(); renderMembers(); renderView(); }
        toast(file ? (kind === "photo" ? "Foto salva" : "Banner salvo") : (kind === "photo" ? "Foto removida" : "Banner removido"), "ok");
        settingsProfile(body);
      } catch (e) { if (e.message) toast(e.message, "err"); }
    };
    $("#pfPhoto", body).onclick = () => $("#pfPhotoFile", body).click();
    $("#pfPhotoFile", body).onchange = (e) => { const fl = e.target.files[0]; e.target.value = ""; if (fl) upload("photo", fl); };
    $("#pfPhotoDel", body).onclick = () => upload("photo", null);
    if ($("#pfBanBtn", body)) {
      $("#pfBanBtn", body).onclick = () => $("#pfBanFile", body).click();
      $("#pfBanFile", body).onchange = (e) => { const fl = e.target.files[0]; e.target.value = ""; if (fl) upload("banner", fl); };
      $("#pfBanDel", body).onclick = () => upload("banner", null);
    }
    $("#sProf", body).onclick = async () => {
      try { const r = await ask({ op: "set_profile", a: prof.a, c: prof.c, bio: bio.value, status: stt.value }, "profile_set"); if (r.op === "error") throw new Error(r.msg); S.profile = prof; store.set("holo.profile", prof); S.net.profile = prof; renderMe(); toast("Perfil salvo", "ok"); }
      catch (e) { toast(e.message, "err"); }
    };
  }
  // reduz e recorta a imagem no aparelho: foto 256x256, banner 1200x400 (WebP, ou JPEG se o navegador não fizer WebP)
  async function shrinkImage(file, kind) {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error("Escolha uma imagem JPG, PNG ou WebP");
    if (file.size > 15e6) throw new Error("Imagem grande demais (máximo 15 MB)");
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("Não deu para abrir essa imagem")); i.src = url; });
      const [W, H] = kind === "photo" ? [256, 256] : [1200, 400];
      const { sx, sy, sw, sh } = await cropDialog(img, kind, url);
      const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
      const g = cv.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
      const max = kind === "photo" ? 110000 : 280000;
      for (const q of [0.88, 0.8, 0.7, 0.6, 0.5, 0.4]) {
        let b = await new Promise((ok) => cv.toBlob(ok, "image/webp", q));
        if (!b || b.type !== "image/webp") b = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", q));
        if (b && b.size <= max) { const buf = new Uint8Array(await b.arrayBuffer()); return C.b64(buf); }
      }
      throw new Error("Não deu para deixar a imagem pequena o bastante");
    } finally { URL.revokeObjectURL(url); }
  }
  function settingsInvites(body) {
    body.innerHTML = `<section class="set-card"><h3>Convites</h3><p class="mute">Só entra quem recebe um convite de quem já tem conta. Cada convite vale para uma pessoa, por 7 dias.${S.admin ? "" : " Até 5 abertos ao mesmo tempo."}</p>
      <div class="row"><button class="btn primary" id="ivOpen">Gerar e ver convites</button></div></section>`;
    $("#ivOpen", body).onclick = () => invitesDialog();
  }
  function settingsAlerts(body) {
    body.innerHTML = `<section class="set-card"><h3>Avisos</h3>
        <label class="check"><input type="checkbox" id="sSound" ${S.settings.sound ? "checked" : ""}> Som de mensagem</label>
        <label class="check"><input type="checkbox" id="sNotif" ${S.settings.notify ? "checked" : ""}> Notificação quando a janela estiver em segundo plano</label>
        ${pushOk() ? `<label class="check"><input type="checkbox" id="sPush" ${store.get("holo.push", false) ? "checked" : ""}> Avisar neste aparelho mesmo com a Fogueira fechada (mensagens privadas)</label>
        <p class="mute small">O aviso diz só "mensagem privada nova": o texto continua cifrado e o servidor não lê. No iPhone, primeiro adicione o site à Tela de Início (Compartilhar › Adicionar à Tela de Início) e abra por lá. Em "não perturbe", nada chega.</p>` : ""}
        <label class="check"><input type="checkbox" id="sTyping" ${S.settings.typing ? "checked" : ""}> Mostrar para os outros quando estou digitando</label></section>
      <section class="set-card"><h3>Calls</h3>
        <label class="field">Quem pode me ligar<select id="sCalls"><option value="contacts">Quem está nas minhas salas ou já falou comigo no privado</option><option value="all">Qualquer pessoa</option><option value="none">Ninguém</option></select></label>
        <label class="check"><input type="checkbox" id="sRelay" ${store.get("holo.relayOnly", false) ? "checked" : ""}> Esconder meu IP nas calls (só funciona se o servidor tiver TURN)</label>
        <label class="field">Supressão de ruído (ventilador, chiado, teclado)<select id="sNr"><option value="ia">Forte: IA (RNNoise), recomendado</option><option value="nav">Leve: a do navegador</option><option value="off">Desligada</option></select></label>
        <label class="check"><input type="checkbox" id="sGate" ${window.HoloCalls.audioOpts().gate ? "checked" : ""}> Silêncio entre as falas (fecha o microfone quando você não está falando)</label>
        <div class="row"><button class="btn sm" id="sMicTest">🎙 Testar meu microfone</button><span class="mute small" id="sMicMsg">grava 5 s e toca como fica sem e com o supressor</span></div><div id="sMicOut"></div>
        <label class="check"><input type="checkbox" id="sEc" ${store.get("holo.audioOpts", {}).ec !== false ? "checked" : ""}> Cancelamento de eco (para quem usa caixa de som)</label>
        <label class="check"><input type="checkbox" id="sAgc" ${store.get("holo.audioOpts", {}).agc !== false ? "checked" : ""}> Ajuste automático do volume do microfone</label>
        <label class="check"><input type="checkbox" id="sPtt" ${store.get("holo.ptt", false) ? "checked" : ""}> Apertar para falar: o microfone só abre enquanto a tecla está apertada</label>
        <div class="row"><span class="mute">Tecla:</span><button class="btn sm" id="sPttKey">${esc(store.get("holo.pttKey", "F9"))}</button><span class="mute small">clique e aperte a tecla que quiser</span></div>
        <p class="mute small">As opções de áudio valem a partir da próxima call.</p></section>
      ${MODULE ? `<section class="set-card"><h3>Servidor</h3><div class="row"><input id="sSrv" value="${esc(SERVER)}" spellcheck="false"><button class="btn" id="sSrvGo">Trocar</button></div></section>` : ""}`;
    $("#sCalls", body).value = S.settings.calls;
    $("#sSound", body).onchange = (e) => { S.settings.sound = e.target.checked; saveSettings(); };
    $("#sNotif", body).onchange = async (e) => { if (e.target.checked && window.Notification && Notification.permission !== "granted") { const p = await Notification.requestPermission(); if (p !== "granted") { e.target.checked = false; return toast("O navegador não permitiu notificações", "err"); } } S.settings.notify = e.target.checked; saveSettings(); };
    $("#sCalls", body).onchange = (e) => { S.settings.calls = e.target.value; saveSettings(); };
    $("#sTyping", body).onchange = (e) => { S.settings.typing = e.target.checked; saveSettings(); };
    const sp = $("#sPush", body);
    if (sp) sp.onchange = async (e) => { const on = e.target.checked; sp.disabled = true; try { await pushSet(on); toast(on ? "Pronto: este aparelho avisa as mensagens privadas" : "Avisos com a Fogueira fechada desligados", "ok"); } catch (err) { e.target.checked = !on; toast(err.message || "não deu para ligar os avisos", "err"); } finally { sp.disabled = false; } };
    $("#sRelay", body).onchange = (e) => store.set("holo.relayOnly", e.target.checked);
    $("#sNr", body).value = window.HoloCalls.audioOpts().nr;
    const ao = () => { store.set("holo.audioOpts", { nr: $("#sNr", body).value, gate: $("#sGate", body).checked, ec: $("#sEc", body).checked, agc: $("#sAgc", body).checked }); const c = calls.active(); if (c && c.chain) c.chain.set({ gate: $("#sGate", body).checked }); };
    for (const id of ["#sNr", "#sGate", "#sEc", "#sAgc"]) $(id, body).onchange = ao;
    $("#sMicTest", body).onclick = () => micTest(body);
    $("#sPtt", body).onchange = (e) => { store.set("holo.ptt", e.target.checked); calls.setPtt(e.target.checked); };
    $("#sPttKey", body).onclick = (e) => { const b = e.target; b.textContent = "aperte uma tecla…"; const h = (k) => { k.preventDefault(); store.set("holo.pttKey", k.code); b.textContent = k.code; window.removeEventListener("keydown", h, true); }; window.addEventListener("keydown", h, true); };
    const sg = $("#sSrvGo", body);
    if (sg) sg.onclick = () => { let u = $("#sSrv", body).value.trim(); if (!/^https?:\/\//.test(u)) u = "https://" + u; if (!u.endsWith("/")) u += "/"; store.set("holo.server", u); for (const k of ["holo.id", "holo.rooms", "holo.dms", "holo.dmlog"]) store.del(k); location.reload(); };
  }
  // grava 5 s do microfone e toca: como sai sem nada e como sai com o supressor escolhido
  async function micTest(body) {
    const btn = $("#sMicTest", body), msg = $("#sMicMsg", body), out = $("#sMicOut", body);
    if (!window.MediaRecorder) return toast("Este navegador não grava áudio", "err");
    const o = window.HoloCalls.audioOpts();
    let raw, chain = null;
    try { raw = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: o.ec, noiseSuppression: o.nr === "nav", autoGainControl: o.agc, channelCount: 1 } }); }
    catch (e) { return toast(micError(e), "err"); }
    btn.disabled = true;
    try {
      if (o.nr === "ia") chain = await window.HoloDenoise.chain(raw, { gate: o.gate });
      const rec = (stream) => new Promise((res) => { const ch = []; const mr = new MediaRecorder(stream); mr.ondataavailable = (e) => ch.push(e.data); mr.onstop = () => res(new Blob(ch, { type: mr.mimeType })); mr.start(); setTimeout(() => mr.stop(), 5000); });
      let left = 5; msg.textContent = "Fale normalmente (com o ventilador ligado)… 5"; const t = setInterval(() => { left--; msg.textContent = `Fale normalmente (com o ventilador ligado)… ${left}`; }, 1000);
      const [a, b] = await Promise.all([rec(new MediaStream(raw.getAudioTracks().map((x) => x.clone()))), rec(chain ? chain.stream : raw)]);
      clearInterval(t);
      msg.textContent = chain ? `pronto (supressor rodando ${chain.kind === "worklet" ? "no processador de áudio" : "na página"})` : "pronto";
      out.innerHTML = `<div class="mictest"><div><b>Sem supressor</b><audio controls src="${URL.createObjectURL(a)}"></audio></div><div><b>${o.nr === "ia" ? "Com o supressor forte" : o.nr === "nav" ? "Com o do navegador" : "Supressão desligada"}${o.nr === "ia" && o.gate ? " + silêncio entre falas" : ""}</b><audio controls src="${URL.createObjectURL(b)}"></audio></div></div>`;
    } catch (e) { toast("Teste do microfone: " + (e.message || e), "err"); }
    finally { raw.getTracks().forEach((x) => x.stop()); if (chain) chain.close(); btn.disabled = false; }
  }
  async function settingsDevices(body) {
    body.innerHTML = '<p class="mute">carregando...</p>';
    const rr = await ask({ op: "devices" }, "devices");
    if (rr.op === "error") { body.innerHTML = `<p class="err">${esc(rr.msg)}</p>`; return; }
    const ago = (t) => { const d = Math.floor(Date.now() / 1000) - t; return d < 120 ? "agora" : d < 3600 ? `há ${Math.floor(d / 60)} min` : d < 86400 ? `há ${Math.floor(d / 3600)} h` : `há ${Math.floor(d / 86400)} dias`; };
    body.innerHTML = `<section class="set-card"><h3>Aparelhos com a sua conta</h3>
      <p class="mute">Onde a conta entrou (últimos 20). Desconectar faz o aparelho esquecer a chave: para voltar, precisa de nick e senha.</p>
      <div class="dev-list">${rr.list.map((d) => `<div class="dev-row"><span class="ficon">${/Central/.test(d.dev) ? "🖥" : /Android|iPhone/.test(d.dev) ? "📱" : "💻"}</span><div class="grow"><b>${esc(d.dev)}</b>${d.me ? ' <span class="gtag" style="--c:#19e6a4">Este aparelho</span>' : ""}<small class="mute">${d.online ? '<i class="pdot pr-on"></i> online agora' : "visto " + ago(d.seen)} · Fogueira ${esc(d.cv || "?")}</small></div>${d.me ? "" : `<button class="btn sm danger" data-rv="${esc(d.id)}">Desconectar</button>`}</div>`).join("") || '<p class="mute small">Nenhum aparelho registrado ainda.</p>'}</div>
      ${rr.list.filter((d) => !d.me).length ? '<div class="row"><button class="btn danger" id="rvAll">Desconectar todos os outros</button></div>' : ""}
      <p class="mute small">Perdeu um aparelho ou acha que alguém pegou a sua chave? Desconecte e, para ficar 100% seguro, use "Esqueci a senha" para criar uma senha nova: a conta ganha uma chave nova e a antiga deixa de valer.</p></section>`;
    body.querySelectorAll("[data-rv]").forEach((b) => b.onclick = async () => { if (!confirm("Desconectar esse aparelho?")) return; await ask({ op: "device_revoke", id: b.dataset.rv }, "devices_done"); toast("Aparelho desconectado", "ok"); settingsDevices(body); });
    const ra = $("#rvAll", body); if (ra) ra.onclick = async () => { if (!confirm("Desconectar todos os outros aparelhos?")) return; const x = await ask({ op: "device_revoke", others: true }, "devices_done"); toast(`${x.n || 0} aparelho(s) desconectado(s)`, "ok"); settingsDevices(body); };
  }
  function settingsLook(body) {
    body.innerHTML = `<section class="set-card"><h3>Tema</h3><div class="theme-grid">${Object.entries(THEMES).map(([k, t]) => `<button class="theme-it ${document.documentElement.dataset.theme === k ? "on" : ""}" data-th="${k}"><span class="sw sw-${k}"></span>${esc(t)}</button>`).join("")}</div>
      <p class="mute small">Vale só neste aparelho.</p></section>`;
    body.querySelectorAll("[data-th]").forEach((b) => b.onclick = () => { S.settings.theme = b.dataset.th; saveSettings(); document.documentElement.dataset.theme = b.dataset.th; settingsLook(body); });
  }
  function settingsPrivacy(body) {
    body.innerHTML = `<section class="set-card"><h3>Sair da conta</h3><p class="mute">Apaga a chave, as salas salvas e as conversas deste aparelho. Para voltar, entre com nick e senha.</p>
        <div class="row"><button class="btn" id="sLogout">Sair da conta</button></div></section>
      <section class="set-card"><h3>Cópia das privadas entre aparelhos</h3>
        <label class="check"><input type="checkbox" id="sSync" ${S.settings.sync ? "checked" : ""}> Guardar uma cópia cifrada das conversas privadas no servidor, para elas aparecerem nos seus outros aparelhos</label>
        <p class="mute small">A cópia é cifrada com a chave da sua conta: o servidor não lê. Ligue nos dois aparelhos. Mensagens com autodestruição não entram.</p>
        <div class="row"><button class="btn sm" id="sSyncNow">Copiar agora</button><button class="btn sm ghost" id="sSyncDel">Apagar a cópia do servidor</button></div></section>
      <section class="set-card"><h3>🔒 Trava com PIN</h3>
        ${store.get("holo.lock", null) ? `<p>Ligada. A chave deste aparelho fica cifrada com o PIN.</p>
          <label class="field">Travar de novo depois de ficar em segundo plano por<select id="lkMins"><option value="1">1 min</option><option value="5">5 min</option><option value="15">15 min</option><option value="60">1 hora</option></select></label>
          <div class="row">${bioOk() ? `<button class="btn" id="lkBio">${(store.get("holo.lock", {}) || {}).bio ? "DIGITAL / WINDOWS HELLO LIGADO ✔" : "USAR DIGITAL / WINDOWS HELLO"}</button>` : ""}<button class="btn ghost" id="lkOff">Desligar a trava</button></div>`
          : `<p class="mute">Pede um PIN para abrir a Fogueira neste aparelho. A chave guardada fica cifrada com ele: quem pegar o aparelho (ou copiar os dados do navegador) não entra sem o PIN. 10 erros apagam a chave daqui.</p>
          <div class="row"><input id="lkPin" type="password" inputmode="numeric" maxlength="12" placeholder="PIN (4 a 12 números)"><button class="btn primary" id="lkOn">Ligar</button></div>`}</section>
      <section class="set-card"><h3>Confirmação de leitura</h3><label class="check"><input type="checkbox" id="sRead" ${S.settings.receipts ? "checked" : ""}> Avisar quando eu ler uma mensagem privada ("lida")</label></section>
      <section class="set-card"><h3>Bloqueados</h3><div id="blkList">${(S.blockedList || [...S.blocked]).map((n) => `<div class="row"><b class="grow">${esc(n)}</b><button class="btn sm" data-unb="${esc(n)}">Desbloquear</button></div>`).join("") || '<p class="mute small">Ninguém bloqueado. Para bloquear, abra o perfil da pessoa.</p>'}</div></section>
      <section class="set-card"><h3>Pânico</h3><p class="mute">Sai da call e de todas as salas e apaga as conversas e salas salvas neste aparelho, sem sair da conta. Atalho: <code>Ctrl+Shift+X</code>.</p>
        <div class="row"><button class="btn danger" id="sPanic">Pânico</button></div></section>
      <p class="mute small">Fogueira ${VERSION}</p>`;
    $("#sLogout", body).onclick = () => logout();
    $("#sSync", body).onchange = async (e) => { S.settings.sync = e.target.checked; saveSettings(); if (S.settings.sync) { await syncPull(); await syncPush(); toast("Cópia ligada", "ok"); } };
    $("#sSyncNow", body).onclick = async () => { if (!S.settings.sync) return toast("Ligue a cópia primeiro", "err"); await syncPull(); await syncPush(); toast("Conversas copiadas", "ok"); };
    $("#sSyncDel", body).onclick = async () => { if (!confirm("Apagar a cópia das privadas guardada no servidor?")) return; await transport({ op: "sync_put", token: S.net.token, clear: true }); S.settings.sync = false; saveSettings(); toast("Cópia apagada do servidor", "ok"); settingsPrivacy(body); };
    const lkOn = $("#lkOn", body);
    if (lkOn) lkOn.onclick = async () => { const pin = $("#lkPin", body).value.trim(); if (!/^\d{4,12}$/.test(pin)) return toast("O PIN precisa ter de 4 a 12 números", "err"); await lockSet(pin); toast("Trava ligada: da próxima vez, a Fogueira pede o PIN", "ok"); settingsPrivacy(body); };
    const lkOff = $("#lkOff", body); if (lkOff) lkOff.onclick = () => { if (!confirm("Desligar a trava? A chave volta a ficar guardada sem PIN neste aparelho.")) return; lockOff(); toast("Trava desligada", "ok"); settingsPrivacy(body); };
    const lkM = $("#lkMins", body); if (lkM) { lkM.value = String((store.get("holo.lock", {}) || {}).mins || 5); lkM.onchange = () => { const L = store.get("holo.lock", null); if (L) { L.mins = +lkM.value; store.set("holo.lock", L); } }; }
    const lkB = $("#lkBio", body); if (lkB) lkB.onclick = async () => { try { await bioEnroll(); toast("Pronto: dá para desbloquear com a digital / Windows Hello", "ok"); settingsPrivacy(body); } catch (e) { toast(e.message || "não deu", "err"); } };
    $("#sRead", body).onchange = (e) => { S.settings.receipts = e.target.checked; saveSettings(); };
    body.querySelectorAll("[data-unb]").forEach((b) => b.onclick = async () => { await setBlock(b.dataset.unb, false); settingsPrivacy(body); });
    $("#sPanic", body).onclick = () => panic();
  }
  async function logout() {
    if (S.net) await S.net.stop();
    for (const k of ["holo.id", "holo.rooms", "holo.dms", "holo.dmlog", "holo.pins", "holo.lock", "holo.drafts", "holo.verified"]) store.del(k);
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
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Enviar código</button></div>`, (box, close) => {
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
      <div class="err" id="re" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Recuperar</button></div>`, (box, close) => {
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
      <div class="err" id="ee" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Enviar código</button></div>`, (box, close) => {
      let sent = false;
      const er = (t) => { $("#ee", box).textContent = t; $("#ee", box).hidden = !t; };
      $("#go", box).onclick = async () => {
        try {
          if (!sent) {
            const r = await ask({ op: "email_set", email: $("#em", box).value.trim() }, "email_sent");
            if (r.op === "error") return er(r.msg);
            sent = true; $("#emCodeBox", box).hidden = false; $("#emc", box).focus(); $("#go", box).textContent = "Confirmar"; er(""); toast("Código enviado para " + r.email, "ok");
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
          `${me.email && me.email_pending ? '<input id="bnCode" inputmode="numeric" maxlength="6" placeholder="código" style="width:110px"><button class="btn sm primary" id="bnOk">Confirmar</button>' : ""}<button class="btn sm" id="bnMail">${me.email ? "TROCAR / REENVIAR" : "CADASTRAR E-MAIL"}</button>`);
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
        <div class="err" id="te" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn danger" id="go">Desligar</button></div>`, (box, close) => {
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
      <div class="err" id="te" hidden></div><div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Ligar</button></div>`, (box, close) => {
      $("#go", box).onclick = async () => {
        const r = await ask({ op: "totp_enable", code: $("#tc", box).value.trim() }, "totp_on");
        if (r.op === "error") { $("#te", box).textContent = r.msg; $("#te", box).hidden = false; return; }
        close();
        modal(`<h2>Pronto: duas etapas ligadas</h2><p>Guarde estes <b>códigos reserva</b> num lugar seguro. Cada um vale uma vez, para entrar se você perder o celular:</p>
          <div class="backup">${r.backup.map((c) => `<code>${esc(c)}</code>`).join("")}</div>
          <div class="row end"><button class="btn" id="cp">Copiar</button><button class="btn" id="dl">Baixar .txt</button><button class="btn primary" data-close>Já guardei</button></div>`, (b2) => {
          const txt = "Fogueira - codigos reserva de " + S.id.nick + "\n\n" + r.backup.join("\n") + "\n\nCada codigo vale uma vez.\n";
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
    $("#serverBtn").onclick = () => modal(`<h2>Servidor</h2><label class="field">Endereço<input id="sv" value="${esc(SERVER)}" spellcheck="false"></label><p class="mute small">A rede oficial é ${esc(DEFAULT_SERVER)}. Outro servidor precisa ser um servidor Fogueira 2.</p>
      <div class="row end"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="go">Usar</button></div>`, (box) => {
      $("#go", box).onclick = () => { let u = $("#sv", box).value.trim(); if (!/^https?:\/\//.test(u)) u = "https://" + u; if (!u.endsWith("/")) u += "/"; store.set("holo.server", u); store.del("holo.id"); location.reload(); };
    });
    if (MODULE) legacyOffer((id) => { imported = id; $("#upNick").value = id.nick; $("#upNick").readOnly = true; show("up"); });
    const remember = (id) => { const L = store.get("holo.lock", null); if (L && low(L.nick) !== low(id.nick)) store.del("holo.lock"); if ($("#remember").checked && !store.get("holo.lock", null)) store.set("holo.id", { nick: id.nick, seed: C.b64(id.seed) }); store.set("holo.lastNick", id.nick); };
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
          toast((r.admin ? "Conta criada. Você é administrador desta rede." : "Conta criada. Bem-vindo à Fogueira!") + (r.email_sent ? ` Enviamos um código para ${r.email}.` : ""), "ok");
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
      b.textContent = `Criar a conta com o meu nick da Fogueira antiga: ${old.nick}`; b.hidden = false;
      b.onclick = async () => { try { const id = await importFlow(r.data); if (id) use(id); } catch (e) { toast(e.message, "err"); } };
    } catch {}
  }
  // site: botão de download da Central com o arquivo certo para o sistema
  async function centralDownload() {
    const os = /Windows/i.test(navigator.userAgent) ? "win" : /Linux|X11/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent) ? "linux" : /Mac/i.test(navigator.userAgent) ? "mac" : /Android|iPhone|iPad/i.test(navigator.userAgent) ? "phone" : "other";
    const main = $("#dlMain"), info = $("#dlInfo");
    if (os === "phone") { main.textContent = "A Central é para PC"; info.innerHTML = "No celular, use a Fogueira direto aqui pelo navegador. A Central roda no Windows e no Linux."; }
    if (os === "mac") info.innerHTML = "Ainda não há versão para macOS: use a Fogueira aqui pelo navegador.";
    try {
      const r = await fetch("https://api.github.com/repos/Ruiso-Outside/ArasakaCentral/releases/latest", { headers: { accept: "application/vnd.github+json" }, credentials: "omit", referrerPolicy: "no-referrer" });
      if (!r.ok) return;
      const rel = await r.json();
      const asset = (re) => (rel.assets || []).find((a) => re.test(a.name));
      const win = asset(/win-x64\.zip$/i), lin = asset(/linux-x64\.tar\.gz$/i);
      const ver = String(rel.tag_name || "").replace(/^v/, "");
      if (os === "win" && win) { main.href = win.browser_download_url; main.textContent = `Baixar para Windows · ${ver}`; info.innerHTML = `${(win.size / 1048576).toFixed(0)} MB · extraia o .zip e abra <b>Central</b>. Depois, em Explorar, instale o <b>Fogueira</b>.`; }
      else if (os === "linux" && lin) { main.href = lin.browser_download_url; main.textContent = `Baixar para Linux · ${ver}`; info.innerHTML = `${(lin.size / 1048576).toFixed(0)} MB · extraia e rode <code>./install.sh</code>. Depois, em Explorar, instale o <b>Fogueira</b>.`; }
      else if (ver && os !== "phone") main.textContent = `Baixar a Central · ${ver}`;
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
      transport, host: HOST, identity: id, profile: S.profile, registered: true, version: VERSION, did: DID, dev: DEV,
      onEvent, onState: (state, info) => {
        S.state = state; renderConn();
        const b = $("#banner");
        if (state === "refused" && info.code === "old_client") mustUpdate();
        else if (state === "refused" && info.code === "revoked") { store.del("holo.did"); store.set("holo.notice", "Este aparelho foi desconectado da conta. Entre de novo com nick e senha."); logout(); }
        else if (state === "refused") {
          b.className = "banner"; b.innerHTML = `<span>${esc(info.text)}</span><button class="btn sm" id="bnOut">${info.code === "key_changed" ? "Entrar de novo" : "SAIR"}</button>`;
          b.hidden = false; $("#bnOut").onclick = () => logout();
        } else if (state === "offline") { $("#meState").textContent = "sem conexão: " + (info && info.text || ""); }
        else if (state === "login" && info) toast(info.text);
      },
    });
    for (const ch of S.chans.values()) if (ch.kind === "room") { S.net.rooms.add(ch.rid); S.net.fresh.add(ch.rid); } // abrir a página traz o histórico das salas salvas
    S.net.start();
    select("lobby");
    const pv = store.get("holo.pendingVerify", null);
    if (pv) { store.del("holo.pendingVerify"); setTimeout(() => verifyFromLink(pv[0], pv[1]), 2500); }
    const pa = store.get("holo.pendingAction", "");
    if (pa) { store.del("holo.pendingAction"); setTimeout(() => pa === "privada" ? dmDialog() : select("lobby"), 1200); }
    const pending = store.get("holo.pendingRoom", "");
    if (pending) { store.del("holo.pendingRoom"); const pr0 = typeof pending === "string" ? { name: pending, pw: "" } : pending; joinRoom(pr0.name, pr0.pw || "", false).catch((e) => toast(e.message, "err")); }
  }

  // ------------------------------------------------------------------ teclado, campo de mensagem, autodestruição
  function bindStatic() {
    const input = $("#input");
    $("#composer").onsubmit = (e) => { e.preventDefault(); const t = input.value; if (!t.trim()) return; send(t); input.value = ""; input.style.height = ""; };
    input.onkeydown = (e) => {
      const mp = $("#mentionPop");
      if (!mp.hidden && (e.key === "Enter" || e.key === "Tab")) { const b = mp.querySelector("button.sel") || mp.querySelector("button"); if (b) { e.preventDefault(); b.dispatchEvent(new Event("pointerdown")); return; } }
      if (!mp.hidden && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault(); const bs = [...mp.querySelectorAll("button")], i = bs.findIndex((x) => x.classList.contains("sel"));
        bs.forEach((x) => x.classList.remove("sel")); bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length].classList.add("sel"); return;
      }
      if (e.key === "Escape") { if (!mp.hidden) { mp.hidden = true; return; } if (S.editing || S.replyTo) { e.preventDefault(); cancelReply(); return; } }
      if (e.key === "ArrowUp" && !input.value) {    // seta para cima com o campo vazio: edita a sua última mensagem
        const ch = S.chans.get(S.cur), m = ch && shownMsgs(ch).filter((x) => x.mine && !x.deleted && x.t && !x.exp && x.k === S.id.pkB64).at(-1);
        if (m) { e.preventDefault(); startEdit(m); return; }
      }
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#composer").requestSubmit(); return; }
      if (e.key === "Tab" && !e.shiftKey) {
        // (rascunho salvo a cada tecla)
      // completa o nick de quem está na sala (ou da conversa privada)
        const ch = S.chans.get(S.cur); if (!ch) return;
        const pos = input.selectionStart, before = input.value.slice(0, pos);
        const w = before.match(/(^|\s)(@?)([\w.-]{1,24})$/); if (!w) return;
        const pool = ch.kind === "room" ? [...ch.members.keys()] : [ch.name];
        const hit = pool.filter((n) => low(n) !== low(S.id.nick) && low(n).startsWith(low(w[3]))).sort()[0];
        if (!hit) return;
        e.preventDefault();
        const start = pos - w[3].length - w[2].length;
        const add = (w[2] || start === 0 ? "@" : "") + hit + (start === 0 ? ": " : " ");
        input.value = input.value.slice(0, start) + add + input.value.slice(pos);
        input.selectionStart = input.selectionEnd = start + add.length;
      }
    };
    const view = $("#view"), jump = $("#jumpNew");
    view.addEventListener("scroll", () => { if (!jump.hidden && view.scrollHeight - view.scrollTop - view.clientHeight < 60) { jump.hidden = true; jump.dataset.n = 0; } }, { passive: true });
    jump.onclick = () => { view.scrollTo({ top: view.scrollHeight, behavior: "smooth" }); jump.hidden = true; jump.dataset.n = 0; };
    let draftT = 0;
    input.oninput = () => { input.style.height = ""; input.style.height = Math.min(160, input.scrollHeight) + "px"; typed(); mentionSuggest(); clearTimeout(draftT); draftT = setTimeout(saveDraft, 600); };
    // @: sugestões de quem está na sala
    const mentionSuggest = () => {
      const mp = $("#mentionPop"), ch = S.chans.get(S.cur);
      const pos = input.selectionStart, w = input.value.slice(0, pos).match(/(^|\s)@([\p{L}\p{N}_.-]{0,24})$/u);
      if (!ch || ch.kind !== "room" || !w) { mp.hidden = true; return; }
      const hits = [...ch.members.keys()].filter((n) => low(n) !== low(S.id.nick) && low(n).startsWith(low(w[2]))).sort().slice(0, 6);
      if (!hits.length) { mp.hidden = true; return; }
      mp.innerHTML = hits.map((n, i) => `<button type="button" class="${i ? "" : "sel"}" data-n="${esc(n)}">${avatar((ch.members.get(n) || {}).a, (ch.members.get(n) || {}).c, n)}<span>${esc(n)}</span></button>`).join("");
      mp.hidden = false;
      mp.querySelectorAll("button").forEach((b) => b.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        const start = pos - w[2].length;
        const add = b.dataset.n + " ";
        input.value = input.value.slice(0, start) + add + input.value.slice(pos);
        input.selectionStart = input.selectionEnd = start + add.length;
        mp.hidden = true; input.focus();
      }));
    };
    input.addEventListener("blur", () => setTimeout(() => { $("#mentionPop").hidden = true; }, 150));
    input.addEventListener("paste", (e) => { const f = [...((e.clipboardData && e.clipboardData.files) || [])][0]; if (f) { e.preventDefault(); sendFile(f).catch((err) => toast(err.message, "err")); } });
    const main = $("#main");
    main.addEventListener("dragover", (e) => { if (S.chans.get(S.cur) && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); main.classList.add("dropping"); } });
    main.addEventListener("dragleave", (e) => { if (e.target === main || !main.contains(e.relatedTarget)) main.classList.remove("dropping"); });
    main.addEventListener("drop", (e) => { main.classList.remove("dropping"); const f = e.dataTransfer.files[0]; if (f && S.chans.get(S.cur)) { e.preventDefault(); sendFile(f).catch((err) => toast(err.message, "err")); } });
    $("#fileBtn").onclick = () => $("#fileIn").click();
    $("#fileIn").onchange = () => { const f = $("#fileIn").files[0]; $("#fileIn").value = ""; if (f) sendFile(f).catch((err) => toast(err.message, "err")); };
    $("#searchQ").oninput = () => { S.search = low($("#searchQ").value.trim()); renderView(); };
    $("#searchQ").onkeydown = (e) => { if (e.key === "Escape") { e.preventDefault(); closeSearch(); $("#input").focus(); } };
    $("#searchX").onclick = closeSearch;
    $("#mePres").onclick = (e) => { e.stopPropagation(); presMenu(); };
    for (const ev of ["keydown", "pointerdown", "focus"]) window.addEventListener(ev, activity, { passive: true });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sendRead(S.chans.get(S.cur)); });
    $("#micBtn").onclick = () => recToggle();
    $("#pollBtn").onclick = () => pollDialog();
    $("#emoBtn").onclick = () => emojiPick();
    setInterval(updateTalk, 150);
    $("#evtBtn") && ($("#evtBtn").onclick = () => eventDialog());
    if (window.visualViewport) { const vv = () => document.documentElement.style.setProperty("--vh", window.visualViewport.height + "px"); window.visualViewport.addEventListener("resize", vv); vv(); }
    // apertar para falar
    const typingField = (t) => t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    window.addEventListener("keydown", (e) => { const c = calls.active(); if (c && c.ptt && e.code === (store.get("holo.pttKey", "F9")) && !typingField(e.target)) { e.preventDefault(); if (!e.repeat) calls.talk(true); } });
    window.addEventListener("keyup", (e) => { const c = calls.active(); if (c && c.ptt && e.code === (store.get("holo.pttKey", "F9"))) calls.talk(false); });
    window.addEventListener("blur", () => { const c = calls.active(); if (c && c.ptt) calls.talk(false); });
    setInterval(() => {
      if (S.net && S.pres === "on" && !S.autoAway && Date.now() - S.lastAct > 10 * 60000) { S.autoAway = true; setPres("away", false); }
      if (S.updDeadline && !$("#updWarn").hidden) renderUpdWarn();
    }, 60000);
    $("#navLobby").onclick = () => { select("lobby"); closeDrawers(); };
    $("#navAdmin").onclick = () => { select("admin"); closeDrawers(); };
    $("#navFriends").onclick = () => { refreshFriends(); select("friends"); closeDrawers(); };
    $("#gifBtn").onclick = () => gifToggle();
    document.addEventListener("pointerdown", (e) => { const p = $("#gifPop"); if (!p.hidden && !p.contains(e.target) && e.target.id !== "gifBtn") gifToggle(false); });
    $("#newRoomBtn").onclick = () => roomDialog(true);
    $("#newDmBtn").onclick = dmDialog;
    $("#meCard").onclick = () => settingsDialog("conta");
    $("#scrim").onclick = closeDrawers;
    document.addEventListener("keydown", (e) => {
      if (!S.net) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "f" && S.chans.get(S.cur)) { e.preventDefault(); openSearch(); return; }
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
      const tc = S.chans.get(S.cur); if (tc && tc.typing && tc.typing.size) { for (const [n, v] of tc.typing) if (v.until < now) tc.typing.delete(n); renderTyping(); } else if ($("#typing").classList.contains("on")) renderTyping();
    }, 1000);
    setInterval(() => { if (S.net && S.cur === "lobby" && !document.hidden) S.net.send({ op: "rooms" }); }, 30000);
    window.addEventListener("beforeunload", () => { if (S.net && S.net.token) { const body = JSON.stringify({ op: "bye", token: S.net.token }); if (!MODULE && navigator.sendBeacon) navigator.sendBeacon(SERVER, new Blob([body], { type: "application/json" })); } });
  }

  // ------------------------------------------------------------------ atualização obrigatória
  // O servidor diz a versão mínima do app (min_client). Abaixo dela, a Fogueira para e só sobra atualizar:
  // assim um bug corrigido não continua rodando em quem não atualizou.
  function mustUpdate() {
    if ($("#mustUpdate")) return;
    if (S.net) { S.net.stop().catch(() => {}); }
    try { if (calls.active()) calls.hangup(); } catch {}
    const d = document.createElement("div");
    d.id = "mustUpdate"; d.className = "must-update"; d.setAttribute("role", "alertdialog"); d.setAttribute("aria-modal", "true");
    d.innerHTML = `<div class="mu-box"><h2>Atualização obrigatória</h2>
      <p>Saiu uma versão nova da Fogueira e esta (${esc(VERSION)}) ficou desatualizada. Para evitar erros que já foram corrigidos, ela não conecta mais.</p>
      ${MODULE ? `<p>Na <b>Central</b>, vá em <b>Apps</b> e clique em <b>Atualizar</b> na Fogueira. Depois, abra a Fogueira de novo.</p><button class="btn" id="muGo">Já atualizei</button>`
        : `<button class="btn" id="muGo">Atualizar agora</button>`}</div>`;
    document.body.appendChild(d);
    $("#muGo").onclick = () => location.reload();
    $("#muGo").focus();
  }
  async function checkUpdate() {
    try { versionCheck(await transport({ op: "info" }, 10000)); } catch {}
  }

  // ------------------------------------------------------------------ início
  C.ready().then(() => {
    bindStatic();
    $("#boot").remove();
    const notice = store.get("holo.notice", ""); if (notice) { store.del("holo.notice"); setTimeout(() => toast(notice, "err"), 600); }
    // QR de verificação lido com a câmera: ...#verificar=nick:impressao
    const vf = location.hash.match(/verificar=([^&:]+):([0-9a-fA-F]{8,64})/);
    if (vf) { store.set("holo.pendingVerify", [decodeURIComponent(vf[1]), vf[2]]); history.replaceState(null, "", location.pathname + location.search); }
    const ac = location.hash.match(/acao=(privada|salas)/);
    if (ac) { store.set("holo.pendingAction", ac[1]); history.replaceState(null, "", location.pathname + location.search); }
    const L = store.get("holo.lock", null);
    if (L && !store.get("holo.id", null)) { lockScreen(L); return; }
    document.body.classList.remove("booting");
    // link direto para uma sala: ...#sala=Nome
    const m = location.hash.match(/sala=([^&]+)/), mp = location.hash.match(/senha=([^&]+)/);
    if (m) { store.set("holo.pendingRoom", { name: decodeURIComponent(m[1]), pw: mp ? decodeURIComponent(mp[1]) : "" }); if (mp) history.replaceState(null, "", location.pathname + location.search); }
    gate();
    checkUpdate();
    setInterval(() => { if (!document.hidden) checkUpdate(); }, 10 * 60000);
  }).catch((e) => { document.body.innerHTML = `<p style="color:#ff5560;padding:24px;font-family:sans-serif">A Fogueira não conseguiu abrir a criptografia neste navegador: ${esc(e && e.message || e)}</p>`; });
  S.calls = calls; S.api = { openDm, joinRoom, send, versionCheck };
  window.__holo = S; // só para depuração e testes (tests/call_test.js)
})();
