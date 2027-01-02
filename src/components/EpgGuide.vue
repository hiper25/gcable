<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { loadEpgDay, loadEpgToday, replayUrl } from '../api';
import type { ChannelItem, EpgDayMeta, EpgTodayEntry } from '../types';
import AppSelect from './AppSelect.vue';

const props = defineProps<{ channels: ChannelItem[]; rev: string; epgDays?: EpgDayMeta[] }>();
const emit = defineEmits<{
  open: [channel: ChannelItem];
  copy: [text: string, label: string];
}>();

const SEARCH_PAGE_SIZE = 40;
const DAY = 86400;
const CHINA_OFFSET = 8 * 3600;
const OVERSCAN = 8;
const RULER_H = 30;

const clockFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const dateFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
});
const dateTimeFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const statuses = [
  { id: 'all', label: '全部' },
  { id: 'live', label: '播出中' },
  { id: 'upcoming', label: '未开始' },
  { id: 'replay', label: '可回看' },
] as const;

const PX_PER_MIN = 3.8;

const view = ref<'timeline' | 'list'>('timeline');
const dayOffset = ref<0 | 1>(0);
const category = ref('');
const searchQuery = ref('');

const status = ref<(typeof statuses)[number]['id']>('all');
const searchLimit = ref(SEARCH_PAGE_SIZE);
const includePast7Days = ref(false);
const pastDateFilter = ref('');
const pastLoading = ref(false);
const pastFailed = ref(false);
const pastRows = shallowRef<EpgTodayEntry[]>([]);
let pastLoadedKey = '';

const now = ref(Date.now() / 1000);
const todayStart = computed(() => Math.floor((now.value + CHINA_OFFSET) / DAY) * DAY - CHINA_OFFSET);
const activeDayStart = computed(() => todayStart.value + dayOffset.value * DAY);
const activeDayEnd = computed(() => activeDayStart.value + DAY);

const pxPerMin = computed(() => PX_PER_MIN);
const trackWidth = computed(() => Math.round(1440 * PX_PER_MIN));

const mobileMql = window.matchMedia('(max-width: 760px)');
const isMobile = ref(mobileMql.matches);
function onMobileChange() {
  isMobile.value = mobileMql.matches;
  measureLayout();
}
const rowHeight = computed(() => (isMobile.value ? 56 : 58));
const chColWidth = computed(() => (isMobile.value ? 104 : 168));

const bodyScrollRef = ref<HTMLDivElement | null>(null);
const canvasRef = ref<HTMLDivElement | null>(null);

// Full-page vertical virtualization + unified ruler vertical offset (ZERO horizontal lag!)
const winScrollY = ref(0);
const winHeight = ref(typeof window !== 'undefined' ? window.innerHeight : 900);
const canvasTopInDoc = ref(0);
const topbarHeight = ref(64);

function measureLayout() {
  winScrollY.value = window.scrollY;
  winHeight.value = window.innerHeight;
  const header = document.querySelector<HTMLElement>('.topbar');
  topbarHeight.value = header ? Math.round(header.getBoundingClientRect().height) : 64;
  if (canvasRef.value) {
    canvasTopInDoc.value = canvasRef.value.getBoundingClientRect().top + window.scrollY;
  }
}

const rulerTicks = computed(() => {
  const out: { label: string; left: number; isHour: boolean }[] = [];
  for (let m = 0; m < 1440; m += 30) {
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = m % 60 === 0 ? '00' : '30';
    out.push({ label: `${hh}:${mm}`, left: Math.round(m * pxPerMin.value), isHour: m % 60 === 0 });
  }
  return out;
});

const rows = shallowRef<EpgTodayEntry[]>([]);
const loading = ref(false);
const failed = ref(false);
const selectedProg = shallowRef<{ p: EpgTodayEntry; channel: ChannelItem } | null>(null);

let request = 0;
let timer: number | undefined;
let didInitialScroll = false;

function updateClock() {
  now.value = Date.now() / 1000;
}

function startClock() {
  updateClock();
  if (timer === undefined) timer = window.setInterval(updateClock, 15000);
}

function stopClock() {
  if (timer !== undefined) {
    window.clearInterval(timer);
    timer = undefined;
  }
}

onMounted(() => {
  startClock();
  measureLayout();
  mobileMql.addEventListener('change', onMobileChange);
  window.addEventListener('scroll', measureLayout, { passive: true });
  window.addEventListener('resize', measureLayout, { passive: true });
});

onActivated(() => {
  startClock();
  measureLayout();
  if (!didInitialScroll && rows.value.length && view.value === 'timeline') {
    scheduleScrollToNow(false);
  }
});

onDeactivated(stopClock);

onUnmounted(() => {
  stopClock();
  mobileMql.removeEventListener('change', onMobileChange);
  window.removeEventListener('scroll', measureLayout);
  window.removeEventListener('resize', measureLayout);
  ++request;
});

async function load() {
  const id = ++request;
  loading.value = true;
  failed.value = false;
  rows.value = [];
  searchLimit.value = SEARCH_PAGE_SIZE;
  try {
    const entries = await loadEpgToday(props.rev);
    if (id !== request) return;
    rows.value = entries;
    didInitialScroll = false;
  } catch {
    if (id === request) failed.value = true;
  } finally {
    if (id === request) {
      loading.value = false;
      if (view.value === 'timeline' && rows.value.length) {
        scheduleScrollToNow(false);
      }
    }
  }
}

watch(() => props.rev, load, { immediate: true });
watch([category, searchQuery, dayOffset], () => {
  void nextTick(measureLayout);
});
watch([searchQuery, status, includePast7Days, pastDateFilter], () => {
  searchLimit.value = SEARCH_PAGE_SIZE;
});

async function ensurePastDaysLoaded() {
  const days = props.epgDays || [];
  if (!days.length) return;
  const key = days.map((d) => `${d.date}:${d.rev}`).join('|');
  if (pastLoadedKey === key && pastRows.value.length) return;
  pastLoading.value = true;
  pastFailed.value = false;
  try {
    const chunks = await Promise.all(days.map((d) => loadEpgDay(d.url, d.rev)));
    pastRows.value = chunks.flat();
    pastLoadedKey = key;
  } catch {
    pastFailed.value = true;
  } finally {
    pastLoading.value = false;
  }
}

watch(includePast7Days, (on) => {
  if (on) {
    void ensurePastDaysLoaded();
  } else {
    pastDateFilter.value = '';
  }
});

watch(
  () => props.epgDays,
  () => {
    pastLoadedKey = '';
    if (includePast7Days.value) {
      void ensurePastDaysLoaded();
    }
  }
);

watch(bodyScrollRef, (el) => {
  if (!el) return;
  measureLayout();
  if (!didInitialScroll && view.value === 'timeline' && rows.value.length) {
    scheduleScrollToNow(false);
  }
});

const byChannel = computed(() => new Map(props.channels.map((channel) => [channel.id, channel])));

const inWindow = computed(() => {
  const start = todayStart.value;
  const end = start + 2 * DAY;
  return rows.value.filter((p) => p.e > start && p.s < end && byChannel.value.has(p.c));
});

const categories = computed(() => {
  const scheduled = new Set(inWindow.value.map((p) => p.c));
  return [...new Set(props.channels.filter((channel) => scheduled.has(channel.id)).map((channel) => channel.cat))];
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
  if (url) emit('copy', url, `${p.t} 回看`);
}

function progKey(p: EpgTodayEntry): string {
  return `${p.c}:${p.s}:${p.e}`;
}

function formatClockRange(p: EpgTodayEntry): string {
  return `${clockFmt.format(p.s * 1000)}-${clockFmt.format(p.e * 1000)}`;
}

function formatFullRange(p: EpgTodayEntry) {
  const start = p.s * 1000;
  const end = p.e * 1000;
  const sameDate = Math.floor((p.s + CHINA_OFFSET) / DAY) === Math.floor((p.e + CHINA_OFFSET) / DAY);
  return `${dateTimeFmt.format(start)} – ${(sameDate ? clockFmt : dateTimeFmt).format(end)}`;
}

interface TimelineBlock {
  p: EpgTodayEntry;
  key: string;
  left: number;
  width: number;
  live: boolean;
  past: boolean;
  replay: boolean;
  timeRange: string;
}

interface TimelineChannelRow {
  channel: ChannelItem;
  top: number;
  blocks: TimelineBlock[];
}

const dayScheduleByChannel = computed(() => {
  const dStart = activeDayStart.value;
  const dEnd = activeDayEnd.value;
  const map = new Map<string, EpgTodayEntry[]>();
  for (const p of inWindow.value) {
    if (p.e <= dStart || p.s >= dEnd) continue;
    let list = map.get(p.c);
    if (!list) {
      list = [];
      map.set(p.c, list);
    }
    list.push(p);
  }
  return map;
});

const timelineChannels = computed(() => {
  const terms = searchQuery.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const sched = dayScheduleByChannel.value;
  return props.channels.filter((ch) => {
    const progs = sched.get(ch.id);
    if (!progs || !progs.length) return false;
    if (category.value && ch.cat !== category.value) return false;
    if (!terms.length) return true;
    const chHay = `${ch.name} ${ch.num} ${ch.id} ${ch.cat}`.toLowerCase();
    if (terms.every((t) => chHay.includes(t))) return true;
    return progs.some((p) => {
      const pt = p.t.toLowerCase();
      return terms.every((t) => pt.includes(t) || chHay.includes(t));
    });
  });
});

const totalBodyHeight = computed(() => timelineChannels.value.length * rowHeight.value);
const totalCanvasHeight = computed(() => RULER_H + totalBodyHeight.value);

// Keeps the unified time ruler smoothly pinned right below the topbar as you scroll down the page
const stickyRulerTop = computed(() => {
  const maxTop = Math.max(0, totalBodyHeight.value);
  const desired = winScrollY.value + topbarHeight.value - canvasTopInDoc.value;
  return Math.min(maxTop, Math.max(0, Math.round(desired)));
});

const visibleRange = computed(() => {
  const rh = rowHeight.value;
  const total = timelineChannels.value.length;
  const rowsTop = canvasTopInDoc.value + RULER_H;
  const relTop = Math.max(0, winScrollY.value - rowsTop);
  const start = Math.max(0, Math.floor(relTop / rh) - OVERSCAN);
  const end = Math.min(total, Math.ceil((relTop + winHeight.value) / rh) + OVERSCAN);
  return { start, end };
});

const visibleTimelineRows = computed<TimelineChannelRow[]>(() => {
  const dStart = activeDayStart.value;
  const dEnd = activeDayEnd.value;
  const ppm = pxPerMin.value;
  const at = now.value;
  const rh = rowHeight.value;
  const sched = dayScheduleByChannel.value;
  const { start, end } = visibleRange.value;

  const out: TimelineChannelRow[] = [];
  for (let i = start; i < end; i++) {
    const channel = timelineChannels.value[i];
    const list = sched.get(channel.id) || [];
    const blocks: TimelineBlock[] = list.map((p) => {
      const cs = Math.max(p.s, dStart);
      const ce = Math.min(p.e, dEnd);
      const left = Math.round(((cs - dStart) / 60) * ppm);
      const rawW = Math.round(((ce - cs) / 60) * ppm) - 3;
      const width = Math.max(24, rawW);
      return {
        p,
        key: progKey(p),
        left,
        width,
        live: isLive(p, at),
        past: p.e <= at,
        replay: !!getReplayBase(p, channel, at),
        timeRange: formatClockRange(p),
      };
    });
    out.push({ channel, top: RULER_H + i * rh, blocks });
  }
  return out;
});

const nowOffsetPx = computed(() => {
  const at = now.value;
  if (at < activeDayStart.value || at > activeDayEnd.value) return null;
  return Math.round(((at - activeDayStart.value) / 60) * pxPerMin.value);
});

const selectedDetail = computed(() => {
  if (!selectedProg.value) return null;
  const { p, channel } = selectedProg.value;
  const at = now.value;
  const live = isLive(p, at);
  return {
    p,
    channel,
    live,
    past: p.e <= at,
    replay: !!getReplayBase(p, channel, at),
    durationMin: Math.max(1, Math.round((p.e - p.s) / 60)),
  };
});

function setHorizontalScroll(left: number, smooth = true) {
  const bodyEl = bodyScrollRef.value;
  if (!bodyEl) return;
  const maxScroll = Math.max(0, bodyEl.scrollWidth - bodyEl.clientWidth);
  const clamped = Math.min(maxScroll, Math.max(0, Math.round(left)));
  bodyEl.scrollTo({ left: clamped, behavior: smooth ? 'smooth' : 'auto' });
}

function scrollToTime(unixSec: number, smooth = true) {
  const el = bodyScrollRef.value;
  if (!el) return;
  const trackViewport = Math.max(200, el.clientWidth - chColWidth.value);
  const timePx = ((unixSec - activeDayStart.value) / 60) * pxPerMin.value;
  setHorizontalScroll(timePx - trackViewport * 0.32, smooth);
  didInitialScroll = true;
}

function scheduleScrollToNow(smooth = true) {
  void nextTick(() => {
    window.requestAnimationFrame(() => {
      if (!bodyScrollRef.value) return;
      measureLayout();
      scrollToTime(Date.now() / 1000, smooth);
    });
  });
}

function scrollToNow(smooth = true) {
  if (dayOffset.value !== 0) {
    dayOffset.value = 0;
    scheduleScrollToNow(smooth);
    return;
  }
  scrollToTime(Date.now() / 1000, smooth);
}

watch(dayOffset, (d) => {
  void nextTick(() => {
    if (d === 0) scrollToTime(Date.now() / 1000, false);
    else scrollToTime(activeDayStart.value + 8 * 3600, false);
  });
});

// Desktop mouse drag-to-pan only (never interferes with mobile touch!)
let dragging = false;
let dragStartX = 0;
let dragStartScrollLeft = 0;
let dragMoved = false;

function onGridMouseDown(e: MouseEvent) {
  if (isMobile.value || e.button !== 0) return;
  const el = bodyScrollRef.value;
  if (!el) return;
  dragging = true;
  dragMoved = false;
  dragStartX = e.clientX;
  dragStartScrollLeft = el.scrollLeft;
}

function onGridMouseMove(e: MouseEvent) {
  if (!dragging || !bodyScrollRef.value) return;
  const dx = e.clientX - dragStartX;
  if (Math.abs(dx) > 8) dragMoved = true;
  if (dragMoved) {
    bodyScrollRef.value.scrollLeft = dragStartScrollLeft - dx;
  }
}

function onGridMouseUp() {
  dragging = false;
  window.setTimeout(() => {
    dragMoved = false;
  }, 0);
}

function handleBlockClick(p: EpgTodayEntry, channel: ChannelItem) {
  if (dragMoved) return;
  selectedProg.value = { p, channel };
  if (!isMobile.value) {
    emit('open', channel);
  }
}

function handleBlockDblClick(channel: ChannelItem) {
  emit('open', channel);
}

async function locateOnTimeline(p: EpgTodayEntry, channel: ChannelItem) {
  const isTomorrow = p.s >= todayStart.value + DAY;
  dayOffset.value = isTomorrow ? 1 : 0;
  category.value = '';
  searchQuery.value = '';
  view.value = 'timeline';
  selectedProg.value = { p, channel };

  await nextTick();
  window.requestAnimationFrame(() => {
    measureLayout();
    const idx = timelineChannels.value.findIndex((c) => c.id === channel.id);
    scrollToTime(p.s, true);
    if (idx >= 0) {
      const targetY = Math.max(0, canvasTopInDoc.value + RULER_H + idx * rowHeight.value - 180);
      window.scrollTo({ top: targetY, behavior: 'smooth' });
    }
    didInitialScroll = true;
  });
}

// List view
function chinaDayKey(tsSec: number): string {
  const d = Math.floor((tsSec + CHINA_OFFSET) / DAY) * DAY;
  return new Date(d * 1000).toISOString().slice(0, 10);
}

const listSource = computed(() => {
  if (!includePast7Days.value) return inWindow.value;
  const past = pastRows.value.filter((p) => byChannel.value.has(p.c));
  const merged = [...inWindow.value, ...past];
  if (pastDateFilter.value) {
    const target = pastDateFilter.value;
    return merged.filter((p) => chinaDayKey(p.s) === target);
  }
  return merged.sort((a, b) => b.s - a.s);
});

const pastDateOptions = computed(() => {
  const days = (props.epgDays || []).map((d) => ({
    value: d.date,
    label: d.date.slice(5).replace('-', '/'),
  }));
  return days;
});

const titleMatches = computed(() => {
  if (view.value !== 'list') return [];
  const src = listSource.value;
  const terms = searchQuery.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return src;
  return src.filter((p) => {
    const ch = byChannel.value.get(p.c);
    const haystack = `${p.t} ${ch?.name || ''} ${ch?.id || ''}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
});

const results = computed(() => {
  const at = now.value;
  const filter = status.value;
  if (filter === 'all') return titleMatches.value;
  return titleMatches.value.filter((p) => {
    if (filter === 'live') return isLive(p, at);
    if (filter === 'upcoming') return p.s > at;
    return !!getReplayBase(p, byChannel.value.get(p.c)!, at);
  });
});

const visibleResults = computed(() =>
  results.value.slice(0, searchLimit.value).map((p) => {
    const channel = byChannel.value.get(p.c)!;
    return { p, channel, replay: !!getReplayBase(p, channel, now.value), live: isLive(p, now.value) };
  })
);

const todayDateLabel = computed(() => dateFmt.format(todayStart.value * 1000));
const tomorrowDateLabel = computed(() => dateFmt.format((todayStart.value + DAY) * 1000));
</script>

<template>
  <section class="guide" aria-label="节目表" :aria-busy="loading">
    <header class="guide-header">
      <div class="guide-title-group">
        <h2>节目表</h2>
        <span class="guide-meta">{{ timelineChannels.length }} 频道</span>
      </div>
      <div class="view-tabs" role="tablist" aria-label="视图">
        <button
          type="button"
          class="view-tab"
          role="tab"
          :class="{ active: view === 'timeline' }"
          :aria-selected="view === 'timeline'"
          @click="view = 'timeline'"
        >
          时间轴
        </button>
        <button
          type="button"
          class="view-tab"
          role="tab"
          :class="{ active: view === 'list' }"
          :aria-selected="view === 'list'"
          @click="view = 'list'"
        >
          列表
        </button>
      </div>
    </header>

    <div class="epg-search-row">
      <input
        v-model="searchQuery"
        type="search"
        class="search-input epg-search-input"
        placeholder="搜索节目（标题 / 频道）"
        aria-label="搜索节目或频道"
      />
    </div>

    <p v-if="loading" class="guide-meta" role="status">正在加载…</p>
    <div v-else-if="failed" class="guide-controls">
      <span class="guide-meta" role="status">加载失败</span>
      <button type="button" class="btn btn-sm" @click="load">重试</button>
    </div>
    <p v-else-if="!inWindow.length" class="guide-meta" role="status">暂无节目数据</p>

    <template v-else>
      <template v-if="view === 'timeline'">
        <div class="epg-pill-bar">
          <button type="button" class="chip" @click="scrollToNow(true)">现在</button>
          <button
            type="button"
            class="chip"
            :class="{ active: dayOffset === 0 }"
            @click="dayOffset = 0"
          >
            今日 {{ todayDateLabel }}
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: dayOffset === 1 }"
            @click="dayOffset = 1"
          >
            明日 {{ tomorrowDateLabel }}
          </button>
          <AppSelect
            v-model="category"
            label="全部分组"
            :options="[{ value: '', label: '全部分组' }, ...categories.map((name) => ({ value: name, label: name }))]"
          />
        </div>

        <p v-if="!timelineChannels.length" class="guide-meta" role="status">没有匹配的频道</p>

        <!-- SINGLE unified horizontal scroll container: ZERO ruler-body horizontal drift, full-page vertical scroll -->
        <div
          v-else
          ref="bodyScrollRef"
          class="tvh-scroll"
          :style="{
            '--kodi-ch-w': `${chColWidth}px`,
            '--kodi-row-h': `${rowHeight}px`,
            '--track-w': `${trackWidth}px`,
          }"
          @mousedown="onGridMouseDown"
          @mousemove="onGridMouseMove"
          @mouseup="onGridMouseUp"
          @mouseleave="onGridMouseUp"
        >
          <div
            ref="canvasRef"
            class="tvh-canvas"
            :style="{ height: `${totalCanvasHeight}px` }"
          >
            <!-- Single continuous red NOW line spanning ruler + all rows (100% pixel-locked!) -->
            <div
              v-if="nowOffsetPx !== null"
              class="tvh-now-line"
              :style="{ left: `calc(var(--kodi-ch-w) + ${nowOffsetPx}px)` }"
              aria-hidden="true"
            />

            <!-- Unified Time Ruler inside the SAME horizontal scroll container, vertically pinned on page scroll -->
            <div class="tvh-ruler-row" :style="{ top: `${stickyRulerTop}px` }">
              <div class="tvh-corner">
                <span class="tvh-corner-label">{{ dayOffset === 0 ? todayDateLabel : tomorrowDateLabel }}</span>
              </div>
              <div class="tvh-ruler-track">
                <span
                  v-for="tick in rulerTicks"
                  :key="tick.label"
                  class="tvh-tick"
                  :class="{ 'is-hour': tick.isHour }"
                  :style="{ left: `${tick.left}px` }"
                >
                  {{ tick.label }}
                </span>
                <span
                  v-if="nowOffsetPx !== null"
                  class="tvh-ruler-now"
                  :style="{ left: `${nowOffsetPx}px` }"
                  aria-hidden="true"
                />
              </div>
            </div>

            <!-- Virtualized Channel Rows (using pure top: px, NO transform, so position: sticky works 100% natively!) -->
            <div
              v-for="row in visibleTimelineRows"
              :key="row.channel.id"
              class="tvh-row"
              :style="{ top: `${row.top}px` }"
            >
              <div
                role="button"
                tabindex="0"
                class="tvh-ch-cell"
                :title="row.channel.name"
                @click="emit('open', row.channel)"
                @keydown.enter.prevent="emit('open', row.channel)"
              >
                <span class="tvh-ch-top">
                  <span class="tvh-ch-num">{{ row.channel.num }}</span>
                  <span v-if="row.channel.q === '4K'" class="tvh-ch-4k">4K</span>
                </span>
                <span class="tvh-ch-name">{{ row.channel.name }}</span>
              </div>
              <div class="tvh-track">
                <!-- div (NOT button!) + display: block + overflow: clip guarantees position: sticky works in Chrome/Android! -->
                <div
                  v-for="b in row.blocks"
                  :key="b.key"
                  role="button"
                  tabindex="0"
                  class="tvh-prog"
                  :class="{
                    'is-live': b.live,
                    'is-past': b.past,
                    'is-replay': b.replay,
                    'is-selected': selectedDetail && progKey(selectedDetail.p) === b.key,
                  }"
                  :style="{ left: `${b.left}px`, width: `${b.width}px` }"
                  :title="`${b.p.t} (${b.timeRange})`"
                  @click="handleBlockClick(b.p, row.channel)"
                  @dblclick="handleBlockDblClick(row.channel)"
                  @keydown.enter.prevent="handleBlockClick(b.p, row.channel)"
                >
                  <div class="tvh-prog-inner">
                    <span class="tvh-prog-title">{{ b.p.t }}</span>
                    <span class="tvh-prog-time">{{ b.timeRange }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <Transition name="toast-pop">
          <div v-if="selectedDetail" class="tvh-floating-bar">
            <div class="tvh-floating-main">
              <div class="tvh-floating-top">
                <span v-if="selectedDetail.live" class="tag tag-accent">播出中</span>
                <span v-else-if="selectedDetail.replay" class="tag tag-ok">可回看</span>
                <strong class="tvh-floating-title">{{ selectedDetail.p.t }}</strong>
              </div>
              <div class="tvh-floating-sub">
                <span>#{{ selectedDetail.channel.num }} {{ selectedDetail.channel.name }}</span>
                <span>· {{ formatFullRange(selectedDetail.p) }}</span>
              </div>
            </div>
            <div class="tvh-floating-actions">
              <button type="button" class="btn btn-sm btn-primary" @click="emit('open', selectedDetail.channel)">
                看地址
              </button>
              <button
                v-if="selectedDetail.replay"
                type="button"
                class="btn btn-sm"
                @click="copyReplay(selectedDetail.p, selectedDetail.channel)"
              >
                复制回看
              </button>
              <button
                v-else-if="selectedDetail.channel.gudou?.ok && selectedDetail.channel.gudou.url"
                type="button"
                class="btn btn-sm"
                @click="emit('copy', selectedDetail.channel.gudou.url!, `${selectedDetail.channel.name} 谷豆`)"
              >
                谷豆
              </button>
              <button
                v-if="selectedDetail.channel.rtp"
                type="button"
                class="btn btn-sm hide-mobile"
                @click="emit('copy', selectedDetail.channel.rtp, `${selectedDetail.channel.name} 组播`)"
              >
                组播
              </button>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                aria-label="关闭"
                @click="selectedProg = null"
              >
                ×
              </button>
            </div>
          </div>
        </Transition>
      </template>

      <template v-else>
        <div class="guide-controls" role="group" aria-label="播出状态">
          <button
            v-for="option in statuses"
            :key="option.id"
            type="button"
            class="chip"
            :class="{ active: status === option.id }"
            :aria-pressed="status === option.id"
            @click="status = option.id"
          >
            {{ option.label }}
          </button>
          <button
            v-if="props.epgDays?.length"
            type="button"
            class="chip"
            :class="{ active: includePast7Days }"
            :aria-pressed="includePast7Days"
            @click="includePast7Days = !includePast7Days"
          >
            近 7 天回看
          </button>
          <span v-if="pastLoading" class="guide-meta">加载近 7 天…</span>
          <span v-else-if="pastFailed" class="guide-meta" style="color:var(--danger);">历史加载失败</span>
          <span class="guide-meta" style="margin-left:auto;">共 {{ results.length }} 条</span>
        </div>
        <div v-if="includePast7Days && pastDateOptions.length" class="epg-past-bar" role="group" aria-label="历史日期">
          <button
            type="button"
            class="chip"
            :class="{ active: pastDateFilter === '' }"
            @click="pastDateFilter = ''"
          >
            全部日期
          </button>
          <button
            v-for="d in pastDateOptions"
            :key="d.value"
            type="button"
            class="chip"
            :class="{ active: pastDateFilter === d.value }"
            @click="pastDateFilter = d.value"
          >
            {{ d.label }}
          </button>
        </div>
        <p v-if="!results.length" class="guide-meta" role="status">无匹配结果</p>
        <ul v-else class="guide-list">
          <li
            v-for="{ p, channel, replay, live } in visibleResults"
            :key="`${p.c}-${p.s}-${p.e}-${p.t}`"
            class="guide-result"
          >
            <button type="button" class="guide-programme guide-result-target" @click="emit('open', channel)">
              <strong>{{ p.t }}</strong>
              <span class="guide-meta">{{ formatFullRange(p) }}</span>
              <span class="guide-channel">#{{ channel.num }} {{ channel.name }}</span>
            </button>
            <div class="filter-group" style="flex-shrink:0;">
              <button
                v-if="p.s >= todayStart"
                type="button"
                class="btn btn-sm btn-ghost"
                @click="locateOnTimeline(p, channel)"
              >
                定位
              </button>
              <button
                v-if="replay"
                type="button"
                class="btn btn-sm btn-primary"
                :aria-label="`复制${p.t}回看`"
                @click="copyReplay(p, channel)"
              >
                复制回看
              </button>
              <span v-else-if="live" class="tag tag-accent">播出中</span>
            </div>
          </li>
        </ul>
        <div v-if="results.length > searchLimit" class="guide-controls guide-more">
          <button type="button" class="btn btn-sm" @click="searchLimit += SEARCH_PAGE_SIZE">
            加载更多（{{ visibleResults.length }}/{{ results.length }}）
          </button>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.guide {
  min-width: 0;
  padding: 14px;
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
  margin-block-end: 10px;
}
.guide-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}
.guide-header h2 {
  margin: 0;
  font-size: 17px;
}
.guide-meta {
  color: var(--text-muted);
  font-size: 12.5px;
}
.guide-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-block-end: 10px;
}

.epg-search-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-block-end: 10px;
}
.epg-search-input {
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
}
.epg-now-btn {
  height: 36px;
  padding: 0 12px;
  flex-shrink: 0;
}
.epg-pill-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 4px;
  margin-block-end: 8px;
  scrollbar-width: none;
}
.epg-pill-bar::-webkit-scrollbar {
  display: none;
}
.epg-pill-bar > * {
  flex-shrink: 0;
}

/* Single unified horizontal scroll container */
.tvh-scroll {
  overflow-x: auto;
  overflow-y: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  user-select: none;
  cursor: grab;
  -webkit-overflow-scrolling: touch;
}
.tvh-scroll:active {
  cursor: grabbing;
}
.tvh-canvas {
  position: relative;
  width: calc(var(--kodi-ch-w) + var(--track-w));
}

/* Single continuous red NOW line from top of ruler through all 336 rows (z=22 > ruler track z=20, < corner z=26 & ch-cell z=15? Wait: keep line z=12 over tracks, plus ruler red tick inside ruler!) */
.tvh-now-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--danger);
  z-index: 12;
  pointer-events: none;
}

.tvh-ruler-row {
  position: absolute;
  left: 0;
  right: 0;
  height: 30px;
  display: flex;
  z-index: 20;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.tvh-corner {
  position: sticky;
  left: 0;
  z-index: 25;
  width: var(--kodi-ch-w);
  flex-shrink: 0;
  display: flex;
  align-items: center;
  padding: 0 10px;
  background: var(--surface);
  border-right: 1px solid var(--border);
}
.tvh-corner-label {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-muted);
}
.tvh-ruler-track {
  position: relative;
  width: var(--track-w);
  flex-shrink: 0;
  background: var(--surface);
}
.tvh-tick {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  padding-left: 4px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
}
.tvh-tick.is-hour {
  color: var(--text-secondary);
  font-weight: 600;
}
.tvh-ruler-now {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--danger);
  pointer-events: none;
  z-index: 22;
}

/* Pure top: px (NO transform!) so position: sticky works 100% natively in Chrome & Android */
.tvh-row {
  position: absolute;
  left: 0;
  right: 0;
  display: flex;
  height: var(--kodi-row-h);
  border-bottom: 1px solid var(--border);
}
.tvh-ch-cell {
  position: sticky;
  left: 0;
  z-index: 15;
  width: var(--kodi-ch-w);
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  gap: 2px;
  padding: 0 10px;
  border-right: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  cursor: pointer;
  transition: background-color 0.12s var(--ease);
}
.tvh-ch-cell:hover {
  background: var(--surface-hover);
}
.tvh-ch-top {
  display: flex;
  align-items: center;
  gap: 5px;
  line-height: 1.1;
}
.tvh-ch-num {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-muted);
}
.tvh-ch-4k {
  font-size: 9.5px;
  font-weight: 700;
  color: var(--accent);
}
.tvh-ch-name {
  width: 100%;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tvh-track {
  position: relative;
  width: var(--track-w);
  flex-shrink: 0;
}

/* Block div + overflow: clip guarantees position: sticky on .tvh-prog-inner works everywhere! */
.tvh-prog {
  position: absolute;
  top: 5px;
  bottom: 5px;
  display: block;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
  cursor: pointer;
  overflow: clip;
  transition: border-color 0.12s var(--ease), background-color 0.12s var(--ease);
}
.tvh-prog:hover {
  border-color: var(--border-strong);
  background: var(--surface-hover);
  z-index: 4;
}
.tvh-prog.is-past {
  background: var(--surface-subtle);
  color: var(--text-muted);
}
.tvh-prog.is-past.is-replay {
  color: var(--text-secondary);
}
.tvh-prog.is-live {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  z-index: 3;
}
.tvh-prog.is-selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
  z-index: 6;
}

.tvh-prog-inner {
  position: sticky;
  left: calc(var(--kodi-ch-w) + 4px);
  display: inline-flex;
  flex-direction: column;
  justify-content: center;
  height: 100%;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
  padding: 0 8px;
}
.tvh-prog-title {
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tvh-prog-time {
  font-family: var(--mono);
  font-size: 11px;
  line-height: 1.15;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

.tvh-floating-bar {
  position: fixed;
  left: 50%;
  bottom: max(14px, env(safe-area-inset-bottom));
  transform: translateX(-50%);
  z-index: 50;
  width: min(680px, calc(100vw - 24px));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: var(--surface);
  box-shadow: var(--shadow-lg);
}
.tvh-floating-main {
  min-width: 0;
  flex: 1;
}
.tvh-floating-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.tvh-floating-title {
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tvh-floating-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tvh-floating-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.guide-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.guide-result {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  flex-wrap: wrap;
}
.guide-programme {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  min-width: 0;
}
.guide-result-target {
  flex: 1;
  min-width: 200px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.guide-result-target:hover strong {
  color: var(--accent);
}
.guide-channel {
  font-size: 12px;
  color: var(--text-secondary);
}
.guide-more {
  justify-content: center;
  margin-block-start: 12px;
  margin-block-end: 0;
}

@media (max-width: 760px) {
  .guide {
    padding: 10px;
  }
  .tvh-ch-cell {
    padding: 0 8px;
  }
  .tvh-ch-name {
    font-size: 12px;
  }
  .tvh-prog-title {
    font-size: 12px;
  }
  .tvh-prog-time {
    font-size: 10.5px;
  }
}
</style>
