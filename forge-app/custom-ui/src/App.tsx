import { useEffect, useState } from "react";
import { bootstrapForgeApp, type BootstrapData } from "./bridge";
import CounterView from "./CounterView";
import IssuePanelView from "./IssuePanelView";

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let active = true;
    bootstrapForgeApp()
      .then((data) => {
        if (active) setBootstrap(data);
      })
      .catch((e) => {
        if (active) setErr(e instanceof Error ? e.message : "Failed to initialize VyaparVani Desk");
      });
    return () => {
      active = false;
    };
  }, []);

  if (err) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface p-6 text-ink">
        <div className="neo-card max-w-md rounded-2xl p-5">
          <h1 className="text-base font-extrabold text-ink">VyaparVani Desk Init Error</h1>
          <p className="mt-1 text-xs text-inkSoft">{err}</p>
        </div>
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface p-6 text-ink">
        <div className="neo-soft rounded-2xl px-5 py-4 text-sm font-bold text-ink">
          Loading VyaparVani Desk…
        </div>
      </div>
    );
  }

  if (bootstrap.moduleKey === "vyaparvani-issue-panel") {
    return (
      <IssuePanelView
        projectKey={bootstrap.projectKey}
        issueKey={bootstrap.issueKey}
        issueContext={bootstrap.issueContext}
        initialPartyHint={bootstrap.partyHint}
        partyIssues={bootstrap.partyIssues}
        initialState={bootstrap.state}
        storageBackend={bootstrap.storageBackend}
      />
    );
  }

  return <CounterView bootstrap={bootstrap} />;
}
