// src/lib/links.ts
// Resolve a link's real destination. Email clients, security gateways and social sites often
// wrap the original URL in a redirect (Google, Microsoft Defender Safe Links, Proofpoint URL
// Defense, Barracuda, LinkedIn, Facebook, Instagram, YouTube, Bing). Scoring the wrapper host
// (e.g. google.com) would always look "safe", so we unwrap it and score where the link goes.

const MAX_UNWRAP_DEPTH = 3;

function paramTarget(u: URL, ...names: string[]): URL | null {
  for (const name of names) {
    const raw = u.searchParams.get(name); // already percent-decoded
    if (!raw) continue;
    try {
      const target = new URL(raw);
      if (target.protocol === "http:" || target.protocol === "https:") return target;
    } catch {
      /* not an absolute URL, ignore */
    }
  }
  return null;
}

/** Value of a query parameter exactly as written (no "+" to space, no percent-decoding). */
function rawParam(u: URL, name: string): string | null {
  const m = new RegExp(`[?&]${name}=([^&#]*)`).exec(u.search);
  return m ? m[1] : null;
}

function httpUrl(raw: string): URL | null {
  try {
    const target = new URL(raw);
    return target.protocol === "http:" || target.protocol === "https:" ? target : null;
  } catch {
    return null;
  }
}

function decodeBase64Url(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function htmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&");
}

// Proofpoint URL Defense (urldefense.proofpoint.com and urldefense.com). Three generations:
//  v1  /v1/url?u=<percent-encoded url>&k=...
//  v2  /v2/url?u=<url with "-" for "%" and "_" for "/">&d=...&c=...
//  v3  /v3/__<url with "*" where special characters were>__;<base64 of those characters>!!<token>$
function proofpointTarget(u: URL): URL | null {
  const version = /^\/(v[123])\//.exec(u.pathname)?.[1];
  try {
    if (version === "v1" || version === "v2") {
      const raw = rawParam(u, "u");
      if (!raw) return null;
      const encoded = version === "v2" ? raw.replace(/-/g, "%").replace(/_/g, "/") : raw;
      return httpUrl(htmlUnescape(decodeURIComponent(encoded)));
    }
    if (version === "v3") {
      const m = /\/v3\/__(.+?)__;(.*?)!/.exec(u.href);
      if (!m) return null;
      let url = m[1];
      const oneSlash = /^([a-z0-9+.-]+:\/)([^/].+)/i.exec(url);
      if (oneSlash) url = `${oneSlash[1]}/${oneSlash[2]}`;
      const hidden = Array.from(decodeBase64Url(m[2]));
      const runLength = (c: string) =>
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".indexOf(c) + 2;
      let at = 0;
      const filled = decodeURIComponent(url).replace(/\*(\*(.))?/g, (_all, run: string | undefined, c: string | undefined) => {
        const n = run ? runLength(c as string) : 1;
        const piece = hidden.slice(at, at + n).join("");
        at += n;
        return piece;
      });
      return httpUrl(filled);
    }
  } catch {
    /* malformed wrapper: leave the link as it is */
  }
  return null;
}

function extractTarget(u: URL): URL | null {
  const host = u.hostname.toLowerCase();
  const path = u.pathname;

  // https://www.google.com/url?q=<target>   (also google.ca, google.co.uk, ...)
  if (/^(www\.)?google\.[a-z.]{2,}$/.test(host) && path === "/url") {
    return paramTarget(u, "q", "url");
  }
  // Microsoft Defender Safe Links: https://nam02.safelinks.protection.outlook.com/?url=<target>
  if (host === "safelinks.protection.outlook.com" || host.endsWith(".safelinks.protection.outlook.com")) {
    return paramTarget(u, "url");
  }
  // LinkedIn external link warning: https://www.linkedin.com/safety/go?url=<target>
  if ((host === "www.linkedin.com" || host === "linkedin.com") && /^\/safety\/go\/?$/.test(path)) {
    return paramTarget(u, "url");
  }
  // Facebook / Messenger link shim: https://l.facebook.com/l.php?u=<target>
  if ((host === "l.facebook.com" || host === "lm.facebook.com" || host === "l.messenger.com") && path === "/l.php") {
    return paramTarget(u, "u");
  }
  // Instagram link shim: https://l.instagram.com/?u=<target>&e=...
  if (host === "l.instagram.com" && path === "/") {
    return paramTarget(u, "u");
  }
  // YouTube redirect: https://www.youtube.com/redirect?event=...&q=<target>
  if (/^((www|m)\.)?youtube\.com$/.test(host) && path === "/redirect") {
    return paramTarget(u, "q");
  }
  // Proofpoint URL Defense (v1, v2, v3)
  if (host === "urldefense.proofpoint.com" || host === "urldefense.com") {
    return proofpointTarget(u);
  }
  // Barracuda Email Security Gateway: https://linkprotect.cudasvc.com/url?a=<target>&c=...
  if (host === "linkprotect.cudasvc.com" && path === "/url") {
    return paramTarget(u, "a");
  }
  // Bing search result link: https://www.bing.com/ck/a?...&u=a1<base64url of the target>
  if (/^(www\.)?bing\.com$/.test(host) && path === "/ck/a") {
    const raw = u.searchParams.get("u");
    if (raw?.startsWith("a1")) {
      try {
        return httpUrl(decodeBase64Url(raw.slice(2)));
      } catch {
        /* not valid base64 */
      }
    }
    return null;
  }
  return null;
}

export type ResolvedLink = {
  /** Where the link actually goes (after unwrapping known redirectors). */
  url: URL;
  /** True if at least one redirect wrapper was removed. */
  viaRedirect: boolean;
};

/**
 * Parse an href (absolute or relative) and unwrap known redirect wrappers.
 * Returns null for anything that is not an http(s) link (mailto:, tel:, javascript:, #anchor...).
 */
export function resolveLink(href: string, base?: string): ResolvedLink | null {
  let url: URL;
  try {
    url = base ? new URL(href, base) : new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  let viaRedirect = false;
  for (let i = 0; i < MAX_UNWRAP_DEPTH; i++) {
    const next = extractTarget(url);
    if (!next) break;
    url = next;
    viaRedirect = true;
  }
  return { url, viaRedirect };
}
