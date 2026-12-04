"use client";

import { useRouter } from "next/navigation";
import { forgetBook } from "../shell/SideNav";

/** Clears the book saved on this device and re-renders the page without it. */
export function ForgetBook({ label = "Switch wallet" }: { label?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost"
      onClick={() => {
        forgetBook();
        router.refresh();
      }}
    >
      {label}
    </button>
  );
}
