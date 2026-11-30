// Repairs garbled text from official sites: text that was UTF-8, read as Windows-1252 / Latin-1 and saved again ("â€”" for a dash, "Â®" for ®,
// sometimes twice over), and invisible characters that show as boxes. Pure function.
const CP1252 = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e,
  0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
const byteOf = (ch) => { const c = ch.codePointAt(0); return c < 256 ? c : (CP1252[c] ?? -1); };
const need = (b) => (b >= 0xc2 && b <= 0xdf ? 2 : b >= 0xe0 && b <= 0xef ? 3 : b >= 0xf0 && b <= 0xf4 ? 4 : 0);
const dec = new TextDecoder("utf-8", { fatal: true });

function once(s) {
  const chars = [...s]; let out = "", changed = false;
  for (let i = 0; i < chars.length; i++) {
    const n = need(byteOf(chars[i]));
    if (n && i + n <= chars.length) {
      const bytes = chars.slice(i, i + n).map(byteOf);
      if (bytes.every((b, k) => (k === 0 ? true : b >= 0x80 && b <= 0xbf))) {
        try { out += dec.decode(Uint8Array.from(bytes)); i += n - 1; changed = true; continue; } catch { /* not UTF-8: leave as it is */ }
      }
    }
    out += chars[i];
  }
  return [out, changed];
}

export function fixText(v) {
  let s = String(v ?? "");
  if (!/[^\x00-\x7f]/.test(s)) return s.replace(/\s+/g, " ").trim();
  for (let k = 0; k < 3; k++) { const [t, c] = once(s); s = t; if (!c) break; }
  return s.replace(/[​-‍⁠﻿�\u0080-\u009f]/g, "").replace(/\s+/g, " ").trim();
}
