<!--
  @ 联想下拉

  只负责展示 + 抛事件，键盘上下选择在 useMentionSuggest 里处理。
  浮在输入框上方（输入框靠页面底部时不会被遮住）。
-->
<script setup lang="ts">
import AppSvgIcon from "../layout/AppSvgIcon.vue";
import type { MentionCandidate } from "../../types";

defineProps<{
  items: MentionCandidate[];
  /** 键盘高亮下标 */
  active: number;
}>();

const emit = defineEmits<{
  pick: [item: MentionCandidate];
  hover: [index: number];
}>();
</script>

<template>
  <div
    class="absolute bottom-full left-0 z-30 mb-1 max-h-56 w-56 overflow-y-auto rounded-xl border border-line bg-surface py-1 shadow-lg"
  >
    <button
      v-for="(item, index) in items"
      :key="item.userId"
      type="button"
      class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors"
      :class="index === active ? 'bg-page text-primary' : 'text-ink'"
      @mousedown.prevent="emit('pick', item)"
      @mouseenter="emit('hover', index)"
    >
      <AppSvgIcon name="user" :size="13" class="shrink-0 text-ink-soft" />
      <span class="truncate">{{ item.username }}</span>
    </button>
  </div>
</template>
