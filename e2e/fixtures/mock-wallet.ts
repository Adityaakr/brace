import { expect, type Locator, type Page } from "@playwright/test";

/**
 * A scripted Solana wallet for Playwright: registers through the Wallet
 * Standard protocol exactly as Phantom and Solflare do, and signs with a real
 * Ed25519 key held in the page (WebCrypto). Brace's connect modal and signer
 * cannot tell it from an extension.
 *
 * Each wallet's behaviour is switchable from the test through
 * `window.__mockWallets.mode[name]`: "approve" (default), "reject" (a 4001
 * decline), "locked", or "hang" (never answers). `calls[name]` counts
 * signature requests; `signed` keeps every signed transaction (base64).
 *
 * `address` makes a wallet claim an address it holds no key for (to act as a
 * fixture's owner): its signatures are then not valid, which is fine where
 * the relay is mocked. `seed` (32 bytes, base64) gives it a real, known key,
 * for devnet runs.
 */
export interface MockWalletSpec {
  name: string;
  address?: string;
  seed?: string;
}

export interface MockWalletControl {
  mode: Record<string, "approve" | "reject" | "locked" | "hang">;
  calls: Record<string, number>;
  signed: string[];
  addresses: Record<string, string>;
}

const ICON =
  "data:image/svg+xml;base64," +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="8" fill="#7c5cff"/></svg>').toString("base64");

export async function installMockWallets(page: Page, wallets: MockWalletSpec[]): Promise<void> {
  await page.addInitScript(
    ({ wallets, icon }) => {
      const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
      const toB58 = (bytes: Uint8Array) => {
        const digits = [0];
        for (const byte of bytes) {
          let carry = byte;
          for (let i = 0; i < digits.length; i++) {
            carry += digits[i] << 8;
            digits[i] = carry % 58;
            carry = (carry / 58) | 0;
          }
          while (carry) {
            digits.push(carry % 58);
            carry = (carry / 58) | 0;
          }
        }
        let out = "";
        for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out += "1";
        for (let i = digits.length - 1; i >= 0; i--) out += B58[digits[i]];
        return out;
      };
      const fromB58 = (s: string) => {
        const bytes = [0];
        for (const c of s) {
          let carry = B58.indexOf(c);
          for (let i = 0; i < bytes.length; i++) {
            carry += bytes[i] * 58;
            bytes[i] = carry & 0xff;
            carry >>= 8;
          }
          while (carry) {
            bytes.push(carry & 0xff);
            carry >>= 8;
          }
        }
        for (let i = 0; i < s.length && s[i] === "1"; i++) bytes.push(0);
        return new Uint8Array(bytes.reverse());
      };
      const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
      const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const b64url = (s: string) => unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));

      const ctl = ((window as unknown as { __mockWallets?: unknown }).__mockWallets ??= { mode: {}, calls: {}, signed: [], addresses: {} }) as {
        mode: Record<string, string>;
        calls: Record<string, number>;
        signed: string[];
        addresses: Record<string, string>;
      };

      async function keyFor(seed?: string): Promise<{ priv: CryptoKey; pub: Uint8Array }> {
        if (seed) {
          const pkcs8 = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...unb64(seed)]);
          const priv = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
          const jwk = await crypto.subtle.exportKey("jwk", priv);
          return { priv, pub: b64url(jwk.x!) };
        }
        const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
        return { priv: pair.privateKey, pub: new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)) };
      }

      // Wire format: compact-u16 signature count, the signatures, then the message.
      function readLen(b: Uint8Array, o: number): [number, number] {
        let len = 0;
        let shift = 0;
        for (;;) {
          const v = b[o++];
          len |= (v & 0x7f) << shift;
          if (!(v & 0x80)) return [len, o];
          shift += 7;
        }
      }

      async function sign(name: string, key: { priv: CryptoKey }, me: Uint8Array, tx: Uint8Array): Promise<Uint8Array> {
        const [nSig, sigStart] = readLen(tx, 0);
        const msgStart = sigStart + 64 * nSig;
        const msg = tx.slice(msgStart);
        let o = msg[0] & 0x80 ? 1 : 0;
        o += 3;
        const [nKeys, keysAt] = readLen(msg, o);
        let index = -1;
        for (let k = 0; k < Math.min(nKeys, nSig); k++) {
          const at = keysAt + 32 * k;
          if (me.every((b, i) => msg[at + i] === b)) index = k;
        }
        if (index < 0) throw new Error(`${name} is not a signer of this transaction.`);
        const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key.priv, msg));
        const out = tx.slice();
        out.set(sig, sigStart + 64 * index);
        ctl.signed.push(b64(out));
        return out;
      }

      async function gate(name: string) {
        ctl.calls[name] = (ctl.calls[name] ?? 0) + 1;
        const mode = ctl.mode[name] ?? "approve";
        if (mode === "reject") throw Object.assign(new Error("User rejected the request."), { code: 4001 });
        if (mode === "locked") throw new Error("Wallet is locked");
        if (mode === "hang") await new Promise(() => undefined);
      }

      for (const spec of wallets) {
        void keyFor(spec.seed).then((key) => {
          const address = spec.address ?? toB58(key.pub);
          const me = spec.address ? fromB58(spec.address) : key.pub;
          ctl.addresses[spec.name] = address;
          const chains = ["solana:mainnet", "solana:devnet", "solana:testnet"] as const;
          const account = { address, publicKey: me, chains, features: ["solana:signTransaction", "solana:signMessage"] as const, label: spec.name };
          const authKey = `mock-wallet:${spec.name}:authorized`;
          let connected = false;
          const listeners = new Set<(p: { accounts: readonly unknown[] }) => void>();
          const emit = () => listeners.forEach((l) => l({ accounts: connected ? [account] : [] }));
          const wallet = {
            version: "1.0.0" as const,
            name: spec.name,
            icon,
            chains,
            get accounts() {
              return connected ? [account] : [];
            },
            features: {
              "standard:connect": {
                version: "1.0.0",
                connect: async (input?: { silent?: boolean }) => {
                  if (input?.silent) {
                    if (localStorage.getItem(authKey) !== "1") return { accounts: [] };
                  } else {
                    await gate(`${spec.name}:connect`);
                  }
                  connected = true;
                  localStorage.setItem(authKey, "1");
                  emit();
                  return { accounts: [account] };
                },
              },
              "standard:disconnect": {
                version: "1.0.0",
                disconnect: async () => {
                  connected = false;
                  localStorage.removeItem(authKey);
                  emit();
                },
              },
              "standard:events": {
                version: "1.0.0",
                on: (_ev: string, cb: (p: { accounts: readonly unknown[] }) => void) => {
                  listeners.add(cb);
                  return () => listeners.delete(cb);
                },
              },
              "solana:signTransaction": {
                version: "1.0.0",
                supportedTransactionVersions: ["legacy", 0],
                signTransaction: async (...inputs: { transaction: Uint8Array; chain?: string }[]) => {
                  await gate(spec.name);
                  return Promise.all(inputs.map(async (i) => ({ signedTransaction: await sign(spec.name, key, me, i.transaction) })));
                },
              },
              "solana:signMessage": {
                version: "1.0.0",
                signMessage: async (...inputs: { message: Uint8Array }[]) => {
                  await gate(spec.name);
                  return Promise.all(inputs.map(async (i) => ({ signedMessage: i.message, signature: new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key.priv, new Uint8Array(i.message))) })));
                },
              },
            },
          };
          // The Wallet Standard registration handshake, both directions.
          const register = ({ register }: { register: (w: unknown) => void }) => register(wallet);
          window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
          window.addEventListener("wallet-standard:app-ready", (e) => register((e as CustomEvent).detail));
        });
      }
    },
    { wallets, icon: ICON },
  );
}

/** Read the mock wallets' control block. */
export function mockWallets(page: Page): Promise<MockWalletControl> {
  return page.evaluate(() => (window as unknown as { __mockWallets: MockWalletControl }).__mockWallets);
}

/** Switch how a mock wallet answers its next requests. Connect prompts are `${name}:connect`. */
export function setMockMode(page: Page, name: string, mode: MockWalletControl["mode"][string]): Promise<void> {
  return page.evaluate(([n, m]) => {
    (window as unknown as { __mockWallets: MockWalletControl }).__mockWallets.mode[n] = m;
  }, [name, mode] as const);
}

/**
 * The open connect modal, on its wallet step. With email sign-in on (a Privy
 * app id in the build) the modal opens on "Log in or sign up" and the wallets
 * are one step in, behind "Continue with Wallet"; keyless (CI), or opened to
 * switch wallets, it opens on the wallets.
 */
export async function walletStep(page: Page): Promise<Locator> {
  const modal = page.getByTestId("connect-modal");
  // An opening modal is on one of the two first steps; wait for it before choosing.
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute("data-step", /^(start|wallets)$/);
  if ((await modal.getAttribute("data-step")) === "start") await modal.getByTestId("connect-wallets").click();
  await expect(modal).toHaveAttribute("data-step", "wallets");
  return modal;
}
