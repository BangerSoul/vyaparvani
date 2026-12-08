import { NextRequest, NextResponse } from "next/server";
import { loadShopSnapshot, saveShopSnapshot, sanitizeShopId } from "@/lib/server-store";
import type { Entry } from "@/lib/store";
import type { StockItem } from "@/lib/inventory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const shopId = sanitizeShopId(req.nextUrl.searchParams.get("shop"));
  const { backend, snapshot } = await loadShopSnapshot(shopId);
  return NextResponse.json(
    {
      ok: true,
      backend,
      snapshot,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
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
    entries?: Entry[];
    stock?: StockItem[];
  };

  if (body.entries !== undefined && !Array.isArray(body.entries)) {
    return NextResponse.json({ error: "entries must be an array" }, { status: 400 });
  }
  if (body.stock !== undefined && !Array.isArray(body.stock)) {
    return NextResponse.json({ error: "stock must be an array" }, { status: 400 });
  }

  const result = await saveShopSnapshot({
    shopId: body.shopId,
    shopName: body.shopName,
    language: body.language,
    entries: body.entries?.slice(0, 500),
    stock: body.stock?.slice(0, 200),
  });

  return NextResponse.json(
    {
      ok: true,
      backend: result.backend,
      snapshot: result.snapshot,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
