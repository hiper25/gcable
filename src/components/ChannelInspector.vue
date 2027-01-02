<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import type { ChannelDetail, ChannelItem, EpgEntry, RenditionInfo } from '../types';
import { chinaMs, chinaToday, formatChinaTime, loadChannelDetail, loadEpg, replayUrl } from '../api';
import { catchupTemplate } from '../playlist';
import PlayerLinks from './PlayerLinks.vue';
import FavoriteStar from './FavoriteStar.vue';

const props = defineProps<{
  channel: ChannelItem;
  rev: string;
  activeRegionEpg?: string | null;
  favorite: boolean;
  initialTab: 'streams' | 'epg';
}>();

const emit = defineEmits<{
  close: [];
  copy: [text: string, label: string];
  'toggle-favorite': [];
}>();

const tab = ref<'streams' | 'epg' | 'dvb'>(props.initialTab);
watch(() => props.initialTab, (value) => { tab.value = value; });
const detail = ref<ChannelDetail | null>(null);
const loading = ref(false);
const loadErr = ref('');
const epg = ref<EpgEntry[]>([]);
const epgLoading = ref(false);
const activeDate = ref('');
const showAllRegions = ref(false);
const bodyRef = ref<HTMLElement | null>(null);

const stageLabel = (field: string, value?: string) => {
  const map: Record<string, Record<string, string>> = {
    requestStatus: { success: '请求成功', failed: '请求失败', skipped: '未执行', pending: '待检查' },
    parseStatus: { success: '解析成功', failed: '解析失败', skipped: '未执行', pending: '待检查' },
    decodeStatus: { success: '解码成功', failed: '解码失败', skipped: '未执行', pending: '待检查' },
  };
  return map[field]?.[value || 'pending'] || value || '未提供';
};

const renditionFile = (r: RenditionInfo) =>
  r.playlistPath ? r.playlistPath.split('/').pop() || r.playlistPath : '默认档位';

const renditionUrl = (r: RenditionInfo): string => {
  const base = detail.value?.gudou?.url || props.channel.gudou?.url;
  if (!base) return '';
  if (!r.playlistPath) return base;
  try {
    return new URL(r.playlistPath, base).href;
  } catch {
    return base;
  }
};

const logoSrc = computed(() => {
  const lid = detail.value?.logoId || props.channel.logoId || props.channel.id;
  return `./logos/${lid}.png`;
});

const formatCodec = (codec?: string | null): string => {
  if (!codec) return '未提供';
  const c = codec.toLowerCase();
  if (c === 'hevc' || c === 'h265') return 'H.265';
  if (c === 'h264' || c === 'avc') return 'H.264';
  if (c === 'mpeg2video') return 'MPEG-2';
  if (c === 'avs2' || c === 'avs3') return c.toUpperCase();
  if (c === 'aac') return 'AAC';
  if (c === 'ac3') return 'AC-3';
  if (c === 'eac3') return 'E-AC-3';
  if (c === 'mp2') return 'MP2';
  if (c === 'mp3') return 'MP3';
  return codec.toUpperCase();
};

const formatBitrate = (bps?: number | null): string => {
  if (!bps || bps <= 0) return '';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`;
  return `${Math.round(bps / 1000)} kbps`;
};

const formatFps = (r?: RenditionInfo | null): string => {
  if (!r?.frameRate) return '—';
  const parts = r.frameRate.split('/');
  const num = Number(parts[0]);
  const den = parts.length > 1 ? Number(parts[1]) : 1;
  const val = den > 0 ? num / den : num;
  if (!Number.isFinite(val) || val <= 0) return r.frameRate;
  const fpsStr = Number.isInteger(val) ? String(val) : val.toFixed(val < 30 ? 2 : 1).replace(/\.0$/, '');
  const scan = r.interlaced === true ? '隔行 (i)' : r.interlaced === false ? '逐行 (p)' : r.fieldOrder || '';
  return scan ? `${fpsStr} fps · ${scan}` : `${fpsStr} fps`;
};

const bestBitrate = (r?: RenditionInfo | null): { text: string; kind: string } | null => {
  if (!r) return null;
  if (r.totalBitRate && r.totalBitRate > 0) return { text: formatBitrate(r.totalBitRate), kind: '实测总码率' };
  if (r.videoBitRate && r.videoBitRate > 0) return { text: formatBitrate(r.videoBitRate), kind: '视频码率' };
  if (r.manifestBandwidth && r.manifestBandwidth > 0) return { text: formatBitrate(r.manifestBandwidth), kind: '清单声明' };
  return null;
};

const defLabel = (d?: string | null): string => {
  if (d === 'uhd') return '4K';
  if (d === 'hd') return '高清';
  if (d === 'sd') return '标清';
  return '';
};

const alignSourceLabel = (src?: string): string => {
  if (src === 'verified') return '人工/实流校准';
  if (src === 'sdt-alias' || src === 'sdt') return 'SDT 实流对齐';
  if (src === 'history') return '历史目录对齐';
  return '谷豆隐藏流自动发现';
};

const replayTemplate = computed(() => {
  const url = detail.value?.gudou?.url || props.channel.gudou?.url;
  const playable = detail.value?.gudou?.playable ?? props.channel.gudou?.ok;
  if (!url || !playable) return '';
  return catchupTemplate(url);
});
const dates = computed(() => {
  const set = new Set<string>();
  for (const item of epg.value) set.add(item.start.slice(0, 10));
  return Array.from(set).sort().reverse();
});

const visibleProgrammes = computed(() => {
  if (!activeDate.value || activeDate.value === 'ALL') return epg.value;
  return epg.value.filter((p) => p.start.startsWith(activeDate.value));
});

const nowTick = ref(Date.now());
let tickTimer: number | undefined;
onMounted(() => {
  tickTimer = window.setInterval(() => {
    nowTick.value = Date.now();
  }, 30000);
});
onUnmounted(() => {
  window.clearInterval(tickTimer);
});

const nowMs = computed(() => nowTick.value);

function isCurrent(p: EpgEntry): boolean {
  const s = chinaMs(p.start);
  const e = chinaMs(p.end);
  return s <= nowMs.value && nowMs.value < e;
}

const currentProgramme = computed(() => {
  const list = epg.value;
  if (!list.length) return null;
  const now = nowMs.value;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const s = chinaMs(p.start);
    const e = chinaMs(p.end);
    if (s <= now && now < e) {
      const progress = e > s ? Math.min(100, Math.max(0, Math.round(((now - s) / (e - s)) * 100))) : 0;
      return {
        title: p.placeholder ? '源站占位节目' : p.title,
        timeRange: `${p.start.slice(11, 16)} – ${p.end.slice(11, 16)}`,
        next: list[i + 1] ? (list[i + 1].placeholder ? '源站占位节目' : list[i + 1].title) : '',
        progress,
      };
    }
  }
  return null;
});

function categoryTone(cat: string): string {
  if (cat === '4K超高清') return 'tone-4k';
  if (cat === '央视频道') return 'tone-cctv';
  if (cat === '卫视频道') return 'tone-sat';
  if (cat === '港澳台') return 'tone-hk';
  if (cat === '广佛本地' || cat === '珠三角') return 'tone-gd';
  if (cat === '粤东西北') return 'tone-north';
  if (cat === '特色影视体育') return 'tone-movie';
  if (cat === '广播电台') return 'tone-radio';
  return 'tone-other';
}
function canReplay(p: EpgEntry): boolean {
  if (!replayTemplate.value || p.canReplay === false) return false;
  const s = chinaMs(p.start);
  const e = chinaMs(p.end);
  return e <= nowMs.value && s >= nowMs.value - 14 * 86400000 && e > s;
}

function copyProgrammeReplay(p: EpgEntry) {
  const base = detail.value?.gudou?.url || props.channel.gudou?.url;
  if (!base) return;
  emit('copy', replayUrl(base, chinaMs(p.start) / 1000, chinaMs(p.end) / 1000), `14天回看直链：${p.title}`);
}
let reqSeq = 0;

watch(
  () => [props.channel.id, props.activeRegionEpg] as const,
  async ([id, regionEpg]) => {
    const seq = ++reqSeq;
    loading.value = true;
    loadErr.value = '';
    detail.value = null;
    epg.value = [];
    epgLoading.value = false;
    activeDate.value = '';
    showAllRegions.value = false;
    bodyRef.value?.scrollTo({ top: 0 });
    try {
      const d = await loadChannelDetail(id, props.rev);
      if (seq !== reqSeq) return;
      detail.value = d;
      loading.value = false;

      const epgPath = typeof regionEpg === 'string' && regionEpg ? regionEpg : d.epgDefault;
      if (epgPath) {
        epgLoading.value = true;
        try {
          const list = await loadEpg(epgPath, props.rev);
          if (seq !== reqSeq) return;
          epg.value = list;
          const today = chinaToday();
          const allDates = Array.from(new Set(list.map((p) => p.start.slice(0, 10)))).sort().reverse();
          activeDate.value = allDates.includes(today) ? today : allDates[0] || 'ALL';
        } catch {
          if (seq === reqSeq) epg.value = [];
        } finally {
          if (seq === reqSeq) epgLoading.value = false;
        }
      }
    } catch {
      if (seq === reqSeq) {
        loadErr.value = '频道详情载入失败';
        loading.value = false;
      }
    }
  },
  { immediate: true }
);
</script>

<template>
  <div class="inspector-shell">
    <div class="inspector-backdrop" @click="emit('close')" @wheel.prevent @touchmove.prevent />
    <aside class="inspector" role="dialog" aria-label="频道详情">
    <div class="inspector-head">
      <div class="inspector-brand">
        <div class="ch-logo-wrap" :class="channel.logo ? '' : categoryTone(channel.cat)">
          <img
            v-if="channel.logo"
            :src="logoSrc"
            :alt="channel.name"
            loading="lazy"
          />
          <span v-else class="ch-logo-fallback">{{ channel.cat.slice(0, 2) }}</span>
        </div>
        <div class="inspector-title-wrap">
          <div class="inspector-title">{{ channel.name }}</div>
          <div class="inspector-sub">
            #{{ channel.num }} · ID {{ channel.id }} · {{ channel.cat }}
          </div>
        </div>
      </div>
      <div class="filter-group inspector-actions">
        <FavoriteStar :active="favorite" :label="favorite ? '取消收藏' : '收藏频道'" @click="emit('toggle-favorite')" />
        <button type="button" class="btn btn-sm" @click="emit('close')">关闭</button>
      </div>
    </div>

    <div v-if="currentProgramme" class="now-playing-bar" @click="tab = 'epg'">
      <div class="now-playing-top">
        <span class="tag tag-accent">正在播出</span>
        <span class="now-playing-title" :title="currentProgramme.title">{{ currentProgramme.title }}</span>
        <span class="now-playing-time">{{ currentProgramme.timeRange }}</span>
      </div>
      <div class="now-playing-track" aria-hidden="true">
        <div class="now-playing-fill" :style="{ width: `${currentProgramme.progress}%` }" />
      </div>
      <div v-if="currentProgramme.next" class="now-playing-next">
        稍后：{{ currentProgramme.next }}
      </div>
    </div>

    <div class="inspector-tabs" role="tablist">
      <button type="button" class="tab-btn" :class="{ active: tab === 'streams' }" @click="tab = 'streams'">
        播放地址
      </button>
      <button type="button" class="tab-btn" :class="{ active: tab === 'epg' }" @click="tab = 'epg'">
        节目单 ({{ epg.length }})
      </button>
      <button type="button" class="tab-btn" :class="{ active: tab === 'dvb' }" @click="tab = 'dvb'">
        参数与地区
      </button>
    </div>

    <div ref="bodyRef" class="inspector-body">
      <div v-if="loading" style="color:var(--text-muted);font-size:13px;">正在读取频道详情…</div>
      <div v-else-if="loadErr" style="color:var(--danger);font-size:13px;">{{ loadErr }}</div>

      <template v-else-if="detail">
        <!-- Tab 1: Streams -->
        <div v-if="tab === 'streams'">
          <div v-if="channel.rtp" class="field-block">
            <div class="field-label">
              <span>组播地址 (RTP)</span>
              <span class="tag">{{ detail.replay ? '支持 14 天回看' : '无回看' }}</span>
            </div>
            <div class="code-line">
              <span class="code-text">{{ channel.rtp }}</span>
              <button type="button" class="btn btn-sm" @click="emit('copy', channel.rtp, '组播地址')">复制</button>
            </div>
            <PlayerLinks :url="channel.rtp" />
          </div>
          <div v-else class="field-block">
            <div class="field-label">
              <span>来源说明</span>
              <span class="tag tag-hidden">{{ alignSourceLabel(detail.alignSource) }}</span>
            </div>
            <div style="font-size:12.5px;color:var(--text-muted);line-height:1.55;">
              <div v-if="detail.alignNote" style="color:var(--text-secondary);margin-bottom:3px;">
                {{ detail.alignNote }}
              </div>
              <div>
                该频道由 1000–10000 谷豆全段扫描自动发现，不在地区组播目录中，支持直接 HLS 播放与 14 天回看。
              </div>
            </div>
          </div>
          <div class="field-block">
            <div class="field-label">
              <span>谷豆单播 (HLS)</span>
              <span v-if="detail.gudou?.playable" class="tag tag-ok">可播</span>
              <span v-else class="tag">{{ detail.gudou?.error || '未通过' }}</span>
            </div>
            <div v-if="detail.gudou" class="code-line">
              <span class="code-text">{{ detail.gudou.url }}</span>
              <button
                type="button"
                class="btn btn-sm btn-primary"
                :disabled="!detail.gudou.url"
                @click="emit('copy', detail.gudou.url, '谷豆地址')"
              >
                复制
              </button>
            </div>
            <div v-else style="font-size:12.5px;color:var(--text-muted);">暂无谷豆检测记录</div>
            <PlayerLinks v-if="detail.gudou?.playable" :url="detail.gudou.url" />

            <template v-if="detail.gudou">
              <div style="margin-top:8px;font-size:12px;color:var(--text-muted);line-height:1.6;">
                <div>
                  {{ stageLabel('requestStatus', detail.gudou.requestStatus) }} ·
                  {{ stageLabel('parseStatus', detail.gudou.parseStatus) }} ·
                  {{ stageLabel('decodeStatus', detail.gudou.decodeStatus) }}
                  <template v-if="detail.gudou.httpStatus"> · HTTP {{ detail.gudou.httpStatus }}</template>
                </div>
                <div v-if="detail.gudou.serviceName || detail.gudou.serviceProvider">
                  SDT 台名：{{ detail.gudou.serviceName || '未提供' }}
                  <template v-if="detail.gudou.serviceProvider"> · 提供商：{{ detail.gudou.serviceProvider }}</template>
                </div>
                <div>
                  最近检测：{{ formatChinaTime(detail.gudou.checkedAt) }}
                  <template v-if="detail.gudou.highest?.targetDuration"> · HLS 分片 {{ detail.gudou.highest.targetDuration }}s</template>
                </div>
              </div>

              <dl v-if="detail.gudou.highest" class="kv-grid">
                <div class="kv-cell">
                  <dt>分辨率</dt>
                  <dd style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span>
                      {{
                        detail.gudou.highest.width && detail.gudou.highest.height
                          ? `${detail.gudou.highest.width}×${detail.gudou.highest.height}`
                          : '未提供'
                      }}
                    </span>
                    <span
                      v-if="detail.gudou.defMatch === false && detail.gudou.declaredDef && detail.gudou.actualDef"
                      class="tag tag-warn"
                      :title="`目录标称 ${defLabel(detail.gudou.declaredDef)}，实测为 ${defLabel(detail.gudou.actualDef)}`"
                    >
                      实测{{ defLabel(detail.gudou.actualDef) }}
                    </span>
                  </dd>
                </div>
                <div class="kv-cell">
                  <dt>视频编码 / 色域</dt>
                  <dd style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                    <span>
                      {{ formatCodec(detail.gudou.highest.videoCodec) }}
                      <template v-if="detail.gudou.highest.videoProfile"> {{ detail.gudou.highest.videoProfile }}</template>
                      <template v-if="detail.gudou.highest.bitDepth"> · {{ detail.gudou.highest.bitDepth }}bit</template>
                    </span>
                    <span
                      v-if="detail.gudou.highest.hdr && detail.gudou.highest.hdr !== 'SDR'"
                      class="tag tag-hdr"
                    >
                      {{ detail.gudou.highest.hdr }}
                    </span>
                  </dd>
                </div>
                <div class="kv-cell">
                  <dt>帧率 / 扫描</dt>
                  <dd>{{ formatFps(detail.gudou.highest) }}</dd>
                </div>
                <div class="kv-cell">
                  <dt>{{ bestBitrate(detail.gudou.highest)?.kind || '视频码率' }}</dt>
                  <dd>
                    {{ bestBitrate(detail.gudou.highest)?.text || '未提供' }}
                    <template v-if="detail.gudou.highest.displayAspectRatio"> · {{ detail.gudou.highest.displayAspectRatio }}</template>
                  </dd>
                </div>
                <div class="kv-cell" style="grid-column: 1 / -1;">
                  <dt>
                    音频轨
                    <template v-if="detail.gudou.highest.audioTracks && detail.gudou.highest.audioTracks.length > 1">
                      ({{ detail.gudou.highest.audioTracks.length }} 轨)
                    </template>
                  </dt>
                  <dd>
                    <div
                      v-if="detail.gudou.highest.audioTracks && detail.gudou.highest.audioTracks.length"
                      class="audio-track-list"
                    >
                      <div v-for="(t, tidx) in detail.gudou.highest.audioTracks" :key="tidx">
                        <template v-if="detail.gudou.highest.audioTracks.length > 1">#{{ tidx + 1 }} </template>
                        {{ formatCodec(t.codec) }}
                        <template v-if="t.channelLayout"> · {{ t.channelLayout }}</template>
                        <template v-else-if="t.channels"> · {{ t.channels }}ch</template>
                        <template v-if="t.sampleRate"> · {{ Math.round(t.sampleRate / 1000) }}kHz</template>
                        <template v-if="t.bitRate"> · {{ formatBitrate(t.bitRate) }}</template>
                        <template v-if="t.language"> ({{ t.language }})</template>
                      </div>
                    </div>
                    <template v-else>
                      {{ formatCodec(detail.gudou.highest.audioCodec) }}
                      <template v-if="detail.gudou.highest.channelLayout"> · {{ detail.gudou.highest.channelLayout }}</template>
                      <template v-else-if="detail.gudou.highest.channels"> · {{ detail.gudou.highest.channels }}ch</template>
                      <template v-if="detail.gudou.highest.sampleRate"> · {{ Math.round(detail.gudou.highest.sampleRate / 1000) }}kHz</template>
                      <template v-if="detail.gudou.highest.audioBitRate"> · {{ formatBitrate(detail.gudou.highest.audioBitRate) }}</template>
                    </template>
                  </dd>
                </div>
              </dl>

              <details v-if="detail.gudou.renditions.length > 1" style="margin-top:10px;font-size:12px;">
                <summary style="cursor:pointer;color:var(--text-secondary);">
                  全部返回档位 ({{ detail.gudou.renditions.length }})
                </summary>
                <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px;">
                  <div
                    v-for="(r, idx) in detail.gudou.renditions"
                    :key="idx"
                    style="padding:8px 10px;border-radius:6px;background:var(--surface);border:1px solid var(--border);"
                  >
                    <div class="rendition-head">
                      <span style="font-weight:600;font-family:var(--mono);">{{ renditionFile(r) }}</span>
                      <button
                        v-if="r.decodeStatus === 'success' && renditionUrl(r)"
                        type="button"
                        class="btn btn-sm"
                        @click="emit('copy', renditionUrl(r), `${channel.name} ${renditionFile(r)}`)"
                      >
                        复制
                      </button>
                    </div>
                    <div style="color:var(--text-muted);margin-top:3px;">
                      {{ r.width && r.height ? `${r.width}×${r.height}` : '未解析尺寸' }}
                      <template v-if="r.videoCodec"> · {{ formatCodec(r.videoCodec) }}</template>
                      <template v-if="r.hdr && r.hdr !== 'SDR'"> · {{ r.hdr }}</template>
                      <template v-if="bestBitrate(r)"> · {{ bestBitrate(r)?.text }}</template>
                      <template v-if="r.audioCodec"> / {{ formatCodec(r.audioCodec) }}</template>
                      · {{ stageLabel('decodeStatus', r.decodeStatus) }}
                    </div>
                    <div v-if="r.error && r.decodeStatus !== 'success'" style="color:var(--danger);margin-top:2px;font-size:11.5px;">
                      {{ r.error }}
                    </div>
                  </div>
                </div>
              </details>
            </template>
          </div>

          <div v-if="replayTemplate" class="field-block">
            <div class="field-label">
              <span>14 天回看模板 (HLS Catchup)</span>
              <span class="tag tag-ok">免鉴权直链</span>
            </div>
            <div class="code-line">
              <span class="code-text">{{ replayTemplate }}</span>
              <button type="button" class="btn btn-sm" @click="emit('copy', replayTemplate, '14 天回看模板')">复制</button>
            </div>
          </div>
        </div>

        <!-- Tab 2: EPG -->
        <div v-else-if="tab === 'epg'">
          <div v-if="epgLoading" style="color:var(--text-muted);font-size:13px;">正在读取节目单…</div>
          <div v-else-if="!epg.length" style="color:var(--text-muted);font-size:13px;">暂无该频道的节目单记录。</div>
          <template v-else>
            <div class="date-strip">
              <button
                v-for="d in dates"
                :key="d"
                type="button"
                class="chip"
                :class="{ active: activeDate === d }"
                @click="activeDate = d"
              >
                {{ d === chinaToday() ? '今天 ' : '' }}{{ d.slice(5) }}
              </button>
              <button
                type="button"
                class="chip"
                :class="{ active: activeDate === 'ALL' }"
                @click="activeDate = 'ALL'"
              >
                全部
              </button>
            </div>
            <div>
              <div
                v-for="(p, idx) in visibleProgrammes"
                :key="`${p.start}-${idx}`"
                class="epg-item"
                :class="{ now: isCurrent(p) }"
              >
                <div style="min-width:0;flex:1;">
                  <div class="epg-time">{{ p.start.slice(11, 16) }} – {{ p.end.slice(11, 16) }}</div>
                  <div class="epg-title">{{ p.placeholder ? '源站占位节目' : p.title }}</div>
                </div>
                <button
                  v-if="canReplay(p)"
                  type="button"
                  class="btn btn-sm"
                  @click="copyProgrammeReplay(p)"
                >
                  回看
                </button>
                <span v-else-if="isCurrent(p)" class="tag tag-accent">播出中</span>
              </div>
            </div>
          </template>
        </div>

        <!-- Tab 3: DVB & Regions -->
        <div v-else>
          <div class="field-block">
            <div class="field-label"><span>DVB-C 物理参数</span></div>
            <dl v-if="detail.dvb" class="kv-grid">
              <div class="kv-cell"><dt>载波频率</dt><dd>{{ detail.dvb.freq }}</dd></div>
              <div class="kv-cell"><dt>符号率</dt><dd>{{ detail.dvb.sr }}</dd></div>
              <div class="kv-cell"><dt>调制方式</dt><dd>{{ detail.dvb.qam }}</dd></div>
              <div class="kv-cell"><dt>SID</dt><dd>{{ detail.dvb.sid || '未指定' }}</dd></div>
              <div class="kv-cell"><dt>视频 PID</dt><dd>{{ detail.dvb.vpid || '未指定' }}</dd></div>
              <div class="kv-cell"><dt>音频 PID</dt><dd>{{ detail.dvb.apid || '未指定' }}</dd></div>
            </dl>
            <div v-else style="font-size:12.5px;color:var(--text-muted);">未下发 DVB-C 频点参数</div>
          </div>

          <div v-if="detail.sourceGroups.length" class="field-block">
            <div class="field-label"><span>源站分组</span></div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;">
              <span v-for="g in detail.sourceGroups" :key="g" class="tag">{{ g }}</span>
            </div>
          </div>

          <div class="field-block">
            <div class="field-label">
              <span>收录地区配置 ({{ detail.bundles.length }} 组)</span>
              <button
                v-if="detail.bundles.length > 6"
                type="button"
                class="btn btn-sm btn-ghost"
                @click="showAllRegions = !showAllRegions"
              >
                {{ showAllRegions ? '收起' : '展开全部' }}
              </button>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
              <div
                v-for="b in (showAllRegions ? detail.bundles : detail.bundles.slice(0, 6))"
                :key="b.bundle"
                style="padding:8px 10px;border-radius:6px;background:var(--surface);border:1px solid var(--border);font-size:12px;"
              >
                <div style="display:flex;justify-content:space-between;gap:8px;font-weight:600;">
                  <span>{{ b.label }}</span>
                  <span style="font-family:var(--mono);color:var(--text-muted);">#{{ b.number }}</span>
                </div>
                <div style="color:var(--text-muted);margin-top:2px;font-family:var(--mono);font-size:11.5px;">
                  {{ b.rtp }} · {{ b.codesCount }} 个编码
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </aside>
  </div>
</template>
