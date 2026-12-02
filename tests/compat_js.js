// Compatibilidade da criptografia do navegador (web/js/crypto.js) com a do app antigo em Python (1.x).
// O app em Python foi removido na 2.5.1; o que ele cifrou ficou guardado em tests/fixtures/compat_py.json.
// Importa para quem migra: o backup da chave feito no app antigo precisa abrir no site e no módulo.
// Uso: node tests/compat_js.js
const fs = require("fs");
const path = require("path");
globalThis.self = globalThis; // como no navegador (crypto.getRandomValues)
require(path.join(__dirname, "..", "web", "vendor", "sodium.js"));
require(path.join(__dirname, "..", "web", "js", "blake2b.js"));
require(path.join(__dirname, "..", "web", "js", "crypto.js"));
const C = globalThis.HoloCrypto;

C.ready().then(() => {
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "compat_py.json"), "utf8"));
  const b = C.identityFromSeed(d.b.nick, C.ub64(d.b.seed));
  const key = C.roomKey("Sala Teste", "senha forte");
  const r = C.openRoom(key, d.py_room), m = C.openDm(b, d.a.pk, d.py_dm);
  const imp = C.importKey(d.py_backup, "segredo2");
  const ok = r && r.t === "olá do python" && m && m.t === "direta do python" && imp.pkB64 === d.a.pk && imp.nick === d.a.nick
    && C.roomId(key) === d.py_roomId && C.roomId(C.roomKey("Lobby", "")) === d.py_publicRoomId;
  console.log(ok ? "JS abriu o que o app em Python cifrou (sala, direta, backup da chave): ok" : "FALHOU", JSON.stringify({ r: r && r.t, m: m && m.t }));
  process.exit(ok ? 0 : 1);
});
