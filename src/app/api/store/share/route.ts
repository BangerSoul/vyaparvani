import { NextRequest, NextResponse } from "next/server";
import { loadShopSnapshot, sanitizeShopId } from "@/lib/server-store";
import { createLiveViewToken, isLiveViewSigningConfigured, LIVE_VIEW_TTL_SECONDS } from "@/lib/live-view-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!isLiveViewSigningConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Expiring Live View links need LIVE_VIEW_SIGNING_SECRET (32+ bytes)." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "shopId is required" }, { status: 400 });
  }
  const raw = body as { shopId?: unknown; expiresInSeconds?: unknown };
  if (typeof raw.shopId !== "string" || !raw.shopId.trim()) {
    return NextResponse.json({ ok: false, error: "shopId is required" }, { status: 400 });
  }
  const shopId = sanitizeShopId(typeof raw.shopId === "string" ? raw.shopId : "");
  const expiresInSeconds =
    typeof raw.expiresInSeconds === "number" && Number.isFinite(raw.expiresInSeconds)
      ? Math.max(1, Math.min(LIVE_VIEW_TTL_SECONDS, Math.floor(raw.expiresInSeconds)))
      : LIVE_VIEW_TTL_SECONDS;
  const writeToken = (req.headers.get("x-shop-token") || "").trim();
  if (!writeToken) {
    return NextResponse.json({ ok: false, error: "Shop write authorization is required" }, { status: 401 });
  }

  const { snapshot } = await loadShopSnapshot(shopId, { bypassCache: true });
  if (!snapshot.writeToken || snapshot.writeToken !== writeToken) {
    return NextResponse.json({ ok: false, error: "Invalid shop write authorization" }, { status: 403 });
  }

  const { token, expiresAt } = createLiveViewToken(shopId, expiresInSeconds);
  const url = new URL("/live", req.nextUrl.origin);
  url.searchParams.set("shop", shopId);
  url.searchParams.set("view", token);
  return NextResponse.json(
    { ok: true, url: url.toString(), expiresAt },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
