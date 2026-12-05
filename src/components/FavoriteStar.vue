<script setup lang="ts">
defineProps<{ active: boolean; label: string }>();
</script>

<template>
  <button type="button" class="btn btn-sm favorite-star" :class="{ active }" :aria-pressed="active" :aria-label="label" :title="label">
    <svg width="16" height="16" viewBox="0 0 24 24" :fill="active ? 'currentColor' : 'none'" stroke="currentColor"
      stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
      <path d="m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z" />
    </svg>
  </button>
</template>
