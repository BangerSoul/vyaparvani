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
import type { Entry } from "@/lib/store";
import type { StockItem } from "@/lib/inventory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { ok: false, error: "Public Live View access has been disabled." },
    {
      status: 410,
      headers: {
        "Cache-Control": "no-store, max-age=0",
        "CDN-Cache-Control": "no-store",
        "Vercel-CDN-Cache-Control": "no-store",
        Pragma: "no-cache",
      },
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
  // subsequent writes must match it. Public reads are disabled by GET above.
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
    // (CODE-<hash tag>), so a first PUT cannot claim someone else's shop id.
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
