import { cachePolicyRetention, isCacheEntryStale, type CachePolicy } from 'places-shared/settings';
import { createRequestUrlFetch, trackApiUsage, runWithServerPolicy, pauseServerRequests, formatProviderApiError } from 'places-shared/services';
import { hostTimers, isRecord, logger } from 'places-shared/utils';
import { NOAA_MAP_SERVICE_POLICY, isNoaaMapService } from './NoaaOverlayShared';
import type { EnvironmentCacheEntry, EnvironmentHost } from '../services/EnvironmentHost';

export interface NoaaOverlayHost extends Pick<EnvironmentHost, 'set' | 'apiUsage'> {
  get(key: string, retention?: 'forever'): Promise<EnvironmentCacheEntry | null>;
}

function isCachedResponse(value: unknown): value is CachedResponse {
  return isRecord(value) && (typeof value.data === 'string' || value.data instanceof ArrayBuffer)
    && (value.etag === undefined || typeof value.etag === 'string')
    && (value.modified === undefined || typeof value.modified === 'string');
}

interface CachedResponse { data: string | ArrayBuffer; etag?: string; modified?: string; }
interface SharedRequest { promise: Promise<unknown>; state: { users: number; abort: AbortController }; }

export class NoaaOverlayClient {
  private readonly pending = new Map<string, SharedRequest>();
  private readonly generations = new Map<string, { t: number; token: string }>();
  private readonly waiting: Array<() => void> = [];
  private active = 0;
  private sequence = 0;
  constructor(private readonly host: NoaaOverlayHost, private readonly enabled: () => boolean = () => true, private readonly fetcher: typeof globalThis.fetch = createRequestUrlFetch()) {}

  caching(policy: CachePolicy): boolean { return policy.enabled && this.enabled(); }

  loadCachedJson(url: string, apply: (data: unknown) => void): void {
    if (!this.enabled()) return;
    void this.host.get(url).then(entry => {
      const record = entry?.d;

      if (isCachedResponse(record) && typeof record.data === 'string') apply(JSON.parse(record.data));
    }).catch((error: unknown) => logger.scope('Cache').warn('Could not read NOAA overlay choices', error));
  }

  generation(key: string, policy: CachePolicy, force = false): string {
    key = `${this.caching(policy) ? 'cached' : 'bypass'}:${key}`;
    const previous = this.generations.get(key);

    if (!force && this.caching(policy) && previous && !isCacheEntryStale(policy, previous.t, 30 * 60_000)) return previous.token;
    const next = { t: Date.now(), token: `${Date.now().toString(36)}-${(++this.sequence).toString(36)}` };

    this.generations.set(key, next);

    return next.token;
  }

  private acquire(signal: AbortSignal): Promise<void> {
    if (this.active < 4) {
      this.active++;

      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const start = () => { signal.removeEventListener('abort', cancel); resolve(); };
      const cancel = () => {
        const index = this.waiting.indexOf(start);

        if (index >= 0) this.waiting.splice(index, 1);
        signal.removeEventListener('abort', cancel);
        reject(new DOMException('Overlay request canceled', 'AbortError'));
      };

      this.waiting.push(start);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
    });
  }

  private async fetchWithDeadline(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    await this.acquire(signal);
    let timeout: ReturnType<typeof hostTimers.setTimeout> | undefined;
    const abort = new AbortController();
    let cancel = () => {};

    try {
      signal.throwIfAborted();

      const canceled = new Promise<never>((_resolve, reject) => {
          cancel = () => { abort.abort(); reject(new DOMException('Overlay request canceled', 'AbortError')); };
          signal.addEventListener('abort', cancel, { once: true });
        });
      let timedOut!: (error: Error) => void;
      const deadline = new Promise<never>((_resolve, reject) => { timedOut = reject; });
      const send = () => {
        signal.throwIfAborted();
        timeout = hostTimers.setTimeout(() => { if (isNoaaMapService(url)) pauseServerRequests(NOAA_MAP_SERVICE_POLICY); abort.abort(); timedOut(new Error('The NOAA request timed out.')); }, 15_000);

        return trackApiUsage(this.host.apiUsage, { provider: 'environment', service: 'overlays' }, () => this.fetcher(url, { ...init, signal: abort.signal }));
      };
      const work = isNoaaMapService(url) ? runWithServerPolicy(NOAA_MAP_SERVICE_POLICY, send, signal) : send();

      return await Promise.race([work, canceled, deadline]);
    } finally {
      if (timeout !== undefined) hostTimers.clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      const next = this.waiting.shift();

      if (next) next();
      else this.active--;
    }
  }

  async json(url: string, policy: CachePolicy, signal: AbortSignal, force = false): Promise<Record<string, unknown>> {
    const data = await this.readResponse(url, policy, signal, force, 'json');

    if (!isRecord(data)) throw new Error('Invalid NOAA response.');
    return data;
  }

  async text(url: string, policy: CachePolicy, signal: AbortSignal, force = false): Promise<string> {
    return String(await this.readResponse(url, policy, signal, force, 'text'));
  }

  async grid(url: string, policy: CachePolicy, signal: AbortSignal, force: boolean): Promise<ArrayBuffer> {
    const data = await this.readResponse(url, policy, signal, force, 'grid');

    if (!(data instanceof ArrayBuffer)) throw new Error('Invalid NOAA grid.');
    return data;
  }

  private async readResponse(url: string, policy: CachePolicy, signal: AbortSignal, force: boolean, format: 'json' | 'text' | 'grid'): Promise<unknown> {
    signal.throwIfAborted();
    const caching = this.caching(policy);
    const cached = caching ? await this.host.get(url, cachePolicyRetention(policy)) : null;

    signal.throwIfAborted();
    const record = isCachedResponse(cached?.d) ? cached.d : undefined;
    const decode = (data: string | ArrayBuffer): unknown => format === 'json' && typeof data === 'string' ? JSON.parse(data) : data;

    if (!force && cached && record && !isCacheEntryStale(policy, cached.t, 30 * 60_000)) return decode(record.data);
    const pendingKey = `${format}:${caching ? 'cached' : 'bypass'}:${force ? 'refresh' : 'normal'}:${url}`;
    let work = this.pending.get(pendingKey);

    if (work?.state.abort.signal.aborted) { this.pending.delete(pendingKey); work = undefined; }

    if (!work) {
      const state = { users: 0, abort: new AbortController() };
      const promise = (async () => {
        const response = await this.fetchWithDeadline(url, { cache: caching ? 'no-cache' : 'no-store', headers: {
          'Cache-Control': caching ? 'no-cache' : 'no-cache, no-store',
          ...(record?.etag ? { 'If-None-Match': record.etag } : {}),
          ...(!record?.etag && record?.modified ? { 'If-Modified-Since': record.modified } : {}),
        } }, state.abort.signal);

        state.abort.signal.throwIfAborted();
        let next: CachedResponse;
        let data: unknown;

        if (response.status === 304 && record) {
          next = record;
          data = decode(record.data);
        } else {
          if (!response.ok) throw new Error(formatProviderApiError({ provider: 'NOAA', operation: 'overlay', status: response.status, text: await response.text() }));
          const body = format === 'grid' ? await response.arrayBuffer() : await response.text();

          state.abort.signal.throwIfAborted();
          data = decode(body);

          if (isRecord(data) && 'error' in data) {
            const error = isRecord(data.error) ? data.error : {};
            const code = typeof error.code === 'number' ? error.code : 0;

            if ((code === 429 || code >= 500) && isNoaaMapService(url)) pauseServerRequests(NOAA_MAP_SERVICE_POLICY, Object.fromEntries(response.headers.entries()));

            throw new Error(typeof error.message === 'string' ? error.message : 'NOAA could not process this request.');
          }

          next = { data: body, etag: response.headers.get('etag') ?? undefined, modified: response.headers.get('last-modified') ?? undefined };
        }

        if (caching && !state.abort.signal.aborted) await this.host.set(url, next, cachePolicyRetention(policy));

        return data;
      })();

      work = { promise, state };
      this.pending.set(pendingKey, work);
      void promise.finally(() => { if (this.pending.get(pendingKey)?.promise === promise) this.pending.delete(pendingKey); }).catch(() => undefined);
    }

    const shared = work;

    shared.state.users++;

    return new Promise((resolve, reject) => {
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        shared.state.users--;
        if (!shared.state.users) shared.state.abort.abort();
      };
      const abort = () => {
        signal.removeEventListener('abort', abort);
        release();
        reject(signal.reason instanceof Error ? signal.reason : new DOMException('Overlay request canceled', 'AbortError'));
      };

      signal.addEventListener('abort', abort, { once: true });
      shared.promise.then(value => {
        signal.removeEventListener('abort', abort);

        if (!signal.aborted) resolve(value);

        release();
      }, (error: unknown) => {
        signal.removeEventListener('abort', abort);
        if (!signal.aborted) reject(error instanceof Error ? error : new Error(String(error)));
        release();
      });
      if (signal.aborted) abort();
    });
  }
}
