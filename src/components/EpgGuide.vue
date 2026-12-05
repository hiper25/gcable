<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { loadEpgToday, replayUrl } from '../api';
import type { ChannelItem, EpgTodayEntry } from '../types';
import AppSelect from './AppSelect.vue';

const props = defineProps<{ channels: ChannelItem[]; rev: string }>();
const emit = defineEmits<{
  open: [channel: ChannelItem];
  copy: [text: string, label: string];
}>();

const PAGE_SIZE = 30;
const DAY = 86400;
const CHINA_OFFSET = 8 * 3600;
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const statuses = [
  { id: 'all', label: '全部' },
  { id: 'live', label: '播出中' },
  { id: 'upcoming', label: '即将播出' },
  { id: 'replay', label: '可回看' },
] as const;

const view = ref<'overview' | 'search'>('overview');
const category = ref('');
const query = ref('');
const status = ref<(typeof statuses)[number]['id']>('all');
const limit = ref(PAGE_SIZE);
const now = ref(Date.now() / 1000);
const today = computed(() => Math.floor((now.value + CHINA_OFFSET) / DAY) * DAY - CHINA_OFFSET);
const rows = shallowRef<EpgTodayEntry[]>([]);
const loading = ref(false);
const failed = ref(false);
let request = 0;
let timer: number | undefined;

function updateClock() {
  now.value = Date.now() / 1000;
}

function startClock() {
  updateClock();
  if (timer === undefined) timer = window.setInterval(updateClock, 10000);
}

function stopClock() {
  if (timer !== undefined) {
    window.clearInterval(timer);
    timer = undefined;
  }
}

onMounted(startClock);
onActivated(startClock);
onDeactivated(stopClock);
onUnmounted(() => {
  stopClock();
  ++request;
});

async function load() {
  const id = ++request;
  loading.value = true;
  failed.value = false;
  rows.value = [];
  limit.value = PAGE_SIZE;
  try {
    const entries = await loadEpgToday(props.rev);
    if (id === request) rows.value = entries;
  } catch {
    if (id === request) failed.value = true;
  } finally {
    if (id === request) loading.value = false;
  }
}

watch(() => props.rev, load, { immediate: true });
watch([view, category, query, status], () => { limit.value = PAGE_SIZE; });

const byChannel = computed(() => new Map(props.channels.map(channel => [channel.id, channel])));
const inWindow = computed(() => {
  const start = today.value;
  const end = start + 2 * DAY;
  return rows.value.filter(p => p.e > start && p.s < end && byChannel.value.has(p.c));
});
const categories = computed(() => {
  const scheduled = new Set(inWindow.value.map(p => p.c));
  return [...new Set(props.channels.filter(channel => scheduled.has(channel.id)).map(channel => channel.cat))];
});
watch(categories, (values) => {
  if (category.value && !values.includes(category.value)) category.value = '';
});

function isLive(p: EpgTodayEntry, at: number) {
  return p.s <= at && at < p.e;
}

function getReplayBase(p: EpgTodayEntry, channel: ChannelItem, at: number) {
  if (p.r === 1 && p.e <= at && p.s >= at - 14 * DAY && channel.gudou?.ok) {
    return channel.gudou.url;
  }
  return null;
}

function copyReplay(p: EpgTodayEntry, channel: ChannelItem) {
  const base = getReplayBase(p, channel, Date.now() / 1000);
  const url = base && replayUrl(base, p.s, p.e);
  if (url) emit('copy', url, `14天回看直链：${p.t}`);
}

const overview = computed(() => {
  if (view.value !== 'overview') return [];
  const at = now.value;
  const schedule = new Map<string, { current?: EpgTodayEntry; next?: EpgTodayEntry }>();
  for (const p of inWindow.value) {
    if (p.e <= at) continue;
    let slot = schedule.get(p.c);
    if (!slot) {
      slot = {};
      schedule.set(p.c, slot);
    }
    if (isLive(p, at)) slot.current = p;
    else if (!slot.next) slot.next = p;
  }
  return props.channels.flatMap(channel => {
    const slot = schedule.get(channel.id);
    return slot?.current && (!category.value || channel.cat === category.value)
      ? [{ channel, current: slot.current, next: slot.next }]
      : [];
  });
});

const titleMatches = computed(() => {
  if (view.value !== 'search') return [];
  const terms = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return inWindow.value;
  return inWindow.value.filter(p => {
    const title = p.t.toLowerCase();
    return terms.every(term => title.includes(term));
  });
});

const results = computed(() => {
  const at = now.value;
  const filter = status.value;
  if (filter === 'all') return titleMatches.value;
  return titleMatches.value.filter(p => {
    if (filter === 'live') return isLive(p, at);
    if (filter === 'upcoming') return p.s > at;
    return !!getReplayBase(p, byChannel.value.get(p.c)!, at);
  });
});
const visibleResults = computed(() => results.value.slice(0, limit.value).map(p => {
  const channel = byChannel.value.get(p.c)!;
  return { p, channel, replay: !!getReplayBase(p, channel, now.value), live: isLive(p, now.value) };
}));
const visibleOverview = computed(() => overview.value.slice(0, limit.value));
const resultCount = computed(() => view.value === 'overview' ? overview.value.length : results.value.length);

function formatRange(p: EpgTodayEntry) {
  const start = p.s * 1000;
  const end = p.e * 1000;
  const sameDate = Math.floor((p.s + CHINA_OFFSET) / DAY) === Math.floor((p.e + CHINA_OFFSET) / DAY);
  return `${dateTime.format(start)} – ${(sameDate ? clock : dateTime).format(end)}`;
}
</script>

<template>
  <section class="guide" aria-label="节目单" :aria-busy="loading">
    <header class="guide-header">
      <div class="guide-title-group">
        <h2>节目单</h2>
        <span class="guide-meta">今天和明天 · 北京时间</span>
      </div>
      <div class="view-tabs" role="tablist" aria-label="节目单视图">
        <button type="button" class="view-tab" role="tab" :class="{ active: view === 'overview' }"
          :aria-selected="view === 'overview'" @click="view = 'overview'">频道概览</button>
        <button type="button" class="view-tab" role="tab" :class="{ active: view === 'search' }"
          :aria-selected="view === 'search'" @click="view = 'search'">节目搜索</button>
      </div>
    </header>

    <p v-if="loading" class="guide-meta" role="status">正在加载节目单…</p>
    <div v-else-if="failed" class="guide-controls">
      <span class="guide-meta" role="status">节目单加载失败。</span>
      <button type="button" class="btn btn-sm" @click="load">重试</button>
    </div>
    <p v-else-if="!inWindow.length" class="guide-meta" role="status">暂无今天或明天的节目。</p>
    <template v-else>
      <template v-if="view === 'overview'">
        <div class="guide-controls">
          <span class="strip-label">频道分类</span>
          <AppSelect v-model="category" label="频道分类" :options="[{ value: '', label: '全部分类' }, ...categories.map((name) => ({ value: name, label: name }))]" />
        </div>
        <p v-if="!overview.length" class="guide-meta" role="status">这个分类暂无正在播出的节目。</p>
        <ul v-else class="guide-grid">
          <li v-for="{ channel, current, next } in visibleOverview" :key="channel.id">
            <button type="button" class="guide-card" @click="emit('open', channel)">
              <span class="guide-channel">{{ channel.name }}</span>
              <span class="guide-programme">
                <span class="tag tag-accent">播出中</span>
                <strong>{{ current.t }}</strong>
                <span class="guide-meta">{{ formatRange(current) }}</span>
                <progress class="guide-progress" :value="now - current.s" :max="current.e - current.s" :aria-label="`${current.t}的播出进度`" />
              </span>
              <span v-if="next" class="guide-programme">
                <span class="guide-meta">接下来</span>
                <strong>{{ next.t }}</strong>
                <span class="guide-meta">{{ formatRange(next) }}</span>
              </span>
              <span v-else class="guide-meta">暂无后续节目</span>
            </button>
          </li>
        </ul>
      </template>

      <template v-else>
        <input v-model="query" class="search-input guide-search" type="search" aria-label="搜索节目名称"
          placeholder="搜索节目名称，多个关键词用空格分隔" />
        <div class="guide-controls" role="group" aria-label="节目状态">
          <button v-for="option in statuses" :key="option.id" type="button" class="chip"
            :class="{ active: status === option.id }" :aria-pressed="status === option.id"
            @click="status = option.id">{{ option.label }}</button>
        </div>
        <p v-if="!results.length" class="guide-meta" role="status">没有符合条件的节目。</p>
        <ul v-else class="guide-list">
          <li v-for="{ p, channel, replay, live } in visibleResults" :key="JSON.stringify([p.c, p.s, p.e, p.t])" class="guide-result">
            <button type="button" class="guide-programme guide-result-target" @click="emit('open', channel)">
              <strong>{{ p.t }}</strong>
              <span class="guide-meta">{{ formatRange(p) }}</span>
              <span class="guide-channel">{{ channel.name }}</span>
            </button>
            <button v-if="replay" type="button" class="btn btn-sm" :aria-label="`复制${p.t}的回看链接`"
              @click="copyReplay(p, channel)">复制回看链接</button>
            <span v-else-if="live" class="tag tag-accent">播出中</span>
          </li>
        </ul>
      </template>
      <div v-if="resultCount > limit" class="guide-controls guide-more">
        <button type="button" class="btn btn-sm" @click="limit += PAGE_SIZE">显示更多（{{ limit }}/{{ resultCount }}）</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.guide {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--surface);
}
.guide-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-block-end: 12px;
}
.guide-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}
.guide-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-block-end: 12px;
}
.guide-header h2 {
  margin: 0;
  font-size: 18px;
}
.guide-meta {
  color: var(--text-muted);
  font-size: 13px;
}
.guide-search {
  padding-inline: 12px;
  margin-block-end: 12px;
}
.guide-grid, .guide-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.guide-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr));
  gap: 10px;
}
.guide-card {
  display: grid;
  align-content: start;
  width: 100%;
  height: 100%;
  text-align: start;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-subtle);
}
.guide-card:hover {
  background: var(--surface-hover);
}
.guide-channel {
  justify-self: start;
  max-width: 100%;
  text-align: start;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.guide-card:hover .guide-channel, .guide-result-target:hover .guide-channel {
  text-decoration: underline;
}
.guide-programme {
  display: grid;
  gap: 3px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.guide-programme .tag {
  justify-self: start;
}
.guide-progress {
  width: 100%;
  height: 6px;
  margin-top: 3px;
  accent-color: var(--accent);
}
.guide-result {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding-block: 10px;
  border-block-start: 1px solid var(--border);
}
.guide-result-target {
  flex: 1 1 220px;
  min-width: 0;
  border: 0;
  padding: 0;
  background: transparent;
  text-align: start;
}
.guide-more {
  margin-block: 12px 0;
}
</style>
