<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { loadIntel, loadRegionBundle, loadRegions } from '../api';
import type {
  BundleMeta,
  ChannelItem,
  IntelDoc,
  MetaDoc,
  RegionBundleDoc,
} from '../types';
import AppSelect from './AppSelect.vue';

const props = defineProps<{
  meta: MetaDoc;
  channels: ChannelItem[];
  defaultBundle?: string;
}>();

const emit = defineEmits<{
  open: [channelId: string];
  copy: [text: string, label: string];
  jumpHidden: [];
}>();

const tab = ref<'dvb' | 'diff' | 'anomaly'>('dvb');

const bundles = shallowRef<BundleMeta[]>([]);
const regionsLoading = ref(false);
const regionsError = ref('');

// Cache loaded RegionBundleDocs in component memory
const bundleCache = new Map<string, RegionBundleDoc>();

async function ensureRegions() {
  if (bundles.value.length) return;
  regionsLoading.value = true;
  regionsError.value = '';
  try {
    const doc = await loadRegions(props.meta.revisions.regions);
    bundles.value = doc.bundles;
    initDefaultBundles(doc.bundles);
  } catch (err) {
    regionsError.value = err instanceof Error ? err.message : '地区目录加载失败';
  } finally {
    regionsLoading.value = false;
  }
}

async function getBundleDoc(bkey: string): Promise<RegionBundleDoc | null> {
  const b = bundles.value.find((x) => x.bundle === bkey);
  if (!b) return null;
  const cached = bundleCache.get(bkey);
  if (cached) return cached;
  const doc = await loadRegionBundle(b.dataUrl, props.meta.contentVersion);
  bundleCache.set(bkey, doc);
  return doc;
}

const bundleOptions = computed(() => {
  const cityBundles = bundles.value.filter((b) => b.cities.length > 0);
  const otherBundles = bundles.value.filter((b) => b.cities.length === 0);
  return [
    ...cityBundles.map((b) => ({
      value: b.bundle,
      label: `${b.name} (${b.channelCount} 台)`,
    })),
    ...otherBundles.map((b) => ({
      value: b.bundle,
      label: `配置 ${b.bundle} (${b.codes.length} 码 · ${b.channelCount} 台)`,
    })),
  ];
});

// ---- Tab 1: DVB 频点表 ----
const dvbBundle = ref('');
const dvbDoc = shallowRef<RegionBundleDoc | null>(null);
const dvbLoading = ref(false);
const dvbQuery = ref('');
const dvbOnly4K = ref(false);

interface ParsedDvb {
  freqNum: number;
  freqLabel: string;
  sr: string;
  qam: string;
  sid: string;
  vpid: string;
  apid: string;
}

function parseDelivery(raw?: string): ParsedDvb | null {
  if (!raw || !raw.startsWith('delivery://')) return null;
  const parts = raw.slice('delivery://'.length).split('.');
  if (parts.length < 3) return null;
  const fRaw = Number(parts[0]);
  if (!Number.isFinite(fRaw) || fRaw <= 0) return null;
  const freqNum = fRaw >= 10000 ? fRaw / 1000 : fRaw;
  const freqLabel = Number.isInteger(freqNum) ? `${freqNum} MHz` : `${freqNum.toFixed(1)} MHz`;
  const srRaw = parts[1] && parts[1] !== 'null' ? parts[1] : '';
  const qamRaw = parts[2] && parts[2] !== 'null' ? `QAM-${parts[2]}` : '';
  const sid = parts[3] && parts[3] !== 'null' ? parts[3] : '';
  const vpid = parts[4] && parts[4] !== 'null' ? parts[4] : '';
  const apid = parts[5] && parts[5] !== 'null' ? parts[5] : '';
  return { freqNum, freqLabel, sr: srRaw, qam: qamRaw, sid, vpid, apid };
}

async function loadDvb() {
  if (!dvbBundle.value) return;
  dvbLoading.value = true;
  try {
    dvbDoc.value = await getBundleDoc(dvbBundle.value);
  } catch {
    dvbDoc.value = null;
  } finally {
    dvbLoading.value = false;
  }
}

watch(dvbBundle, () => {
  void loadDvb();
});

const dvbGroups = computed(() => {
  const doc = dvbDoc.value;
  if (!doc) return { groups: [], noDvbCount: 0, matchedChannels: 0 };
  const q = dvbQuery.value.trim().toLowerCase();
  const byFreq = new Map<number, { freqNum: number; freqLabel: string; qam: string; sr: string; items: { ch: ChannelItem; dvb: ParsedDvb }[] }>();
  let noDvbCount = 0;
  let matchedChannels = 0;

  for (const ch of doc.channels) {
    if (dvbOnly4K.value && ch.q !== '4K') continue;
    const dvb = parseDelivery(ch.delivery);
    if (!dvb) {
      noDvbCount += 1;
      continue;
    }
    if (q) {
      const hay = `${dvb.freqLabel} ${dvb.freqNum} ${dvb.sid} ${ch.name} ${ch.id} ${ch.num} ${ch.rtp}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    matchedChannels += 1;
    let grp = byFreq.get(dvb.freqNum);
    if (!grp) {
      grp = { freqNum: dvb.freqNum, freqLabel: dvb.freqLabel, qam: dvb.qam, sr: dvb.sr, items: [] };
      byFreq.set(dvb.freqNum, grp);
    }
    grp.items.push({ ch, dvb });
  }
  const groups = [...byFreq.values()].sort((a, b) => a.freqNum - b.freqNum);
  for (const g of groups) {
    g.items.sort((a, b) => (Number(a.dvb.sid) || 999999) - (Number(b.dvb.sid) || 999999));
  }
  return { groups, noDvbCount, matchedChannels };
});

// ---- Tab 2: 两地对比 ----
const diffA = ref('');
const diffB = ref('');
const diffDocA = shallowRef<RegionBundleDoc | null>(null);
const diffDocB = shallowRef<RegionBundleDoc | null>(null);
const diffLoading = ref(false);
const diffMode = ref<'onlyA' | 'onlyB' | 'changed' | 'same'>('changed');
const diffQuery = ref('');

async function loadDiff() {
  if (!diffA.value || !diffB.value) return;
  diffLoading.value = true;
  try {
    const [a, b] = await Promise.all([getBundleDoc(diffA.value), getBundleDoc(diffB.value)]);
    diffDocA.value = a;
    diffDocB.value = b;
  } finally {
    diffLoading.value = false;
  }
}

watch([diffA, diffB], () => {
  void loadDiff();
});

function swapDiff() {
  const tmp = diffA.value;
  diffA.value = diffB.value;
  diffB.value = tmp;
}

const diffStats = computed(() => {
  const a = diffDocA.value;
  const b = diffDocB.value;
  if (!a || !b) return { onlyA: [] as ChannelItem[], onlyB: [] as ChannelItem[], changed: [] as { id: string; name: string; q: string; diffs: string[]; a: ChannelItem; b: ChannelItem }[], same: [] as ChannelItem[] };
  const mapA = new Map(a.channels.map((c) => [c.id, c]));
  const mapB = new Map(b.channels.map((c) => [c.id, c]));
  const onlyA: ChannelItem[] = [];
  const onlyB: ChannelItem[] = [];
  const changed: { id: string; name: string; q: string; diffs: string[]; a: ChannelItem; b: ChannelItem }[] = [];
  const same: ChannelItem[] = [];

  for (const [id, ca] of mapA) {
    const cb = mapB.get(id);
    if (!cb) {
      onlyA.push(ca);
      continue;
    }
    const diffs: string[] = [];
    if (ca.num !== cb.num) diffs.push(`台号 ${ca.num} → ${cb.num}`);
    if (ca.name !== cb.name) diffs.push(`名称 ${ca.name} → ${cb.name}`);
    if (ca.rtp !== cb.rtp) diffs.push(`组播 ${ca.rtp} → ${cb.rtp}`);
    if ((ca.delivery || '') !== (cb.delivery || '')) {
      const da = parseDelivery(ca.delivery)?.freqLabel || ca.delivery || '无';
      const db = parseDelivery(cb.delivery)?.freqLabel || cb.delivery || '无';
      diffs.push(da !== db ? `频点 ${da} → ${db}` : 'DVB 参数不同');
    }
    if (diffs.length) {
      changed.push({ id, name: ca.name, q: ca.q || cb.q, diffs, a: ca, b: cb });
    } else {
      same.push(ca);
    }
  }
  for (const [id, cb] of mapB) {
    if (!mapA.has(id)) onlyB.push(cb);
  }
  return { onlyA, onlyB, changed, same };
});

const diffLabelA = computed(() => bundles.value.find((b) => b.bundle === diffA.value)?.name || diffA.value);
const diffLabelB = computed(() => bundles.value.find((b) => b.bundle === diffB.value)?.name || diffB.value);

const filteredDiffList = computed(() => {
  const q = diffQuery.value.trim().toLowerCase();
  const match = (id: string, name: string, extra = '') =>
    !q || `${id} ${name} ${extra}`.toLowerCase().includes(q);
  if (diffMode.value === 'onlyA') return diffStats.value.onlyA.filter((c) => match(c.id, c.name, c.rtp));
  if (diffMode.value === 'onlyB') return diffStats.value.onlyB.filter((c) => match(c.id, c.name, c.rtp));
  if (diffMode.value === 'same') return diffStats.value.same.filter((c) => match(c.id, c.name, c.rtp));
  return [];
});

const filteredChangedList = computed(() => {
  const q = diffQuery.value.trim().toLowerCase();
  return diffStats.value.changed.filter(
    (x) => !q || `${x.id} ${x.name} ${x.diffs.join(' ')}`.toLowerCase().includes(q)
  );
});

// ---- Tab 3: 孤品与特殊组播 ----
const intel = shallowRef<IntelDoc | null>(null);
const intelLoading = ref(false);
const intelError = ref('');
const anomalyMode = ref<'nonstd' | 'multi' | 'excl'>('nonstd');
const rtpTagFilter = ref('');
const exclFilter = ref<'all' | 'single' | 'gudou'>('all');
const anomalyQuery = ref('');

async function ensureIntel() {
  if (intel.value) return;
  intelLoading.value = true;
  intelError.value = '';
  try {
    intel.value = await loadIntel(props.meta.revisions.intel);
  } catch (err) {
    intelError.value = err instanceof Error ? err.message : '加载失败';
  } finally {
    intelLoading.value = false;
  }
}

const rtpTagOptions = ['FCC 快速换台', '5005 端口', '239.13 地市段', '其他专网段'];

const filteredNonStd = computed(() => {
  const doc = intel.value;
  if (!doc) return [];
  const q = anomalyQuery.value.trim().toLowerCase();
  return doc.nonStandardRtp.filter((x) => {
    if (rtpTagFilter.value && x.tag !== rtpTagFilter.value) return false;
    if (q && !`${x.id} ${x.name} ${x.label} ${x.bundle} ${x.rtp} ${x.tag}`.toLowerCase().includes(q)) return false;
    return true;
  });
});

const filteredMulti = computed(() => {
  const doc = intel.value;
  if (!doc) return [];
  const q = anomalyQuery.value.trim().toLowerCase();
  return doc.multiRtp.filter((x) => {
    if (!q) return true;
    const rtps = x.variants.map((v) => `${v.rtp} ${v.labels.join(' ')}`).join(' ');
    return `${x.id} ${x.name} ${rtps}`.toLowerCase().includes(q);
  });
});

const filteredExcl = computed(() => {
  const doc = intel.value;
  if (!doc) return [];
  const q = anomalyQuery.value.trim().toLowerCase();
  return doc.exclusive.filter((x) => {
    if (exclFilter.value === 'single' && x.rcCount !== 1) return false;
    if (exclFilter.value === 'gudou' && !x.gudouOk) return false;
    if (q && !`${x.id} ${x.name} ${x.labels.join(' ')} ${x.bundles.join(' ')} ${x.rtp}`.toLowerCase().includes(q)) return false;
    return true;
  });
});

function initDefaultBundles(list: BundleMeta[]) {
  if (!list.length) return;
  const pick = (prefer: string | undefined, fallbackCode: string, idx: number) => {
    if (prefer && list.some((b) => b.bundle === prefer)) return prefer;
    const byCity = list.find((b) => b.cityCodes.includes(fallbackCode));
    if (byCity) return byCity.bundle;
    return list[Math.min(idx, list.length - 1)].bundle;
  };
  if (!dvbBundle.value) dvbBundle.value = pick(props.defaultBundle, '020', 0);
  if (!diffA.value) diffA.value = pick(props.defaultBundle, '020', 0);
  if (!diffB.value) {
    const b = pick(undefined, '1684', 1);
    diffB.value = b === diffA.value ? (list.find((x) => x.bundle !== diffA.value)?.bundle || b) : b;
  }
}

watch(tab, (t) => {
  if (t === 'anomaly') void ensureIntel();
  else void ensureRegions();
});

onMounted(() => {
  void ensureRegions();
  void ensureIntel();
});
</script>

<template>
  <section class="intel-view" aria-label="频点与对比">
    <header class="intel-header">
      <div class="intel-title-group">
        <h2>频点与对比</h2>
        <span v-if="intel" class="guide-meta">
          广播 {{ intel.summary.radio }} 个 · 多码率 {{ intel.summary.fourTierBitrate }} 个 · 隐藏台 {{ intel.summary.hidden }} 个
        </span>
      </div>
      <div class="view-tabs" role="tablist" aria-label="分类">
        <button
          type="button"
          class="view-tab"
          role="tab"
          :class="{ active: tab === 'dvb' }"
          :aria-selected="tab === 'dvb'"
          @click="tab = 'dvb'"
        >
          频点表
        </button>
        <button
          type="button"
          class="view-tab"
          role="tab"
          :class="{ active: tab === 'diff' }"
          :aria-selected="tab === 'diff'"
          @click="tab = 'diff'"
        >
          两地对比
        </button>
        <button
          type="button"
          class="view-tab"
          role="tab"
          :class="{ active: tab === 'anomaly' }"
          :aria-selected="tab === 'anomaly'"
          @click="tab = 'anomaly'"
        >
          特殊频道
        </button>
      </div>
    </header>

    <!-- Tab 1: DVB 频点表 -->
    <template v-if="tab === 'dvb'">
      <div class="intel-controls">
        <div class="intel-select-wrap">
          <AppSelect v-model="dvbBundle" label="选择地区" :options="bundleOptions" />
        </div>
        <input
          v-model="dvbQuery"
          type="search"
          class="search-input intel-search"
          placeholder="搜频点（如 427）、台名或 SID"
          aria-label="筛选频点或频道"
        />
        <button
          type="button"
          class="chip"
          :class="{ active: dvbOnly4K }"
          @click="dvbOnly4K = !dvbOnly4K"
        >
          仅 4K
        </button>
      </div>

      <p v-if="regionsLoading || dvbLoading" class="guide-meta">正在加载频点表…</p>
      <p v-else-if="regionsError" class="guide-meta" style="color:var(--danger);">{{ regionsError }}</p>
      <template v-else-if="dvbDoc">
        <div class="intel-submeta">
          共 <strong>{{ dvbGroups.groups.length }}</strong> 个频点 ·
          <strong>{{ dvbGroups.matchedChannels }}</strong> 个频道
          <span v-if="dvbGroups.noDvbCount"> · 另有 {{ dvbGroups.noDvbCount }} 个台没标频点</span>
        </div>
        <div v-if="!dvbGroups.groups.length" class="intel-empty">没有匹配的频点或频道</div>
        <div v-else class="intel-freq-list">
          <article v-for="grp in dvbGroups.groups" :key="grp.freqNum" class="intel-freq-card">
            <header class="intel-freq-head">
              <strong>{{ grp.freqLabel }}</strong>
              <span class="intel-freq-params">
                <template v-if="grp.qam">{{ grp.qam }}</template>
                <template v-if="grp.sr"> · {{ grp.sr }}</template>
              </span>
              <span class="intel-freq-count">{{ grp.items.length }} 台</span>
            </header>
            <div class="intel-freq-rows">
              <button
                v-for="{ ch, dvb } in grp.items"
                :key="ch.id"
                type="button"
                class="intel-freq-item"
                @click="emit('open', ch.id)"
              >
                <span class="intel-item-num">#{{ ch.num }}</span>
                <span class="intel-item-name">{{ ch.name }}</span>
                <span v-if="ch.q" class="tag" :class="{ 'tag-4k': ch.q === '4K' }">{{ ch.q }}</span>
                <span class="intel-item-pids">
                  <template v-if="dvb.sid">SID {{ dvb.sid }}</template>
                  <template v-if="dvb.vpid"> · V {{ dvb.vpid }}</template>
                  <template v-if="dvb.apid"> · A {{ dvb.apid }}</template>
                </span>
                <span class="intel-item-rtp hide-mobile">{{ ch.rtp }}</span>
              </button>
            </div>
          </article>
        </div>
      </template>
    </template>

    <!-- Tab 2: 两地对比 -->
    <template v-else-if="tab === 'diff'">
      <div class="intel-controls intel-diff-pickers">
        <div class="intel-select-wrap">
          <AppSelect v-model="diffA" label="地区 A" :options="bundleOptions" />
        </div>
        <button type="button" class="btn btn-sm" @click="swapDiff">互换</button>
        <div class="intel-select-wrap">
          <AppSelect v-model="diffB" label="地区 B" :options="bundleOptions" />
        </div>
      </div>
      <div class="intel-controls">
        <button
          type="button"
          class="chip"
          :class="{ active: diffMode === 'onlyA' }"
          @click="diffMode = 'onlyA'"
        >
          仅 A 有 ({{ diffStats.onlyA.length }})
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: diffMode === 'onlyB' }"
          @click="diffMode = 'onlyB'"
        >
          仅 B 有 ({{ diffStats.onlyB.length }})
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: diffMode === 'changed' }"
          @click="diffMode = 'changed'"
        >
          参数不同 ({{ diffStats.changed.length }})
        </button>
        <button
          type="button"
          class="chip"
          :class="{ active: diffMode === 'same' }"
          @click="diffMode = 'same'"
        >
          完全相同 ({{ diffStats.same.length }})
        </button>
        <input
          v-model="diffQuery"
          type="search"
          class="search-input intel-search"
          placeholder="筛选频道或差异（如 4K / 重庆）"
          aria-label="筛选对比结果"
        />
      </div>

      <p v-if="regionsLoading || diffLoading" class="guide-meta">正在对比…</p>
      <template v-else-if="diffDocA && diffDocB">
        <div class="intel-submeta">
          A：<strong>{{ diffLabelA }}</strong>（{{ diffDocA.channels.length }} 台） ·
          B：<strong>{{ diffLabelB }}</strong>（{{ diffDocB.channels.length }} 台）
        </div>

        <div v-if="diffMode === 'changed'" class="intel-table">
          <p v-if="!filteredChangedList.length" class="intel-empty">没有参数差异项</p>
          <button
            v-for="row in filteredChangedList"
            :key="row.id"
            type="button"
            class="intel-diff-row"
            @click="emit('open', row.id)"
          >
            <div class="intel-diff-head">
              <strong>{{ row.name }}</strong>
              <span class="guide-meta">ID {{ row.id }}</span>
              <span v-if="row.q" class="tag" :class="{ 'tag-4k': row.q === '4K' }">{{ row.q }}</span>
            </div>
            <div class="intel-diff-details">
              <span v-for="(d, idx) in row.diffs" :key="idx" class="intel-diff-pill">{{ d }}</span>
            </div>
          </button>
        </div>

        <div v-else class="intel-table">
          <p v-if="!filteredDiffList.length" class="intel-empty">无匹配频道</p>
          <button
            v-for="ch in filteredDiffList"
            :key="ch.id"
            type="button"
            class="intel-freq-item"
            @click="emit('open', ch.id)"
          >
            <span class="intel-item-num">#{{ ch.num }}</span>
            <span class="intel-item-name">{{ ch.name }}</span>
            <span v-if="ch.q" class="tag" :class="{ 'tag-4k': ch.q === '4K' }">{{ ch.q }}</span>
            <span class="intel-item-pids">ID {{ ch.id }} · {{ ch.cat }}</span>
            <span class="intel-item-rtp hide-mobile">{{ ch.rtp }}</span>
          </button>
        </div>
      </template>
    </template>

    <!-- Tab 3: 孤品与特殊组播 -->
    <template v-else>
      <p v-if="intelLoading" class="guide-meta">正在加载…</p>
      <p v-else-if="intelError" class="guide-meta" style="color:var(--danger);">{{ intelError }}</p>
      <template v-else-if="intel">
        <div class="intel-summary-strip">
          <span>特殊组播 <strong>{{ intel.summary.nonStandardRtp }}</strong></span>
          <span>多套组播 <strong>{{ intel.summary.multiRtp }}</strong></span>
          <span>独占台 <strong>{{ intel.summary.exclusive }}</strong></span>
          <span>广播 <strong>{{ intel.summary.radio }}</strong></span>
          <span>多码率 <strong>{{ intel.summary.fourTierBitrate }}</strong></span>
          <button
            v-if="intel.summary.hidden"
            type="button"
            class="chip"
            style="margin-left:auto;"
            @click="emit('jumpHidden')"
          >
            看隐藏台 ({{ intel.summary.hidden }})
          </button>
        </div>

        <div class="intel-controls">
          <button
            type="button"
            class="chip"
            :class="{ active: anomalyMode === 'nonstd' }"
            @click="anomalyMode = 'nonstd'"
          >
            特殊组播 ({{ intel.summary.nonStandardRtp }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: anomalyMode === 'multi' }"
            @click="anomalyMode = 'multi'"
          >
            多套组播 ({{ intel.summary.multiRtp }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ active: anomalyMode === 'excl' }"
            @click="anomalyMode = 'excl'"
          >
            少数地区独占 ({{ intel.summary.exclusive }})
          </button>
          <input
            v-model="anomalyQuery"
            type="search"
            class="search-input intel-search"
            placeholder="搜频道、地区配置或组播地址"
            aria-label="筛选特殊频道"
          />
        </div>

        <template v-if="anomalyMode === 'nonstd'">
          <div class="intel-sub-chips">
            <button type="button" class="chip" :class="{ active: rtpTagFilter === '' }" @click="rtpTagFilter = ''">
              全部
            </button>
            <button
              v-for="tg in rtpTagOptions"
              :key="tg"
              type="button"
              class="chip"
              :class="{ active: rtpTagFilter === tg }"
              @click="rtpTagFilter = tg"
            >
              {{ tg }}
            </button>
          </div>
          <div class="intel-table">
            <p v-if="!filteredNonStd.length" class="intel-empty">无匹配记录</p>
            <div
              v-for="item in filteredNonStd"
              :key="`${item.id}:${item.bundle}:${item.rtp}`"
              class="intel-row-card"
              @click="emit('open', item.id)"
            >
              <div class="intel-row-main">
                <div class="intel-diff-head">
                  <strong>{{ item.name }}</strong>
                  <span class="guide-meta">ID {{ item.id }}</span>
                  <span class="tag">{{ item.tag }}</span>
                  <span class="guide-meta">{{ item.label }}（{{ item.codesCount }} 码）</span>
                </div>
                <div class="intel-mono">{{ item.rtp }}</div>
              </div>
              <button
                type="button"
                class="btn btn-sm"
                @click.stop="emit('copy', item.rtp, `${item.name} 组播`)"
              >
                复制
              </button>
            </div>
          </div>
        </template>

        <template v-else-if="anomalyMode === 'multi'">
          <div class="intel-table">
            <p v-if="!filteredMulti.length" class="intel-empty">无匹配记录</p>
            <div
              v-for="item in filteredMulti"
              :key="item.id"
              class="intel-row-card intel-row-stack"
              @click="emit('open', item.id)"
            >
              <div class="intel-diff-head">
                <strong>{{ item.name }}</strong>
                <span class="guide-meta">ID {{ item.id }} · {{ item.variants.length }} 套组播</span>
              </div>
              <div class="intel-variants">
                <div v-for="v in item.variants" :key="v.rtp" class="intel-variant-line">
                  <span class="intel-mono">{{ v.rtp }}</span>
                  <span class="guide-meta">{{ v.labels.join(' / ') }}（{{ v.codesCount }} 码）</span>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    @click.stop="emit('copy', v.rtp, `${item.name} 组播`)"
                  >
                    复制
                  </button>
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="intel-sub-chips">
            <button type="button" class="chip" :class="{ active: exclFilter === 'all' }" @click="exclFilter = 'all'">
              全部（≤3 码）
            </button>
            <button type="button" class="chip" :class="{ active: exclFilter === 'single' }" @click="exclFilter = 'single'">
              单码独占（1 码）
            </button>
            <button type="button" class="chip" :class="{ active: exclFilter === 'gudou' }" @click="exclFilter = 'gudou'">
              谷豆可播
            </button>
          </div>
          <div class="intel-table">
            <p v-if="!filteredExcl.length" class="intel-empty">无匹配记录</p>
            <div
              v-for="item in filteredExcl"
              :key="item.id"
              class="intel-row-card"
              @click="emit('open', item.id)"
            >
              <div class="intel-row-main">
                <div class="intel-diff-head">
                  <strong>{{ item.name }}</strong>
                  <span class="guide-meta">ID {{ item.id }}</span>
                  <span v-if="item.q" class="tag" :class="{ 'tag-4k': item.q === '4K' }">{{ item.q }}</span>
                  <span v-if="item.gudouOk" class="tag tag-ok">谷豆</span>
                  <span class="tag">{{ item.rcCount }} 码</span>
                  <span class="guide-meta">{{ item.labels.join(' / ') }}</span>
                </div>
                <div class="intel-mono">{{ item.rtp }}</div>
              </div>
              <button
                type="button"
                class="btn btn-sm"
                @click.stop="emit('copy', item.rtp, `${item.name} 组播`)"
              >
                复制
              </button>
            </div>
          </div>
        </template>
      </template>
    </template>
  </section>
</template>
