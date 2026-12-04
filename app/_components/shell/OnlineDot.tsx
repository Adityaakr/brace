"use client";

import { useSyncExternalStore } from "react";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** The status bar's connection light: the browser's own online state, no polling. */
export function OnlineDot() {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  return (
    <span className="online" data-online={online ? "1" : "0"} role="status">
      <span className="online-dot" aria-hidden="true" />
      {online ? "Online" : "Offline"}
    </span>
  );
}
