<script setup lang="ts">
import { ref, shallowRef, computed, watch, onMounted, onUnmounted } from 'vue';
import type { VodCategoryMeta, VodEpisode, VodItem, VodMetaDoc, VodSearchEntry } from '../types';
import { downloadText, formatChinaTime, loadVodMeta, loadVodSearchIndex, loadVodShard, vodHlsUrl } from '../api';
import PlayerLinks from './PlayerLinks.vue';
import AppSelect from './AppSelect.vue';

const props = defineProps<{
  closeSignal?: number;
}>();

const emit = defineEmits<{
  copy: [text: string, label: string];
  'drawer-open': [open: boolean];
  'meta-loaded': [meta: VodMetaDoc];
}>();
const vodMeta = ref<VodMetaDoc | null>(null);
const loadingMeta = ref(true);
const loadErr = ref('');
const activeCatId = ref('');
const loadedCatId = ref('');
const shardItems = shallowRef<VodItem[]>([]);
const loadingShard = ref(false);
const shardError = ref('');
const pendingResultId = ref('');
let shardRequest = 0;
let disposed = false;

const searchScope = ref<'auto' | 'global' | 'category'>('auto');
const searchIndex = shallowRef<VodSearchEntry[] | null>(null);
const loadingIndex = ref(false);
const indexError = ref('');

const query = ref('');
const yearFilter = ref('全部');
const onlyPlayable = ref(true);
const only4K = ref(false);
const onlyHighScore = ref(false);
const sortOrder = ref<'default' | 'year' | 'score'>('default');
const sortOptions = [
  { value: 'default', label: '默认排序' },
  { value: 'year', label: '最新年份' },
  { value: 'score', label: '最高评分' },
] as const;
const min4KKbps = 10000;
const minHighScore = 8;
const pageSize = 60;
const visibleLimit = ref(pageSize);

const selected = shallowRef<VodItem | null>(null);
const playerTargetIndex = ref(0);
const desktopMql = window.matchMedia('(min-width: 1120px)');
const isDesktop = ref(desktopMql.matches);
function onVp() {
  isDesktop.value = desktopMql.matches;
}


const activeCat = computed(() => vodMeta.value?.categories.find((c) => c.id === activeCatId.value) || null);
const trimmedQuery = computed(() => query.value.trim());
const queryTokens = computed(() => trimmedQuery.value.toLowerCase().split(/\s+/).filter(Boolean));
const useGlobalSearch = computed(() => Boolean(vodMeta.value?.searchIndex) && (
  searchScope.value === 'global' || (searchScope.value === 'auto' && trimmedQuery.value !== '')
));

function toggleSearchScope() {
  searchScope.value = useGlobalSearch.value ? (trimmedQuery.value ? 'category' : 'auto') : 'global';
}

const years = computed(() => {
  const set = new Set<string>();
  if (useGlobalSearch.value) {
    for (const entry of searchIndex.value ?? []) {
      if (/^\d{4}$/.test(entry[4])) set.add(entry[4]);
    }
  } else {
    for (const it of shardItems.value) {
      if (it.year && /^\d{4}$/.test(it.year)) set.add(it.year);
    }
  }
  return Array.from(set).sort().reverse();
});
const yearOptions = computed(() => {
  const options = [{ value: '全部', label: '全部年份' }];
  if (yearFilter.value !== '全部' && !years.value.includes(yearFilter.value)) {
    options.push({ value: yearFilter.value, label: yearFilter.value });
  }
  for (const year of years.value) options.push({ value: year, label: year });
  return options;
});

function itemHasUrl(it: VodItem): boolean {
  if (it.urls && it.urls.length > 0) return true;
  if (it.episodes && it.episodes.some((e) => e.urls && e.urls.length > 0)) return true;
  return false;
}

function primaryPlayUrl(it: VodItem): string | null {
  const node = vodMeta.value?.vodNode || 'http://172.16.149.21:9090';
  if (it.urls?.length) return vodHlsUrl(node, it.urls[0]);
  const ep = it.episodes?.find((e) => e.urls?.length);
  if (ep) return vodHlsUrl(node, ep.urls[0]);
  return null;
}

function formatDuration(sec?: string): string {
  if (!sec) return '';
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return '';
  const mins = Math.round(n / 60);
  if (mins >= 60) return `${Math.floor(mins / 60)}时${mins % 60}分`;
  return `${mins}分钟`;
}

function playKbps(playId: string): number {
  return Number(playId.match(/_(\d+)$/)?.[1] ?? 0);
}

function has4K(name: string, category: string, maxKbps: number): boolean {
  return maxKbps >= min4KKbps || /4k/i.test(name) || /4k/i.test(category);
}

function itemHas4K(it: VodItem): boolean {
  if (has4K(it.name, it.cat, it.maxKbps ?? 0)) return true;
  if (it.maxKbps !== undefined || vodMeta.value?.searchIndex) return false;
  // Older shards lack maxKbps. Inspect their IDs only when evaluating the 4K filter.
  const is4KId = (id: string) => playKbps(id) >= min4KKbps;
  return it.urls.some(is4KId) || Boolean(it.episodes?.some((ep) => ep.urls.some(is4KId)));
}

function bitrateLabel(playId: string): string {
  const k = playKbps(playId);
  if (!k) return '默认';
  if (k >= min4KKbps) return `4K · ${Math.round(k / 1000)}M`;
  if (k >= 4000) return `1080P · ${(k / 1000).toFixed(1)}M`;
  if (k >= 1500) return `720P · ${(k / 1000).toFixed(1)}M`;
  return `标清 · ${k}K`;
}

function episodePlayUrl(ep: VodEpisode): string | null {
  if (!ep.urls?.length) return null;
  return vodHlsUrl(vodMeta.value?.vodNode || 'http://172.16.149.21:9090', ep.urls[0]);
}

function m3uLabel(text: string, attribute = false): string {
  const line = text.replace(/[\r\n]+/g, ' ');
  return attribute ? line.replace(/"/g, "'") : line;
}

function buildVodM3u(it: VodItem): string {
  const node = vodMeta.value?.vodNode || 'http://172.16.149.21:9090';
  const lines = ['#EXTM3U'];
  if (it.episodes?.length) {
    const group = m3uLabel(it.name, true);
    for (const ep of it.episodes) {
      if (!ep.urls.length) continue;
      const title = ep.name.includes(it.name) ? ep.name : `${it.name} ${ep.name}`;
      lines.push(`#EXTINF:-1 group-title="${group}",${m3uLabel(title)}`);
      lines.push(vodHlsUrl(node, ep.urls[0]));
    }
  }
  if (lines.length === 1 && it.urls.length) {
    lines.push(`#EXTINF:-1 group-title="${m3uLabel(it.cat, true)}",${m3uLabel(it.name)}`);
    lines.push(vodHlsUrl(node, it.urls[0]));
  }
  return lines.join('\n') + '\n';
}

function downloadVodPlaylist(it: VodItem) {
  const name = it.name.replace(/[\\/:*?"<>|\r\n]/g, '_');
  downloadText(`${name}.m3u`, buildVodM3u(it), 'audio/x-mpegurl');
}

const playerTargets = computed(() => {
  const it = selected.value;
  if (!it) return [];
  const targets: { pid: string; label: string }[] = [];
  for (const ep of it.episodes ?? []) {
    if (ep.urls.length) targets.push({ pid: ep.urls[0], label: ep.name });
  }
  for (const pid of it.urls) {
    targets.push({ pid, label: `${it.name} · ${bitrateLabel(pid)}` });
  }
  return targets;
});
const playerOptions = computed(() => playerTargets.value.map(({ label }, value) => ({ label, value })));

const playerUrl = computed(() => {
  const target = playerTargets.value[playerTargetIndex.value];
  return target && vodMeta.value ? vodHlsUrl(vodMeta.value.vodNode, target.pid) : '';
});

function matchesQuery(haystack: string, tokens: string[]): boolean {
  const text = haystack.toLowerCase();
  for (const token of tokens) if (!text.includes(token)) return false;
  return true;
}

function sortResults<T>(list: T[], year: (it: T) => string | undefined, score: (it: T) => string | undefined): T[] {
  if (sortOrder.value === 'year') {
    list.sort((a, b) => (Number(year(b)) || 0) - (Number(year(a)) || 0));
  } else if (sortOrder.value === 'score') {
    list.sort((a, b) => (Number(score(b)) || 0) - (Number(score(a)) || 0));
  }
  return list;
}

const filteredItems = computed(() => {
  if (loadedCatId.value !== activeCatId.value) return [];
  const out: VodItem[] = [];
  const tokens = queryTokens.value;
  for (const it of shardItems.value) {
    if (onlyPlayable.value && !itemHasUrl(it)) continue;
    if (yearFilter.value !== '全部' && it.year !== yearFilter.value) continue;
    if (only4K.value && !itemHas4K(it)) continue;
    if (onlyHighScore.value && !(Number(it.score) >= minHighScore)) continue;
    if (tokens.length && !matchesQuery(`${it.name} ${it.id} ${it.actors ?? ''} ${it.director ?? ''} ${it.genre ?? ''} ${it.sub ?? ''}`, tokens)) continue;
    out.push(it);
  }
  return sortResults(out, (it) => it.year, (it) => it.score);
});

function categoryFor(entry: VodSearchEntry): VodCategoryMeta | undefined {
  return vodMeta.value?.categories[entry[2]];
}

const filteredSearch = computed(() => {
  const out: VodSearchEntry[] = [];
  const tokens = queryTokens.value;
  for (const entry of searchIndex.value ?? []) {
    const [id, name, , , year, score, hasUrl, maxKbps, terms] = entry;
    if (onlyPlayable.value && !hasUrl) continue;
    if (yearFilter.value !== '全部' && year !== yearFilter.value) continue;
    if (only4K.value && !has4K(name, categoryFor(entry)?.name ?? '', maxKbps)) continue;
    if (onlyHighScore.value && !(Number(score) >= minHighScore)) continue;
    if (tokens.length && !matchesQuery(`${name} ${id} ${terms ?? ''}`, tokens)) continue;
    out.push(entry);
  }
  return sortResults(out, (it) => it[4], (it) => it[5]);
});

const visibleItems = computed(() => filteredItems.value.slice(0, visibleLimit.value));
const visibleSearch = computed(() => filteredSearch.value.slice(0, visibleLimit.value));
const resultCount = computed(() => (useGlobalSearch.value ? filteredSearch.value : filteredItems.value).length);
const totalCount = computed(() => useGlobalSearch.value ? vodMeta.value?.totalItems ?? 0 : activeCat.value?.count ?? 0);

watch([() => useGlobalSearch.value ? '' : activeCatId.value, trimmedQuery, useGlobalSearch, yearFilter, onlyPlayable, only4K, onlyHighScore, sortOrder], () => {
  visibleLimit.value = pageSize;
});

watch(trimmedQuery, (text) => {
  if (!text && searchScope.value === 'category') searchScope.value = 'auto';
});

watch(
  () => props.closeSignal,
  () => {
    selected.value = null;
  }
);

watch(
  selected,
  (val) => {
    playerTargetIndex.value = 0;
    emit('drawer-open', Boolean(val));
  },
  { immediate: true }
);

watch(() => useGlobalSearch.value ? null : filteredItems.value, (list) => {
  if (list && isDesktop.value && selected.value && !list.some((it) => it.id === selected.value?.id)) {
    selected.value = list[0] ?? null;
  }
});

async function showCategory(cat: VodCategoryMeta, resultId = '') {
  const request = ++shardRequest;
  activeCatId.value = cat.id;
  pendingResultId.value = resultId;
  shardError.value = '';
  selected.value = null;
  try {
    if (loadedCatId.value !== cat.id) {
      loadingShard.value = true;
      const list = await loadVodShard(cat.shard, cat.rev);
      if (request !== shardRequest) return;
      shardItems.value = list;
      loadedCatId.value = cat.id;
    }
    if (resultId) {
      if (!useGlobalSearch.value) return;
      selected.value = shardItems.value.find((it) => it.id === resultId) ?? null;
      if (!selected.value) shardError.value = '该影片已不在此栏目，请刷新页面后重试。';
    } else if (isDesktop.value && !useGlobalSearch.value) {
      selected.value = filteredItems.value[0] ?? null;
    }
  } catch {
    if (request === shardRequest && (resultId || !useGlobalSearch.value)) {
      shardError.value = '栏目加载失败，请重试。';
    }
  } finally {
    if (request === shardRequest) {
      loadingShard.value = false;
      pendingResultId.value = '';
    }
  }
}

function selectCategory(cat: VodCategoryMeta) {
  yearFilter.value = '全部';
  void showCategory(cat);
}

function openSearchResult(entry: VodSearchEntry) {
  const cat = categoryFor(entry);
  if (cat) void showCategory(cat, entry[0]);
}

async function fetchSearchIndex() {
  const index = vodMeta.value?.searchIndex;
  if (!index || searchIndex.value || loadingIndex.value) return;
  loadingIndex.value = true;
  indexError.value = '';
  try {
    const entries = await loadVodSearchIndex(index.url, index.rev);
    if (!disposed) searchIndex.value = entries;
  } catch {
    if (!disposed) indexError.value = '全库索引加载失败，请重试。';
  } finally {
    if (!disposed) loadingIndex.value = false;
  }
}

watch(useGlobalSearch, (enabled) => {
  selected.value = null;
  shardError.value = '';
  if (enabled) {
    void fetchSearchIndex();
  } else if (activeCat.value) {
    void showCategory(activeCat.value);
  }
});

async function initVod() {
  loadingMeta.value = true;
  loadErr.value = '';
  try {
    const m = await loadVodMeta();
    if (disposed) return;
    vodMeta.value = m;
    emit('meta-loaded', m);
    if (m.categories.length) {
      selectCategory(m.categories[0]);
    }
  } catch (e) {
    loadErr.value = e instanceof Error ? e.message : '点播片库数据暂未生成';
  } finally {
    loadingMeta.value = false;
  }
}

onMounted(() => {
  desktopMql.addEventListener('change', onVp);
  initVod();
});

onUnmounted(() => {
  disposed = true;
  shardRequest += 1;
  desktopMql.removeEventListener('change', onVp);
  emit('drawer-open', false);
});
</script>

<template>
  <section class="vod-root" aria-label="广电内网点播片库">
    <div v-if="loadingMeta" class="vod-placeholder">正在加载点播片库…</div>
    <div v-else-if="loadErr || !vodMeta" class="vod-error">
      <div style="font-weight:600;color:var(--danger);margin-bottom:6px;">点播片库暂不可用</div>
      <div style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">
        {{ loadErr || '请先在采集机运行 python3 update_pipeline.py vod crawl --export' }}
      </div>
      <button type="button" class="btn btn-primary" @click="initVod">重试</button>
    </div>

    <template v-else>
      <section class="search-section" aria-label="点播检索">
        <div class="search-box-wrap">
          <span class="search-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.35-4.35" />
            </svg>
          </span>
          <input
            v-model="query"
            type="search"
            class="search-input"
            :placeholder="useGlobalSearch ? '全库搜索片名、演员、导演、类型或资产 ID…' : '搜索片名、演员、导演、类型或资产 ID…'"
            aria-label="搜索点播片库"
            autocomplete="off"
          />
          <div class="search-right">
            <button v-if="query" type="button" class="btn btn-sm btn-ghost" @click="query = ''">清空</button>
          </div>
        </div>

        <div class="filter-bar">
          <div class="filter-group">
            <button
              v-if="vodMeta.searchIndex"
              type="button"
              class="chip"
              :class="{ active: useGlobalSearch }"
              :aria-pressed="useGlobalSearch"
              @click="toggleSearchScope"
            >
              全库搜索
            </button>
            <button type="button" class="chip" :class="{ active: onlyPlayable }" :aria-pressed="onlyPlayable" @click="onlyPlayable = !onlyPlayable">
              仅看有播放直链
            </button>
            <button type="button" class="chip" :class="{ active: only4K }" :aria-pressed="only4K" @click="only4K = !only4K">
              4K 片源
            </button>
            <button type="button" class="chip" :class="{ active: onlyHighScore }" :aria-pressed="onlyHighScore" @click="onlyHighScore = !onlyHighScore">
              高分 ≥ 8.0
            </button>
            <AppSelect v-model="yearFilter" label="选择年份" :options="yearOptions" grid />
            <AppSelect v-model="sortOrder" label="点播排序" :options="sortOptions" />
          </div>
          <div class="vod-meta-note">
            共 {{ vodMeta.totalItems.toLocaleString('zh-CN') }} 部（直链 {{ vodMeta.totalPlayable.toLocaleString('zh-CN') }}）·
            {{ vodMeta.totalEpisodes.toLocaleString('zh-CN') }} 集 · 更新于 {{ formatChinaTime(vodMeta.updatedAt) }}
          </div>
        </div>

        <div v-if="!useGlobalSearch" class="categories-strip vod-categories" role="tablist" aria-label="点播栏目">
          <button
            v-for="c in vodMeta.categories"
            :key="c.id"
            type="button"
            class="chip"
            :class="{ active: activeCatId === c.id }"
            role="tab"
            :aria-selected="activeCatId === c.id"
            @click="selectCategory(c)"
          >
            {{ c.name }} <span class="chip-count">{{ c.count.toLocaleString('zh-CN') }}</span>
          </button>
        </div>
      </section>

      <section class="workspace" :class="{ 'has-inspector': Boolean(selected) }">
        <div>
          <div class="list-header">
            <span>
              <strong>{{ useGlobalSearch ? '全库搜索' : (activeCat?.name || '点播片库') }}</strong> · 匹配
              <strong>{{ resultCount.toLocaleString('zh-CN') }}</strong> / {{ totalCount.toLocaleString('zh-CN') }} 部
            </span>
            <span class="hide-mobile">公共无账号直链，仅限广电内网播放器（VLC / PotPlayer / Infuse）观看</span>
          </div>

          <div v-if="useGlobalSearch ? loadingIndex : loadingShard" class="channel-list vod-list-status" role="status">
            {{ useGlobalSearch ? '正在加载全库索引…' : '正在载入栏目片单…' }}
          </div>
          <div v-else-if="useGlobalSearch ? indexError : shardError" class="channel-list vod-list-status" role="status">
            {{ useGlobalSearch ? indexError : shardError }}
            <button v-if="useGlobalSearch" type="button" class="btn btn-sm" @click="fetchSearchIndex">重试</button>
            <button v-else-if="activeCat" type="button" class="btn btn-sm" @click="showCategory(activeCat)">重试</button>
          </div>
          <div v-else-if="!resultCount" class="channel-list vod-list-status">
            没有符合条件的影片。
          </div>
          <div v-else-if="useGlobalSearch" class="channel-list" role="group" aria-label="全库搜索结果">
            <div v-if="shardError" class="vod-list-status" role="status">{{ shardError }}</div>
            <button
              v-for="entry in visibleSearch"
              :key="entry[0]"
              type="button"
              class="vod-row vod-result"
              :class="{ selected: selected?.id === entry[0] }"
              :aria-busy="pendingResultId === entry[0]"
              @click="openSearchResult(entry)"
            >
              <span class="vod-badge-col">
                <span class="tag" :class="{ 'tag-accent': entry[3] }">{{ entry[3] ? '剧集' : '单集' }}</span>
              </span>
              <span class="ch-main">
                <span class="ch-name-line">
                  <span class="ch-name" :title="entry[1]">{{ entry[1] }}</span>
                  <span v-if="entry[5]" class="tag tag-4k">{{ entry[5] }}</span>
                  <span v-if="entry[4]" class="tag">{{ entry[4] }}</span>
                  <span v-if="has4K(entry[1], categoryFor(entry)?.name ?? '', entry[7])" class="tag tag-4k">4K</span>
                  <span v-if="entry[6]" class="tag tag-ok">HLS</span>
                </span>
                <span class="ch-sub">{{ categoryFor(entry)?.name }}</span>
              </span>
              <span class="tag">{{ pendingResultId === entry[0] ? '正在加载…' : '详情' }}</span>
            </button>
          </div>
          <div v-else class="channel-list" role="list">
            <div
              v-for="it in visibleItems"
              :key="it.id"
              class="vod-row"
              :class="{ selected: selected?.id === it.id }"
              role="listitem"
              @click="selected = it"
            >
              <div class="vod-badge-col">
                <span class="tag" :class="it.type === 'series' ? 'tag-accent' : ''">
                  {{ it.type === 'series' ? (it.epCount ? `${it.epCount}集` : '剧集') : '单集' }}
                </span>
              </div>
              <div class="ch-main">
                <div class="ch-name-line">
                  <span class="ch-name" :title="it.name">{{ it.name }}</span>
                  <span v-if="it.score" class="tag tag-4k">{{ it.score }}</span>
                  <span v-if="it.year" class="tag">{{ it.year }}</span>
                  <span v-if="has4K(it.name, it.cat, it.maxKbps ?? 0) || only4K" class="tag tag-4k">4K</span>
                  <span v-if="itemHasUrl(it)" class="tag tag-ok">HLS</span>
                </div>
                <div class="ch-sub">
                  <span v-if="it.genre">{{ it.genre }}</span>
                  <span v-if="it.actors" class="vod-actors-ellipsis">{{ it.actors }}</span>
                  <span v-else-if="it.sub">{{ it.sub }}</span>
                </div>
              </div>
              <div class="ch-actions" @click.stop>
                <button
                  v-if="primaryPlayUrl(it)"
                  type="button"
                  class="btn btn-sm btn-primary"
                  @click="emit('copy', primaryPlayUrl(it)!, `${it.name} 播放直链`)"
                >
                  复制直链
                </button>
                <span v-else class="tag">无直链</span>
              </div>
            </div>
          </div>

          <div v-if="visibleLimit < resultCount" style="text-align:center;margin-top:14px;">
            <button type="button" class="btn" @click="visibleLimit += pageSize">
              加载更多（剩余 {{ (resultCount - visibleLimit).toLocaleString('zh-CN') }} 部）
            </button>
          </div>
        </div>

        <Transition name="drawer-slide">
          <div v-if="selected" class="inspector-shell">
            <div class="inspector-backdrop" @click="selected = null" @wheel.prevent @touchmove.prevent />
            <aside class="inspector" role="dialog" aria-label="点播详情">
              <div class="inspector-head">
                <div class="inspector-title-wrap">
                  <div class="inspector-title">{{ selected.name }}</div>
                  <div class="inspector-sub">
                    {{ selected.cat }}
                    <template v-if="selected.year"> · {{ selected.year }}</template>
                    <template v-if="selected.score"> · 评分 {{ selected.score }}</template>
                    <template v-if="formatDuration(selected.dur)"> · {{ formatDuration(selected.dur) }}</template>
                  </div>
                </div>
                <button type="button" class="btn btn-sm" @click="selected = null">关闭</button>
              </div>

              <div class="inspector-body">
                <div v-if="selected.intro || selected.actors || selected.director || selected.genre" class="field-block">
                  <div v-if="selected.genre" class="vod-meta-line"><strong>类型：</strong>{{ selected.genre }}</div>
                  <div v-if="selected.director" class="vod-meta-line"><strong>导演：</strong>{{ selected.director }}</div>
                  <div v-if="selected.actors" class="vod-meta-line"><strong>主演：</strong>{{ selected.actors }}</div>
                  <p v-if="selected.intro" class="vod-intro">{{ selected.intro }}</p>
                </div>

                <div v-if="playerUrl" class="field-block">
                  <div class="field-label">播放与播放列表</div>
                  <AppSelect v-if="playerTargets.length > 1" v-model="playerTargetIndex" label="选择播放源" variant="field" :options="playerOptions" />
                  <PlayerLinks :url="playerUrl" />
                  <div class="vod-playlist-actions">
                    <button
                      v-if="selected.episodes?.length"
                      type="button"
                      class="btn btn-sm"
                      @click="emit('copy', buildVodM3u(selected), `${selected.name} 全集 M3U`)"
                    >
                      复制全集 M3U
                    </button>
                    <button type="button" class="btn btn-sm" @click="downloadVodPlaylist(selected)">
                      {{ selected.episodes?.length ? '下载全集 M3U' : '下载 M3U' }}
                    </button>
                  </div>
                </div>

                <!-- Single-file movie HLS URLs -->
                <div v-if="selected.urls.length" class="field-block">
                  <div class="field-label">
                    <span>内网 HLS 播放直链（{{ selected.urls.length }} 档码率）</span>
                    <span class="tag tag-ok">无个人账号</span>
                  </div>
                  <div style="display:flex;flex-direction:column;gap:8px;">
                    <div
                      v-for="pid in selected.urls"
                      :key="pid"
                      class="vod-url-row"
                    >
                      <div style="min-width:0;flex:1;">
                        <div style="font-size:11.5px;font-weight:600;color:var(--text-secondary);margin-bottom:2px;">
                          {{ bitrateLabel(pid) }}
                        </div>
                        <div class="code-text">{{ vodHlsUrl(vodMeta.vodNode, pid) }}</div>
                      </div>
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        @click="emit('copy', vodHlsUrl(vodMeta.vodNode, pid), `${selected.name} (${bitrateLabel(pid)})`)"
                      >
                        复制
                      </button>
                    </div>
                  </div>
                </div>

                <!-- Series episodes -->
                <div v-if="selected.episodes?.length" class="field-block">
                  <div class="field-label">
                    <span>分集直链（共 {{ selected.episodes.length }} 集）</span>
                  </div>
                  <div class="vod-ep-list">
                    <div v-for="ep in selected.episodes" :key="ep.id" class="vod-ep-item">
                      <div style="min-width:0;flex:1;">
                        <div class="vod-ep-name" :title="ep.name">{{ ep.name }}</div>
                        <div v-if="ep.urls.length" class="vod-ep-sub">{{ bitrateLabel(ep.urls[0]) }}</div>
                      </div>
                      <button
                        v-if="episodePlayUrl(ep)"
                        type="button"
                        class="btn btn-sm btn-primary"
                        @click="emit('copy', episodePlayUrl(ep)!, `${ep.name} 播放直链`)"
                      >
                        复制
                      </button>
                      <span v-else class="tag">无直链</span>
                    </div>
                  </div>
                </div>

                <div class="field-block" style="font-size:12px;color:var(--text-muted);">
                  <div>资产 ID：<span style="font-family:var(--mono);color:var(--text-secondary);">{{ selected.id }}</span></div>
                  <div v-if="selected.pid">供应商 ID：<span style="font-family:var(--mono);color:var(--text-secondary);">{{ selected.pid }}</span></div>
                </div>
              </div>
            </aside>
          </div>
        </Transition>
      </section>
    </template>
  </section>
</template>

<style scoped>
.vod-list-status {
  padding: 24px 16px;
  text-align: center;
  color: var(--text-muted);
}

.vod-result {
  width: 100%;
  border: 0;
  border-bottom: 1px solid var(--border);
  text-align: left;
}

.vod-result:where(:not(:hover, .selected)) {
  background: transparent;
}

.vod-result:last-child {
  border-bottom: 0;
}

.vod-result:focus-visible {
  outline-offset: -2px;
}

.vod-categories {
  flex-wrap: wrap;
  overflow: visible;
}

.vod-playlist-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 8px;
}

@media (max-width: 760px) {
  .vod-row {
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 8px;
    padding: 10px 12px;
  }

  .ch-name-line {
    flex-wrap: wrap;
    gap: 4px;
  }

  .ch-name {
    flex: 0 1 100%;
  }
}
</style>
