import type {
  ChannelDetail,
  ChannelItem,
  EpgEntry,
  EpgTodayEntry,
  HistoryIndex,
  HistoryMonthDoc,
  IntelDoc,
  MetaDoc,
  NoticeItem,
  RegionBundleDoc,
  RegionsDoc,
  VodItem,
  VodMetaDoc,
  VodSearchEntry,
  WeatherItem,
} from './types';

const cache = new Map<string, Promise<unknown>>();

async function fetchJson<T>(url: string, noCache = false): Promise<T> {
  const res = await fetch(url, noCache ? { cache: 'no-cache' } : undefined);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

function cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) {
    const p = loader().catch((err) => {
      cache.delete(key);
      throw err;
    });
    cache.set(key, p);
  }
  return cache.get(key) as Promise<T>;
}

export function loadMeta(): Promise<MetaDoc> {
  return fetchJson<MetaDoc>('./data/meta.json', true);
}

export function loadChannels(rev: string): Promise<ChannelItem[]> {
  return cached(`channels:${rev}`, () =>
    fetchJson<ChannelItem[]>(`./data/channels.json?v=${encodeURIComponent(rev)}`)
  );
}

export function loadRegions(rev: string): Promise<RegionsDoc> {
  return cached(`regions:${rev}`, () =>
    fetchJson<RegionsDoc>(`./data/regions.json?v=${encodeURIComponent(rev)}`)
  );
}

export function loadRegionBundle(dataUrl: string, rev: string): Promise<RegionBundleDoc> {
  return cached(`bundle:${dataUrl}:${rev}`, () =>
    fetchJson<RegionBundleDoc>(`./${dataUrl}?v=${encodeURIComponent(rev)}`)
  );
}

export function loadChannelDetail(id: string, rev: string): Promise<ChannelDetail> {
  return cached(`detail:${id}:${rev}`, () =>
    fetchJson<ChannelDetail>(`./data/channels/${encodeURIComponent(id)}.json?v=${encodeURIComponent(rev)}`)
  );
}

export function loadEpg(path: string, rev: string): Promise<EpgEntry[]> {
  return cached(`epg:${path}:${rev}`, () =>
    fetchJson<EpgEntry[]>(`./${path}?v=${encodeURIComponent(rev)}`)
  );
}

export function loadEpgToday(rev: string): Promise<EpgTodayEntry[]> {
  return cached(`epgToday:${rev}`, () =>
    fetchJson<EpgTodayEntry[]>(`./data/epg_today.json?v=${encodeURIComponent(rev)}`)
  );
}

export function loadEpgDay(url: string, rev?: string): Promise<EpgTodayEntry[]> {
  const qs = rev ? `?v=${encodeURIComponent(rev)}` : '';
  return cached(`epgDay:${url}:${rev || 'latest'}`, () =>
    fetchJson<EpgTodayEntry[]>(`./${url}${qs}`)
  );
}

export function loadIntel(rev?: string): Promise<IntelDoc> {
  const qs = rev ? `?v=${encodeURIComponent(rev)}` : '';
  return cached(`intel:${rev || 'latest'}`, () =>
    fetchJson<IntelDoc>(`./data/intel.json${qs}`)
  );
}

export function replayUrl(base: string, startSeconds: number, endSeconds: number): string {
  const url = new URL(base);
  url.searchParams.set('starttime', String(Math.floor(startSeconds)));
  url.searchParams.set('endtime', String(Math.floor(endSeconds)));
  return url.href;
}

export function loadNotices(rev: string): Promise<NoticeItem[]> {
  return cached(`notices:${rev}`, () =>
    fetchJson<NoticeItem[]>(`./data/notices.json?v=${encodeURIComponent(rev)}`)
  );
}

export function loadWeather(rev?: string): Promise<WeatherItem[]> {
  const qs = rev ? `?v=${encodeURIComponent(rev)}` : '';
  return cached(`weather:${rev || 'latest'}`, () =>
    fetchJson<WeatherItem[]>(`./data/weather.json${qs}`)
  );
}

export function loadVodMeta(): Promise<VodMetaDoc> {
  return fetchJson<VodMetaDoc>('./data/vod/meta.json', true);
}

export function loadVodShard(shard: string, rev: string): Promise<VodItem[]> {
  return cached(`vod:${shard}:${rev}`, () =>
    fetchJson<VodItem[]>(`./${shard}?v=${encodeURIComponent(rev)}`)
  );
}

export function loadVodSearchIndex(path: string, rev: string): Promise<VodSearchEntry[]> {
  return cached(`vodSearch:${path}:${rev}`, () =>
    fetchJson<VodSearchEntry[]>(`./${path}?v=${encodeURIComponent(rev)}`)
  );
}

export function vodHlsUrl(vodNode: string, playId: string): string {
  if (playId.startsWith('http://') || playId.startsWith('https://')) return playId;
  return `${vodNode.replace(/\/+$/, '')}/vod/${playId}.m3u8`;
}

export function loadHistoryIndex(rev: string): Promise<HistoryIndex> {
  return cached(`histIdx:${rev}`, () =>
    fetchJson<HistoryIndex>(`./data/history/index.json?v=${encodeURIComponent(rev)}`)
  );
}

export function loadHistoryMonth(url: string, rev: string): Promise<HistoryMonthDoc> {
  return cached(`histMonth:${url}:${rev}`, () =>
    fetchJson<HistoryMonthDoc>(`./${url}?v=${encodeURIComponent(rev)}`)
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    ta.remove();
  }
  return ok;
}

export function absoluteUrl(rel: string): string {
  return new URL(`./${rel.replace(/^\.\//, '')}`, document.baseURI).href;
}

export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function formatChinaTime(iso: string | null | undefined): string {
  if (!iso) return '未提供';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T') + '+08:00';
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(ms));
}

export function chinaToday(offsetDays = 0): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() - offsetDays * 86400000));
}

export function chinaMs(ts: string): number {
  const s = ts.replace(' ', 'T');
  return Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}+08:00`);
}
