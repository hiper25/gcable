<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import type { HistoryEvent, HistoryIndex, MetaDoc } from '../types';
import { formatChinaTime, loadHistoryIndex, loadHistoryMonth } from '../api';

const props = defineProps<{
  meta: MetaDoc;
}>();

const emit = defineEmits<{
  close: [];
}>();

const idx = ref<HistoryIndex | null>(null);
const selectedMonth = ref('');
const events = ref<HistoryEvent[]>([]);
const loading = ref(true);
const query = ref('');
const kind = ref<'' | 'channel' | 'gudou' | 'rendition'>('');
const page = ref(0);
const pageSize = 50;

const typeLabels: Record<string, string> = {
  channel: '频道配置',
  gudou: '谷豆状态',
  rendition: '档位参数',
};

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

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  return events.value.filter((ev) => {
    if (kind.value && ev.type !== kind.value) return false;
    if (!q) return true;
    if (/^\d+$/.test(q)) return String(ev.channelID) === q;
    return (
      ev.name.toLowerCase().includes(q) ||
      ev.detail.toLowerCase().includes(q) ||
      (ev.playlistPath || '').toLowerCase().includes(q)
    );
  });
});

watch([query, kind], () => {
  page.value = 0;
});

const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)));
const paged = computed(() => filtered.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
</script>

<template>
  <div class="modal-overlay" @click.self="emit('close')" @wheel.self.prevent @touchmove.self.prevent>
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="变更记录">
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

        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <input
            v-model="query"
            type="search"
            class="search-input"
            style="flex:1;min-width:180px;height:36px;padding:0 12px;font-size:13px;"
            placeholder="搜索频道名、ID 或变更字段"
          />
          <div class="filter-group">
            <button type="button" class="chip" :class="{ active: kind === '' }" @click="kind = ''">全部</button>
            <button type="button" class="chip" :class="{ active: kind === 'channel' }" @click="kind = 'channel'">频道配置</button>
            <button type="button" class="chip" :class="{ active: kind === 'gudou' }" @click="kind = 'gudou'">谷豆状态</button>
            <button type="button" class="chip" :class="{ active: kind === 'rendition' }" @click="kind = 'rendition'">档位参数</button>
          </div>
        </div>

        <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;">
          本月共 {{ events.length }} 条 · 筛选 {{ filtered.length }} 条
        </div>

        <div v-if="loading" style="color:var(--text-muted);font-size:13px;">正在读取变更记录…</div>
        <div v-else-if="!paged.length" style="color:var(--text-muted);font-size:13px;">暂无匹配的变更记录</div>
        <div v-else style="display:flex;flex-direction:column;gap:8px;">
          <article
            v-for="(ev, i) in paged"
            :key="`${ev.timestamp}-${ev.channelID}-${i}`"
            class="field-block"
            style="margin-bottom:0;"
          >
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11.5px;color:var(--text-muted);">
              <span>{{ formatChinaTime(ev.timestamp) }}</span>
              <span class="tag">{{ typeLabels[ev.type] || ev.type }}</span>
            </div>
            <div style="font-weight:600;margin:4px 0;">
              {{ ev.name }} <span style="font-weight:400;color:var(--text-muted);font-size:12px;">ID {{ ev.channelID }}</span>
            </div>
            <div v-if="ev.playlistPath" style="font-family:var(--mono);font-size:11.5px;color:var(--text-secondary);margin-bottom:4px;">
              {{ ev.playlistPath.split('/').pop() }}
            </div>
            <ul style="list-style:none;padding:0;margin:6px 0 0;font-size:12px;">
              <li
                v-for="(c, j) in ev.changes"
                :key="j"
                style="display:flex;gap:8px;padding:4px 0;border-top:1px solid var(--border);flex-wrap:wrap;"
              >
                <span style="color:var(--text-secondary);min-width:72px;">{{ c.label }}</span>
                <span style="font-family:var(--mono);color:var(--text-muted);">{{ fmtValue(c.before, c.field) }}</span>
                <span style="color:var(--text-muted);">→</span>
                <span style="font-family:var(--mono);color:var(--text);">{{ fmtValue(c.after, c.field) }}</span>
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
