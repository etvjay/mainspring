/**
 * The writer's funding state, as `/health` reports it.
 *
 * The Sui faucet's programmatic path is gone (`requestSuiFromFaucetV3` answers "CI compatibility is
 * disabled"), so topping the writer up is a human with a captcha. That makes a dry wallet a silent
 * failure until the next draft or evidence upload 500s. This reads SUI and WAL for the writer, caches
 * the answer briefly so `/health` stays cheap, and turns a thin balance into a warning an operator can
 * see. It never throws: a Sui RPC outage is reported as an unknown funding state, not as a dead API.
 */
import { type BalanceWarning, SUI_COIN_TYPE, WAL_COIN_TYPE, balanceWarnings, formatSui, formatWal } from "./gas.ts";

export interface WalletSnapshot {
  address: string;
  checkedAt: string;
  sui: { mist: string; sui: string } | null;
  wal: { units: string; wal: string } | null;
  draftGasBudgetMist: string;
  warnings: BalanceWarning[];
  /** Present when the balances could not be read; the warnings then say the state is unknown. */
  error?: string;
  /** True when served from the cache rather than read just now. */
  cached: boolean;
}

export interface WalletReader {
  address: string;
  draftGasBudget(): bigint;
  balance(coinType: string): Promise<bigint>;
}

export class WalletStatus {
  private readonly reader: WalletReader;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private snapshot: { at: number; value: Omit<WalletSnapshot, "cached"> } | null = null;
  private inflight: Promise<Omit<WalletSnapshot, "cached">> | null = null;
  private readonly warned = new Map<BalanceWarning["code"], number>();

  /** What this wallet pays for, so a low-balance warning names the work it would block. */
  private readonly suiPurpose: string | undefined;

  constructor(reader: WalletReader, options: { ttlMs?: number; now?: () => number; suiPurpose?: string } = {}) {
    this.reader = reader;
    this.ttlMs = options.ttlMs ?? 30_000;
    this.now = options.now ?? Date.now;
    this.suiPurpose = options.suiPurpose;
  }

  async get(): Promise<WalletSnapshot> {
    if (this.snapshot && this.now() - this.snapshot.at < this.ttlMs) {
      return { ...this.snapshot.value, cached: true };
    }
    return { ...(await this.refresh()), cached: false };
  }

  async refresh(): Promise<Omit<WalletSnapshot, "cached">> {
    if (this.inflight) return this.inflight;
    this.inflight = this.read();
    try {
      const value = await this.inflight;
      this.snapshot = { at: this.now(), value };
      this.announce(value);
      return value;
    } finally {
      this.inflight = null;
    }
  }

  private async read(): Promise<Omit<WalletSnapshot, "cached">> {
    const address = this.reader.address;
    const budgetMist = this.reader.draftGasBudget();
    const checkedAt = new Date(this.now()).toISOString();
    try {
      const [sui, wal] = await Promise.all([this.reader.balance(SUI_COIN_TYPE), this.reader.balance(WAL_COIN_TYPE)]);
      return {
        address,
        checkedAt,
        sui: { mist: sui.toString(), sui: formatSui(sui) },
        wal: { units: wal.toString(), wal: formatWal(wal) },
        draftGasBudgetMist: budgetMist.toString(),
        warnings: balanceWarnings({ address, sui, wal, suiPurpose: this.suiPurpose }),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        address,
        checkedAt,
        sui: null,
        wal: null,
        draftGasBudgetMist: budgetMist.toString(),
        warnings: balanceWarnings({ address, error: message.split("\n")[0] ?? message }),
        error: message.split("\n")[0] ?? message,
      };
    }
  }

  /** One log line per warning code per 10 minutes: visible in `docker logs`, not a flood. */
  private announce(snapshot: Omit<WalletSnapshot, "cached">): void {
    const now = this.now();
    const active = new Set(snapshot.warnings.map((warning) => warning.code));
    // A warning that has cleared must be forgotten, or a wallet that runs dry twice stays quiet the second time.
    for (const code of this.warned.keys()) if (!active.has(code)) this.warned.delete(code);
    for (const warning of snapshot.warnings) {
      const last = this.warned.get(warning.code);
      if (last !== undefined && now - last < 10 * 60_000) continue;
      this.warned.set(warning.code, now);
      console.warn(JSON.stringify({ at: snapshot.checkedAt, walletWarning: warning.code, message: warning.message }));
    }
  }
}
