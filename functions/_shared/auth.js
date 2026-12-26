// Shared Edge Auth, CORS, and constant-time comparison helpers for API functions.

export function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function getAllowedOrigin(request, env) {
  const origin = request ? (request.headers.get("Origin") || "") : "";
  const reqOrigin = request
    ? (() => {
        try {
          return new URL(request.url).origin;
        } catch {
          return "";
        }
      })()
    : "";
  const envOrigin = env && env.APP_URL ? String(env.APP_URL).replace(/\/+$/, "") : "";
  const fallback = envOrigin || reqOrigin || "https://the-song-drop.masdood123.workers.dev";
  if (!origin) return fallback;
  if (
    (envOrigin && origin === envOrigin) ||
    (reqOrigin && origin === reqOrigin) ||
    origin === "https://the-song-drop.masdood123.workers.dev" ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    return origin;
  }
  return fallback;
}

export async function verifyInitData(initData, botToken, maxAgeSec = 86400) {
  if (!initData || !botToken) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = (params.get("hash") || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) return null;

    const authDate = Number.parseInt(params.get("auth_date") || "0", 10);
    if (!authDate || Math.abs(Math.floor(Date.now() / 1000) - authDate) > maxAgeSec) {
      return null;
    }

    params.delete("hash");
    const keys = Array.from(params.keys()).sort();
    const dataCheckString = keys.map((k) => `${k}=${params.get(k)}`).join("\n");

    const enc = new TextEncoder();
    const secretKey = await crypto.subtle.importKey(
      "raw",
      enc.encode("WebAppData"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const secretHash = await crypto.subtle.sign("HMAC", secretKey, enc.encode(botToken));

    const dataKey = await crypto.subtle.importKey(
      "raw",
      secretHash,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign("HMAC", dataKey, enc.encode(dataCheckString));

    const computedHex = Array.from(new Uint8Array(signature))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    if (!timingSafeEqualStr(computedHex, hash)) return null;

    const userJson = params.get("user");
    if (!userJson) return null;
    const user = JSON.parse(userJson);
    return user && typeof user.id === "number" ? user : null;
  } catch {
    return null;
  }
}
