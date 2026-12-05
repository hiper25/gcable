import { pinyin } from 'pinyin-pro';
import type { ChannelItem } from './types';

export interface IndexedChannel {
  item: ChannelItem;
  haystack: string;
  pinyinFull: string;
  pinyinInitials: string;
  lowerName: string;
}

const indexCache = new WeakMap<ChannelItem, IndexedChannel>();

export function indexChannel(item: ChannelItem): IndexedChannel {
  const cached = indexCache.get(item);
  if (cached) return cached;

  const names = [item.name, ...(item.aliases || [])].join(' ');
  const full = pinyin(names, { toneType: 'none', type: 'array' }).join('').toLowerCase();
  const initials = pinyin(names, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase();
  const lowerName = item.name.toLowerCase();
  const haystack = [
    lowerName,
    item.num,
    item.id,
    item.rtp,
    item.cat,
    item.q,
    ...(item.aliases || []),
    ...(item.groups || []),
    item.gudou?.res || '',
    item.gudou?.codec || '',
    item.gudou?.hdr || '',
    item.hidden ? '隐藏 hidden' : '',
    item.alignNote || '',
  ]
    .join(' ')
    .toLowerCase();

  const indexed: IndexedChannel = {
    item,
    haystack,
    pinyinFull: full,
    pinyinInitials: initials,
    lowerName,
  };
  indexCache.set(item, indexed);
  return indexed;
}

export function matchScore(indexed: IndexedChannel, tokens: string[]): number {
  if (!tokens.length) return 1;
  let score = 0;
  for (const t of tokens) {
    if (indexed.item.id === t || indexed.item.num === t) {
      score += 100;
    } else if (indexed.lowerName === t) {
      score += 90;
    } else if (indexed.lowerName.startsWith(t)) {
      score += 60;
    } else if (indexed.lowerName.includes(t)) {
      score += 45;
    } else if (indexed.pinyinInitials.startsWith(t)) {
      score += 40;
    } else if (indexed.pinyinInitials.includes(t) || indexed.pinyinFull.includes(t)) {
      score += 30;
    } else if (indexed.haystack.includes(t)) {
      score += 20;
    } else {
      return 0;
    }
  }
  return score;
}
