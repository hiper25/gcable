<script setup lang="ts" generic="T extends string | number">
import { computed, nextTick, ref, shallowRef, useId, watch, type CSSProperties } from 'vue';

type Option = { value: T; label: string; group?: string };
const props = withDefaults(
  defineProps<{
    label: string;
    options: readonly Option[];
    grid?: boolean;
    variant?: 'chip' | 'field';
  }>(),
  { grid: false, variant: 'chip' }
);
const model = defineModel<T>({ required: true });
const menuId = useId();
const trigger = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLDivElement | null>(null);
const open = ref(false);
const activeIndex = ref(0);
const position = shallowRef<CSSProperties>({});
const selectedIndex = computed(() => props.options.findIndex(({ value }) => value === model.value));
const selectedLabel = computed(() => props.options[selectedIndex.value]?.label ?? props.label);
const groups = computed(() => {
  const result: { name?: string; entries: { option: Option; index: number }[] }[] = [];
  props.options.forEach((option, index) => {
    let group = result.at(-1);
    if (!group || group.name !== option.group) {
      group = { name: option.group, entries: [] };
      result.push(group);
    }
    group.entries.push({ option, index });
  });
  return result;
});

function close(restoreFocus = false) {
  open.value = false;
  if (restoreFocus) trigger.value?.focus({ preventScroll: true });
}

function revealActive() {
  const list = menu.value;
  const option = document.getElementById(`${menuId}-${activeIndex.value}`);
  if (!list || !option) return;
  const { offsetTop, offsetHeight } = option;
  if (offsetTop < list.scrollTop) list.scrollTop = offsetTop;
  else if (offsetTop + offsetHeight > list.scrollTop + list.clientHeight) {
    list.scrollTop = offsetTop + offsetHeight - list.clientHeight;
  }
}

function placeMenu() {
  if (!trigger.value) return;
  const rect = trigger.value.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const edge = 8;
  const gap = 6;
  if (rect.bottom <= 0 || rect.top >= clientHeight) {
    close();
    return;
  }

  const maxAvailWidth = Math.max(120, clientWidth - 2 * edge);
  let widthStyle: CSSProperties;
  let estWidth: number;
  if (props.grid) {
    estWidth = Math.min(228, maxAvailWidth);
    widthStyle = { width: `${estWidth}px` };
  } else if (props.variant === 'field') {
    estWidth = Math.min(Math.max(rect.width, 160), maxAvailWidth);
    widthStyle = { width: `${estWidth}px` };
  } else {
    const minW = Math.min(Math.max(Math.ceil(rect.width), 112), maxAvailWidth);
    const maxW = Math.min(260, maxAvailWidth);
    const measured = menu.value?.offsetWidth || minW;
    estWidth = Math.min(Math.max(measured, minW), maxW);
    widthStyle = { minWidth: `${minW}px`, maxWidth: `${maxW}px` };
  }

  const rawLeft =
    props.variant === 'field'
      ? rect.left
      : rect.left + (rect.width - estWidth) / 2;
  const left = Math.min(Math.max(edge, rawLeft), Math.max(edge, clientWidth - estWidth - edge));

  const below = clientHeight - rect.bottom - gap - edge;
  const above = rect.top - gap - edge;
  const height = Math.min(280, (menu.value?.scrollHeight ?? 0) + 2);
  const aboveTrigger = below < height && above > below;
  position.value = {
    left: `${Math.round(left)}px`,
    ...widthStyle,
    maxHeight: `${Math.min(280, Math.max(0, aboveTrigger ? above : below))}px`,
    ...(aboveTrigger ? { bottom: `${Math.round(clientHeight - rect.top + gap)}px` } : { top: `${Math.round(rect.bottom + gap)}px` }),
  };
}

async function show() {
  if (!trigger.value || !props.options.length) return;
  activeIndex.value = Math.max(0, selectedIndex.value);
  open.value = true;
  placeMenu();
  await nextTick();
  if (!open.value || !menu.value) return;
  placeMenu();
  await nextTick();
  menu.value?.focus({ preventScroll: true });
  revealActive();
}

function choose(option: Option) {
  model.value = option.value;
  close(true);
}

function onMenuKey(event: KeyboardEvent) {
  const last = props.options.length - 1;
  const i = activeIndex.value;
  switch (event.key) {
    case 'Escape':
      event.stopPropagation();
      close(true);
      break;
    case 'Tab':
      close(true);
      return;
    case 'Enter':
    case ' ':
      if (props.options[i]) choose(props.options[i]);
      break;
    case 'Home': activeIndex.value = 0; break;
    case 'End': activeIndex.value = last; break;
    case 'ArrowDown': activeIndex.value = Math.min(last, i === 0 || !props.grid ? i + 1 : i + 3); break;
    case 'ArrowUp': activeIndex.value = Math.max(0, i - (props.grid ? 3 : 1)); break;
    case 'ArrowRight': activeIndex.value = Math.min(last, i + 1); break;
    case 'ArrowLeft': activeIndex.value = Math.max(0, i - 1); break;
    default: return;
  }
  event.preventDefault();
  if (open.value) revealActive();
}

watch(open, (active, _, onCleanup) => {
  if (!active) return;
  const outside = ({ target }: Event) => {
    if (target instanceof Node && !menu.value?.contains(target) && !trigger.value?.contains(target)) close();
  };
  const followScroll = ({ target }: Event) => {
    if (!(target instanceof Node) || !menu.value?.contains(target)) placeMenu();
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('scroll', followScroll, true);
  window.addEventListener('resize', placeMenu);
  onCleanup(() => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('scroll', followScroll, true);
    window.removeEventListener('resize', placeMenu);
  });
});
</script>

<template>
  <button
    ref="trigger"
    type="button"
    :class="variant === 'field' ? 'dropdown-trigger dropdown-field' : 'chip dropdown-trigger'"
    aria-haspopup="listbox"
    :aria-expanded="open"
    :aria-label="`${label}：${selectedLabel}`"
    :aria-controls="open ? menuId : undefined"
    :title="selectedLabel"
    @click="open ? close() : show()"
    @keydown.down.prevent="show()"
    @keydown.up.prevent="show()"
  >
    <span class="dropdown-text">{{ selectedLabel }}</span>
    <svg class="dropdown-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  </button>
  <Teleport to="body">
    <Transition name="dropdown-pop">
      <div v-if="open" :id="menuId" ref="menu" class="dropdown-popover" :style="position" role="listbox" tabindex="-1"
        :aria-label="label" :aria-activedescendant="`${menuId}-${activeIndex}`" @keydown="onMenuKey">
        <div v-for="(group, index) in groups" :key="index" class="dropdown-group" :class="{ 'dropdown-grid': grid }"
          :role="group.name ? 'group' : 'presentation'" :aria-label="group.name">
          <span v-if="group.name" class="dropdown-group-label" aria-hidden="true">{{ group.name }}</span>
          <button v-for="entry in group.entries" :id="`${menuId}-${entry.index}`" :key="entry.option.value"
            type="button" class="dropdown-option" role="option" tabindex="-1" :title="entry.option.label"
            :class="{ active: entry.index === selectedIndex, 'is-target': entry.index === activeIndex, 'span-row': grid && entry.index === 0 }"
            :aria-selected="entry.index === selectedIndex" @click="choose(entry.option)">
            <span class="dropdown-option-text">{{ entry.option.label }}</span>
            <svg v-if="entry.index === selectedIndex" class="dropdown-check" width="12" height="12" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m5 13 4 4L19 7" />
            </svg>
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
