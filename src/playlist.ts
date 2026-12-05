import type { ChannelItem } from './types';
import { absoluteUrl } from './api';

export type SourceMode = 'rtp' | 'gudou' | 'rtp-first' | 'gudou-first';

export interface PlaylistOptions {
  scope: string;
  source: SourceMode;
  format: 'm3u' | 'txt';
  proxy: string;
  onlyHd: boolean;
  onlyGudou: boolean;
  includeHidden: boolean;
  logo: boolean;
  epg: boolean;
  catchup: boolean;
  excludedCategories: string[];
}

const key = 'gcable_playlist_options';

export function loadPlaylistOptions(): PlaylistOptions {
  const defaults: PlaylistOptions = {
    scope: 'current', source: 'rtp-first', format: 'm3u', proxy: '', onlyHd: false,
    onlyGudou: false, includeHidden: false, logo: true, epg: true, catchup: true, excludedCategories: [],
  };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') };
  } catch {
    return defaults;
  }
}

export function savePlaylistOptions(options: PlaylistOptions): void {
  localStorage.setItem(key, JSON.stringify(options));
}

export function proxyPrefix(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  if (!/^https?:\/\/[^\s/]/i.test(value)) throw new Error('请输入 HTTP(S) 代理前缀');
  const url = new URL(value);
  if (url.search || url.hash) throw new Error('代理前缀不能包含查询参数或锚点');
  const path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '');
  url.pathname = `${path || '/rtp'}/`;
  return url.href;
}

export const isHidden = (ch: ChannelItem) => Boolean(ch.hidden || ch.src === 'HIDDEN');
const singleLine = (value: string) => value.replace(/[\r\n]+/g, ' ');
export const m3uAttr = (value: string) => singleLine(value).replaceAll('"', "'");
const txtName = (value: string) => singleLine(value).replaceAll(',', '，');

export function catchupTemplate(base: string): string {
  const url = new URL(base);
  url.searchParams.delete('starttime');
  url.searchParams.delete('endtime');
  const hash = url.hash;
  url.hash = '';
  return `${url.href}${url.search ? '&' : '?'}starttime=\${(b)timestamp}&endtime=\${(e)timestamp}${hash}`;
}

export function makePlaylist(channels: ChannelItem[], options: PlaylistOptions, proxy: string, epgPath: string) {
  const m3u = options.format === 'm3u';
  const groups = new Map<string, string[]>();
  const lines = m3u ? [options.epg ? `#EXTM3U x-tvg-url="${m3uAttr(absoluteUrl(epgPath))}"` : '#EXTM3U'] : [];
  const excluded = new Set(options.excludedCategories);
  let count = 0;
  for (const ch of channels) {
    if (!options.includeHidden && isHidden(ch)) continue;
    if (excluded.has(ch.cat)) continue;
    if (options.onlyHd && ch.q !== '4K' && ch.q !== 'HD' && ch.cat !== '4K超高清') continue;
    const gudou = ch.gudou?.ok ? ch.gudou.url : null;
    if (options.onlyGudou && !gudou) continue;
    const rtp = proxy && /^rtp:\/\//i.test(ch.rtp) ? proxy + ch.rtp.replace(/^rtp:\/\/@?/i, '') : ch.rtp;
    const sources = options.source === 'rtp' ? [rtp] : options.source === 'gudou' ? [gudou] :
      options.source === 'gudou-first' ? [gudou, rtp] : [rtp, gudou];
    const streams = sources.filter((url): url is string => Boolean(url));
    if (!streams.length) continue;
    count++;
    if (m3u) {
      const attrs = [
        `tvg-id="${m3uAttr(ch.id)}"`, `tvg-name="${m3uAttr(ch.name)}"`, `tvg-chno="${m3uAttr(ch.num)}"`,
        `group-title="${m3uAttr(ch.cat)}"`,
      ];
      if (options.logo && ch.logo) attrs.push(`tvg-logo="${m3uAttr(absoluteUrl(`logos/${ch.logoId || ch.id}.png`))}"`);
      if (options.catchup && gudou) attrs.push('catchup="default"', 'catchup-days="14"', `catchup-source="${m3uAttr(catchupTemplate(gudou))}"`);
      const info = `#EXTINF:-1 ${attrs.join(' ')},${singleLine(ch.name)}`;
      streams.forEach((url, index) => lines.push(`${info}${index ? '（备源）' : ''}`, url));
    } else {
      let group = groups.get(ch.cat);
      if (!group) {
        group = [`${txtName(ch.cat)},#genre#`];
        groups.set(ch.cat, group);
      }
      streams.forEach((url, index) => group.push(`${txtName(ch.name)}${index ? '（备源）' : ''},${url}`));
    }
  }
  if (!m3u) for (const group of groups.values()) lines.push(...group);
  return { lines, count };
}
