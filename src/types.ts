export interface GudouSlim {
  ok: boolean;
  url: string | null;
  http: number | null;
  res: string | null;
  codec: string | null;
}

export interface ChannelItem {
  id: string;
  num: string;
  name: string;
  cat: string;
  rtp: string;
  logo: boolean;
  replay: boolean;
  startOver: boolean;
  epg: boolean | string | null;
  q: string;
  groups: string[];
  aliases?: string[];
  gudou: GudouSlim | null;
  src?: string;
  rcCount?: number;
  delivery?: string;
}

export interface CityMeta {
  code: string;
  name: string;
  bundle: string;
  channelCount: number;
  programmes: number;
  epgStatus: string;
  dataUrl: string;
  playlistUrl: string;
  gudouUrl: string;
  epgUrl: string;
}

export interface BundleMeta {
  bundle: string;
  name: string;
  cities: string[];
  cityCodes: string[];
  codes: string[];
  channelCount: number;
  programmes: number;
  epgStatus: string;
  dataUrl: string;
  playlistUrl: string;
  gudouUrl: string;
  epgUrl: string;
}

export interface MetaDoc {
  version: number;
  contentVersion: string;
  updatedAt: string;
  epgWindow: { start: string | null; end: string | null };
  totals: {
    channels: number;
    multicastAll?: number;
    regions: number;
    bundles: number;
    gudouPlayable: number;
    programmes: number;
    uniqueProgrammes: number;
    historyEvents: number;
  };
  cities: CityMeta[];
  exports: {
    playlistUrl: string;
    multicastAllUrl?: string;
    gudouUrl: string;
    epgUrl: string;
  };
  revisions: {
    channels: string;
    regions: string;
    notices: string;
    weather?: string;
    history: string;
  };
}

export interface RegionsDoc {
  totalRegions: number;
  bundles: BundleMeta[];
}

export interface RegionBundleDoc {
  bundle: string;
  name: string;
  codes: string[];
  cities: string[];
  epgStatus: string;
  channels: ChannelItem[];
}

export interface RenditionInfo {
  playlistPath: string | null;
  status: string;
  requestStatus: string;
  parseStatus: string;
  decodeStatus: string;
  httpStatus: number | null;
  httpStatuses?: number[];
  error: string | null;
  width: number | null;
  height: number | null;
  frameRate: string | null;
  videoCodec: string | null;
  videoProfile: string | null;
  pixelFormat: string | null;
  sampleAspectRatio: string | null;
  displayAspectRatio: string | null;
  fieldOrder: string | null;
  videoBitRate: number | null;
  audioCodec: string | null;
  sampleRate: number | null;
  channels: number | null;
  audioBitRate: number | null;
}

export interface GudouDetail {
  url: string;
  playable: boolean;
  httpStatus: number | null;
  requestStatus: string;
  parseStatus: string;
  decodeStatus: string;
  serviceName: string | null;
  error: string | null;
  checkedAt: string | null;
  probedAt: string | null;
  highest: RenditionInfo | null;
  renditions: RenditionInfo[];
}

export interface ChannelBundleRef {
  bundle: string;
  repCode: string;
  label: string;
  codesCount: number;
  number: string;
  name: string;
  rtp: string;
  delivery: string;
  replay: boolean;
  startOver: boolean;
  hasEpg: boolean;
}

export interface ChannelDetail {
  id: string;
  num: string;
  name: string;
  cat: string;
  rtp: string;
  delivery: string;
  dvb: {
    freq: string;
    sr: string;
    qam: string;
    sid: string | null;
    vpid: string | null;
    apid: string | null;
  } | null;
  logo: boolean;
  replay: boolean;
  startOver: boolean;
  sourceRegion: string;
  sourceGroups: string[];
  sourceNames: { name: string; regionCodes: string[] }[];
  gudou: GudouDetail | null;
  epgDefault: string | null;
  bundles: ChannelBundleRef[];
}

export interface EpgEntry {
  title: string;
  start: string;
  end: string;
  placeholder?: boolean;
  canReplay?: boolean;
}

export interface NoticeItem {
  code: string;
  city: string;
  msg: string;
}

export interface WeatherItem {
  code: string;
  city: string;
  locationCode: string;
  locationName: string;
  weather: string;
  temperature: string;
  wind: string;
}

export interface VisitStats {
  date: string;
  todayUv: number;
  totalUv?: number;
  source: 'server' | 'fallback';
}

export interface HistoryChange {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
}

export interface HistoryEvent {
  timestamp: string;
  type: 'channel' | 'gudou' | 'rendition';
  channelID: string;
  name: string;
  playlistPath: string | null;
  detail: string;
  changes: HistoryChange[];
}

export interface HistoryIndex {
  total: number;
  months: { month: string; count: number; url: string }[];
}

export interface HistoryMonthDoc {
  month: string;
  count: number;
  events: HistoryEvent[];
}

export interface VodCategoryMeta {
  id: string;
  name: string;
  count: number;
  shard: string;
  rev: string;
}

export interface VodMetaDoc {
  version: number;
  updatedAt: string;
  vodNode: string;
  totalItems: number;
  totalEpisodes: number;
  totalPlayable: number;
  categories: VodCategoryMeta[];
}

export interface VodEpisode {
  id: string;
  name: string;
  ep?: number;
  dur?: string;
  urls: string[];
}

export interface VodItem {
  id: string;
  pid: string;
  name: string;
  cat: string;
  sub?: string;
  type: 'movie' | 'series';
  year?: string;
  score?: string;
  genre?: string;
  actors?: string;
  director?: string;
  dur?: string;
  intro?: string;
  poster?: string;
  urls: string[];
  epCount?: number;
  episodes?: VodEpisode[];
}
