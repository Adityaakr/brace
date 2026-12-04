import { redirect } from "next/navigation";

/** /trade opens the deepest market. */
export default function TradeIndex() {
  redirect("/trade/SOL");
}
