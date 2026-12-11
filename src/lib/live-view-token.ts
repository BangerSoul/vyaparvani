import { createHmac, timingSafeEqual } from "node:crypto";

export const LIVE_VIEW_TTL_SECONDS = 7 * 24 * 60 * 60;

type LiveViewPayload = {
  v: 1;
  shop: string;
  exp: number;
};

export type LiveViewTokenCheck =
  | { valid: true; expiresAt: string }
  | { valid: false; reason: "unconfigured" | "invalid" | "expired" };

function getSigningSecret(): string | null {
  const secret = process.env.LIVE_VIEW_SIGNING_SECRET?.trim();
  return secret && Buffer.byteLength(secret, "utf8") >= 32 ? secret : null;
}

function sign(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret).update(encodedPayload).digest("base64url");
}

export function isLiveViewSigningConfigured(): boolean {
  return getSigningSecret() !== null;
}

export function createLiveViewToken(
  shopId: string,
  ttlSeconds = LIVE_VIEW_TTL_SECONDS,
): { token: string; expiresAt: string } {
  const secret = getSigningSecret();
  if (!secret) throw new Error("LIVE_VIEW_SIGNING_SECRET must contain at least 32 bytes");
  const ttl = Math.max(1, Math.min(LIVE_VIEW_TTL_SECONDS, Math.floor(ttlSeconds)));
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const payload: LiveViewPayload = { v: 1, shop: shopId, exp };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return {
    token: `${encoded}.${sign(encoded, secret)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyLiveViewToken(shopId: string, token: string): LiveViewTokenCheck {
  const secret = getSigningSecret();
  if (!secret) return { valid: false, reason: "unconfigured" };
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra) return { valid: false, reason: "invalid" };

  const expected = Buffer.from(sign(encoded, secret), "base64url");
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return { valid: false, reason: "invalid" };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<LiveViewPayload>;
    if (payload.v !== 1 || payload.shop !== shopId || !Number.isInteger(payload.exp)) {
      return { valid: false, reason: "invalid" };
    }
    if ((payload.exp as number) <= Math.floor(Date.now() / 1000)) {
      return { valid: false, reason: "expired" };
    }
    return { valid: true, expiresAt: new Date((payload.exp as number) * 1000).toISOString() };
  } catch {
    return { valid: false, reason: "invalid" };
  }
}
