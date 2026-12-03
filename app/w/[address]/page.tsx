import { notFound } from "next/navigation";
import { Suspense } from "react";
import { parseAddress, shortAddress } from "@/lib/phoenix/address";

export default function WalletPage({ params }: PageProps<"/w/[address]">) {
  return (
    <main className="mx-auto w-full max-w-5xl px-5 py-8">
      <Suspense fallback={<p className="text-muted">Loading wallet…</p>}>
        <Wallet params={params} />
      </Suspense>
    </main>
  );
}

async function Wallet({ params }: { params: PageProps<"/w/[address]">["params"] }) {
  const { address: raw } = await params;
  const address = parseAddress(decodeURIComponent(raw));
  if (!address) notFound();
  return (
    <h1 className="font-mono text-xl">
      {shortAddress(address)} <span className="text-muted">— positions loading soon</span>
    </h1>
  );
}
