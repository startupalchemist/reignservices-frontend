import { isIP } from "node:net";

// Require a literal private address or localhost to prevent DNS rebinding.
export function isPrivateInferenceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        url.search || url.hash || !/^\/v1\/?$/.test(url.pathname)) return false;
    if (host === "localhost" || host === "::1") return true;
    if (isIP(host) !== 4) return false;
    const [a,b] = host.split(".").map(Number);
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  } catch { return false; }
}
