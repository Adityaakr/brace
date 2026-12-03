"use client";

import { usePathname } from "next/navigation";

/**
 * Picks the chrome for a route: the landing page gets the marketing header
 * and footer, every product route gets the app bar and section nav. Both are
 * server-rendered slots, so the only client work here is one string compare.
 */
export function Frame({
  marketing,
  app,
  nav,
  footer,
  children,
}: {
  marketing: React.ReactNode;
  app: React.ReactNode;
  nav: React.ReactNode;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  const path = usePathname() ?? "/";
  if (path === "/") {
    return (
      <>
        {marketing}
        <main id="main">{children}</main>
        {footer}
      </>
    );
  }
  return (
    <div className="app-frame">
      {app}
      <div className="app-body">
        {nav}
        <div className="app-main">
          <main id="main">{children}</main>
          {footer}
        </div>
      </div>
    </div>
  );
}
