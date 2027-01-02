<script setup lang="ts">
import { computed, ref } from 'vue';
import { downloadText } from '../api';
import { favoriteChannels, mergeFavorites, parseFavorites, type Favorites } from '../favorites';
import type { ChannelItem } from '../types';
import AppSelect from './AppSelect.vue';

const props = defineProps<{ favorites: Favorites; channels: ChannelItem[] }>();
const emit = defineEmits<{ close: []; change: [value: Favorites]; playlist: [scope: string] }>();
const groupName = ref('');
const nameInput = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const confirmClear = ref(false);
const message = ref('');
const error = ref('');
const group = computed(() => props.favorites.groups.find((g) => g.name === groupName.value));
const channels = computed(() => favoriteChannels(props.channels, props.favorites.ids));
const groupIds = computed(() => new Set(group.value?.ids));
const groupOptions = computed(() => [
  { value: '', label: '全部收藏' },
  ...props.favorites.groups.map((g) => ({ value: g.name, label: `${g.name} (${g.ids.length})` })),
]);

function saveGroup(rename = false) {
  message.value = '';
  const name = nameInput.value.trim();
  if (!name) {
    error.value = '请输入分组名称';
    return;
  }
  if (props.favorites.groups.some((g) => g.name === name)) {
    error.value = '分组名已存在';
    return;
  }
  const groups = rename
    ? props.favorites.groups.map((g) => g.name === groupName.value ? { ...g, name } : g)
    : [...props.favorites.groups, { name, ids: [] }];
  emit('change', { ...props.favorites, groups });
  groupName.value = name;
  nameInput.value = '';
  error.value = '';
}

function removeGroup() {
  emit('change', { ...props.favorites, groups: props.favorites.groups.filter((g) => g.name !== groupName.value) });
  groupName.value = '';
}

function setMembership(id: string, checked: boolean) {
  if (!group.value) return;
  const ids = checked ? [...group.value.ids, id] : group.value.ids.filter((member) => member !== id);
  const groups = props.favorites.groups.map((g) => g.name === groupName.value ? { ...g, ids } : g);
  emit('change', { ...props.favorites, groups });
}

async function importFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  message.value = '';
  error.value = '';
  input.value = '';
  try {
    const incoming = parseFavorites(await file.text());
    emit('change', mergeFavorites(props.favorites, incoming));
    message.value = `已合并 ${incoming.ids.length} 个收藏 · ${incoming.groups.length} 个分组`;
  } catch (e) {
    error.value = e instanceof SyntaxError ? '收藏文件不是有效的 JSON' : e instanceof Error ? e.message : '收藏文件读取失败';
  }
}

function clearFavorites() {
  confirmClear.value = false;
  groupName.value = '';
  emit('change', { ids: [], groups: [] });
  message.value = '收藏和分组已清空';
  error.value = '';
}
</script>

<template>
  <div class="modal-overlay" @click.self="emit('close')" @wheel.self.prevent @touchmove.self.prevent>
    <div class="modal-card" role="dialog" aria-modal="true" aria-label="收藏管理">
      <div class="modal-head">
        <h2>收藏管理 · {{ favorites.ids.length }} 个频道</h2>
        <button type="button" class="btn btn-sm btn-ghost" @click="emit('close')">关闭</button>
      </div>
      <div class="modal-body">
        <div class="field-block">
          <div class="filter-group">
            <button type="button" class="btn btn-sm btn-primary" :disabled="!(group?.ids.length ?? favorites.ids.length)"
              @click="emit('playlist', group ? `group:${group.name}` : 'favorites')">生成 M3U / TXT</button>
            <button type="button" class="btn btn-sm" @click="downloadText('gcable-favorites.json', JSON.stringify(favorites, null, 2) + '\n', 'application/json')">导出收藏 JSON</button>
            <button type="button" class="btn btn-sm" @click="fileInput?.click()">导入收藏 JSON</button>
            <input ref="fileInput" type="file" hidden accept=".json,application/json" @change="importFile" />
            <button type="button" class="btn btn-sm btn-ghost" :disabled="!favorites.ids.length && !favorites.groups.length" @click="confirmClear = true">清空</button>
          </div>
          <div v-if="confirmClear" class="filter-bar" role="alert">
            <span>清空本机的全部收藏和分组？</span>
            <div class="filter-group">
              <button type="button" class="btn btn-sm" @click="confirmClear = false">取消</button>
              <button type="button" class="btn btn-sm" @click="clearFavorites">确认清空</button>
            </div>
          </div>
          <p v-if="message" class="control-note" role="status">{{ message }}</p>
          <p v-if="error" class="control-error" role="alert">{{ error }}</p>
        </div>
        <div class="field-block">
          <div class="kv-grid control-grid">
            <div class="control-field">
              <span>收藏分组</span>
              <AppSelect v-model="groupName" label="收藏分组" variant="field" :options="groupOptions" />
            </div>
            <label class="control-field">分组名称
              <input v-model="nameInput" class="control-input" maxlength="32" placeholder="如 新闻、体育" @keydown.enter.prevent="saveGroup()" />
            </label>
          </div>
          <div class="filter-bar">
            <div class="filter-group">
              <button type="button" class="btn btn-sm" @click="saveGroup()">新建分组</button>
              <button v-if="group" type="button" class="btn btn-sm" @click="saveGroup(true)">重命名当前分组</button>
              <button v-if="group" type="button" class="btn btn-sm btn-ghost" @click="removeGroup">删除当前分组</button>
            </div>
          </div>
        </div>
        <div v-if="group && channels.length" class="field-block">
          <div class="field-label">勾选属于「{{ group.name }}」的收藏频道</div>
          <div class="filter-group control-checks">
            <label v-for="ch in channels" :key="ch.id">
              <input type="checkbox" :checked="groupIds.has(ch.id)" @change="setMembership(ch.id, ($event.target as HTMLInputElement).checked)" />
              {{ ch.name }}
            </label>
          </div>
        </div>
        <p v-else-if="!channels.length" class="control-note">点击频道旁的星标添加收藏。</p>
      </div>
    </div>
  </div>
</template>
