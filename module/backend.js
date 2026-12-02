// ARASAKA HOLO // motor do módulo na Arasaka Central.
// A tela é a mesma do site (pasta web/). Este motor só faz o que a página não pode fazer sozinha:
//   post         leva as requisições do chat até o servidor (a página roda em file://, sem acesso direto)
//   legacyIdentity  lê a chave do Holo 1.x deste PC, para a pessoa manter o nick
//   screens / setScreen  escolhe o monitor do compartilhamento de tela (permissão "screenCapture")
// As mensagens já saem cifradas da página: o motor só repassa.
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_BODY = 6 * 1024 * 1024;   // arquivos na conversa (até 4 MB, em base64)

function legacyKeyPath() {
  if (process.env.ARASAKA_HOLO_HOME) return path.join(process.env.ARASAKA_HOLO_HOME, "identity.key");
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "arasaka-holo", "identity.key");
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "arasaka-holo", "identity.key");
}

exports.activate = (ctx) => {
  // dados da tela (chave, salas, conversas, preferências) num arquivo da pasta do módulo: as telas dos módulos abrem
  // como arquivo e dividiriam o mesmo localStorage, então outro módulo conseguiria ler a chave
  const FILE = path.join(ctx.dataDir, "holo.json");
  let data = {};
  try { data = JSON.parse(fs.readFileSync(FILE, "utf8")) || {}; } catch { data = {}; }
  let timer = null;
  const flush = () => {
    timer = null;
    try {
      fs.mkdirSync(ctx.dataDir, { recursive: true });
      fs.writeFileSync(FILE + ".tmp", JSON.stringify(data), { mode: 0o600 });
      fs.renameSync(FILE + ".tmp", FILE);
    } catch (e) { ctx.log && ctx.log("holo: salvar", e.message); }
  };
  ctx.handle("storeAll", () => data);
  ctx.handle("storeSet", (k, v) => {
    if (typeof k !== "string" || !/^holo\.[\w.-]{1,40}$/.test(k)) throw new Error("chave inválida");
    if (v === null || v === undefined) delete data[k]; else data[k] = v;
    if (!timer) timer = setTimeout(flush, k === "holo.id" ? 0 : 400);   // a chave é gravada na hora
    return true;
  });
  ctx.onStop && ctx.onStop(() => { if (timer) { clearTimeout(timer); flush(); } });

  ctx.handle("post", async (url, data, timeout) => {
    const u = new URL(String(url));
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("use um endereço https:// para o servidor");
    const body = JSON.stringify(data);
    if (body.length > MAX_BODY) throw new Error("mensagem grande demais");
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), Math.min(180000, Math.max(3000, +timeout || 15000)));
    try {
      const r = await fetch(u.href, { method: "POST", headers: { "content-type": "application/json", "user-agent": "ARASAKA-HOLO" }, body, signal: ctl.signal, redirect: "error" });
      const text = await r.text();
      try { return JSON.parse(text); } catch { throw new Error(r.ok ? "o endereço não é um servidor HOLO" : `o servidor respondeu ${r.status}`); }
    } catch (e) {
      if (e.name === "AbortError") throw new Error("o servidor demorou demais para responder");
      if (e.cause && /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN/.test(e.cause.code || "")) throw new Error("sem conexão com o servidor (" + e.cause.code + ")");
      throw e;
    } finally { clearTimeout(t); }
  });

  ctx.handle("legacyIdentity", () => {
    try {
      const text = fs.readFileSync(legacyKeyPath(), "utf8");
      const d = JSON.parse(text);
      return d && d.holo === 1 && typeof d.nick === "string" && typeof d.sk === "string" ? text : null;
    } catch { return null; }
  });

  ctx.handle("screens", async () => {
    const list = await ctx.host.listCaptureSources({ types: ["screen"] });
    return (list || []).map((s, i) => ({ id: s.id, name: s.name || `Tela ${i + 1}` }));
  });
  ctx.handle("setScreen", (id) => ctx.host.setCaptureSource({ id: String(id), audio: false }));
};
