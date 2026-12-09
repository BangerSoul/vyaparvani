// Node mirror of src/lib/shop-identity.ts (same alphabet, prefix and tag length)
// so the HTTP test scripts can build a valid token-bound shop id without a TS
// toolchain. Tag values are cross-checked against the app in scripts/preflight.
import { createHash } from "node:crypto";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const TAG_PREFIX = "vyaparvani:shop-tag:";
export const SHOP_TAG_LENGTH = 10;

export function shopTagForToken(token) {
  const digest = createHash("sha256").update(`${TAG_PREFIX}${String(token).trim()}`).digest();
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of digest) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += CROCKFORD[(value << (5 - bits)) & 31];
  return out.slice(0, SHOP_TAG_LENGTH);
}

export function sanitizeShopCode(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 16);
  return cleaned || "VV";
}

export function deriveShopId(code, token) {
  return `${sanitizeShopCode(code)}-${shopTagForToken(token)}`;
}
