import { NextResponse } from "next/server";
import { resolveEnvProvider } from "@/lib/ai-provider";
import { getStoreBackendName } from "@/lib/server-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const envProvider = resolveEnvProvider();
  return NextResponse.json(
    {
      ok: true,
      status: "healthy",
      mode: envProvider ? "model" : "demo",
      provider: envProvider?.provider ?? "demo",
      storeBackend: getStoreBackendName(),
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
