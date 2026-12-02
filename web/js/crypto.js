/* ARASAKA HOLO // criptografia no navegador (libsodium.js), no mesmo formato do app antigo em Python (1.x, descontinuado).
 *
 * Salas:   chave = Argon2id(senha da sala, sal = BLAKE2b(nome da sala)); o servidor recebe só BLAKE2b(chave) como id.
 *          Sala sem senha: a senha é o próprio nome (sala pública: quem sabe o nome lê).
 *          mensagem = XSalsa20-Poly1305( Ed25519-assinado({v, n, k, c, t, ts, ttl, id, p?, d?}) )
 * Diretas: Curve25519 (convertida da chave Ed25519) + XSalsa20-Poly1305: só o destinatário abre.
 * O servidor guarda o histórico das salas e as mensagens diretas para quem está offline, sempre cifrados.
 */
(function (root) {
  "use strict";
  const MSG_V = 2, POW_BITS = 18, MAX_TEXT = 4000, MAX_SKEW = 600;
  const NICK_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.\-]{1,23}$/u;
  const enc = new TextEncoder(), dec = new TextDecoder();
  let S = null; // sodium

  const ready = () => root.sodium.ready.then(() => { S = root.sodium; return S; });
  const b64 = (u8) => S.to_base64(u8, S.base64_variants.ORIGINAL);
  const ub64 = (s) => S.from_base64(String(s), S.base64_variants.ORIGINAL);
  const hex = (u8) => S.to_hex(u8);
  const pad16 = (s) => { const b = new Uint8Array(16); b.set(enc.encode(s).slice(0, 16)); return b; };
  const blake = (msg, len, person) => root.HoloBlake2b(msg, len, null, pad16(person)); // web/js/blake2b.js
  const validNick = (n) => typeof n === "string" && NICK_RE.test(n);

  // ---------------------------------------------------------------- identidade (chave Ed25519)
  function identityFromSeed(nick, seed) {
    const kp = S.crypto_sign_seed_keypair(seed);
    return { nick, seed, sk: kp.privateKey, pk: kp.publicKey, pkB64: b64(kp.publicKey), fp: fingerprint(kp.publicKey) };
  }
  const newSeed = () => S.randombytes_buf(32);
  function fingerprint(pk) { const h = S.to_hex(S.crypto_generichash(8, pk)).toUpperCase(); return h.match(/.{4}/g).join(" "); }

  // backup da chave: mesmo formato do app em Python (holo 1 = texto, holo 2 = Argon2id moderado + XSalsa20-Poly1305)
  function exportKey(id, password) {
    const plain = JSON.stringify({ holo: 1, nick: id.nick, sk: b64(id.seed) });
    if (!password) return plain;
    const salt = S.randombytes_buf(S.crypto_pwhash_SALTBYTES);
    const key = S.crypto_pwhash(32, enc.encode(password), salt, S.crypto_pwhash_OPSLIMIT_MODERATE, S.crypto_pwhash_MEMLIMIT_MODERATE, S.crypto_pwhash_ALG_ARGON2ID13);
    const nonce = S.randombytes_buf(24);
    const box = concat(nonce, S.crypto_secretbox_easy(enc.encode(plain), nonce, key));
    return JSON.stringify({ holo: 2, nick: id.nick, kdf: "argon2id-moderate", salt: b64(salt), box: b64(box) });
  }
  function importKey(text, password) {
    let d;
    try { d = JSON.parse(text); } catch { throw new Error("arquivo de chave inválido"); }
    if (d.holo === 2) {
      if (!password) throw new Error("esse backup tem senha");
      const key = S.crypto_pwhash(32, enc.encode(password), ub64(d.salt), S.crypto_pwhash_OPSLIMIT_MODERATE, S.crypto_pwhash_MEMLIMIT_MODERATE, S.crypto_pwhash_ALG_ARGON2ID13);
      const box = ub64(d.box);
      try { d = JSON.parse(dec.decode(S.crypto_secretbox_open_easy(box.slice(24), box.slice(0, 24), key))); } catch { throw new Error("senha errada"); }
    }
    if (d.holo !== 1 || typeof d.nick !== "string") throw new Error("arquivo de chave inválido");
    const seed = ub64(d.sk);
    if (seed.length !== 32) throw new Error("arquivo de chave inválido");
    return identityFromSeed(d.nick, seed);
  }
  const needsPassword = (text) => { try { return JSON.parse(text).holo === 2; } catch { return false; } };

  // ---------------------------------------------------------------- salas
  const roomCache = new Map();
  function roomKey(name, password) {
    name = String(name).trim().toLowerCase();
    const k = name + "\u0000" + (password || "");
    if (roomCache.has(k)) return roomCache.get(k);
    const salt = blake(enc.encode(name), S.crypto_pwhash_SALTBYTES, "holo-room-salt");
    const key = S.crypto_pwhash(32, enc.encode(password || name), salt, S.crypto_pwhash_OPSLIMIT_INTERACTIVE, S.crypto_pwhash_MEMLIMIT_INTERACTIVE, S.crypto_pwhash_ALG_ARGON2ID13);
    roomCache.set(k, key);
    return key;
  }
  const roomId = (key) => hex(blake(key, 20, "holo-room-id"));
  // canal principal ("main") mantém o contexto antigo; os outros canais entram na assinatura: ninguém move uma mensagem de canal
  const roomCtx = (key, chan) => "room|" + roomId(key) + (chan && chan !== "main" ? "|" + chan : "");
  const dmCtx = (fromPk, toPk) => `dm|${fromPk}|${toPk}`;

  function signedPayload(id, ctx, text, ttl, extra) {
    const body = { v: MSG_V, n: id.nick, k: id.pkB64, c: ctx, t: String(text).slice(0, MAX_TEXT), ts: Math.floor(Date.now() / 1000), ttl: ttl | 0, id: (extra && typeof extra.id === "string" && /^[0-9a-f]{16}$/.test(extra.id)) ? extra.id : hex(S.randombytes_buf(8)) };
    if (extra && extra.p) body.p = extra.p;       // perfil: avatar e cor (só aparência)
    if (extra && extra.d) body.d = extra.d;       // sinalização de call (nunca aparece como texto)
    if (extra && extra.x) body.x = extra.x;       // 2.6: resposta, reação, edição, exclusão, digitando, arquivo
    return S.crypto_sign(enc.encode(JSON.stringify(body)), id.sk);
  }
  function verifyPayload(signed, ctx) {
    const body = JSON.parse(dec.decode(signed.slice(64)));
    S.crypto_sign_open(signed, ub64(body.k));               // lança erro se a assinatura não bate
    if (!validNick(body.n) && !/^[A-Z][A-Za-z]{2,24}[A-Z][A-Za-z]{1,24}-[0-9A-F]{4}$/.test(body.n)) return null;
    if (body.v !== MSG_V || body.c !== ctx) return null;
    const ok = typeof body.t === "string" && body.t.length <= MAX_TEXT && Number.isInteger(body.ts) && body.ts >= 0
      && Number.isInteger(body.ttl) && body.ttl >= 0 && body.ttl <= 86400 && typeof body.id === "string" && body.id.length >= 8 && body.id.length <= 64
      && (body.d === undefined || (body.d && typeof body.d === "object")) && (body.p === undefined || (body.p && typeof body.p === "object"))
      && (body.x === undefined || (body.x && typeof body.x === "object" && !Array.isArray(body.x)));
    return ok ? body : null;
  }
  function sealRoom(key, id, text, ttl = 0, extra, chan) {
    const nonce = S.randombytes_buf(24);
    return b64(concat(nonce, S.crypto_secretbox_easy(signedPayload(id, roomCtx(key, chan), text, ttl, extra), nonce, key)));
  }
  function openRoom(key, blob, chan) {
    try { const b = ub64(blob); return verifyPayload(S.crypto_secretbox_open_easy(b.slice(24), b.slice(0, 24), key), roomCtx(key, chan)); }
    catch { return null; }
  }
  // nomes de canais e cargos: cifrados com a chave da sala (o servidor só vê os ids)
  function sealName(key, name) { const n = S.randombytes_buf(24); return b64(concat(n, S.crypto_secretbox_easy(enc.encode(String(name).slice(0, 60)), n, key))); }
  function openName(key, blob) { if (!blob) return ""; try { const b = ub64(blob); return dec.decode(S.crypto_secretbox_open_easy(b.slice(24), b.slice(0, 24), key)); } catch { return ""; } }

  // ---------------------------------------------------------------- diretas
  const curveSk = (id) => id.curveSk || (id.curveSk = S.crypto_sign_ed25519_sk_to_curve25519(id.sk));
  const curvePk = (pkB64) => S.crypto_sign_ed25519_pk_to_curve25519(ub64(pkB64));
  function validPk(pkB64) { try { curvePk(pkB64); return true; } catch { return false; } }
  function sealDm(id, peerPk, text, ttl = 0, extra) {
    const nonce = S.randombytes_buf(24);
    const msg = signedPayload(id, dmCtx(id.pkB64, peerPk), text, ttl, extra);
    return b64(concat(nonce, S.crypto_box_easy(msg, nonce, curvePk(peerPk), curveSk(id))));
  }
  // ---------------------------------------------------------------- 2.8: sigilo futuro nas privadas
  // Cada conta tem uma "chave semanal" (X25519) assinada com a chave da conta. A privada vai cifrada com uma chave
  // descartável de quem manda + a chave semanal de quem recebe. Quando a semanal some (fica só as 3 últimas), quem
  // roubar a chave da conta depois não lê mais essas mensagens. A assinatura continua com a chave da conta.
  const PRE = new Map();                 // id -> chave secreta (as minhas chaves semanais)
  const setPrekeys = (m) => { PRE.clear(); for (const [k, v] of m) PRE.set(k, v); };
  const preText = (id, pub) => enc.encode(`HOLO-PREKEY|${id}|${pub}`);
  function newPrekey(id) {
    const kp = S.crypto_box_keypair(), pid = hex(S.randombytes_buf(8)), pub = b64(kp.publicKey);
    return { id: pid, pub, sk: kp.privateKey, sig: b64(S.crypto_sign_detached(preText(pid, pub), id.sk)) };
  }
  function verifyPrekey(pkB64, pre) {
    try { return !!pre && /^[0-9a-f]{16}$/.test(pre.id) && S.crypto_sign_verify_detached(ub64(pre.sig), preText(pre.id, pre.pub), ub64(pkB64)) && ub64(pre.pub).length === 32; }
    catch { return false; }
  }
  function sealDm3(id, peerPk, pre, text, ttl = 0, extra) {
    const eph = S.crypto_box_keypair(), nonce = S.randombytes_buf(24);
    const msg = signedPayload(id, dmCtx(id.pkB64, peerPk), text, ttl, extra);
    const box = S.crypto_box_easy(msg, nonce, ub64(pre.pub), eph.privateKey);
    return "3." + b64(concat(concat(concat(eph.publicKey, S.from_hex(pre.id)), nonce), box));
  }
  function openDm(id, senderPk, blob) {
    if (typeof blob === "string" && blob.startsWith("3.")) {
      try {
        const b = ub64(blob.slice(2)), epk = b.slice(0, 32), pid = hex(b.slice(32, 40)), nonce = b.slice(40, 64), box = b.slice(64);
        const sk = PRE.get(pid);
        if (!sk) return { gone: true };
        const body = verifyPayload(S.crypto_box_open_easy(box, nonce, epk, sk), dmCtx(senderPk, id.pkB64));
        return body && body.k === senderPk ? Object.assign(body, { fs: true }) : null;
      } catch { return null; }
    }
    try {
      const b = ub64(blob);
      const body = verifyPayload(S.crypto_box_open_easy(b.slice(24), b.slice(0, 24), curvePk(senderPk), curveSk(id)), dmCtx(senderPk, id.pkB64));
      return body && body.k === senderPk ? body : null;
    } catch { return null; }
  }

  // ---------------------------------------------------------------- arquivos (2.6): chave nova por arquivo, que viaja dentro da mensagem
  const newMsgId = () => hex(S.randombytes_buf(8));
  function sealFile(bytes) {
    const key = S.crypto_secretbox_keygen(), nonce = S.randombytes_buf(24);
    return { key: b64(key), data: b64(concat(nonce, S.crypto_secretbox_easy(bytes, nonce, key))) };
  }
  function openFile(dataB64, keyB64) {
    const b = ub64(dataB64);
    return S.crypto_secretbox_open_easy(b.slice(24), b.slice(0, 24), ub64(keyB64));
  }

  // ---------------------------------------------------------------- 2.7: bytes com uma chave dada (emojis da sala, cópia das privadas)
  function sealKeyed(key, bytes) { const n = S.randombytes_buf(24); return b64(concat(n, S.crypto_secretbox_easy(bytes, n, key))); }
  function openKeyed(key, blob) { try { const b = ub64(blob); return S.crypto_secretbox_open_easy(b.slice(24), b.slice(0, 24), key); } catch { return null; } }
  // chave da cópia das privadas: sai da chave de conversa (só quem tem a conta abre)
  // trava com PIN: chave que sai do PIN (Argon2id), para cifrar a chave guardada no aparelho
  const pinKey = (pin, saltB64) => S.crypto_pwhash(32, enc.encode(String(pin)), ub64(saltB64), S.crypto_pwhash_OPSLIMIT_INTERACTIVE, S.crypto_pwhash_MEMLIMIT_INTERACTIVE, S.crypto_pwhash_ALG_ARGON2ID13);
  const syncKey = (id) => S.crypto_generichash(32, concat(enc.encode("holo-sync-v1|"), id.seed));

  // ---------------------------------------------------------------- conta (nick e senha)
  // A senha nunca sai do aparelho: Argon2id(senha, sal da conta) -> 64 bytes. Os 32 primeiros provam a senha ao
  // servidor (ele guarda só um hash deles); os 32 últimos fecham a chave de conversa (seed), que fica no servidor
  // cifrada. Quem não sabe a senha não abre a chave, nem o próprio servidor.
  function accountKeys(password, saltB64) {
    const m = S.crypto_pwhash(64, enc.encode(password), ub64(saltB64), S.crypto_pwhash_OPSLIMIT_MODERATE, S.crypto_pwhash_MEMLIMIT_INTERACTIVE, S.crypto_pwhash_ALG_ARGON2ID13);
    return { auth: b64(m.slice(0, 32)), enc: m.slice(32, 64) };
  }
  const newSalt = () => b64(S.randombytes_buf(S.crypto_pwhash_SALTBYTES));
  function sealSeed(seed, encKey) { const n = S.randombytes_buf(24); return b64(concat(n, S.crypto_secretbox_easy(seed, n, encKey))); }
  function openSeed(boxB64, encKey) { const b = ub64(boxB64); return S.crypto_secretbox_open_easy(b.slice(24), b.slice(0, 24), encKey); }
  const normInvite = (code) => String(code || "").trim().toUpperCase();
  const recoverSignature = (id, host) => b64(S.crypto_sign_detached(enc.encode(`HOLO-RECOVER|${host}|${id.nick}`), id.sk));
  const registerSignature = (id, invite, host) => b64(S.crypto_sign_detached(enc.encode(`HOLO-REGISTER|${host}|${normInvite(invite)}|${id.nick}`), id.sk));

  // ---------------------------------------------------------------- login no servidor
  const authSignature = (id, challenge, host) => b64(S.crypto_sign_detached(enc.encode(`HOLO-AUTH2|${host}|${challenge}|${id.nick}`), id.sk));
  function powOk(challenge, nick, pk, nonce, bits = POW_BITS) {
    const h = S.crypto_hash_sha256(enc.encode(`${challenge}|${nick}|${pk}|${nonce}`));
    const full = bits >> 3;
    for (let i = 0; i < full; i++) if (h[i] !== 0) return false;
    const rest = bits & 7;
    return rest === 0 || (h[full] >> (8 - rest)) === 0;
  }
  // prova de trabalho (~1 s) em pedaços de 100 ms, sem travar a tela. A pausa entre os pedaços usa MessageChannel:
  // o setTimeout de uma aba em segundo plano é atrasado pelo navegador e o cadastro levaria dezenas de segundos.
  const yieldNow = () => new Promise((r) => { if (typeof MessageChannel === "undefined") return setTimeout(r, 0); const ch = new MessageChannel(); ch.port1.onmessage = () => r(); ch.port2.postMessage(0); });
  async function solvePow(challenge, nick, pk, bits = POW_BITS, onProgress) {
    let n = 0;
    for (;;) {
      const until = Date.now() + 100;
      while (Date.now() < until) { for (const end = n + 2000; n < end; n++) if (powOk(challenge, nick, pk, n, bits)) return n; }
      if (onProgress) onProgress(n);
      await yieldNow();
    }
  }
  // 'Piphin.Online:443' -> 'piphin.online' (portas padrão somem), igual ao servidor
  function hostId(netloc) {
    try { const u = new URL("http://" + String(netloc).trim()); return u.port && u.port !== "80" && u.port !== "443" ? `${u.hostname}:${u.port}` : u.hostname; } catch { return ""; }
  }

  class Replay {
    constructor(limit = 20000) { this.limit = limit; this.seen = new Set(); }
    fresh(body) { const k = body.k + "|" + body.id; if (this.seen.has(k)) return false; this.seen.add(k); if (this.seen.size > this.limit) this.seen.delete(this.seen.values().next().value); return true; }
    static onTime(body, skew = MAX_SKEW) { return Math.abs(Date.now() / 1000 - body.ts) <= skew; }
  }

  function strongPassword() { const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; const r = S.randombytes_buf(18); return Array.from(r, (x) => a[x % a.length]).join(""); }
  function concat(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }

  root.HoloCrypto = { ready, validNick, NICK_RE, MAX_TEXT, POW_BITS, b64, ub64, newSeed, identityFromSeed, fingerprint, exportKey, importKey, needsPassword,
    newMsgId, sealFile, openFile, sealKeyed, openKeyed, syncKey, pinKey, newPrekey, verifyPrekey, sealDm3, setPrekeys, roomKey, roomId, sealRoom, openRoom, sealName, openName, sealDm, openDm, validPk, authSignature, powOk, solvePow, hostId, Replay, strongPassword,
    accountKeys, newSalt, sealSeed, openSeed, normInvite, registerSignature, recoverSignature };
})(typeof self !== "undefined" ? self : globalThis);
