<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { downloadText, loadRegionBundle } from '../api';
import { favoriteChannels, type Favorites } from '../favorites';
import { isHidden, loadPlaylistOptions, makePlaylist, proxyPrefix, savePlaylistOptions } from '../playlist';
import type { ChannelItem, MetaDoc } from '../types';

const props = defineProps<{
  meta: MetaDoc;
  allChannels: ChannelItem[];
  activeChannels: ChannelItem[];
  scopeLabel: string;
  scopeEpg: string;
  favorites: Favorites;
  favoriteScope?: string;
}>();
const emit = defineEmits<{ copy: [text: string, label: string] }>();
const options = ref(loadPlaylistOptions());
if (props.favoriteScope) {
  options.value.scope = props.favoriteScope;
  options.value.includeHidden = true;
}
const storageError = ref(false);
watch(options, (value) => {
  try {
    savePlaylistOptions(value);
    storageError.value = false;
  } catch {
    storageError.value = true;
  }
}, { deep: true });

const city = computed(() => props.meta.cities.find((c) => options.value.scope === `city:${c.code}`));
const group = computed(() => props.favorites.groups.find((g) => options.value.scope === `group:${g.name}`));
watch(() => options.value.scope, (scope) => {
  if ((scope.startsWith('group:') && !group.value) || (scope.startsWith('city:') && !city.value)) options.value.scope = 'current';
}, { immediate: true });
const retry = ref(0);
const cityChannels = ref<ChannelItem[]>([]);
const loading = ref(false);
const loadError = ref(false);
watch([city, retry], async ([value], _, onCleanup) => {
  let stale = false;
  onCleanup(() => { stale = true; });
  cityChannels.value = [];
  loading.value = Boolean(value);
  loadError.value = false;
  if (!value) return;
  try {
    const doc = await loadRegionBundle(value.dataUrl, props.meta.contentVersion);
    if (!stale) cityChannels.value = doc.channels;
  } catch {
    if (!stale) loadError.value = true;
  } finally {
    if (!stale) loading.value = false;
  }
}, { immediate: true });

const channels = computed(() => {
  if (city.value) return cityChannels.value;
  if (group.value) return favoriteChannels(props.allChannels, group.value.ids);
  if (options.value.scope === 'favorites') return favoriteChannels(props.allChannels, props.favorites.ids);
  return options.value.scope === 'current' ? props.activeChannels : props.allChannels;
});
const epgPath = computed(() => city.value?.epgUrl || (options.value.scope === 'current' ? props.scopeEpg : props.meta.exports.epgUrl));
const categories = computed(() => [...new Set(channels.value.filter((ch) => options.value.includeHidden || !isHidden(ch)).map((ch) => ch.cat))]);
const proxy = computed(() => {
  if (options.value.source === 'gudou') return { prefix: '', error: '' };
  try {
    return { prefix: proxyPrefix(options.value.proxy), error: '' };
  } catch (e) {
    return { prefix: '', error: e instanceof Error && e.message !== 'Invalid URL' ? e.message : '代理前缀格式不正确' };
  }
});
const playlist = computed(() => proxy.value.error || loading.value || loadError.value ? null :
  makePlaylist(channels.value, options.value, proxy.value.prefix, epgPath.value));
const preview = computed(() => playlist.value?.lines.slice(0, 16).join('\n') ?? '');

function exportPlaylist(download: boolean) {
  if (!playlist.value?.count) return;
  const format = options.value.format;
  const text = playlist.value.lines.join('\n') + '\n';
  if (download) downloadText(`gcable-${city.value?.code || (group.value || options.value.scope === 'favorites' ? 'favorites' : options.value.scope)}.${format}`, text, format === 'm3u' ? 'audio/x-mpegurl' : 'text/plain');
  else emit('copy', text, `自定义 ${format.toUpperCase()}`);
}
</script>

<template>
  <div class="field-block">
    <div class="kv-grid control-grid">
      <label class="control-field">频道范围
        <select v-model="options.scope" class="control-select">
          <option value="current">当前地区 · {{ scopeLabel }}</option>
          <option value="all">全省总表</option>
          <option value="favorites">个人收藏夹 ({{ favorites.ids.length }})</option>
          <optgroup v-if="favorites.groups.length" label="收藏分组">
            <option v-for="g in favorites.groups" :key="g.name" :value="`group:${g.name}`">{{ g.name }} ({{ g.ids.length }})</option>
          </optgroup>
          <optgroup label="21 地市">
            <option v-for="c in meta.cities" :key="c.code" :value="`city:${c.code}`">{{ c.name }} ({{ c.code }})</option>
          </optgroup>
        </select>
      </label>
      <label class="control-field">源模式
        <select v-model="options.source" class="control-select">
          <option value="rtp">仅组播</option>
          <option value="gudou">仅谷豆 HLS</option>
          <option value="rtp-first">混合 · 组播优先</option>
          <option value="gudou-first">混合 · 谷豆优先</option>
        </select>
      </label>
      <label v-if="options.source !== 'gudou'" class="control-field">udpxy / msd_lite 代理前缀
        <input v-model="options.proxy" class="control-input" type="url" inputmode="url" autocomplete="off"
          placeholder="http://192.168.1.1:4022/rtp/" :aria-invalid="Boolean(proxy.error)" />
      </label>
      <label class="control-field">输出格式
        <select v-model="options.format" class="control-select">
          <option value="m3u">M3U (.m3u)</option>
          <option value="txt">TVBox / DIYP / 影视仓 (.txt)</option>
        </select>
      </label>
    </div>
    <p v-if="proxy.error" class="control-error" role="alert">{{ proxy.error }}</p>
    <p v-else-if="proxy.prefix" class="control-note">代理前缀 {{ proxy.prefix }}</p>
    <div class="filter-bar">
      <div class="filter-group control-checks">
        <label><input v-model="options.onlyHd" type="checkbox" /> 仅高清 / 4K</label>
        <label><input v-model="options.onlyGudou" type="checkbox" /> 仅谷豆可播</label>
        <label><input v-model="options.includeHidden" type="checkbox" /> 包含隐藏发现</label>
        <template v-if="options.format === 'm3u'">
          <label><input v-model="options.logo" type="checkbox" /> 台标</label>
          <label><input v-model="options.epg" type="checkbox" /> XMLTV</label>
          <label><input v-model="options.catchup" type="checkbox" /> 14 天回看</label>
        </template>
      </div>
    </div>
    <details v-if="categories.length" class="control-details" open>
      <summary>频道分类</summary>
      <div class="filter-group control-checks">
        <button type="button" class="btn btn-sm btn-ghost" @click="options.excludedCategories = []">全选</button>
        <button type="button" class="btn btn-sm btn-ghost" @click="options.excludedCategories = [...new Set([...options.excludedCategories, ...categories])]">取消全选</button>
        <label v-for="cat in categories" :key="cat">
          <input type="checkbox" :checked="!options.excludedCategories.includes(cat)"
            @change="options.excludedCategories = ($event.target as HTMLInputElement).checked ? options.excludedCategories.filter((c) => c !== cat) : [...options.excludedCategories, cat]" />
          {{ cat }}
        </label>
      </div>
    </details>
  </div>
  <div class="field-block" aria-live="polite">
    <p v-if="loading" class="control-note">正在读取地区频道…</p>
    <p v-else-if="loadError" class="control-error">地区频道读取失败 <button class="btn btn-sm" type="button" @click="retry++">重试</button></p>
    <template v-else-if="playlist?.count">
      <div class="field-label">{{ playlist.count }} 个频道 · 预览前 {{ Math.min(16, playlist.lines.length) }} 行</div>
      <pre class="playlist-preview">{{ preview }}</pre>
    </template>
    <p v-else-if="!proxy.error" class="control-note">该范围和筛选条件下没有可导出的频道。</p>
    <div class="filter-group">
      <button type="button" class="btn btn-sm" :disabled="!playlist?.count" @click="exportPlaylist(false)">复制内容</button>
      <button type="button" class="btn btn-sm btn-primary" :disabled="!playlist?.count" @click="exportPlaylist(true)">下载 .{{ options.format }}</button>
    </div>
    <p v-if="options.source.endsWith('-first')" class="control-note">混合模式把备源排在主源之后，播放器可手动切换。</p>
    <p v-if="storageError" class="control-error">浏览器无法保存生成偏好。</p>
  </div>
</template>
