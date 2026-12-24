/* BLAKE2b (RFC 7693) com "personalization" e "salt", igual ao hashlib.blake2b do Python.
 * A libsodium.js não expõe BLAKE2b de uma mensagem com personalization; a FOGUEIRA usa isso para o id das salas.
 * Implementação compacta com inteiros de 32 bits (pares alto/baixo). Conferida contra o Python (app antigo) em tests/compat_js.js. */
(function (root) {
  "use strict";
  const IV = new Uint32Array([0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
    0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19]); // pares (baixo, alto)
  const SIGMA = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3,
    11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4, 7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8,
    9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13, 2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9,
    12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11, 13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10,
    6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5, 10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0,
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3].map((x) => x * 2);
  const v = new Uint32Array(32), m = new Uint32Array(32);

  function add64(a, i, j) { // v[i] += v[j]
    const lo = v[i] + v[j], hi = v[i + 1] + v[j + 1] + (lo >= 0x100000000 ? 1 : 0);
    v[i] = lo; v[i + 1] = hi;
  }
  function add64c(i, lo0, hi0) { // v[i] += (hi0, lo0)
    const lo = v[i] + lo0, hi = v[i + 1] + hi0 + (lo >= 0x100000000 ? 1 : 0);
    v[i] = lo; v[i + 1] = hi;
  }
  function g(a, b, c, d, ix, iy) {
    add64(null, a, b); add64c(a, m[ix], m[ix + 1]);
    let xl = v[d] ^ v[a], xh = v[d + 1] ^ v[a + 1]; v[d] = xh; v[d + 1] = xl;                       // rot 32
    add64(null, c, d);
    xl = v[b] ^ v[c]; xh = v[b + 1] ^ v[c + 1]; v[b] = (xl >>> 24) ^ (xh << 8); v[b + 1] = (xh >>> 24) ^ (xl << 8); // rot 24
    add64(null, a, b); add64c(a, m[iy], m[iy + 1]);
    xl = v[d] ^ v[a]; xh = v[d + 1] ^ v[a + 1]; v[d] = (xl >>> 16) ^ (xh << 16); v[d + 1] = (xh >>> 16) ^ (xl << 16); // rot 16
    add64(null, c, d);
    xl = v[b] ^ v[c]; xh = v[b + 1] ^ v[c + 1]; v[b] = (xh >>> 31) ^ (xl << 1); v[b + 1] = (xl >>> 31) ^ (xh << 1);   // rot 63
  }
  function compress(h, buf, t, last) {
    for (let i = 0; i < 16; i++) { v[i] = h[i]; v[i + 16] = IV[i]; }
    v[24] ^= t; v[25] ^= t / 0x100000000;
    if (last) { v[28] = ~v[28]; v[29] = ~v[29]; }
    for (let i = 0; i < 32; i++) m[i] = buf[i * 4] ^ (buf[i * 4 + 1] << 8) ^ (buf[i * 4 + 2] << 16) ^ (buf[i * 4 + 3] << 24);
    for (let r = 0; r < 12; r++) {
      const s = r * 16;
      g(0, 8, 16, 24, SIGMA[s], SIGMA[s + 1]); g(2, 10, 18, 26, SIGMA[s + 2], SIGMA[s + 3]);
      g(4, 12, 20, 28, SIGMA[s + 4], SIGMA[s + 5]); g(6, 14, 22, 30, SIGMA[s + 6], SIGMA[s + 7]);
      g(0, 10, 20, 30, SIGMA[s + 8], SIGMA[s + 9]); g(2, 12, 22, 24, SIGMA[s + 10], SIGMA[s + 11]);
      g(4, 14, 16, 26, SIGMA[s + 12], SIGMA[s + 13]); g(6, 8, 18, 28, SIGMA[s + 14], SIGMA[s + 15]);
    }
    for (let i = 0; i < 16; i++) h[i] ^= v[i] ^ v[i + 16];
  }
  // blake2b(mensagem, tamanho, { salt: 16 bytes, person: 16 bytes }) sem chave
  function blake2b(input, outlen, salt, person) {
    const h = new Uint32Array(IV);
    const p = new Uint8Array(64);
    p[0] = outlen; p[2] = 1; p[3] = 1;                // digest_length, fanout, depth
    if (salt) p.set(salt.subarray(0, 16), 32);
    if (person) p.set(person.subarray(0, 16), 48);
    for (let i = 0; i < 16; i++) h[i] ^= p[i * 4] ^ (p[i * 4 + 1] << 8) ^ (p[i * 4 + 2] << 16) ^ (p[i * 4 + 3] << 24);
    const buf = new Uint8Array(128);
    let t = 0, c = 0;
    for (let i = 0; i < input.length; i++) {
      if (c === 128) { t += 128; compress(h, buf, t, false); c = 0; }
      buf[c++] = input[i];
    }
    t += c;
    buf.fill(0, c);
    compress(h, buf, t, true);
    const out = new Uint8Array(outlen);
    for (let i = 0; i < outlen; i++) out[i] = h[i >> 2] >> (8 * (i & 3));
    return out;
  }
  root.HoloBlake2b = blake2b;
})(typeof self !== "undefined" ? self : globalThis);
