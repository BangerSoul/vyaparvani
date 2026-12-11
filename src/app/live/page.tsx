import LiveCounterClient from "@/components/LiveCounterClient";
import { loadShopSnapshot, sanitizeShopId, toPublicSnapshot } from "@/lib/server-store";
import { verifyLiveViewToken } from "@/lib/live-view-token";

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ shop?: string; view?: string }>;
};

export default async function LiveCounterPage({ searchParams }: Props) {
  const params = await searchParams;
  const shopId = sanitizeShopId(params?.shop);
  const viewToken = params?.view;
  const access = viewToken ? verifyLiveViewToken(shopId, viewToken) : null;
  if (access && !access.valid) {
    return (
      <main className="mx-auto max-w-xl px-4 py-12">
        <section role="alert" className="rounded-card border border-saffron bg-card p-6 text-center shadow-sm">
          <h1 className="text-xl font-bold text-ink">
            {access.reason === "expired" ? "Live View link expired" : "Live View link unavailable"}
          </h1>
          <p className="mt-2 text-sm text-inkSoft">Ask the shopkeeper to generate a new read-only link.</p>
        </section>
      </main>
    );
  }
  const { backend, snapshot, source, cloudReadFailed } = await loadShopSnapshot(shopId);

  return (
    <LiveCounterClient
      initialShopId={shopId}
      initialSnapshot={toPublicSnapshot(snapshot)}
      initialBackend={backend}
      initialSource={source}
      initialCloudReadFailed={cloudReadFailed}
      viewToken={viewToken ?? ""}
      viewExpiresAt={access?.valid ? access.expiresAt : ""}
    />
  );
}
