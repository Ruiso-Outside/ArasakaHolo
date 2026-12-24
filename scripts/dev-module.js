// Roda a Fogueira como módulo da Central, mas no navegador: o motor (module/backend.js) roda aqui com um ctx de mentira
// e a tela (web/) recebe um window.piphin que fala com ele por HTTP. Serve para testar o caminho do módulo
// (requisições pelo motor, nick da Fogueira antiga, escolha da tela) sem instalar nada na Central.
//   node scripts/dev-module.js [porta=5188]     ARASAKA_HOLO_HOME=<pasta com um identity.key de teste>
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..");
const WEB = path.join(ROOT, "web");
const PORT = +process.argv[2] || 5188;
const handlers = new Map();
const ctx = {
  id: "holo", version: "dev", dir: path.join(ROOT, "module"), dataDir: path.join(require("os").tmpdir(), "holo-module-dev"),
  handle: (ch, fn) => handlers.set(ch, fn), emit: () => {}, onStop: () => {}, log: (...a) => console.log("[log]", ...a),
  host: {
    listCaptureSources: async () => [{ id: "screen:0:0", name: "Tela 1" }, { id: "screen:1:0", name: "Tela 2" }],
    setCaptureSource: async (o) => { console.log("[tela escolhida]", o.id); return true; },
  },
};
require(path.join(ROOT, "module", "backend.js")).activate(ctx);

const BRIDGE = `window.piphin = { info: { id: "holo", version: "dev" },
  invoke: (ch, ...args) => fetch("/__invoke", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ch, args }) }).then((r) => r.json()),
  on() {} };`;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".png": "image/png" };

http.createServer(async (req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/__invoke" && req.method === "POST") {
    let body = ""; for await (const c of req) body += c;
    const { ch, args } = JSON.parse(body);
    let out;
    try { const fn = handlers.get(ch); if (!fn) throw new Error(`o módulo não responde a "${ch}"`); out = { ok: true, data: await fn(...(args || [])) }; }
    catch (e) { out = { ok: false, error: e.message }; }
    res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(out));
  }
  if (url === "/__bridge.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(BRIDGE); }
  const file = path.normalize(path.join(WEB, url === "/" ? "index.html" : url));
  if (!file.startsWith(WEB) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  let buf = fs.readFileSync(file);
  if (file.endsWith("index.html")) buf = Buffer.from(String(buf).replace('<script src="vendor/sodium.js">', '<script src="/__bridge.js"></script><script src="vendor/sodium.js">'));
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" }); res.end(buf);
}).listen(PORT, "127.0.0.1", () => console.log(`Fogueira como módulo (teste): http://127.0.0.1:${PORT}/`));
