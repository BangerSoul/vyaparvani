export const dynamic = "force-dynamic";

export default function LiveCounterPage() {
  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <section
        role="alert"
        className="rounded-card border border-saffron bg-card p-6 text-center shadow-sm"
      >
        <h1 className="text-xl font-bold text-ink">Live View unavailable</h1>
        <p className="mt-2 text-sm text-inkSoft">
          Public counter sharing has been disabled. Shop data is not available on this page.
        </p>
      </section>
    </main>
  );
}
