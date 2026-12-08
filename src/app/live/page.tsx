import LiveCounterClient from "@/components/LiveCounterClient";
import { loadShopSnapshot, sanitizeShopId, toPublicSnapshot } from "@/lib/server-store";

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ shop?: string }>;
};

export default async function LiveCounterPage({ searchParams }: Props) {
  const params = await searchParams;
  const shopId = sanitizeShopId(params?.shop);
  const { backend, snapshot } = await loadShopSnapshot(shopId);

  return (
    <LiveCounterClient
      initialShopId={shopId}
      initialSnapshot={toPublicSnapshot(snapshot)}
      initialBackend={backend}
    />
  );
}
