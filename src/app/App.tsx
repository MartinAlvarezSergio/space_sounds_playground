import { useMemo } from "react";
import { AppletHostAdapter } from "../core/host";
import { SpaceSoundsCanvas } from "../applets/space_sounds/SpaceSoundsCanvas";

export function App(): JSX.Element {
  const host: AppletHostAdapter = useMemo(
    () => ({
      onClose: () => {},
      readReducedMotion: () => window.matchMedia("(prefers-reduced-motion: reduce)").matches
    }),
    []
  );

  return (
    <div className="app-shell">
      <main>
        <section className="modal card">
          <SpaceSoundsCanvas host={host} />
        </section>
      </main>
    </div>
  );
}
