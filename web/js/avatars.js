/* ARASAKA HOLO // avatares (desenhos próprios em traço, 24x24) e cores dos nicks. */
(function (root) {
  "use strict";
  const A = [
    ["Visor", '<path d="M5 9a7 7 0 0 1 14 0v4H5z"/><path d="M5 11h14"/><path d="M8 13v3l4 3 4-3v-3"/>'],
    ["Oni", '<path d="M6 3l2 5M18 3l-2 5"/><circle cx="12" cy="13" r="7"/><path d="M9 12h.01M15 12h.01"/><path d="M9 16l1.5-1 1.5 1 1.5-1 1.5 1"/>'],
    ["Kitsune", '<path d="M4 4l4 6h8l4-6-2 9-6 7-6-7z"/><path d="M10 13h.01M14 13h.01"/>'],
    ["Caveira", '<path d="M6 16v-5a6 6 0 0 1 12 0v5l-2 1v3H8v-3z"/><circle cx="9.5" cy="12" r="1.5"/><circle cx="14.5" cy="12" r="1.5"/><path d="M11 20v-2M13 20v-2"/>'],
    ["Gato", '<path d="M5 4l3 4h8l3-4v9a7 7 0 0 1-14 0z"/><path d="M9 12h.01M15 12h.01M11 15h2l-1 1z"/>'],
    ["Olho", '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2"/>'],
    ["Chip", '<rect x="6" y="6" width="12" height="12"/><rect x="9" y="9" width="6" height="6"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>'],
    ["Fantasma", '<path d="M6 20V10a6 6 0 0 1 12 0v10l-2-2-2 2-2-2-2 2-2-2z"/><path d="M10 10h.01M14 10h.01"/>'],
    ["Corvo", '<path d="M3 12l6-3 4-5 3 3 5 1-4 3-1 6-6 3 1-5z"/><path d="M15 8h.01"/>'],
    ["Lótus", '<path d="M12 4c2 3 2 7 0 10-2-3-2-7 0-10z"/><path d="M4 9c4 0 7 2 8 5-4 0-7-2-8-5zM20 9c-4 0-7 2-8 5 4 0 7-2 8-5z"/><path d="M5 18h14"/>'],
    ["Katana", '<path d="M4 20L19 5l1 1L5 21z"/><path d="M7 15l2 2M4 4l16 16"/>'],
    ["Raio", '<path d="M13 2L5 13h6l-1 9 8-11h-6z"/>'],
    ["Lobo", '<path d="M4 3l4 5h8l4-5-1 10-7 8-7-8z"/><path d="M9 12l1 1M15 12l-1 1M12 16v1"/>'],
    ["Dragão", '<path d="M4 18c2-6 6-9 12-10l4-4-1 6-4 2 2 3-5 1-3 4z"/><path d="M15 9h.01"/>'],
    ["Hacker", '<rect x="3" y="5" width="18" height="12"/><path d="M7 10l2 2-2 2M12 14h4M8 21h8M12 17v4"/>'],
    ["Coroa", '<path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"/><path d="M5 19h14"/>'],
  ];
  const COLORS = ["#ff2e40", "#ff8a1f", "#ffc21a", "#8be61a", "#19e6a4", "#2bd4ff", "#4c8dff", "#b07cff", "#ff6bd6", "#ececf0"];

  function svg(i, color) {
    const a = A[((i | 0) % A.length + A.length) % A.length];
    return `<svg viewBox="0 0 24 24" fill="none" stroke="${color || "#ff2e40"}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-label="${a[0]}" role="img">${a[1]}</svg>`;
  }
  // cor estável para quem não escolheu (ou para nicks do app antigo)
  function colorOf(nick, chosen) {
    if (chosen && /^#[0-9a-fA-F]{6}$/.test(chosen)) return chosen;
    let h = 0; for (const ch of String(nick)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return COLORS[h % COLORS.length];
  }
  root.HoloAvatars = { list: A.map((a) => a[0]), count: A.length, svg, COLORS, colorOf };
})(typeof self !== "undefined" ? self : globalThis);
