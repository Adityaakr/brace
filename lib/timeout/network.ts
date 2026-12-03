/**
 * Which cluster the Timeout client targets. The Timeout program id is the
 * same everywhere (`tmoX…`); the venue it trades on differs:
 *
 * - `mainnet` (default) and `fork`: Phoenix Eternal. The fork is a local
 *   solana-test-validator running Phoenix's mainnet binary (`pnpm timeout:fork`).
 * - `devnet`: Phoenix has no devnet, so plays trade on the stub venue
 *   (`programs/stub-venue`), built into the devnet Timeout binary with
 *   `--features stub-venue`.
 *
 * Set `NEXT_PUBLIC_TIMEOUT_NETWORK` (app and scripts) or call
 * `setTimeoutNetwork` (tests).
 */
import type { Address } from "@/lib/types";

export type TimeoutNetworkName = "mainnet" | "fork" | "devnet";

export interface TimeoutNetwork {
  name: TimeoutNetworkName;
  /** Program Timeout CPIs for orders and permissions. */
  venueProgramId: Address;
  /** Phoenix's log authority (any account works on the stub venue). */
  venueLogAuthority: Address;
  /** Explorer cluster query, for links. */
  explorerCluster: string;
}

export const PHOENIX_VENUE = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
export const STUB_VENUE = "StbhWC6a2vfDiTssZE3pnFW8jtcfeL6qWwKKeGSQLV6";
const LOG_AUTHORITY = "GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS";

export const TIMEOUT_NETWORKS: Record<TimeoutNetworkName, TimeoutNetwork> = {
  mainnet: { name: "mainnet", venueProgramId: PHOENIX_VENUE, venueLogAuthority: LOG_AUTHORITY, explorerCluster: "" },
  fork: { name: "fork", venueProgramId: PHOENIX_VENUE, venueLogAuthority: LOG_AUTHORITY, explorerCluster: "?cluster=custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899" },
  devnet: { name: "devnet", venueProgramId: STUB_VENUE, venueLogAuthority: LOG_AUTHORITY, explorerCluster: "?cluster=devnet" },
};

function fromEnv(): TimeoutNetwork {
  // Literal access so Next inlines it into client bundles.
  const name = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_TIMEOUT_NETWORK : undefined;
  return name && name in TIMEOUT_NETWORKS ? TIMEOUT_NETWORKS[name as TimeoutNetworkName] : TIMEOUT_NETWORKS.mainnet;
}

let active: TimeoutNetwork = fromEnv();

export function timeoutNetwork(): TimeoutNetwork {
  return active;
}

export function setTimeoutNetwork(name: TimeoutNetworkName): TimeoutNetwork {
  active = TIMEOUT_NETWORKS[name];
  return active;
}

/** Explorer link for a signature on the active network. */
export function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}${active.explorerCluster}`;
}
