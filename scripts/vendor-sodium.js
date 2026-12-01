// Gera web/vendor/sodium.js (script comum, sem import/require) a partir dos pacotes oficiais do npm
// libsodium-sumo e libsodium-wrappers-sumo (autor: jedisct1, licença ISC).
// Uso: node scripts/vendor-sodium.js <pasta onde os dois pacotes foram extraídos>
const fs = require("fs");
const path = require("path");

const src = process.argv[2];
if (!src) throw new Error("informe a pasta dos pacotes extraídos");
const core = fs.readFileSync(path.join(src, "x-libsodium-sumo-0.8.4", "package", "dist", "modules-sumo", "libsodium-sumo.js"), "utf8");
const wrap = fs.readFileSync(path.join(src, "x-libsodium-wrappers-sumo-0.8.4", "package", "dist", "modules-sumo", "libsodium-wrappers.js"), "utf8");
const out = `/* libsodium.js 0.8.4 (sumo) - ISC License - https://github.com/jedisct1/libsodium.js
 * Empacotado como script comum para o ARASAKA HOLO (scripts/vendor-sodium.js). Expõe window.sodium. */
(function () {
  var core = { exports: {} }, wrap = { exports: {} };
  var nodeReq = typeof require === "function" ? require : null; // só nos testes em Node
  function req(n) { if (n === "libsodium-sumo") return core.exports; if (nodeReq) return nodeReq(n); throw new Error("módulo indisponível: " + n); }
  (function (module, exports, require) {
${core}
  })(core, core.exports, req);
  (function (module, exports, require) {
${wrap}
  })(wrap, wrap.exports, req);
  (typeof self !== "undefined" ? self : globalThis).sodium = wrap.exports.default || wrap.exports;
})();
`;
fs.mkdirSync(path.join(__dirname, "..", "web", "vendor"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "..", "web", "vendor", "sodium.js"), out);
console.log("web/vendor/sodium.js", (out.length / 1024).toFixed(0), "KB");
