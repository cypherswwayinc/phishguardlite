import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeLink } from "../src/lib/scoring";
import { resolveLink } from "../src/lib/links";

const enc = encodeURIComponent;
const b64url = (s: string) => Buffer.from(s).toString("base64url");
const BAD = "https://docs-review-4471.click/login";

function assertUnwrapped(href: string, expected: string, via = true) {
  const r = resolveLink(href);
  assert.ok(r, href);
  assert.equal(r!.url.toString(), expected, href);
  assert.equal(r!.viaRedirect, via, href);
}

// --- Proofpoint URL Defense ---
test("Proofpoint v1: percent-encoded target", () => {
  assertUnwrapped(`https://urldefense.proofpoint.com/v1/url?u=${enc(BAD)}&k=abc%0A&r=x&m=y&s=z`, BAD);
});
test("Proofpoint v2: '-' stands for '%' and '_' for '/'", () => {
  assertUnwrapped(
    "https://urldefense.proofpoint.com/v2/url?u=https-3A__docs-2Dreview-2D4471.click_login&d=DwMF&c=abc&r=x&m=y&s=z&e=",
    BAD,
  );
});
test("Proofpoint v2: query string and underscores in the original link survive", () => {
  // original: https://example.com/a_b?x=1&y=2   (underscore is sent as -5F, '&' as -26)
  assertUnwrapped(
    "https://urldefense.proofpoint.com/v2/url?u=https-3A__example.com_a-5Fb-3Fx-3D1-26y-3D2&d=Dw&c=abc",
    "https://example.com/a_b?x=1&y=2",
  );
});
test("Proofpoint v3: plain link", () => {
  assertUnwrapped(`https://urldefense.com/v3/__${BAD}__;!!AbC123!xYz$`, BAD);
  assertUnwrapped(`https://urldefense.proofpoint.com/v3/__${BAD}__;!!AbC123!xYz$`, BAD);
});
test("Proofpoint v3: '*' stands for a hidden character, '**X' for a run of them", () => {
  // original ...?q=ü  and  ...?q=üü  (ü is C3 BC; the hidden characters travel as base64url)
  assertUnwrapped(
    `https://urldefense.com/v3/__https://example.com/p?q=*__;${b64url("ü")}!!AbC123!xYz$`,
    "https://example.com/p?q=%C3%BC",
  );
  assertUnwrapped(
    `https://urldefense.com/v3/__https://example.com/p?q=**A__;${b64url("üü")}!!AbC123!xYz$`,
    "https://example.com/p?q=%C3%BC%C3%BC",
  );
});
test("Proofpoint v3: a collapsed 'https:/' is repaired", () => {
  assertUnwrapped(`https://urldefense.com/v3/__https:/example.com/a__;!!AbC123!xYz$`, "https://example.com/a");
});
test("Proofpoint: malformed wrappers are left alone", () => {
  for (const h of [
    "https://urldefense.com/v3/__https://example.com/a",
    "https://urldefense.proofpoint.com/v2/url?d=Dw&c=abc",
    "https://urldefense.proofpoint.com/v2/url?u=https-3A__exa-ZZmple.com&d=Dw",
    "https://urldefense.proofpoint.com/v1/url?u=javascript%3Aalert(1)&k=a",
    "https://urldefense.proofpoint.com/",
  ]) assertUnwrapped(h, new URL(h).toString(), false);
});
test("Proofpoint wrapped inside Safe Links is followed through both", () => {
  const pp = `https://urldefense.com/v3/__${BAD}__;!!AbC123!xYz$`;
  const a = analyzeLink(`https://nam02.safelinks.protection.outlook.com/?url=${enc(pp)}&data=05`);
  assert.equal(a!.host, "docs-review-4471.click");
  assert.equal(a!.label, "Caution");
});

// --- Barracuda ---
test("Barracuda Email Security Gateway link protection", () => {
  assertUnwrapped(`https://linkprotect.cudasvc.com/url?a=${enc(BAD)}&c=E,1,abc123,typo=1`, BAD);
});

// --- Social and search redirects ---
test("Instagram, Messenger and YouTube redirects", () => {
  assertUnwrapped(`https://l.instagram.com/?u=${enc(BAD)}&e=AT0abc`, BAD);
  assertUnwrapped(`https://l.messenger.com/l.php?u=${enc(BAD)}&h=AT0`, BAD);
  assertUnwrapped(`https://lm.facebook.com/l.php?u=${enc(BAD)}&h=AT0`, BAD);
  assertUnwrapped(`https://www.youtube.com/redirect?event=video_description&redir_token=QUFF&q=${enc(BAD)}&v=abc`, BAD);
  assertUnwrapped(`https://m.youtube.com/redirect?q=${enc(BAD)}`, BAD);
});
test("Bing result links: target is base64url after 'a1'", () => {
  assertUnwrapped(`https://www.bing.com/ck/a?!&&p=abc&ptn=3&ver=2&hsh=4&fclid=1&u=a1${b64url(BAD)}&ntb=1`, BAD);
  assertUnwrapped(`https://www.bing.com/ck/a?u=a1${b64url("https://example.com/ü?x=1")}`, "https://example.com/%C3%BC?x=1");
});
test("Bing links without a readable target are left alone", () => {
  for (const h of [
    "https://www.bing.com/ck/a?u=zzz",
    "https://www.bing.com/ck/a?u=a1!!!notbase64",
    `https://www.bing.com/ck/a?u=a1${b64url("javascript:alert(1)")}`,
    "https://www.bing.com/ck/a",
  ]) assertUnwrapped(h, new URL(h).toString(), false);
});

// --- Only the real wrapper pages are unwrapped ---
test("other pages on the same sites are not treated as redirects", () => {
  for (const h of [
    `https://www.youtube.com/watch?v=abc&q=${enc(BAD)}`,
    `https://l.instagram.com/other?u=${enc(BAD)}`,
    `https://www.bing.com/search?q=a&u=a1${b64url(BAD)}`,
    `https://linkprotect.cudasvc.com/other?a=${enc(BAD)}`,
  ]) assertUnwrapped(h, new URL(h).toString(), false);
});
test("a look-alike wrapper host is not unwrapped", () => {
  for (const h of [
    `https://l.instagram.com.evil.net/?u=${enc("https://www.cyphersway.com/")}`,
    `https://urldefense.com.evil.net/v3/__https://www.cyphersway.com/__;!!a!b$`,
    `https://linkprotect.cudasvc.com.evil.net/url?a=${enc("https://www.cyphersway.com/")}`,
    `https://youtube.com.evil.net/redirect?q=${enc("https://www.cyphersway.com/")}`,
  ]) {
    const a = analyzeLink(h);
    assert.equal(a!.viaRedirect, false, h);
    assert.match(a!.host, /evil\.net$/, h);
  }
});

// --- What the user sees: the wrapped link is scored by where it really goes ---
test("a bad link behind a gateway wrapper is flagged", () => {
  const bad = "https://paypal.com.account-verify.net/signin";
  for (const wrapped of [
    `https://urldefense.com/v3/__${bad}__;!!AbC123!xYz$`,
    `https://urldefense.proofpoint.com/v2/url?u=https-3A__paypal.com.account-2Dverify.net_signin&d=Dw`,
    `https://linkprotect.cudasvc.com/url?a=${enc(bad)}&c=E,1,x`,
    `https://l.instagram.com/?u=${enc(bad)}`,
    `https://www.youtube.com/redirect?q=${enc(bad)}`,
    `https://www.bing.com/ck/a?u=a1${b64url(bad)}`,
  ]) {
    const a = analyzeLink(wrapped, "Review document");
    assert.equal(a!.label, "High Risk", wrapped);
    assert.equal(a!.viaRedirect, true, wrapped);
    assert.equal(a!.host, "paypal.com.account-verify.net", wrapped);
  }
});
test("a good link behind a gateway wrapper stays Safe", () => {
  const a = analyzeLink(`https://urldefense.com/v3/__https://www.cyphersway.com/phishguard/__;!!AbC123!xYz$`, "Our site");
  assert.equal(a!.label, "Safe");
  assert.equal(a!.host, "www.cyphersway.com");
});
