/**
 * The Solana cluster Brace's wallets sign for. It follows the app's one
 * public cluster switch, `NEXT_PUBLIC_TIMEOUT_NETWORK` (mainnet by default;
 * `devnet` for the devnet Timeout deployment and wallet tests; `fork` for a
 * local validator), so the header, the wallet's `chain` argument and every
 * explorer link agree with the cluster the server builds transactions on.
 * Pure: safe on the server and in the browser.
 */
import { timeoutNetwork, type TimeoutNetworkName } from "@/lib/timeout/network";

/** Wallet Standard chain ids (solana:localnet is the standard's id for a local validator). */
export type SolanaChainId = "solana:mainnet" | "solana:devnet" | "solana:localnet";

export interface BraceNetwork {
  name: TimeoutNetworkName;
  chain: SolanaChainId;
  /** For the account menu, e.g. "Solana mainnet". */
  label: string;
  /** For the header badge, e.g. "Mainnet". */
  short: string;
  /** True on a cluster where tokens are worthless (devnet, a local fork). */
  test: boolean;
  /** Explorer link for a transaction signature on this cluster. */
  explorerTx(signature: string): string;
  /** Explorer link for an address on this cluster. */
  explorerAddress(address: string): string;
}

const CHAINS: Record<TimeoutNetworkName, SolanaChainId> = { mainnet: "solana:mainnet", devnet: "solana:devnet", fork: "solana:localnet" };
const LABELS: Record<TimeoutNetworkName, [string, string]> = {
  mainnet: ["Solana mainnet", "Mainnet"],
  devnet: ["Solana devnet", "Devnet"],
  fork: ["Local fork", "Fork"],
};

export function networkFor(name: TimeoutNetworkName): BraceNetwork {
  const cluster = name === "mainnet" ? "" : name === "devnet" ? "?cluster=devnet" : "?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899";
  return {
    name,
    chain: CHAINS[name],
    label: LABELS[name][0],
    short: LABELS[name][1],
    test: name !== "mainnet",
    explorerTx: (sig) => (name === "mainnet" ? `https://solscan.io/tx/${sig}` : `https://explorer.solana.com/tx/${sig}${cluster}`),
    explorerAddress: (a) => (name === "mainnet" ? `https://solscan.io/account/${a}` : `https://explorer.solana.com/address/${a}${cluster}`),
  };
}

/** The cluster this deployment signs for. */
export function braceNetwork(): BraceNetwork {
  return networkFor(timeoutNetwork().name);
}

/** Privy's signing hooks accept these chains; a local fork signs as devnet (the bytes are the same). */
export function privyChain(n: BraceNetwork = braceNetwork()): "solana:mainnet" | "solana:devnet" {
  return n.chain === "solana:mainnet" ? "solana:mainnet" : "solana:devnet";
}
