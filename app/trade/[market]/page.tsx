import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { savedBookAddress } from "../../_lib/book";
import { requestNow } from "../../_lib/time";
import { getTerminalData } from "../_lib/data";
import { Terminal } from "../_components/Terminal";
import { TerminalSkeleton } from "../_components/TerminalSkeleton";

export async function generateMetadata({ params }: PageProps<"/trade/[market]">): Promise<Metadata> {
  const { market } = await params;
  const sym = decodeURIComponent(market).toUpperCase();
  return {
    title: `Trade ${sym} perp`,
    description: `Trade ${sym} on Phoenix with every scheduled release on the chart and the liquidation odds of your order through the next one.`,
  };
}

export default function TradePage({ params }: PageProps<"/trade/[market]">) {
  return (
    <div data-terminal="">
      <Suspense fallback={<TerminalSkeleton />}>
        <Body params={params} />
      </Suspense>
    </div>
  );
}

async function Body({ params }: Pick<PageProps<"/trade/[market]">, "params">) {
  const [{ market }, now, book] = await Promise.all([params, requestNow(), savedBookAddress()]);
  const sym = decodeURIComponent(market).toUpperCase();
  if (!/^[A-Z0-9]{1,16}$/.test(sym)) notFound();
  const data = await getTerminalData(sym, now);
  if (!data) notFound();
  return <Terminal data={data} book={book} />;
}
