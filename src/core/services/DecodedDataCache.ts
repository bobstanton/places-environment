import type { EnvironmentCacheEntry } from './EnvironmentHost';

export function withFreshness<T extends { metadata: object }>(data: T, retrievedAt: number, servedStale: boolean): T {
  return { ...data, metadata: { ...data.metadata, retrievedAt, servedStale } };
}

type Stored<Payload> = EnvironmentCacheEntry & { d: Payload };

export function validatedEntry<Payload>(entry: EnvironmentCacheEntry | null, valid: (value: unknown) => value is Payload): Stored<Payload> | null {
  if (!entry || !valid(entry.d)) return null;
  return { ...entry, d: entry.d };
}

export class DecodedDataCache<T extends { metadata: object }, Payload = unknown> {
  private pending = new Map<string, { data: Promise<T>; saved?: Promise<void>; reported?: boolean }>();
  private entries = new Map<string, { t: number; data: T }>();

  constructor(private decode: (data: Payload) => T, private maxEntries = 20) {}

  read(key: string, entry: Stored<Payload>): T {
    const cached = this.entries.get(key);

    if (cached?.t === entry.t) return cached.data;
    const data = this.decode(entry.d);

    this.entries.set(key, { t: entry.t, data });

    if (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;

      if (oldest !== undefined) this.entries.delete(oldest);
    }

    return data;
  }

  async refresh(key: string, stale: Stored<Payload> | null, options: {
    load: () => Promise<T>;
    save?: (data: T) => Promise<void>;
    onStale: (cachedAt: number, error: unknown) => void;
    onJoin?: () => void;
  }): Promise<T> {
    let request = this.pending.get(key);

    if (request) {
      options.onJoin?.();
    } else {
      request = { data: options.load() };
      this.pending.set(key, request);
    }

    try {
      const data = await request.data;

      if (options.save) await (request.saved ??= options.save(data));

      return data;
    } catch (error) {
      if (!stale) throw error;
      if (!request.reported) {
        request.reported = true;
        options.onStale(stale.t, error);
      }

      return withFreshness(this.read(key, stale), stale.t, true);
    } finally {
      if (this.pending.get(key) === request) this.pending.delete(key);
    }
  }
}
