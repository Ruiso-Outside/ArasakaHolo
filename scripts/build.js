// Gera dist/piphin-module-holo-<versão>.zip: o Holo como módulo da Arasaka Central (Explorar > Arasaka Holo).
// A versão vem de VERSION em web/js/app.js. O pacote da hospedagem (servidor + site) é gerado no repositório privado do servidor.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const V = (fs.readFileSync(path.join(root, "web", "js", "app.js"), "utf8").match(/const VERSION = "([^"]+)"/) || [])[1];
if (!V) throw new Error("VERSION não encontrada em web/js/app.js");
const dist = path.join(root, "dist"), stage = path.join(dist, "stage-module");
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, "icons"), { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(root, "module", "module.json"), "utf8"));
mf.version = V;
fs.writeFileSync(path.join(stage, "module.json"), JSON.stringify(mf, null, 2));
fs.copyFileSync(path.join(root, "module", "backend.js"), path.join(stage, "backend.js"));
fs.copyFileSync(path.join(root, "icons", "holo.png"), path.join(stage, "icons", "holo.png"));
fs.cpSync(path.join(root, "web"), path.join(stage, "web"), { recursive: true });
// a página do módulo abre como arquivo: a política de segurança vai no próprio HTML (no site, quem manda é o servidor)
const idx = path.join(stage, "web", "index.html");
const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http://127.0.0.1:* http://localhost:*; media-src 'self' blob: mediastream:; connect-src 'self' https://api.giphy.com; font-src 'self' data:; object-src 'none'">`;
fs.writeFileSync(idx, fs.readFileSync(idx, "utf8").replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  ${csp}`));
const out = path.join(dist, `piphin-module-holo-${V}.zip`);
fs.rmSync(out, { force: true });
if (process.platform === "win32") execFileSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-a", "-c", "-f", out, "-C", stage, "."], { stdio: "inherit" });
else execFileSync("python3", ["-c", "import os,sys,zipfile\nr,o=sys.argv[1],sys.argv[2]\nwith zipfile.ZipFile(o,'w',zipfile.ZIP_DEFLATED) as z:\n for d,_,fs in os.walk(r):\n  for f in fs:\n   p=os.path.join(d,f);z.write(p,os.path.relpath(p,r))", stage, out], { stdio: "inherit" });
fs.rmSync(stage, { recursive: true, force: true });
console.log(path.relative(root, out), `(${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
