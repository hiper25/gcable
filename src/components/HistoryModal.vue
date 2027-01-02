<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import type { HistoryEvent, HistoryIndex, MetaDoc } from '../types';
import { formatChinaTime, loadHistoryIndex, loadHistoryMonth } from '../api';
import AppSelect from './AppSelect.vue';

type SelectOption = { value: string; label: string };

const props = defineProps<{
  meta: MetaDoc;
}>();

const emit = defineEmits<{
  close: [];
  'select-channel': [channelId: string];
}>();

const idx = ref<HistoryIndex | null>(null);
const selectedMonth = ref('');
const selectedDate = ref('ALL');
const selectedCity = ref('ALL');
const events = ref<HistoryEvent[]>([]);
const loading = ref(true);
const query = ref('');
const actionFilter = ref<'' | 'region_add' | 'region_remove' | 'param_update' | 'catalog' | 'gudou'>('');
const page = ref(0);
const pageSize = 50;

const actionLabels: Record<string, string> = {
  region_add: '地区上线',
  region_remove: '地区下线',
  region_update: '参数变更',
  channel_add: '全省新增',
  channel_remove: '全省下架',
  channel_update: '资料变更',
  gudou_up: '谷豆上线',
  gudou_down: '谷豆失效',
  gudou_spec: '谷豆变更',
  region: '地区变更',
  channel: '频道变更',
  gudou: '谷豆',
  rendition: '谷豆参数',
};

function eventDate(ev: HistoryEvent): string {
  if (ev.date) return ev.date;
  return String(ev.timestamp || '').slice(0, 10);
}

function eventAction(ev: HistoryEvent): string {
  return ev.action || ev.type;
}

function actionTone(ev: HistoryEvent): string {
  const a = eventAction(ev);
  if (a === 'region_add' || a === 'channel_add' || a === 'gudou_up') return 'tag-ok';
  if (a === 'region_remove' || a === 'channel_remove' || a === 'gudou_down') return 'tag-warn';
  if (a === 'region_update' || a === 'channel_update') return 'tag-accent';
  return '';
}

function cityNameFromTag(tag: string): string {
  const m = tag.match(/^([^\s(（]+)/);
  return m ? m[1] : tag;
}

function fmtValue(val: unknown, field = ''): string {
  if (val === null || val === undefined || val === '') return '未提供';
  if (field === 'isTVAnyTime' || field === 'isStartOver') return String(val) === '1' || val === true ? '开启' : '关闭';
  if (field === 'httpStatus') return `HTTP ${val}`;
  const stages: Record<string, string> = { success: '成功', failed: '失败', skipped: '未执行', pending: '待检查' };
  if (field.endsWith('Status') && typeof val === 'string') return stages[val] || val;
  return String(val);
}

onMounted(async () => {
  try {
    const data = await loadHistoryIndex(props.meta.revisions.history);
    idx.value = data;
    if (data.months.length) {
      selectedMonth.value = data.months[0].month;
    } else {
      loading.value = false;
    }
  } catch {
    loading.value = false;
  }
});

watch(selectedMonth, async (m) => {
  if (!m || !idx.value) return;
  const entry = idx.value.months.find((x) => x.month === m);
  if (!entry) return;
  loading.value = true;
  selectedDate.value = 'ALL';
  selectedCity.value = 'ALL';
  page.value = 0;
  try {
    const doc = await loadHistoryMonth(entry.url, props.meta.revisions.history);
    events.value = doc.events;
  } catch {
    events.value = [];
  } finally {
    loading.value = false;
  }
});

const dateOptions = computed<SelectOption[]>(() => {
  const counts = new Map<string, number>();
  for (const ev of events.value) {
    const d = eventDate(ev);
    if (d) counts.set(d, (counts.get(d) || 0) + 1);
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  return [
    { value: 'ALL', label: `全部日期 (${events.value.length})` },
    ...sorted.map(([d, c]) => ({ value: d, label: `${d} (${c} 条)` })),
  ];
});

const cityOptions = computed<SelectOption[]>(() => {
  const counts = new Map<string, number>();
  for (const ev of events.value) {
    if (!ev.regions || !ev.regions.length) continue;
    const seen = new Set<string>();
    for (const tag of ev.regions) {
      const city = cityNameFromTag(tag);
      if (city && !seen.has(city)) {
        seen.add(city);
        counts.set(city, (counts.get(city) || 0) + 1);
      }
    }
  }
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  return [
    { value: 'ALL', label: '全部地区' },
    ...sorted.map(([c, n]) => ({ value: c, label: `${c} (${n})` })),
  ];
});

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return events.value.filter((ev) => {
    if (selectedDate.value !== 'ALL' && eventDate(ev) !== selectedDate.value) return false;

    if (selectedCity.value !== 'ALL') {
      const target = selectedCity.value;
      const inRegions = (ev.regions || []).some((tag) => cityNameFromTag(tag) === target || tag.includes(target));
      if (!inRegions) return false;
    }

    if (actionFilter.value) {
      const act = eventAction(ev);
      if (actionFilter.value === 'region_add' && act !== 'region_add') return false;
      if (actionFilter.value === 'region_remove' && act !== 'region_remove') return false;
      if (actionFilter.value === 'param_update' && act !== 'region_update' && act !== 'channel_update') return false;
      if (actionFilter.value === 'catalog' && act !== 'channel_add' && act !== 'channel_remove') return false;
      if (actionFilter.value === 'gudou' && ev.type !== 'gudou' && ev.type !== 'rendition') return false;
    }

    if (!q) return true;
    const regionsText = (ev.regions || []).join(' ').toLowerCase();
    const changesText = ev.changes
      .map((c) => `${c.label} ${String(c.before ?? '')} ${String(c.after ?? '')}`)
      .join(' ')
      .toLowerCase();
    return (
      String(ev.channelID).toLowerCase().includes(q) ||
      ev.name.toLowerCase().includes(q) ||
      ev.detail.toLowerCase().includes(q) ||
      regionsText.includes(q) ||
      changesText.includes(q) ||
      (ev.playlistPath || '').toLowerCase().includes(q)
    );
  });
});

watch([query, actionFilter, selectedDate, selectedCity], () => {
  page.value = 0;
});

function resetHistoryFilters() {
  selectedDate.value = 'ALL';
  selectedCity.value = 'ALL';
  actionFilter.value = '';
  query.value = '';
}

const hasFilter = computed(
  () => selectedDate.value !== 'ALL' || selectedCity.value !== 'ALL' || Boolean(actionFilter.value) || Boolean(query.value.trim())
);

const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)));
const paged = computed(() => filtered.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
</script>

<template>
  <div class="modal-overlay" @click.self="emit('close')" @wheel.self.prevent @touchmove.self.prevent>
    <div class="modal-card" style="max-width:760px;" role="dialog" aria-modal="true" aria-label="变更记录">
      <div class="modal-head">
        <h2>变更记录</h2>
        <button type="button" class="btn btn-sm btn-ghost" @click="emit('close')">关闭</button>
      </div>
      <div class="modal-body">
        <div v-if="idx && idx.months.length" class="filter-group" style="margin-bottom:10px;">
          <button
            v-for="m in idx.months"
            :key="m.month"
            type="button"
            class="chip"
            :class="{ active: selectedMonth === m.month }"
            @click="selectedMonth = m.month"
          >
            {{ m.month }} <span class="chip-count">{{ m.count }}</span>
          </button>
        </div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px;">
          <input
            v-model="query"
            type="search"
            class="search-input"
            style="flex:1;min-width:200px;height:36px;padding:0 12px;font-size:13px;"
            placeholder="搜索频道、ID、地区或频点"
          />
          <AppSelect v-model="selectedDate" label="日期" :options="dateOptions" />
          <AppSelect v-if="cityOptions.length > 1" v-model="selectedCity" label="地区" :options="cityOptions" />
          <button v-if="hasFilter" type="button" class="btn btn-sm btn-ghost" @click="resetHistoryFilters">重置</button>
        </div>

        <div class="filter-group" style="margin-bottom:10px;">
          <button type="button" class="chip" :class="{ active: actionFilter === '' }" @click="actionFilter = ''">全部</button>
          <button type="button" class="chip" :class="{ active: actionFilter === 'region_add' }" @click="actionFilter = 'region_add'">地区上线</button>
          <button type="button" class="chip" :class="{ active: actionFilter === 'region_remove' }" @click="actionFilter = 'region_remove'">地区下线</button>
          <button type="button" class="chip" :class="{ active: actionFilter === 'param_update' }" @click="actionFilter = 'param_update'">参数变更</button>
          <button type="button" class="chip" :class="{ active: actionFilter === 'catalog' }" @click="actionFilter = 'catalog'">全省增删</button>
          <button type="button" class="chip" :class="{ active: actionFilter === 'gudou' }" @click="actionFilter = 'gudou'">谷豆</button>
        </div>

        <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;">
          共 {{ events.length }} 条 · 筛选 <strong>{{ filtered.length }}</strong> 条
        </div>

        <div v-if="loading" style="color:var(--text-muted);font-size:13px;">加载中…</div>
        <div v-else-if="!paged.length" style="color:var(--text-muted);font-size:13px;">无匹配记录</div>
        <div v-else style="display:flex;flex-direction:column;gap:8px;">
          <article
            v-for="(ev, i) in paged"
            :key="`${ev.timestamp}-${ev.channelID}-${i}`"
            class="field-block"
            style="margin-bottom:0;"
          >
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11.5px;color:var(--text-muted);flex-wrap:wrap;">
              <span>{{ formatChinaTime(ev.timestamp) }}</span>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="tag" :class="actionTone(ev)">{{ actionLabels[eventAction(ev)] || ev.type }}</span>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost"
                  style="height:22px;padding:0 7px;font-size:11px;"
                  @click="emit('select-channel', String(ev.channelID))"
                >
                  详情
                </button>
              </div>
            </div>
            <div style="font-weight:600;margin:4px 0;">
              {{ ev.name }} <span style="font-weight:400;color:var(--text-muted);font-size:12px;">ID {{ ev.channelID }}</span>
            </div>
            <div v-if="ev.regions && ev.regions.length" style="display:flex;flex-wrap:wrap;gap:5px;margin:4px 0 6px;">
              <button
                v-for="rtag in ev.regions"
                :key="rtag"
                type="button"
                class="tag"
                style="cursor:pointer;"
                :title="`点击筛选 ${cityNameFromTag(rtag)} 的变更`"
                @click="selectedCity = cityNameFromTag(rtag)"
              >
                {{ rtag }}
              </button>
            </div>
            <div v-if="ev.playlistPath" style="font-family:var(--mono);font-size:11.5px;color:var(--text-secondary);margin-bottom:4px;">
              {{ ev.playlistPath.split('/').pop() }}
            </div>
            <ul style="list-style:none;padding:0;margin:6px 0 0;font-size:12px;">
              <li
                v-for="(c, j) in ev.changes"
                :key="j"
                style="display:flex;gap:8px;padding:4px 0;border-top:1px solid var(--border);flex-wrap:wrap;align-items:baseline;"
              >
                <span style="color:var(--text-secondary);min-width:72px;">{{ c.label }}</span>
                <template v-if="c.field === 'regions'">
                  <span style="font-family:var(--mono);color:var(--text);">{{ fmtValue(c.after, c.field) }}</span>
                </template>
                <template v-else>
                  <span style="font-family:var(--mono);color:var(--text-muted);">{{ fmtValue(c.before, c.field) }}</span>
                  <span style="color:var(--text-muted);">→</span>
                  <span style="font-family:var(--mono);color:var(--text);">{{ fmtValue(c.after, c.field) }}</span>
                </template>
              </li>
            </ul>
          </article>
        </div>

        <div
          v-if="totalPages > 1"
          style="display:flex;justify-content:center;align-items:center;gap:10px;margin-top:14px;font-size:12.5px;"
        >
          <button type="button" class="btn btn-sm" :disabled="page === 0" @click="page--">上一页</button>
          <span style="color:var(--text-muted);">{{ page + 1 }} / {{ totalPages }}</span>
          <button type="button" class="btn btn-sm" :disabled="page >= totalPages - 1" @click="page++">下一页</button>
        </div>
      </div>
    </div>
  </div>
</template>
