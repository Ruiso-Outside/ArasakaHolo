// Compatibilidade da criptografia do navegador (web/js/crypto.js) com a do app em Python (arasaka_holo/crypto.py).
// Uso: node tests/compat_js.js make <arquivo.json>   -> o JS cifra (sala, direta, login, backup) e grava
//      node tests/compat_js.js check <arquivo.json>  -> o JS abre o que o Python gravou
const fs = require("fs");
const path = require("path");
globalThis.self = globalThis; // como no navegador (crypto.getRandomValues)
require(path.join(__dirname, "..", "web", "vendor", "sodium.js"));
require(path.join(__dirname, "..", "web", "js", "blake2b.js"));
require(path.join(__dirname, "..", "web", "js", "crypto.js"));
const C = globalThis.HoloCrypto;
const [mode, file] = process.argv.slice(2);

C.ready().then(() => {
  if (mode === "make") {
    const a = C.identityFromSeed("KuroiRonin-7F3A", C.newSeed());
    const b = C.identityFromSeed("NeonOni-00AA", C.newSeed());
    const key = C.roomKey("Sala Teste", "senha forte");
    fs.writeFileSync(file, JSON.stringify({
      a: { nick: a.nick, seed: C.b64(a.seed), pk: a.pkB64, fp: a.fp }, b: { nick: b.nick, seed: C.b64(b.seed), pk: b.pkB64 },
      roomId: C.roomId(key), publicRoomId: C.roomId(C.roomKey("Lobby", "")),
      room: C.sealRoom(key, a, "olá da web ✓", 30, { p: { a: 3, c: "#ff2e40" } }),
      dm: C.sealDm(a, b.pkB64, "direta da web", 0),
      auth: C.authSignature(a, "abc123", "piphin.online"),
      backup: C.exportKey(a, "segredo"),
      pow: C.powOk("ch", "x", "y", 0, 0),
    }));
    console.log("JS gravou");
  } else {
    const d = JSON.parse(fs.readFileSync(file, "utf8"));
    const b = C.identityFromSeed(d.b.nick, C.ub64(d.b.seed));
    const key = C.roomKey("Sala Teste", "senha forte");
    const r = C.openRoom(key, d.py_room), m = C.openDm(b, d.a.pk, d.py_dm);
    const imp = C.importKey(d.py_backup, "segredo2");
    const ok = r && r.t === "olá do python" && m && m.t === "direta do python" && imp.pkB64 === d.a.pk && C.roomId(key) === d.py_roomId && C.roomId(C.roomKey("Lobby", "")) === d.py_publicRoomId;
    console.log(ok ? "JS abriu o que o Python cifrou: ok" : "FALHOU", JSON.stringify({ r: r && r.t, m: m && m.t }));
    process.exit(ok ? 0 : 1);
  }
});
