// Signed, stateless tokens. Every token carries a `typ` so one kind can never
// be replayed as another (a login state as an auth code, a refresh token as an
// access token, ...). Nothing is stored server-side.

import { jwtVerify, SignJWT, type JWTPayload } from "npm:jose@5.9.6";
import { PUBLIC_URL, SIGNING_SECRET } from "./config.ts";

export type TokenType = "client" | "login" | "code" | "access" | "refresh";

const key = () => new TextEncoder().encode(SIGNING_SECRET);

export async function sign(
  typ: TokenType,
  claims: Record<string, unknown>,
  ttlSeconds: number | null,
  subject?: string,
): Promise<string> {
  let jwt = new SignJWT({ ...claims, typ })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(PUBLIC_URL)
    .setAudience(PUBLIC_URL)
    .setIssuedAt();
  if (subject) jwt = jwt.setSubject(subject);
  if (ttlSeconds !== null) jwt = jwt.setExpirationTime(Math.floor(Date.now() / 1000) + ttlSeconds);
  return await jwt.sign(key());
}

/** Returns the payload, or null when the token is invalid, expired or of another type. */
export async function verify<T = Record<string, unknown>>(
  typ: TokenType,
  token: string | null | undefined,
): Promise<(JWTPayload & T) | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), {
      issuer: PUBLIC_URL,
      audience: PUBLIC_URL,
      algorithms: ["HS256"],
    });
    return payload.typ === typ ? (payload as JWTPayload & T) : null;
  } catch {
    return null;
  }
}

export async function sha256base64url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
