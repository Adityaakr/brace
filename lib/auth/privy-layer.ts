/**
 * Privy draws its signing confirmation with Headless UI, in a portal root
 * (`#headlessui-portal-root`) appended to <body>. A Brace <dialog> opened with
 * showModal() (the transaction sheet, the funds dialog, the Neutralize drawer)
 * makes everything outside it inert, so the confirmation would show but not
 * take a click. While an email account's signature is pending, the portal
 * root sits inside the topmost modal dialog; afterwards it goes back to <body>.
 */
export const PRIVY_PORTAL_ID = "headlessui-portal-root";

function topModalDialog(): HTMLDialogElement | null {
  const open = [...document.querySelectorAll("dialog")].filter((d) => d.matches(":modal"));
  return open.at(-1) ?? null;
}

export async function withPrivyAbove<T>(run: () => Promise<T>): Promise<T> {
  if (typeof document === "undefined") return run();
  const host = topModalDialog();
  if (!host) return run();
  const place = () => {
    const root = document.getElementById(PRIVY_PORTAL_ID);
    if (root && root.parentElement !== host && host.isConnected && host.open) host.appendChild(root);
  };
  place();
  // Headless UI creates the root when the confirmation opens.
  const watch = new MutationObserver(place);
  watch.observe(document.body, { childList: true });
  try {
    return await run();
  } finally {
    watch.disconnect();
    const root = document.getElementById(PRIVY_PORTAL_ID);
    if (root && root.parentElement !== document.body) document.body.appendChild(root);
  }
}

/** True when `target` is inside Privy's own dialogs (a click there is not "outside" a Brace menu). */
export function inPrivyUi(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(`#${PRIVY_PORTAL_ID}, #privy-dialog`));
}
