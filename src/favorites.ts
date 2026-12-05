import type { ChannelItem } from './types';

export interface FavoriteGroup {
  name: string;
  ids: string[];
}

export interface Favorites {
  ids: string[];
  groups: FavoriteGroup[];
}

const key = 'gcable_favorites';
const isId = (id: unknown): id is string => typeof id === 'string' && /^\d+$/.test(id);

function readIds(data: unknown): string[] {
  if (!Array.isArray(data) || !data.every(isId)) throw new Error('频道 ID 格式不正确');
  return [...new Set(data)];
}

export function parseFavorites(text: string): Favorites {
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== 'object' || !('ids' in data) || !('groups' in data) || !Array.isArray(data.groups)) {
    throw new Error('请选择 GCable 导出的收藏 JSON');
  }
  const ids = new Set(readIds(data.ids));
  const groups = new Map<string, Set<string>>();
  for (const row of data.groups as unknown[]) {
    if (!row || typeof row !== 'object' || !('name' in row) || !('ids' in row) || typeof row.name !== 'string') {
      throw new Error('收藏分组格式不正确');
    }
    const name = row.name.trim();
    if (!name || name.length > 32) throw new Error('分组名须为 1–32 个字符');
    const group = groups.get(name) ?? new Set();
    for (const id of readIds(row.ids)) {
      ids.add(id);
      group.add(id);
    }
    groups.set(name, group);
  }
  return { ids: [...ids], groups: Array.from(groups, ([name, group]) => ({ name, ids: [...group] })) };
}

export function loadFavorites(): Favorites {
  try {
    const stored = localStorage.getItem(key);
    if (stored) return parseFavorites(stored);
  } catch {
    // Invalid or unavailable local storage does not prevent browsing.
  }
  return { ids: [], groups: [] };
}

export function saveFavorites(favorites: Favorites): void {
  localStorage.setItem(key, JSON.stringify(favorites));
}

export function mergeFavorites(current: Favorites, incoming: Favorites): Favorites {
  return parseFavorites(JSON.stringify({ ids: [...current.ids, ...incoming.ids], groups: [...current.groups, ...incoming.groups] }));
}

export function favoriteChannels(channels: ChannelItem[], ids: string[]): ChannelItem[] {
  const members = new Set(ids);
  return channels.filter((channel) => members.has(channel.id));
}
