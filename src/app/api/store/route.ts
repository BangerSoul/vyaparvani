import { NextRequest, NextResponse } from "next/server";
import {
  loadShopSnapshot,
  saveShopSnapshot,
  sanitizeShopId,
  StoreBackendWriteError,
  StaleSnapshotWriteError,
  toPublicSnapshot,
} from "@/lib/server-store";
import { verifyShopClaim } from "@/lib/shop-identity";
import { verifyLiveViewToken } from "@/lib/live-view-token";
import type { Entry } from "@/lib/store";
import type { StockItem } from "@/lib/inventory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const shopId = sanitizeShopId(req.nextUrl.searchParams.get("shop"));
  const viewToken = req.nextUrl.searchParams.get("view");
  let remainingTtlSeconds = Number.POSITIVE_INFINITY;
  if (viewToken) {
    const check = verifyLiveViewToken(shopId, viewToken);
    if (!check.valid) {
      const status = check.reason === "expired" ? 410 : check.reason === "unconfigured" ? 503 : 401;
      return NextResponse.json(
        { ok: false, error: check.reason === "expired" ? "Live View link expired" : "Invalid Live View link" },
        { status, headers: { "Cache-Control": "no-store" } },
      );
    }
    remainingTtlSeconds = Math.floor((Date.parse(check.expiresAt) - Date.now()) / 1000);
  }
  const forceFresh = req.nextUrl.searchParams.get("fresh") === "1";
  const { backend, snapshot, source, cloudReadFailed } = await loadShopSnapshot(shopId, {
    bypassCache: forceFresh,
  });
  const etag = `W/"${shopId}-${snapshot.revision}-${cloudReadFailed ? 1 : 0}"`;
  // Coalesce audience polling at the Vercel Edge CDN (3s TTL + 5s SWR) so thousands
  // of /live viewers share one free-tier Upstash read; short-TTL & explicit ?fresh=1 bypass.
  const cacheControl =
    forceFresh || cloudReadFailed || remainingTtlSeconds <= 30
      ? "private, no-cache"
      : "public, max-age=0, s-maxage=3, stale-while-revalidate=5";
  const headers = {
    "Cache-Control": cacheControl,
    ETag: etag,
  };
  if (req.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers });
  }
  return NextResponse.json(
    {
      ok: true,
      backend,
      source,
      cloudReadFailed,
      durableSync: source === backend && backend !== "local-json",
      legacyPublicRead: !viewToken,
      snapshot: toPublicSnapshot(snapshot),
    },
    {
      status: 200,
      headers,
    },
  );
}

export async function PUT(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!raw || typeof raw !== "object") {
    return NextResponse.json({ error: "Invalid snapshot payload" }, { status: 400 });
  }

  const body = raw as {
    shopId?: string;
    shopName?: string;
    language?: string;
    writeToken?: string;
    revision?: number;
    entries?: Entry[];
    stock?: StockItem[];
  };

  if (body.entries !== undefined && !Array.isArray(body.entries)) {
    return NextResponse.json({ error: "entries must be an array" }, { status: 400 });
  }
  if (body.stock !== undefined && !Array.isArray(body.stock)) {
    return NextResponse.json({ error: "stock must be an array" }, { status: 400 });
  }

  const shopId = sanitizeShopId(body.shopId);
  const incomingToken = (
    req.headers.get("x-shop-token") ||
    body.writeToken ||
    ""
  ).trim();

  // Check per-shop write token on PUT only: once a shop initializes with a writeToken,
  // subsequent PUTs must match that token (GET remains public for /live watchers).
  const { backend, snapshot: existing } = await loadShopSnapshot(shopId, { bypassCache: true });
  if (existing.writeToken) {
    if (incomingToken !== existing.writeToken) {
      return NextResponse.json(
        { error: "Invalid or missing shop write token" },
        { status: 403 },
      );
    }
  } else if (!verifyShopClaim(shopId, incomingToken)) {
    // Creating a shop requires the id to be derived from the caller's own token
    // (CODE-<hash tag>). A first PUT can therefore never install its token on a
    // shop id somebody else picked, guessed or published in a /live link.
    return NextResponse.json(
      { error: "New shop ids must be derived from your own write token" },
      { status: 403 },
    );
  }

  let result;
  try {
    result = await saveShopSnapshot({
      shopId,
      shopName: body.shopName,
      language: body.language,
      writeToken: existing.writeToken || incomingToken || undefined,
      revision: body.revision,
      entries: body.entries?.slice(0, 500),
      stock: body.stock?.slice(0, 200),
    });
  } catch (error) {
    if (error instanceof StaleSnapshotWriteError) {
      return NextResponse.json(
        {
          ok: false,
          stale: true,
          backend,
          currentRevision: error.currentRevision,
          error: "A newer snapshot already reached the cloud. Retry to sync this local version.",
        },
        { status: 409, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (!(error instanceof StoreBackendWriteError)) throw error;
    return NextResponse.json(
      {
        ok: false,
        backend: error.backend,
        durableSync: false,
        localBackup: error.localBackup,
        error: "Cloud store write failed; a local backup was kept where available.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      backend: result.backend,
      durableSync: result.durableSync,
      localBackup: result.localBackup,
      snapshot: toPublicSnapshot(result.snapshot),
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
