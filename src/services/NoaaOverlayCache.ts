import { isRecord, logger } from 'places-shared/utils';
import type { EnvironmentCacheEntry } from 'places-environment/core';

const STORE = 'responses';

function isEntry(value: unknown): value is EnvironmentCacheEntry & { ordinary?: number } {
  return isRecord(value) && typeof value.t === 'number' && 'd' in value
    && (value.ordinary === undefined || typeof value.ordinary === 'number');
}

export class NoaaOverlayCache {
  private connection?: Promise<IDBDatabase | undefined>;

  constructor(private readonly vault: () => string, private readonly maxEntries: () => number) {}

  private open(): Promise<IDBDatabase | undefined> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(undefined);
    this.connection ??= new Promise<IDBDatabase | undefined>((resolve, reject) => {
      const request = indexedDB.open(`places-noaa-overlays-${this.vault()}`, 1);

      request.onupgradeneeded = () => request.result.createObjectStore(STORE).createIndex('ordinary', 'ordinary');
      request.onerror = () => reject(request.error ?? new Error('NOAA cache unavailable'));
      request.onsuccess = () => {
        const db = request.result;

        db.onversionchange = () => this.close();
        db.onclose = () => { this.connection = undefined; };
        resolve(db);
      };
    }).catch((error: unknown) => {
      logger.scope('Cache').warn('NOAA overlay cache unavailable', error);
      return undefined;
    });

    return this.connection;
  }

  close(): void {
    void this.connection?.then(db => db?.close());
    this.connection = undefined;
  }

  private async transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    const db = await this.open();

    if (!db) return undefined;
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));

      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error('NOAA cache transaction aborted'));
    }).catch((error: unknown) => {
      logger.scope('Cache').warn('NOAA overlay cache request failed', error);
      return undefined;
    });
  }

  async get(key: string, retention?: 'forever'): Promise<EnvironmentCacheEntry | null> {
    const entry = await this.transaction(retention ? 'readwrite' : 'readonly', store => {
      const read: IDBRequest<unknown> = store.get(key);

      if (retention) read.onsuccess = () => {
        const value = read.result;

        if (isEntry(value) && value.ordinary !== undefined) store.put({ t: value.t, d: value.d }, key);
      };
      return read;
    });

    return isEntry(entry) ? entry : null;
  }

  async set(key: string, data: unknown, retention?: 'forever'): Promise<void> {
    const t = Date.now();

    await this.transaction('readwrite', store => {
      const write = store.put({ t, d: data, ordinary: retention ? undefined : t }, key);

      this.evictOldest(store);
      return write;
    });
  }

  async trim(): Promise<void> {
    await this.transaction('readwrite', store => this.evictOldest(store));
  }

  private evictOldest(store: IDBObjectStore): IDBRequest<number> {
    const ordinary = store.index('ordinary');
    const count = ordinary.count();

    count.onsuccess = () => {
      let excess = count.result - this.maxEntries();

      if (excess <= 0) return;
      const oldest = ordinary.openKeyCursor();

      oldest.onsuccess = () => {
        const cursor = oldest.result;

        if (!cursor) return;
        store.delete(cursor.primaryKey);
        if (--excess > 0) cursor.continue();
      };
    };
    return count;
  }

  async clear(): Promise<void> {
    await this.transaction('readwrite', store => store.clear());
  }

  count(): Promise<number | undefined> {
    return this.transaction('readonly', store => store.count());
  }
}
