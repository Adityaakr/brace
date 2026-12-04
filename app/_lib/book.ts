import { cookies } from "next/headers";
import { isAddress } from "@/lib/phoenix";
import { BOOK_COOKIE } from "../_components/shell/nav";
import { getWalletView, type Result, type WalletView } from "./data";

/**
 * The signed-in trader's book: the wallet address in the `brace_book`
 * cookie, set by sign-in (Privy) or a connected wallet and cleared on sign
 * out. Only a valid Solana address is accepted, so the cookie can never steer
 * a fetch anywhere else. Null when signed out: pages then show live public
 * data and a sign-in call to action.
 */
export async function savedBookAddress(): Promise<string | null> {
  const jar = await cookies();
  const raw = jar.get(BOOK_COOKIE)?.value;
  if (!raw) return null;
  const a = decodeURIComponent(raw).trim();
  return isAddress(a) ? a : null;
}

export interface SavedBook {
  address: string;
  res: Result<WalletView>;
}

/** The saved book's live view (per-wallet cache in lib/phoenix keeps this to one read per 15 s). */
export async function getSavedBook(now: number): Promise<SavedBook | null> {
  const address = await savedBookAddress();
  if (!address) return null;
  return { address, res: await getWalletView(address, now) };
}
