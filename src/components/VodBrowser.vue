<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import type { VodEpisode, VodItem, VodMetaDoc } from '../types';
import { formatChinaTime, loadVodMeta, loadVodShard, vodHlsUrl } from '../api';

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
const shardItems = ref<VodItem[]>([]);
const loadingShard = ref(false);

const query = ref('');
const yearFilter = ref('全部');
const yearMenuOpen = ref(false);
const yearMenuRef = ref<HTMLElement | null>(null);
const onlyPlayable = ref(true);
const pageSize = 60;
const visibleLimit = ref(pageSize);

const selected = ref<VodItem | null>(null);
const isDesktop = ref(typeof window !== 'undefined' ? window.matchMedia('(min-width: 1120px)').matches : true);
const desktopMql = window.matchMedia('(min-width: 1120px)');
function onVp() {
  isDesktop.value = desktopMql.matches;
}

function pickYear(y: string) {
  yearFilter.value = y;
  yearMenuOpen.value = false;
}

function onDocClick(e: MouseEvent) {
  if (!yearMenuOpen.value) return;
  const el = yearMenuRef.value;
  if (el && e.target instanceof Node && !el.contains(e.target)) {
    yearMenuOpen.value = false;
  }
}

function onDocKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && yearMenuOpen.value) {
    yearMenuOpen.value = false;
  }
}

const activeCat = computed(() => vodMeta.value?.categories.find((c) => c.id === activeCatId.value) || null);

const years = computed(() => {
  const set = new Set<string>();
  for (const it of shardItems.value) {
    if (it.year && /^\d{4}$/.test(it.year)) set.add(it.year);
  }
  return ['全部', ...Array.from(set).sort().reverse().slice(0, 12)];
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

function bitrateLabel(playId: string): string {
  const m = playId.match(/_(\d+)$/);
  if (!m) return '默认';
  const k = Number(m[1]);
  if (k >= 10000) return `4K · ${Math.round(k / 1000)}M`;
  if (k >= 4000) return `1080P · ${(k / 1000).toFixed(1)}M`;
  if (k >= 1500) return `720P · ${(k / 1000).toFixed(1)}M`;
  return `标清 · ${k}K`;
}

function episodePlayUrl(ep: VodEpisode): string | null {
  if (!ep.urls?.length) return null;
  return vodHlsUrl(vodMeta.value?.vodNode || 'http://172.16.149.21:9090', ep.urls[0]);
}

function buildSeriesM3u(it: VodItem): string {
  const node = vodMeta.value?.vodNode || 'http://172.16.149.21:9090';
  const lines = ['#EXTM3U'];
  if (it.episodes?.length) {
    for (const ep of it.episodes) {
      if (!ep.urls?.length) continue;
      const title = ep.name.includes(it.name) ? ep.name : `${it.name} ${ep.name}`;
      lines.push(`#EXTINF:-1 group-title="${it.name}",${title}`);
      lines.push(vodHlsUrl(node, ep.urls[0]));
    }
  } else if (it.urls?.length) {
    lines.push(`#EXTINF:-1 group-title="${it.cat}",${it.name}`);
    lines.push(vodHlsUrl(node, it.urls[0]));
  }
  return lines.join('\n') + '\n';
}

const filteredItems = computed(() => {
  const q = query.value.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const out: VodItem[] = [];
  for (const it of shardItems.value) {
    if (onlyPlayable.value && !itemHasUrl(it)) continue;
    if (yearFilter.value !== '全部' && it.year !== yearFilter.value) continue;
    if (tokens.length) {
      const hay = `${it.name} ${it.actors || ''} ${it.director || ''} ${it.genre || ''} ${it.sub || ''} ${it.id}`.toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) continue;
    }
    out.push(it);
  }
  return out;
});

const visibleItems = computed(() => filteredItems.value.slice(0, visibleLimit.value));

watch([activeCatId, query, yearFilter, onlyPlayable], () => {
  visibleLimit.value = pageSize;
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
    emit('drawer-open', Boolean(val));
  },
  { immediate: true }
);

watch(filteredItems, (list) => {
  if (isDesktop.value && selected.value && list.length && !list.some((x) => x.id === selected.value?.id)) {
    selected.value = list[0];
  }
});

async function selectCategory(catId: string) {
  if (!vodMeta.value) return;
  const cat = vodMeta.value.categories.find((c) => c.id === catId);
  if (!cat) return;
  activeCatId.value = catId;
  yearFilter.value = '全部';
  loadingShard.value = true;
  try {
    const list = await loadVodShard(cat.shard, cat.rev);
    shardItems.value = list;
    if (isDesktop.value && list.length) {
      selected.value = list.find(itemHasUrl) || list[0];
    } else if (!isDesktop.value) {
      selected.value = null;
    }
  } catch {
    shardItems.value = [];
  } finally {
    loadingShard.value = false;
  }
}

async function initVod() {
  loadingMeta.value = true;
  loadErr.value = '';
  try {
    const m = await loadVodMeta();
    vodMeta.value = m;
    emit('meta-loaded', m);
    if (m.categories.length) {
      await selectCategory(m.categories[0].id);
    }
  } catch (e) {
    loadErr.value = e instanceof Error ? e.message : '点播片库数据暂未生成';
  } finally {
    loadingMeta.value = false;
  }
}

onMounted(() => {
  desktopMql.addEventListener('change', onVp);
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKeydown);
  initVod();
});

onUnmounted(() => {
  desktopMql.removeEventListener('change', onVp);
  document.removeEventListener('click', onDocClick);
  document.removeEventListener('keydown', onDocKeydown);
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
            placeholder="搜索片名、演员、导演、类型或资产 ID（仅限广电内网观看）…"
            autocomplete="off"
          />
          <div class="search-right">
            <button v-if="query" type="button" class="btn btn-sm btn-ghost" @click="query = ''">清空</button>
          </div>
        </div>

        <div class="filter-bar">
          <div class="filter-group">
            <button type="button" class="chip" :class="{ active: onlyPlayable }" @click="onlyPlayable = !onlyPlayable">
              仅看有播放直链
            </button>
            <div ref="yearMenuRef" class="year-dropdown" :class="{ open: yearMenuOpen }">
              <button
                type="button"
                class="chip year-trigger"
                :class="{ active: yearFilter !== '全部' }"
                aria-haspopup="listbox"
                :aria-expanded="yearMenuOpen"
                @click.stop="yearMenuOpen = !yearMenuOpen"
              >
                <span>{{ yearFilter === '全部' ? '全部年份' : `${yearFilter} 年` }}</span>
                <svg class="year-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              <Transition name="dropdown-pop">
                <div v-if="yearMenuOpen" class="year-popover" role="listbox" aria-label="选择年份">
                  <button
                    v-for="y in years"
                    :key="y"
                    type="button"
                    class="year-option"
                    :class="{ active: yearFilter === y, 'is-all': y === '全部' }"
                    role="option"
                    :aria-selected="yearFilter === y"
                    @click="pickYear(y)"
                  >
                    <span>{{ y === '全部' ? '全部年份' : `${y} 年` }}</span>
                    <svg v-if="yearFilter === y" class="year-check" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  </button>
                </div>
              </Transition>
            </div>
          </div>
          <div class="vod-meta-note">
            共 {{ vodMeta.totalItems.toLocaleString('zh-CN') }} 部（直链 {{ vodMeta.totalPlayable.toLocaleString('zh-CN') }}）·
            {{ vodMeta.totalEpisodes.toLocaleString('zh-CN') }} 集 · 更新于 {{ formatChinaTime(vodMeta.updatedAt) }}
          </div>
        </div>

        <div class="categories-strip" role="tablist" aria-label="点播栏目">
          <button
            v-for="c in vodMeta.categories"
            :key="c.id"
            type="button"
            class="chip"
            :class="{ active: activeCatId === c.id }"
            @click="selectCategory(c.id)"
          >
            {{ c.name }} <span class="chip-count">{{ c.count.toLocaleString('zh-CN') }}</span>
          </button>
        </div>
      </section>

      <section class="workspace" :class="{ 'has-inspector': Boolean(selected) }">
        <div>
          <div class="list-header">
            <span>
              <strong>{{ activeCat?.name || '点播片库' }}</strong> · 匹配
              <strong>{{ filteredItems.length.toLocaleString('zh-CN') }}</strong> / {{ shardItems.length.toLocaleString('zh-CN') }} 部
            </span>
            <span class="hide-mobile">公共无账号直链，仅限广电内网播放器（VLC / PotPlayer / Infuse）观看</span>
          </div>

          <div v-if="loadingShard" class="channel-list" style="padding:44px 20px;text-align:center;color:var(--text-muted);">
            正在载入栏目片单…
          </div>
          <div v-else-if="!visibleItems.length" class="channel-list" style="padding:44px 20px;text-align:center;color:var(--text-muted);">
            没有符合条件的影片。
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

          <div v-if="visibleLimit < filteredItems.length" style="text-align:center;margin-top:14px;">
            <button type="button" class="btn" @click="visibleLimit += pageSize">
              加载更多（剩余 {{ (filteredItems.length - visibleLimit).toLocaleString('zh-CN') }} 部）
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
                <div v-if="selected.intro || selected.actors || selected.director" class="field-block">
                  <div v-if="selected.genre" class="vod-meta-line"><strong>类型：</strong>{{ selected.genre }}</div>
                  <div v-if="selected.director" class="vod-meta-line"><strong>导演：</strong>{{ selected.director }}</div>
                  <div v-if="selected.actors" class="vod-meta-line"><strong>主演：</strong>{{ selected.actors }}</div>
                  <p v-if="selected.intro" class="vod-intro">{{ selected.intro }}</p>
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
                    <button
                      type="button"
                      class="btn btn-sm"
                      @click="emit('copy', buildSeriesM3u(selected), `${selected.name} 全集 M3U`)"
                    >
                      复制全集 M3U
                    </button>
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
