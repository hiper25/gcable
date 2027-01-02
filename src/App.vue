<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue';
import type { ChannelItem, MetaDoc, NoticeItem, VodMetaDoc, WeatherItem } from './types';
import {
  absoluteUrl,
  copyText,
  formatChinaTime,
  loadChannels,
  loadMeta,
  loadNotices,
  loadRegionBundle,
  loadWeather,
} from './api';
import { indexChannel, matchScore } from './search';
import { loadFavorites, saveFavorites, type Favorites } from './favorites';
import { isHidden } from './playlist';
import ChannelInspector from './components/ChannelInspector.vue';
import RegionModal from './components/RegionModal.vue';
import ExportsModal from './components/ExportsModal.vue';
import HistoryModal from './components/HistoryModal.vue';
import VodBrowser from './components/VodBrowser.vue';
import EpgGuide from './components/EpgGuide.vue';
import ProvincialIntel from './components/ProvincialIntel.vue';
import FavoritesModal from './components/FavoritesModal.vue';
import AppSelect from './components/AppSelect.vue';
import FavoriteStar from './components/FavoriteStar.vue';

const activeView = ref<'live' | 'vod'>('live');
const livePane = ref<'channels' | 'epg' | 'intel'>('channels');
const meta = ref<MetaDoc | null>(null);
const vodMeta = ref<VodMetaDoc | null>(null);
const allChannels = ref<ChannelItem[]>([]);
const activeChannels = ref<ChannelItem[]>([]);
const notices = ref<NoticeItem[]>([]);
const weatherList = ref<WeatherItem[]>([]);
const loading = ref(true);
const error = ref('');

// Active scope & filters
const selectedScope = ref('ALL'); // 'ALL' | 'city:<code>' | 'bundle:<key>'
const scopeLabel = ref('全省总表');
const scopeEpg = ref('');
let scopeRequest = 0;
const query = ref('');
const category = ref('全部');
const onlyGudou = ref(false);
const onlyReplay = ref(false);
const only4K = ref(false);
const onlyHidden = ref(false);
const onlyFavorites = ref(false);
const favoriteGroup = ref('');
const favorites = ref(loadFavorites());
const favoriteIds = computed(() => new Set(favorites.value.ids));
const groupIds = computed(() => new Set(favorites.value.groups.find((g) => g.name === favoriteGroup.value)?.ids ?? favorites.value.ids));
const favoriteCount = computed(() => activeChannels.value.filter((ch) => groupIds.value.has(ch.id)).length);
const favoriteGroupOptions = computed(() => [
  { value: '', label: '全部收藏' },
  ...favorites.value.groups.map(({ name }) => ({ value: name, label: name })),
]);
watch(favorites, (value) => {
  if (!value.groups.some((g) => g.name === favoriteGroup.value)) favoriteGroup.value = '';
});

const channelSort = ref<'number' | 'bitrate' | 'resolution'>('number');
const channelSortOptions = [
  { value: 'number', label: '默认 · 频道号' },
  { value: 'bitrate', label: '码率从高到低' },
  { value: 'resolution', label: '分辨率优先' },
] as const;

function dimensions(ch: ChannelItem): [number, number] {
  const res = ch.gudou?.ok && ch.gudou.res;
  if (!res) return [0, 0];
  const [width, height] = res.split(/[×x]/);
  return [Number(width) || 0, Number(height) || 0];
}

// Active inspector & modals
const selectedChannel = ref<ChannelItem | null>(null);
const showRegionModal = ref(false);
const showExportsModal = ref(false);
const showHistoryModal = ref(false);
const showFavoritesModal = ref(false);
const exportFavoriteScope = ref('');
const noticeExpanded = ref(false);
const isDesktop = ref(typeof window !== 'undefined' ? window.matchMedia('(min-width: 1120px)').matches : true);

// Theme: light | dark | auto (system)
type ThemeMode = 'light' | 'dark' | 'auto';
const savedTheme = localStorage.getItem('gcable_theme');
const themeMode = ref<ThemeMode>(
  savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'auto' ? savedTheme : 'auto'
);

const darkMql = window.matchMedia('(prefers-color-scheme: dark)');
const desktopMql = window.matchMedia('(min-width: 1120px)');

function applyTheme(mode: ThemeMode) {
  themeMode.value = mode;
  localStorage.setItem('gcable_theme', mode);
  const eff = mode === 'auto' ? (darkMql.matches ? 'dark' : 'light') : mode;
  document.documentElement.setAttribute('data-theme', eff);
  document.documentElement.setAttribute('data-theme-mode', mode);
}

const themeLabels: Record<ThemeMode, string> = {
  light: '日间模式',
  dark: '夜间模式',
  auto: '跟随系统',
};

function cycleTheme() {
  const order: ThemeMode[] = ['light', 'dark', 'auto'];
  const next = order[(order.indexOf(themeMode.value) + 1) % order.length];
  applyTheme(next);
  showToast(`外观已切换：${themeLabels[next]}`);
}

function onSystemThemeChange() {
  if (themeMode.value === 'auto') {
    document.documentElement.setAttribute('data-theme', darkMql.matches ? 'dark' : 'light');
  }
}
function onViewportChange() {
  isDesktop.value = desktopMql.matches;
}

// Strict background scroll lock + mobile hardware-back support when any overlay is open
const vodDrawerOpen = ref(false);
const hasBlockingOverlay = computed(
  () =>
    showRegionModal.value ||
    showExportsModal.value ||
    showHistoryModal.value ||
    showFavoritesModal.value ||
    (!isDesktop.value && (activeView.value === 'live' ? Boolean(selectedChannel.value) : vodDrawerOpen.value))
);

let lockedScrollY = 0;
function updateScrollLock(locked: boolean) {
  const html = document.documentElement;
  const body = document.body;
  if (locked) {
    if (!body.classList.contains('scroll-locked')) {
      lockedScrollY = Math.max(window.scrollY, html.scrollTop, body.scrollTop, 0);
      html.classList.add('scroll-locked');
      body.classList.add('scroll-locked');
      body.style.position = 'fixed';
      body.style.top = `-${lockedScrollY}px`;
      body.style.left = '0';
      body.style.right = '0';
      body.style.width = '100%';
    }
  } else if (body.classList.contains('scroll-locked')) {
    html.classList.remove('scroll-locked');
    body.classList.remove('scroll-locked');
    body.style.position = '';
    body.style.top = '';
    body.style.left = '';
    body.style.right = '';
    body.style.width = '';
    window.scrollTo({ top: lockedScrollY, behavior: 'instant' });
  }
}

type ModalKind = '' | 'region' | 'exports' | 'history' | 'favorites';

interface AppNavState {
  gcableNav: true;
  view: 'live' | 'vod';
  pane: 'channels' | 'epg' | 'intel';
  modal: ModalKind;
  channelId: string | null;
  vodDrawer: boolean;
  scope: string;
  category: string;
}

const vodCloseSignal = ref(0);
const activeModal = computed<ModalKind>(() => {
  if (showRegionModal.value) return 'region';
  if (showExportsModal.value) return 'exports';
  if (showHistoryModal.value) return 'history';
  if (showFavoritesModal.value) return 'favorites';
  return '';
});

function captureNavState(): AppNavState {
  return {
    gcableNav: true,
    view: activeView.value,
    pane: livePane.value,
    modal: activeModal.value,
    channelId: activeView.value === 'live' ? (selectedChannel.value?.id ?? null) : null,
    vodDrawer: activeView.value === 'vod' && !isDesktop.value ? vodDrawerOpen.value : false,
    scope: selectedScope.value,
    category: category.value,
  };
}

function navStateKey(s: AppNavState): string {
  return JSON.stringify([s.view, s.pane, s.modal, s.channelId, s.vodDrawer, s.scope, s.category]);
}

let navReady = false;
let restoringNav = false;
let lastNavKey = '';
const navKeyStack: string[] = [];

function resetHistoryBaseline() {
  const st = captureNavState();
  const key = navStateKey(st);
  lastNavKey = key;
  navKeyStack.length = 0;
  navKeyStack.push(key);
  try {
    history.replaceState(st, '');
  } catch {
    // Ignore restricted history environments
  }
}

async function restoreScopeByKey(scope: string) {
  if (!meta.value || scope === selectedScope.value) return;
  const req = ++scopeRequest;
  if (scope === 'ALL') {
    selectedScope.value = 'ALL';
    scopeLabel.value = '全省总表';
    scopeEpg.value = '';
    activeChannels.value = allChannels.value;
    return;
  }
  let dataUrl: string | null = null;
  let label = scope;
  let epgUrl = '';
  if (scope.startsWith('city:')) {
    const code = scope.slice(5);
    const c = meta.value.cities.find((x) => x.code === code);
    if (c) {
      dataUrl = c.dataUrl;
      label = c.name;
      epgUrl = c.epgUrl;
    }
  } else if (scope.startsWith('bundle:')) {
    const bkey = scope.slice(7);
    dataUrl = `data/regions/${bkey}.json`;
    label = `配置 ${bkey}`;
    epgUrl = `exports/regions/${bkey}/epg.xml.gz`;
  }
  if (!dataUrl) return;
  try {
    const bundle = await loadRegionBundle(dataUrl, meta.value.contentVersion);
    if (req !== scopeRequest) return;
    selectedScope.value = scope;
    scopeLabel.value = bundle.name || label;
    scopeEpg.value = epgUrl;
    activeChannels.value = bundle.channels;
  } catch {
    // Keep current scope on fetch failure
  }
}

async function onPopstate(e: PopStateEvent) {
  const st = e.state as AppNavState | null;
  if (!st || !st.gcableNav) return;

  restoringNav = true;
  try {
    activeView.value = st.view === 'vod' ? 'vod' : 'live';
    livePane.value = st.pane === 'epg' || st.pane === 'intel' ? st.pane : 'channels';

    showRegionModal.value = st.modal === 'region';
    showExportsModal.value = st.modal === 'exports';
    showHistoryModal.value = st.modal === 'history';
    showFavoritesModal.value = st.modal === 'favorites';

    if (st.scope && st.scope !== selectedScope.value) {
      await restoreScopeByKey(st.scope);
    }
    if (st.category) {
      category.value = st.category;
    }

    if (st.view === 'live') {
      if (st.channelId) {
        selectedChannel.value =
          activeChannels.value.find((c) => c.id === st.channelId) ||
          allChannels.value.find((c) => c.id === st.channelId) ||
          null;
      } else {
        selectedChannel.value = null;
      }
    } else if (vodDrawerOpen.value && !st.vodDrawer) {
      vodCloseSignal.value += 1;
    }

    const key = navStateKey(st);
    lastNavKey = key;
    const idx = navKeyStack.lastIndexOf(key);
    if (idx >= 0) {
      navKeyStack.splice(idx + 1);
    } else {
      navKeyStack.push(key);
    }
  } finally {
    await nextTick();
    restoringNav = false;
  }
}

watch(
  hasBlockingOverlay,
  (locked) => {
    updateScrollLock(locked);
  },
  { immediate: true }
);

watch(
  () => [
    activeView.value,
    livePane.value,
    activeModal.value,
    activeView.value === 'live' ? (selectedChannel.value?.id ?? null) : null,
    activeView.value === 'vod' && !isDesktop.value ? vodDrawerOpen.value : false,
    selectedScope.value,
    category.value,
  ] as const,
  () => {
    if (!navReady || restoringNav) return;
    const next = captureNavState();
    const key = navStateKey(next);
    if (key === lastNavKey) return;
    // If UI closed a modal/drawer right back to the exact previous stack entry, pop instead of pushing a duplicate
    if (navKeyStack.length >= 2 && navKeyStack[navKeyStack.length - 2] === key) {
      navKeyStack.pop();
      lastNavKey = key;
      restoringNav = true;
      history.back();
      window.setTimeout(() => {
        restoringNav = false;
      }, 60);
      return;
    }
    lastNavKey = key;
    navKeyStack.push(key);
    if (navKeyStack.length > 60) navKeyStack.shift();
    try {
      history.pushState(next, '');
    } catch {
      // Ignore restricted history environments
    }
  },
  { flush: 'post' }
);
const toastMsg = ref('');
let toastTimer: number | undefined;
function showToast(msg: string) {
  toastMsg.value = msg;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastMsg.value = '';
  }, 1800);
}

async function handleCopy(text: string, label: string) {
  const ok = await copyText(text);
  showToast(ok ? `已复制 ${label}` : '复制失败，请手动复制');
}

function updateFavorites(value: Favorites) {
  favorites.value = value;
  try {
    saveFavorites(value);
  } catch {
    showToast('浏览器无法保存收藏');
  }
}

function toggleFavorite(id: string) {
  const { ids, groups } = favorites.value;
  if (favoriteIds.value.has(id)) {
    updateFavorites({ ids: ids.filter((member) => member !== id), groups: groups.map((g) => ({ ...g, ids: g.ids.filter((member) => member !== id) })) });
  } else {
    updateFavorites({ ids: [...ids, id], groups });
  }
}

function openExports(scope = '') {
  exportFavoriteScope.value = scope;
  showFavoritesModal.value = false;
  showExportsModal.value = true;
}

function selectLivePane(pane: typeof livePane.value) {
  if (livePane.value === pane) return;
  selectedChannel.value = null;
  livePane.value = pane;
}

const currentBundleKey = computed(() => {
  if (!meta.value) return undefined;
  if (selectedScope.value.startsWith('city:')) {
    const code = selectedScope.value.slice(5);
    return meta.value.cities.find((c) => c.code === code)?.bundle;
  }
  if (selectedScope.value.startsWith('bundle:')) {
    return selectedScope.value.slice(7);
  }
  return undefined;
});

function openChannelById(id: string) {
  const ch =
    activeChannels.value.find((c) => c.id === id) ||
    allChannels.value.find((c) => c.id === id);
  if (ch) selectedChannel.value = ch;
}

function jumpToHiddenChannels() {
  selectedChannel.value = null;
  livePane.value = 'channels';
  onlyHidden.value = true;
}

// Weather helpers: prioritize active city, keep all cities in ticker
const activeCityName = computed(() => {
  if (!selectedScope.value.startsWith('city:') || !meta.value) return '';
  const code = selectedScope.value.slice(5);
  return meta.value.cities.find((c) => c.code === code)?.name || '';
});

const orderedWeather = computed(() => {
  const list = weatherList.value;
  if (!list.length) return [];
  const city = activeCityName.value;
  if (!city) return list;
  const matched: WeatherItem[] = [];
  const rest: WeatherItem[] = [];
  for (const w of list) {
    if (w.city === city || w.city.startsWith(city)) matched.push(w);
    else rest.push(w);
  }
  return [...matched, ...rest];
});

function isCurrentWeatherCity(w: WeatherItem): boolean {
  const city = activeCityName.value;
  return Boolean(city && (w.city === city || w.city.startsWith(city)));
}

function formatWind(raw: string): string {
  const v = raw.trim();
  if (!v) return '';
  if (/^\d+(?:\s*[-~～至–—]\s*\d+)?$/.test(v)) {
    return `${v.replace(/\s*[-~～至–—]\s*/, '–')}级`;
  }
  return v;
}

function categoryTone(cat: string): string {
  if (cat === '4K超高清') return 'tone-4k';
  if (cat === '央视频道') return 'tone-cctv';
  if (cat === '卫视频道') return 'tone-sat';
  if (cat === '港澳台') return 'tone-hk';
  if (cat === '广佛本地' || cat === '珠三角') return 'tone-gd';
  if (cat === '粤东西北') return 'tone-north';
  if (cat === '特色影视体育') return 'tone-movie';
  if (cat === '广播电台') return 'tone-radio';
  return 'tone-other';
}
// Primary notice deduplication
const primaryNotice = computed(() => {
  if (!notices.value.length) return null;
  const counts = new Map<string, string[]>();
  for (const n of notices.value) {
    const arr = counts.get(n.msg) || [];
    arr.push(n.city);
    counts.set(n.msg, arr);
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1].length - a[1].length);
  return { msg: sorted[0][0], cities: sorted[0][1] };
});

// Categories derived from activeChannels
const categories = computed(() => {
  const counts = new Map<string, number>();
  for (const ch of activeChannels.value) {
    counts.set(ch.cat, (counts.get(ch.cat) || 0) + 1);
  }
  const preferred = [
    '4K超高清',
    '央视频道',
    '卫视频道',
    '港澳台',
    '广佛本地',
    '珠三角',
    '粤东西北',
    '特色影视体育',
    '广播电台',
    '隐藏谷豆',
    '测试专区',
    '其他综合',
  ];
  const list: { name: string; count: number }[] = [{ name: '全部', count: activeChannels.value.length }];
  for (const name of preferred) {
    const cnt = counts.get(name);
    if (cnt) {
      list.push({ name, count: cnt });
      counts.delete(name);
    }
  }
  for (const [name, count] of counts) {
    list.push({ name, count });
  }
  return list;
});

const hiddenCount = computed(() => activeChannels.value.filter(isHidden).length);

// Filtered & ranked results (with pinyin full + initials support)
const filteredChannels = computed(() => {
  const tokens = query.value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const scored: { ch: ChannelItem; score: number }[] = [];
  for (const ch of activeChannels.value) {
    if (category.value !== '全部' && ch.cat !== category.value) continue;
    if (onlyGudou.value && !ch.gudou?.ok) continue;
    if (onlyReplay.value && !ch.replay) continue;
    if (only4K.value && ch.q !== '4K' && ch.cat !== '4K超高清') continue;
    if (onlyHidden.value && !isHidden(ch)) continue;
    if (onlyFavorites.value && !groupIds.value.has(ch.id)) continue;
    if (tokens.length) {
      const s = matchScore(indexChannel(ch), tokens);
      if (!s) continue;
      scored.push({ ch, score: s });
    } else {
      scored.push({ ch, score: 1 });
    }
  }

  const sort = channelSort.value;
  if (sort === 'number' && tokens.length) scored.sort((a, b) => b.score - a.score);
  if (sort === 'bitrate') {
    scored.sort((a, b) => (b.ch.gudou?.mbps ?? 0) - (a.ch.gudou?.mbps ?? 0));
  } else if (sort === 'resolution') {
    const byPixels = scored.map(({ ch }) => {
      const [width, height] = dimensions(ch);
      return { ch, pixels: width * height };
    });
    return byPixels.sort((a, b) => b.pixels - a.pixels).map(({ ch }) => ch);
  }
  return scored.map((x) => x.ch);
});

// Active exports for current region or global
const currentExports = computed(() => {
  if (!meta.value) return null;
  if (selectedScope.value.startsWith('city:')) {
    const code = selectedScope.value.slice(5);
    const c = meta.value.cities.find((x) => x.code === code);
    if (c) return { playlistUrl: c.playlistUrl, gudouUrl: c.gudouUrl, epgUrl: c.epgUrl };
  }
  return meta.value.exports;
});

async function handleSelectScope(scope: string, label: string, dataUrl: string | null, epgUrl = '') {
  showRegionModal.value = false;
  const request = ++scopeRequest;
  if (scope === selectedScope.value || !meta.value) return;
  try {
    const channels = dataUrl ? (await loadRegionBundle(dataUrl, meta.value.contentVersion)).channels : allChannels.value;
    if (request !== scopeRequest) return;
    selectedScope.value = scope;
    scopeLabel.value = label;
    scopeEpg.value = epgUrl;
    category.value = '全部';
    activeChannels.value = channels;
    if (selectedChannel.value && livePane.value === 'channels') {
      selectedChannel.value = channels.find((ch) => ch.id === selectedChannel.value?.id) || null;
    }
  } catch {
    if (request === scopeRequest) showToast('该地区频道表加载失败');
  }
}

function resetFilters() {
  query.value = '';
  category.value = '全部';
  onlyGudou.value = false;
  onlyReplay.value = false;
  only4K.value = false;
  onlyHidden.value = false;
  onlyFavorites.value = false;
  favoriteGroup.value = '';
  channelSort.value = 'number';
}

const hasActiveFilter = computed(
  () =>
    Boolean(query.value.trim()) ||
    category.value !== '全部' ||
    onlyGudou.value ||
    onlyReplay.value ||
    only4K.value ||
    onlyHidden.value ||
    onlyFavorites.value ||
    channelSort.value !== 'number'
);

// Keyboard navigation: `/` focuses search, `Escape` closes modal/inspector
const searchInputRef = ref<HTMLInputElement | null>(null);
function onKeydown(e: KeyboardEvent) {
  if (e.key === '/' && activeView.value === 'live' && livePane.value === 'channels' && !hasBlockingOverlay.value && document.activeElement?.tagName !== 'INPUT') {
    e.preventDefault();
    searchInputRef.value?.focus();
    searchInputRef.value?.select();
    return;
  }
  if (e.key === 'Escape') {
    if (showRegionModal.value) showRegionModal.value = false;
    else if (showExportsModal.value) showExportsModal.value = false;
    else if (showHistoryModal.value) showHistoryModal.value = false;
    else if (showFavoritesModal.value) showFavoritesModal.value = false;
    else if (activeView.value === 'vod' && vodDrawerOpen.value && !e.defaultPrevented) vodCloseSignal.value += 1;
    else if (activeView.value === 'live' && selectedChannel.value) selectedChannel.value = null;
  }
}

async function bootstrap() {
  loading.value = true;
  error.value = '';
  try {
    const m = await loadMeta();
    meta.value = m;
    const chs = await loadChannels(m.revisions.channels);
    allChannels.value = chs;
    activeChannels.value = chs;
    if (isDesktop.value && livePane.value === 'channels' && chs.length) {
      selectedChannel.value = chs[0];
    }
    await nextTick();
    resetHistoryBaseline();
    navReady = true;
    loadNotices(m.revisions.notices)
      .then((n) => {
        notices.value = n;
      })
      .catch(() => {});
    loadWeather(m.revisions.weather)
      .then((w) => {
        weatherList.value = w;
      })
      .catch(() => {});
  } catch (err) {
    error.value = err instanceof Error ? err.message : '数据加载失败';
  } finally {
    loading.value = false;
  }
}

watch(filteredChannels, (list) => {
  if (
    isDesktop.value &&
    livePane.value === 'channels' &&
    selectedChannel.value &&
    list.length &&
    !list.some((c) => c.id === selectedChannel.value?.id)
  ) {
    selectedChannel.value = list[0];
  }
});

function handleJumpToChannel(channelId: string) {
  showHistoryModal.value = false;
  activeView.value = 'live';
  livePane.value = 'channels';
  const hit = activeChannels.value.find((c) => String(c.id) === channelId) || allChannels.value.find((c) => String(c.id) === channelId);
  if (hit) {
    selectedChannel.value = hit;
  } else {
    query.value = channelId;
  }
}

onMounted(() => {
  applyTheme(themeMode.value);
  resetHistoryBaseline();
  darkMql.addEventListener('change', onSystemThemeChange);
  desktopMql.addEventListener('change', onViewportChange);
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('popstate', onPopstate);
  bootstrap();
});

onUnmounted(() => {
  darkMql.removeEventListener('change', onSystemThemeChange);
  desktopMql.removeEventListener('change', onViewportChange);
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('popstate', onPopstate);
  updateScrollLock(false);
});
</script>

<template>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <img class="brand-icon" :src="'./favicon.ico'" alt="GCable" width="28" height="28" />
        <div class="brand-text">
          <div class="brand-title-row">
            <span class="brand-title">{{ activeView === 'vod' ? '广东广电点播' : '广东广电频道' }}</span>
          </div>
          <div v-if="activeView === 'vod' && vodMeta" class="brand-meta">
            {{ vodMeta.totalItems.toLocaleString('zh-CN') }} 部 · {{ vodMeta.totalPlayable.toLocaleString('zh-CN') }} 可播 ·
            {{ vodMeta.totalEpisodes.toLocaleString('zh-CN') }} 集 · {{ formatChinaTime(vodMeta.updatedAt) }}
          </div>
          <div v-else-if="activeView === 'vod'" class="brand-meta">
            加载中…
          </div>
          <div v-else-if="meta" class="brand-meta">
            {{ meta.totals.channels }} 频道 · {{ meta.totals.gudouPlayable }} 谷豆 · {{ formatChinaTime(meta.updatedAt) }}
          </div>
        </div>
      </div>
      <nav class="topbar-nav" aria-label="快捷操作">
        <div class="view-tabs" role="tablist" aria-label="功能切换">
          <button
            type="button"
            class="view-tab"
            :class="{ active: activeView === 'live' }"
            role="tab"
            :aria-selected="activeView === 'live'"
            @click="activeView = 'live'"
          >
            直播
          </button>
          <button
            type="button"
            class="view-tab"
            :class="{ active: activeView === 'vod' }"
            role="tab"
            :aria-selected="activeView === 'vod'"
            @click="activeView = 'vod'"
          >
            点播
          </button>
        </div>

        <button v-if="activeView === 'live'" type="button" class="btn dropdown-trigger" aria-haspopup="dialog"
          :title="scopeLabel" :aria-expanded="showRegionModal" @click="showRegionModal = true">
          <span>{{ scopeLabel }}</span>
          <svg class="dropdown-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        <button
          v-if="activeView === 'live' && currentExports"
          type="button"
          class="btn btn-primary hide-mobile"
          @click="handleCopy(absoluteUrl(currentExports.playlistUrl), `${scopeLabel} 组播 M3U`)"
        >
          复制 M3U
        </button>

        <button type="button" class="btn" @click="openExports()">
          导出 / 订阅
        </button>

        <button type="button" class="btn hide-mobile" @click="showHistoryModal = true">
          变更记录
        </button>

        <div class="theme-segment hide-mobile" :data-mode="themeMode" role="group" aria-label="外观模式切换">
          <span class="theme-thumb" aria-hidden="true" />
          <button
            type="button"
            class="theme-seg-btn is-light"
            :class="{ active: themeMode === 'light' }"
            title="日间模式"
            aria-label="日间模式"
            :aria-pressed="themeMode === 'light'"
            @click="applyTheme('light')"
          >
            <svg class="theme-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
          </button>
          <button
            type="button"
            class="theme-seg-btn is-dark"
            :class="{ active: themeMode === 'dark' }"
            title="夜间模式"
            aria-label="夜间模式"
            :aria-pressed="themeMode === 'dark'"
            @click="applyTheme('dark')"
          >
            <svg class="theme-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
            </svg>
          </button>
          <button
            type="button"
            class="theme-seg-btn is-auto"
            :class="{ active: themeMode === 'auto' }"
            title="跟随系统"
            aria-label="跟随系统"
            :aria-pressed="themeMode === 'auto'"
            @click="applyTheme('auto')"
          >
            <svg class="theme-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="12" rx="2" />
              <path d="M8 20h8M12 16v4" />
            </svg>
          </button>
        </div>
      </nav>
      <button
        type="button"
        class="btn theme-cycle-btn show-mobile"
        :class="`is-${themeMode}`"
        :title="`外观：${themeLabels[themeMode]}（点击切换）`"
        :aria-label="`切换外观模式，当前：${themeLabels[themeMode]}`"
        @click="cycleTheme"
      >
        <svg v-if="themeMode === 'light'" class="theme-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
        </svg>
        <svg v-else-if="themeMode === 'dark'" class="theme-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
        <svg v-else class="theme-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M8 20h8M12 16v4" />
        </svg>
      </button>
    </div>
  </header>

  <main class="page">
    <!-- Weather Ticker & Rolling Notice -->
    <section
      v-if="orderedWeather.length || primaryNotice"
      class="info-strip"
      :class="{ 'notice-open': noticeExpanded, 'single-col': !orderedWeather.length || !primaryNotice }"
      aria-label="全省天气与通告"
    >
      <div v-if="orderedWeather.length" class="weather-pane" role="region" aria-label="广东各地天气预报">
        <span class="strip-label">各地天气</span>
        <div class="weather-viewport" tabindex="0">
          <div class="weather-track">
            <template v-for="loop in 2" :key="loop">
              <div
                v-for="w in orderedWeather"
                :key="`${loop}-${w.code}`"
                class="weather-chip"
                :class="{ 'is-current': isCurrentWeatherCity(w) }"
                :aria-hidden="loop === 2 ? 'true' : undefined"
                :title="`请求地区：${w.city}；源站返回：${w.locationName || '未提供'}（编码 ${w.locationCode || '无'}）`"
              >
                <b>{{ w.city }}</b>
                <span>{{ w.weather || '未知' }}</span>
                <span class="w-temp">{{ w.temperature }}</span>
                <span v-if="formatWind(w.wind)" class="w-wind">{{ formatWind(w.wind) }}</span>
                <span v-if="w.locationName && w.locationName !== w.city" class="w-src">
                  源站:{{ w.locationName }}
                </span>
              </div>
            </template>
          </div>
        </div>
      </div>

      <div v-if="primaryNotice" class="notice-pane" :class="{ expanded: noticeExpanded }">
        <span class="notice-tag">{{ primaryNotice.cities.length }} 地通告</span>
        <div class="notice-text">
          <span :class="{ 'notice-clamp': !noticeExpanded }">
            {{ primaryNotice.msg }}
          </span>
        </div>
        <button type="button" class="btn btn-sm btn-ghost notice-toggle" @click="noticeExpanded = !noticeExpanded">
          {{ noticeExpanded ? '收起' : '展开' }}
        </button>
      </div>
    </section>

    <VodBrowser
      v-if="activeView === 'vod'"
      :close-signal="vodCloseSignal"
      @copy="handleCopy"
      @drawer-open="vodDrawerOpen = $event"
      @meta-loaded="vodMeta = $event"
    />
    <template v-else>
    <div class="live-pane-switch filter-group">
      <div class="view-tabs" role="tablist" aria-label="直播视图">
        <button type="button" class="view-tab" role="tab" :class="{ active: livePane === 'channels' }"
          :aria-selected="livePane === 'channels'" @click="selectLivePane('channels')">频道</button>
        <button type="button" class="view-tab" role="tab" :class="{ active: livePane === 'epg' }"
          :aria-selected="livePane === 'epg'" @click="selectLivePane('epg')">节目表</button>
        <button type="button" class="view-tab" role="tab" :class="{ active: livePane === 'intel' }"
          :aria-selected="livePane === 'intel'" @click="selectLivePane('intel')">频点与对比</button>
      </div>
    </div>
    <!-- Search & Filters -->
    <section v-if="livePane === 'channels'" class="search-section" aria-label="频道检索">
      <div class="search-box-wrap">
        <span class="search-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
        </span>
        <input
          ref="searchInputRef"
          v-model="query"
          type="search"
          class="search-input"
          placeholder="搜索频道、台号、ID 或组播地址"
          autocomplete="off"
        />
        <div class="search-right">
          <button v-if="query" type="button" class="btn btn-sm btn-ghost" @click="query = ''">清空</button>
          <span v-else class="kbd hide-mobile">/</span>
        </div>
      </div>

      <div class="filter-bar">
        <div class="filter-group">
          <button type="button" class="chip" :class="{ active: onlyGudou }" @click="onlyGudou = !onlyGudou">
            谷豆
          </button>
          <button type="button" class="chip" :class="{ active: onlyReplay }" @click="onlyReplay = !onlyReplay">
            回看
          </button>
          <button type="button" class="chip" :class="{ active: only4K }" @click="only4K = !only4K">
            4K
          </button>
          <button
            v-if="hiddenCount"
            type="button"
            class="chip"
            :class="{ active: onlyHidden }"
            @click="onlyHidden = !onlyHidden"
          >
            隐藏 <span class="chip-count">{{ hiddenCount }}</span>
          </button>
          <button type="button" class="chip" :class="{ active: onlyFavorites }" :aria-pressed="onlyFavorites" @click="onlyFavorites = !onlyFavorites">收藏 ({{ favoriteCount }})</button>
          <AppSelect v-if="onlyFavorites && favorites.groups.length" v-model="favoriteGroup" label="收藏分组" :options="favoriteGroupOptions" />
          <button type="button" class="btn btn-sm" @click="showFavoritesModal = true">管理收藏</button>
          <button v-if="hasActiveFilter" type="button" class="btn btn-sm btn-ghost" @click="resetFilters">
            重置
          </button>
        </div>

        <div class="filter-group">
          <AppSelect v-model="channelSort" label="排序" :options="channelSortOptions" />
          <button v-if="meta" type="button" class="btn btn-sm show-mobile" @click="showHistoryModal = true">
            变更记录 ({{ meta.totals.historyEvents }})
          </button>
        </div>
      </div>

      <div class="categories-strip" role="tablist" aria-label="频道分类">
        <button
          v-for="cat in categories"
          :key="cat.name"
          type="button"
          class="chip"
          :class="{ active: category === cat.name }"
          @click="category = cat.name"
        >
          {{ cat.name }} <span class="chip-count">{{ cat.count }}</span>
        </button>
      </div>
    </section>

    <!-- Main workspace -->
    <div v-if="loading" style="padding:56px 0;text-align:center;color:var(--text-muted);">
      正在加载频道目录…
    </div>
    <div
      v-else-if="error"
      style="padding:32px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);"
    >
      <div style="color:var(--danger);font-weight:600;margin-bottom:8px;">数据加载失败</div>
      <div style="color:var(--text-muted);font-size:13px;margin-bottom:14px;">{{ error }}</div>
      <button type="button" class="btn btn-primary" @click="bootstrap">重试</button>
    </div>
    <section v-else class="workspace" :class="{ 'has-inspector': Boolean(selectedChannel) }">
      <KeepAlive v-if="meta?.revisions.epgToday">
        <EpgGuide v-if="livePane === 'epg'" :channels="allChannels" :rev="meta.revisions.epgToday"
          :epg-days="meta.epgDays" @open="selectedChannel = $event" @copy="handleCopy" />
      </KeepAlive>
      <p v-if="livePane === 'epg' && !meta?.revisions.epgToday" class="vod-placeholder">全省节目索引暂未生成。</p>
      <KeepAlive v-if="meta">
        <ProvincialIntel v-if="livePane === 'intel'" :meta="meta" :channels="allChannels"
          :default-bundle="currentBundleKey" @open="openChannelById" @copy="handleCopy"
          @jump-hidden="jumpToHiddenChannels" />
      </KeepAlive>
      <div v-if="livePane === 'channels'">
        <div class="list-header">
          <span>
            <strong>{{ scopeLabel }}</strong> · <strong>{{ filteredChannels.length }}</strong> / {{ activeChannels.length }}
          </span>
        </div>

        <div
          v-if="!filteredChannels.length"
          class="channel-list"
          style="padding:44px 20px;text-align:center;color:var(--text-muted);"
        >
          没有符合条件的频道。
          <button type="button" class="btn btn-sm" style="margin-left:10px;" @click="resetFilters">重置筛选</button>
        </div>

        <div v-else class="channel-list" role="list">
          <div
            v-for="ch in filteredChannels"
            :key="ch.id"
            class="channel-row"
            :class="{ selected: selectedChannel?.id === ch.id }"
            role="listitem"
            @click="selectedChannel = ch"
          >
            <div class="ch-num">#{{ ch.num }}</div>
            <div class="ch-logo-wrap" :class="ch.logo ? '' : categoryTone(ch.cat)">
              <img
                v-if="ch.logo"
                :src="`./logos/${ch.logoId || ch.id}.png`"
                :alt="ch.name"
                loading="lazy"
                width="42"
                height="30"
              />
              <span v-else class="ch-logo-fallback">{{ ch.cat.slice(0, 2) }}</span>
            </div>
            <div class="ch-main">
              <div class="ch-name-line">
                <span class="ch-name" :title="ch.name">{{ ch.name }}</span>
                <span v-if="ch.q" class="tag" :class="{ 'tag-4k': ch.q === '4K' }">{{ ch.q }}</span>
                <span v-if="ch.gudou?.hdr && ch.gudou.hdr !== 'SDR'" class="tag tag-hdr">{{ ch.gudou.hdr }}</span>
                <span v-if="ch.gudou?.ok" class="tag tag-ok">谷豆</span>
                <span v-if="isHidden(ch)" class="tag tag-hidden">隐藏</span>
                <span v-if="ch.gudou?.defMismatch" class="tag tag-warn" title="实测清晰度和目录标称不同">画质异常</span>
              </div>
              <div class="ch-sub">
                <span>ID {{ ch.id }}</span>
                <span>{{ ch.cat }}</span>
                <span v-if="ch.gudou?.ok && ch.gudou.res">
                  {{ ch.gudou.res }}<template v-if="ch.gudou.codec"> · {{ ch.gudou.codec }}</template><template v-if="ch.gudou.fps && ch.gudou.fps >= 48"> · {{ ch.gudou.fps }} fps</template><template v-if="ch.gudou.mbps"> · {{ ch.gudou.mbps }} Mbps</template>
                </span>
                <span v-else-if="ch.replay">支持回看</span>
              </div>
            </div>
            <div class="ch-addr" :title="ch.rtp || ch.gudou?.url || ''">{{ ch.rtp || ch.gudou?.url || '谷豆隐藏流' }}</div>
            <div class="ch-actions" @click.stop>
              <FavoriteStar :active="favoriteIds.has(ch.id)" :label="`${favoriteIds.has(ch.id) ? '取消收藏' : '收藏'} ${ch.name}`"
                @click="toggleFavorite(ch.id)" />
              <button
                v-if="ch.rtp"
                type="button"
                class="btn btn-sm"
                title="复制组播地址"
                @click="handleCopy(ch.rtp, `${ch.name} 组播地址`)"
              >
                组播
              </button>
              <button
                v-if="ch.gudou?.ok && ch.gudou.url"
                type="button"
                class="btn btn-sm btn-primary"
                title="复制谷豆单播地址"
                @click="handleCopy(ch.gudou.url, `${ch.name} 谷豆地址`)"
              >
                谷豆
              </button>
            </div>
          </div>
        </div>
      </div>

      <Transition name="drawer-slide">
        <ChannelInspector
          v-if="selectedChannel && meta"
          :channel="selectedChannel"
          :rev="meta.contentVersion"
          :active-region-epg="typeof selectedChannel.epg === 'string' ? selectedChannel.epg : null"
          initial-tab="streams"
          :favorite="favoriteIds.has(selectedChannel.id)"
          @toggle-favorite="toggleFavorite(selectedChannel.id)"
          @close="selectedChannel = null"
          @copy="handleCopy"
        />
      </Transition>
    </section>
    </template>
  </main>

  <Transition name="modal-fade">
    <RegionModal
      v-if="showRegionModal && meta"
      :meta="meta"
      :selected-scope="selectedScope"
      @close="showRegionModal = false"
      @select="handleSelectScope"
    />
  </Transition>

  <Transition name="modal-fade">
    <ExportsModal
      v-if="showExportsModal && meta"
      :meta="meta"
      :all-channels="allChannels"
      :active-channels="activeChannels"
      :scope-label="scopeLabel"
      :scope-epg="scopeEpg || meta.exports.epgUrl"
      :favorites="favorites"
      :favorite-scope="exportFavoriteScope"
      @close="showExportsModal = false"
      @copy="handleCopy"
    />
  </Transition>

  <Transition name="modal-fade">
    <FavoritesModal v-if="showFavoritesModal" :favorites="favorites" :channels="allChannels"
      @close="showFavoritesModal = false" @change="updateFavorites" @playlist="openExports" />
  </Transition>

  <Transition name="modal-fade">
    <HistoryModal
      v-if="showHistoryModal && meta"
      :meta="meta"
      @close="showHistoryModal = false"
      @select-channel="handleJumpToChannel"
    />
  </Transition>

  <Transition name="toast-pop">
    <div v-if="toastMsg" class="toast" role="status" aria-live="polite">{{ toastMsg }}</div>
  </Transition>
</template>
