"use client";

import { useSyncExternalStore } from "react";
import { Icon } from "../Icon";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** The status bar's connection state: the browser's own online state, no polling. A signal icon, struck through when offline. */
export function OnlineDot() {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  return (
    <span className="online" data-online={online ? "1" : "0"} role="status">
      <Icon name={online ? "signal" : "offline"} size={14} />
      {online ? "Online" : "Offline"}
    </span>
  );
}
