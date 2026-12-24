// Salas // motor do módulo na Central.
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
  const load = (f) => { const d = JSON.parse(fs.readFileSync(f, "utf8")); if (!d || typeof d !== "object") throw new SyntaxError("arquivo estragado"); return d; };
  try { data = load(FILE); try { fs.copyFileSync(FILE, FILE + ".bak"); } catch { /* sem disco */ } }
  catch (e) { // aqui fica a chave (o nick) da pessoa: se o arquivo estragar, volta para a última cópia boa
    if (e instanceof SyntaxError) { try { fs.copyFileSync(FILE, FILE + ".estragado"); } catch { /* sem disco */ } try { data = load(FILE + ".bak"); } catch { data = {}; } }
  }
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
      try { return JSON.parse(text); } catch { throw new Error(r.ok ? "o endereço não é um servidor Salas" : `o servidor respondeu ${r.status}`); }
    } catch (e) {
      if (e.name === "AbortError") throw new Error("o servidor demorou demais para responder");
      if (e.cause && /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN/.test(e.cause.code || "")) throw new Error("sem conexão com o servidor (" + e.cause.code + ")");
      throw e;
    } finally { clearTimeout(t); }
  });

  // prévia de link: busca a página NO PC de quem envia (o servidor do Salas não vê o link) e devolve título,
  // descrição, site e uma imagem pequena. Só http(s), até 400 KB, 4 s.
  const grab = async (url, accept, max) => {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 4000);
    try {
      const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; ArasakaHolo/2.8)", accept }, signal: ctl.signal, redirect: "follow" });
      if (!r.ok || !/^https?:$/.test(new URL(r.url).protocol)) return null;
      const chunks = []; let n = 0;
      for await (const c of r.body) { chunks.push(c); n += c.length; if (n > max) { if (accept.startsWith("image/")) return null; break; } } // imagem cortada no meio não serve
      return { type: r.headers.get("content-type") || "", buf: Buffer.concat(chunks).subarray(0, max), url: r.url };
    } catch { return null; } finally { clearTimeout(t); }
  };
  const ent = (t) => String(t || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/\s+/g, " ").trim();
  ctx.handle("preview", async (url) => {
    const u = new URL(String(url));
    if (!/^https?:$/.test(u.protocol)) throw new Error("só links http(s)");
    const page = await grab(u.href, "text/html", 400 * 1024);
    if (!page || !/html/i.test(page.type)) return null;
    const html = page.buf.toString("utf8");
    const meta = (k) => { const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]*content=["']([^"']*)["']`, "i")) || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${k}["']`, "i")); return m ? ent(m[1]) : ""; };
    const title = meta("og:title") || meta("twitter:title") || ent((html.match(/<title[^>]*>([^<]{1,300})<\/title>/i) || [])[1]);
    if (!title) return null;
    const out = { t: title.slice(0, 140), d: (meta("og:description") || meta("description")).slice(0, 240), s: (meta("og:site_name") || new URL(page.url).host).slice(0, 60) };
    const im = meta("og:image") || meta("twitter:image");
    if (im) { try { const iu = new URL(im, page.url); if (/^https?:$/.test(iu.protocol)) { const img = await grab(iu.href, "image/*", 400 * 1024); if (img && /^image\/(png|jpeg|webp|gif)/.test(img.type)) { out.img = img.buf.toString("base64"); out.imgType = img.type.split(";")[0]; } } } catch {} }
    return out;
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
