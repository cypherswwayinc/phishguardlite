import { test } from "node:test";
import assert from "node:assert/strict";
import { domainToASCII, domainToUnicode } from "node:url";
import { latinLookAlike, punycodeDecode, toUnicodeHost } from "../src/lib/idn";

const NAMES = [
  "\u0440\u0430\u0443\u0440\u0430l.com", // Cyrillic look-alike of paypal
  "g\u043e\u043egle.com",
  "яндекс.рф",
  "россия.рф",
  "müller-gmbh.de",
  "bücher.example",
  "例え.jp",
  "ドメイン名例.jp",
  "café-québec.ca",
  "\u03bfffice365.com",
  "παράδειγμα.δοκιμή",
  "mañana.es",
  "a-b.example",
];

test("punycode decoding matches Node's own for real names", () => {
  for (const name of NAMES) {
    const ascii = domainToASCII(name);
    assert.ok(ascii.startsWith("xn--") || ascii.includes(".xn--") || /^[\x00-\x7f]*$/.test(ascii), name);
    assert.equal(toUnicodeHost(ascii), domainToUnicode(ascii), name);
    assert.equal(toUnicodeHost(ascii), name.toLowerCase(), name);
  }
});
test("ordinary names are returned as they are", () => {
  assert.equal(toUnicodeHost("www.example.com"), "www.example.com");
  assert.equal(toUnicodeHost("login.gq"), "login.gq");
});
test("malformed punycode never throws and is left as it is", () => {
  assert.equal(punycodeDecode("!!"), null);
  assert.equal(punycodeDecode("-"), null);
  for (const label of ["!!", "a-", "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", "-", "99999999999999999999999999999"]) {
    assert.doesNotThrow(() => toUnicodeHost(`xn--${label}.com`), label);
    const r = punycodeDecode(label);
    assert.ok(r === null || typeof r === "string", label);
  }
  assert.equal(toUnicodeHost("xn--!!.com"), "xn--!!.com");
});

test("look-alike letters map to the Latin letters they imitate", () => {
  assert.equal(latinLookAlike("\u0440\u0430\u0443\u0440\u0430l.com"), "paypal.com");
  assert.equal(latinLookAlike("g\u043e\u043egle.com"), "google.com");
  assert.equal(latinLookAlike("\u03bfffice365.com"), "office365.com");
  assert.equal(latinLookAlike("amazón.com"), "amazon.com");
  assert.equal(latinLookAlike("plain-ascii.com"), "plain-ascii.com");
});
test("real foreign-language names have no Latin look-alike and are never turned into one", () => {
  for (const name of ["яндекс.рф", "россия.рф", "例え.jp", "ドメイン名例.jp", "παράδειγμα.δοκιμή"]) {
    assert.equal(latinLookAlike(name), null, name);
  }
});
