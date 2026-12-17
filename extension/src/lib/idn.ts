// src/lib/idn.ts
// Internationalised domain names. Chrome hands us hostnames in punycode ("xn--80ak6aa92e.com"),
// which hides what the name looks like on screen. Decode them back to letters so we can tell when
// a name is spelled with look-alike letters from another alphabet (a Cyrillic "а" for a Latin "a").

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 128;

function digitValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 22; // 0-9 -> 26-35
  if (code >= 65 && code <= 90) return code - 65; // A-Z -> 0-25
  if (code >= 97 && code <= 122) return code - 97; // a-z -> 0-25
  return BASE;
}

function adapt(delta: number, numPoints: number, first: boolean): number {
  delta = first ? Math.floor(delta / DAMP) : delta >> 1;
  delta += Math.floor(delta / numPoints);
  let k = 0;
  while (delta > ((BASE - T_MIN) * T_MAX) >> 1) {
    delta = Math.floor(delta / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * delta) / (delta + SKEW));
}

/** Decode one punycode label (without the "xn--" prefix), RFC 3492. Returns null if it is malformed. */
export function punycodeDecode(input: string): string | null {
  const output: number[] = [];
  const basic = Math.max(input.lastIndexOf("-"), 0);
  for (let j = 0; j < basic; j++) {
    if (input.charCodeAt(j) >= 0x80) return null;
    output.push(input.charCodeAt(j));
  }
  let n = INITIAL_N;
  let i = 0;
  let bias = INITIAL_BIAS;
  for (let idx = basic > 0 ? basic + 1 : 0; idx < input.length; ) {
    const oldI = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (idx >= input.length) return null;
      const digit = digitValue(input.charCodeAt(idx++));
      if (digit >= BASE) return null;
      i += digit * w;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < t) break;
      w *= BASE - t;
      if (!Number.isSafeInteger(w) || !Number.isSafeInteger(i)) return null;
    }
    const len = output.length + 1;
    bias = adapt(i - oldI, len, oldI === 0);
    n += Math.floor(i / len);
    i %= len;
    if (n > 0x10ffff) return null;
    output.splice(i++, 0, n);
  }
  try {
    return String.fromCodePoint(...output);
  } catch {
    return null;
  }
}

/** "xn--pypal-4ve.com" -> "pаypal.com" (labels that are not valid punycode are left as they are). */
export function toUnicodeHost(host: string): string {
  return host
    .split(".")
    .map((label) => (/^xn--/i.test(label) ? (punycodeDecode(label.slice(4).toLowerCase()) ?? label) : label))
    .join(".");
}

// Letters from other alphabets that are drawn like a Latin letter (a small, hand-picked subset of
// the Unicode "confusables" table: the ones used in real look-alike domains).
const LOOK_ALIKES: Record<string, string> = {
  // Cyrillic
  "\u0430": "a", "\u0441": "c", "\u0435": "e", "\u043e": "o", "\u0440": "p", "\u0445": "x",
  "\u0443": "y", "\u0456": "i", "\u0458": "j", "\u0455": "s", "\u0501": "d", "\u051b": "q",
  "\u051d": "w", "\u04bb": "h",
  // Greek
  "\u03bf": "o", "\u03b1": "a", "\u03c1": "p", "\u03b9": "i", "\u03c5": "u", "\u03ba": "k",
  "\u03bd": "v", "\u03c7": "x",
  // Latin letters with their own code point
  "\u0251": "a", "\u0131": "i", "\u0142": "l", "\u00f8": "o", "\u0111": "d", "\u0261": "g",
};

/**
 * The same text with look-alike letters replaced by the Latin letter they imitate, and accents
 * removed ("amazón" -> "amazon"). Returns null when any letter has no look-alike: a real name in
 * Russian, Greek or Chinese is not an imitation, so it is never turned into one.
 */
export function latinLookAlike(text: string): string | null {
  let out = "";
  for (const ch of text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) {
    if (ch.charCodeAt(0) < 0x80) {
      out += ch;
      continue;
    }
    const latin = LOOK_ALIKES[ch];
    if (!latin) return null;
    out += latin;
  }
  return out;
}
