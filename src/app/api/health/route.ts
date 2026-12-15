import { NextResponse } from "next/server";
import {
  resolveEnvProvider,
  resolveLocalLlmProvider,
  resolveLocalWhisperConfig,
} from "@/lib/ai-provider";
import { getStoreBackendName } from "@/lib/server-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const envProvider = resolveEnvProvider();
  const localLlm = resolveLocalLlmProvider();
  const localWhisper = resolveLocalWhisperConfig();
  return NextResponse.json(
    {
      ok: true,
      status: "healthy",
      mode: envProvider ? "model" : "local",
      provider: envProvider?.provider ?? (localLlm ? "ollama" : "local-nlu"),
      localLlmEnabled: Boolean(localLlm),
      whisperFallbackEnabled: Boolean(envProvider || localWhisper),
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
