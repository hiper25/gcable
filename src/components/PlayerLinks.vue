<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ url: string }>();
const links = computed(() => {
  const url = props.url;
  if (!/^(https?|rtp|udp):\/\//i.test(url)) return [];
  const http = /^https?:\/\//i.test(url);
  return [
    { name: 'IINA', href: `iina://weblink?url=${encodeURIComponent(url)}` },
    { name: 'VLC', href: `vlc://${url}` },
    { name: 'PotPlayer', href: `potplayer://${url}` },
    ...(http ? [{ name: 'nPlayer', href: `nplayer-${url}` }] : []),
  ];
});
</script>

<template>
  <div v-if="links.length" class="filter-group player-links" role="group" aria-label="外部播放器">
    <span class="control-note">用播放器打开</span>
    <a v-for="link in links" :key="link.name" class="btn btn-sm" :href="link.href">{{ link.name }}</a>
  </div>
</template>
