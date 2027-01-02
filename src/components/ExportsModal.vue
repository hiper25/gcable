<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import type { BundleMeta, ChannelItem, MetaDoc } from '../types';
import { absoluteUrl, loadRegions } from '../api';
import type { Favorites } from '../favorites';
import PlaylistGenerator from './PlaylistGenerator.vue';

const props = defineProps<{
  meta: MetaDoc;
  allChannels: ChannelItem[];
  activeChannels: ChannelItem[];
  scopeLabel: string;
  scopeEpg: string;
  favorites: Favorites;
  favoriteScope?: string;
}>();

const emit = defineEmits<{
  close: [];
  copy: [text: string, label: string];
}>();

const tab = ref<'quick' | 'custom'>(props.favoriteScope ? 'custom' : 'quick');
const view = ref<'cities' | 'bundles'>('cities');
const query = ref('');
const bundles = ref<BundleMeta[]>([]);

onMounted(async () => {
  try {
    const doc = await loadRegions(props.meta.revisions.regions);
    bundles.value = doc.bundles;
  } catch {
    bundles.value = [];
  }
});

const filteredCities = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return props.meta.cities;
  return props.meta.cities.filter((c) => c.name.toLowerCase().includes(q) || c.code.includes(q));
});

const filteredBundles = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return bundles.value;
  return bundles.value.filter(
    (b) => b.name.toLowerCase().includes(q) || b.bundle.includes(q) || b.codes.some((c) => c.includes(q))
  );
});
</script>

<template>
  <div class="modal-overlay" @click.self="emit('close')" @wheel.self.prevent @touchmove.self.prevent>
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="订阅与 EPG 导出">
      <div class="modal-head">
        <h2>订阅链接与 EPG 导出</h2>
        <button type="button" class="btn btn-sm btn-ghost" @click="emit('close')">关闭</button>
      </div>
      <div class="inspector-tabs" role="tablist" aria-label="订阅导出方式">
        <button type="button" class="tab-btn" role="tab" :aria-selected="tab === 'quick'" :class="{ active: tab === 'quick' }" @click="tab = 'quick'">快捷订阅</button>
        <button type="button" class="tab-btn" role="tab" :aria-selected="tab === 'custom'" :class="{ active: tab === 'custom' }" @click="tab = 'custom'">自定义生成</button>
      </div>
      <div class="modal-body">
        <PlaylistGenerator v-if="tab === 'custom'" :meta="meta" :all-channels="allChannels" :active-channels="activeChannels"
          :scope-label="scopeLabel" :scope-epg="scopeEpg" :favorites="favorites" :favorite-scope="favoriteScope"
          @copy="(text, label) => emit('copy', text, label)" />
        <template v-else>
        <div class="field-block" style="background:var(--accent-soft);border-color:var(--accent-border);">
          <div style="font-weight:600;margin-bottom:4px;">全省总表</div>
          <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
            {{ meta.totals.channels }} 个频道（{{ meta.totals.multicastAll || meta.totals.channels }} 条全量去重组播流）·
            {{ meta.totals.gudouPlayable }} 个谷豆可播 ·
            {{ meta.totals.programmes.toLocaleString('zh-CN') }} 条节目
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            <button
              type="button"
              class="btn btn-sm btn-primary"
              @click="emit('copy', absoluteUrl(meta.exports.playlistUrl), '全省组播 M3U')"
            >
              复制组播 M3U
            </button>
            <button
              v-if="meta.exports.multicastAllUrl"
              type="button"
              class="btn btn-sm btn-primary"
              @click="emit('copy', absoluteUrl(meta.exports.multicastAllUrl), '全量去重组播 M3U')"
            >
              复制全量组播 ({{ meta.totals.multicastAll }})
            </button>
            <button
              type="button"
              class="btn btn-sm"
              @click="emit('copy', absoluteUrl(meta.exports.gudouUrl), '全省谷豆 M3U')"
            >
              复制谷豆 M3U
            </button>
            <button
              type="button"
              class="btn btn-sm"
              @click="emit('copy', absoluteUrl(meta.exports.epgUrl), '全省 EPG XML')"
            >
              复制 EPG 链接
            </button>
            <a class="btn btn-sm" :href="`./${meta.exports.playlistUrl}`" download="gcable_multicast.m3u">下载组播</a>
            <a
              v-if="meta.exports.multicastAllUrl"
              class="btn btn-sm"
              :href="`./${meta.exports.multicastAllUrl}`"
              download="gcable_multicast_all.m3u"
            >
              下载全量组播
            </a>
            <a class="btn btn-sm" :href="`./${meta.exports.gudouUrl}`" download="gcable_gudou.m3u">下载谷豆</a>
            <a class="btn btn-sm" :href="`./${meta.exports.epgUrl}`" download="gcable_epg.xml">下载 XMLTV</a>
          </div>
        </div>

        <input
          v-model="query"
          type="search"
          class="search-input"
          style="height:36px;padding:0 12px;font-size:13px;margin-bottom:10px;"
          placeholder="筛选地市或区域编码…"
        />

        <div class="filter-group" style="margin-bottom:10px;">
          <button type="button" class="chip" :class="{ active: view === 'cities' }" @click="view = 'cities'">
            21 地市
          </button>
          <button type="button" class="chip" :class="{ active: view === 'bundles' }" @click="view = 'bundles'">
            全部配置组 ({{ meta.totals.bundles }})
          </button>
        </div>

        <div class="option-list">
          <template v-if="view === 'cities'">
            <div v-for="c in filteredCities" :key="c.code" class="field-block" style="margin-bottom:0;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                <span style="font-weight:600;">{{ c.name }} ({{ c.code }})</span>
                <span style="font-size:12px;color:var(--text-muted);">{{ c.channelCount }} 频道 · {{ c.programmes.toLocaleString('zh-CN') }} 节目</span>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                <button type="button" class="btn btn-sm" @click="emit('copy', absoluteUrl(c.playlistUrl), `${c.name} 组播 M3U`)">复制组播</button>
                <button type="button" class="btn btn-sm" @click="emit('copy', absoluteUrl(c.gudouUrl), `${c.name} 谷豆 M3U`)">复制谷豆</button>
                <button type="button" class="btn btn-sm" @click="emit('copy', absoluteUrl(c.epgUrl), `${c.name} EPG`)">复制 EPG (.gz)</button>
                <a class="btn btn-sm" :href="`./${c.epgUrl}`" :download="`gcable_${c.code}.xml.gz`">下载 EPG</a>
              </div>
            </div>
          </template>
          <template v-else>
            <div v-for="b in filteredBundles" :key="b.bundle" class="field-block" style="margin-bottom:0;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                <span style="font-weight:600;">{{ b.name }}</span>
                <span style="font-size:12px;color:var(--text-muted);">{{ b.channelCount }} 频道 · {{ b.codes.length }} 编码</span>
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                <button type="button" class="btn btn-sm" @click="emit('copy', absoluteUrl(b.playlistUrl), `${b.name} 组播 M3U`)">复制组播</button>
                <button type="button" class="btn btn-sm" @click="emit('copy', absoluteUrl(b.gudouUrl), `${b.name} 谷豆 M3U`)">复制谷豆</button>
                <button type="button" class="btn btn-sm" @click="emit('copy', absoluteUrl(b.epgUrl), `${b.name} EPG`)">复制 EPG (.gz)</button>
              </div>
            </div>
          </template>
        </div>
        </template>
      </div>
    </div>
  </div>
</template>
