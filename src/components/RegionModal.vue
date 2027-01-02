<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import type { BundleMeta, CityMeta, MetaDoc } from '../types';
import { loadRegions } from '../api';

const props = defineProps<{
  meta: MetaDoc;
  selectedScope: string; // 'ALL' | 'city:<code>' | 'bundle:<key>'
}>();

const emit = defineEmits<{
  close: [];
  select: [scope: string, label: string, dataUrl: string | null, epgUrl?: string];
}>();

const tab = ref<'cities' | 'bundles'>('cities');
const query = ref('');
const bundles = ref<BundleMeta[]>([]);
const loadingBundles = ref(false);

onMounted(async () => {
  loadingBundles.value = true;
  try {
    const doc = await loadRegions(props.meta.revisions.regions);
    bundles.value = doc.bundles;
  } finally {
    loadingBundles.value = false;
  }
});

const filteredCities = computed<CityMeta[]>(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.meta.cities;
  return props.meta.cities.filter((c) => c.name.toLowerCase().includes(q) || c.code.includes(q));
});

const filteredBundles = computed<BundleMeta[]>(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return bundles.value;
  return bundles.value.filter(
    (b) =>
      b.name.toLowerCase().includes(q) ||
      b.bundle.toLowerCase().includes(q) ||
      b.codes.some((c) => c.includes(q))
  );
});

function pickAll() {
  emit('select', 'ALL', '全省总表', null);
}

function pickCity(c: CityMeta) {
  emit('select', `city:${c.code}`, `${c.name} (${c.code})`, c.dataUrl, c.epgUrl);
}

function pickBundle(b: BundleMeta) {
  emit('select', `bundle:${b.bundle}`, b.name, b.dataUrl, b.epgUrl);
}
</script>

<template>
  <div class="modal-overlay" @click.self="emit('close')" @wheel.self.prevent @touchmove.self.prevent>
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="切换地区与配置">
      <div class="modal-head">
        <h2>选择地区或省网配置</h2>
        <button type="button" class="btn btn-sm btn-ghost" @click="emit('close')">关闭</button>
      </div>
      <div class="modal-body">
        <input
          v-model="query"
          type="search"
          class="search-input"
          style="height:38px;padding:0 12px;font-size:13.5px;margin-bottom:12px;"
          placeholder="搜索地市名或省网编码（如 广州、020、1684）"
          autofocus
        />

        <div class="filter-group" style="margin-bottom:12px;">
          <button type="button" class="chip" :class="{ active: tab === 'cities' }" @click="tab = 'cities'">
            21 地市 <span class="chip-count">{{ meta.cities.length }}</span>
          </button>
          <button type="button" class="chip" :class="{ active: tab === 'bundles' }" @click="tab = 'bundles'">
            全部省网配置组 <span class="chip-count">{{ meta.totals.bundles }}</span>
          </button>
        </div>

        <div class="option-list">
          <button
            v-if="!query"
            type="button"
            class="option-row"
            :class="{ active: selectedScope === 'ALL' }"
            @click="pickAll"
          >
            <div>
              <div style="font-weight:600;">全省总表</div>
              <div style="font-size:12px;color:var(--text-muted);">
                汇集全部 {{ meta.totals.channels }} 个组播频道 · {{ meta.totals.regions }} 个省网编码
              </div>
            </div>
            <span v-if="selectedScope === 'ALL'" class="tag tag-accent">当前</span>
          </button>

          <template v-if="tab === 'cities'">
            <button
              v-for="c in filteredCities"
              :key="c.code"
              type="button"
              class="option-row"
              :class="{ active: selectedScope === `city:${c.code}` }"
              @click="pickCity(c)"
            >
              <div>
                <div style="font-weight:600;">{{ c.name }} <span style="color:var(--text-muted);font-weight:400;">({{ c.code }})</span></div>
                <div style="font-size:12px;color:var(--text-muted);">
                  {{ c.channelCount }} 个频道 · {{ c.programmes.toLocaleString('zh-CN') }} 条节目
                </div>
              </div>
              <span v-if="selectedScope === `city:${c.code}`" class="tag tag-accent">当前</span>
            </button>
          </template>

          <template v-else>
            <div v-if="loadingBundles" style="color:var(--text-muted);font-size:13px;">正在读取配置组…</div>
            <button
              v-for="b in filteredBundles"
              :key="b.bundle"
              type="button"
              class="option-row"
              :class="{ active: selectedScope === `bundle:${b.bundle}` }"
              @click="pickBundle(b)"
            >
              <div style="min-width:0;">
                <div style="font-weight:600;">{{ b.name }}</div>
                <div style="font-size:12px;color:var(--text-muted);">
                  {{ b.channelCount }} 个频道 · {{ b.codes.length }} 个共享编码
                  <template v-if="b.codes.length <= 6">（{{ b.codes.join(', ') }}）</template>
                  <template v-else>（{{ b.codes.slice(0, 6).join(', ') }} 等）</template>
                </div>
              </div>
              <span v-if="selectedScope === `bundle:${b.bundle}`" class="tag tag-accent">当前</span>
            </button>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>
