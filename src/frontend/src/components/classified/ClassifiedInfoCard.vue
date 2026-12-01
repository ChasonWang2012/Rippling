<!--
  分类信息详情卡（失物招领 / 二手市场）

  渲染在帖子详情页正文上方：把结构化字段（地点、日期、价格、成色、
  联系方式、封面图）摆出来，而不是让用户自己在描述里找。

  作者本人（或有板块管理权限的人）可以直接在这里改状态：
  已找回 / 已售出，或重新上架。
-->
<script setup lang="ts">
import { computed, ref } from "vue";
import AppSvgIcon from "../layout/AppSvgIcon.vue";
import { setClassifiedState } from "../../api/classified";
import { showToast } from "../../utils/toast";
import { useAuthStore } from "../../stores/auth";
import type { LostFoundData, MarketData, PostInfo } from "../../types";

const props = defineProps<{
  /** 帖子本体（含 classified 明细） */
  post: PostInfo;
}>();

const emit = defineEmits<{
  /** 状态切换成功（父级据此局部更新 post.classified.state） */
  updated: [state: string];
}>();

const auth = useAuthStore();

/** 二手成色中文名 */
const CONDITION_LABELS: Record<string, string> = {
  new: "全新",
  like_new: "几乎全新",
  good: "成色良好",
  fair: "有使用痕迹",
};

const meta = computed(() => props.post.classified ?? null);
const isLostFound = computed(() => meta.value?.kind === "lost_found");

const lostData = computed(() => meta.value?.data as LostFoundData | undefined);
const marketData = computed(() => meta.value?.data as MarketData | undefined);

/** 是否已结束（已找回 / 已售出） */
const finished = computed(() =>
  isLostFound.value ? meta.value?.state === "done" : meta.value?.state === "sold"
);

/** 主标签：寻物 / 招领 */
const modeLabel = computed(() => (meta.value?.sub === "found" ? "招领" : "寻物"));

/** 是否可改状态：作者本人 */
const canToggle = computed(
  () => auth.userId != null && props.post.authorId === auth.userId
);

const busy = ref(false);

/** 改状态 */
async function onToggleState(): Promise<void> {
  if (busy.value || !meta.value) return;
  const next = isLostFound.value ? (finished.value ? "open" : "done") : finished.value ? "onsale" : "sold";
  busy.value = true;
  try {
    await setClassifiedState(props.post.id, next);
    emit("updated", next);
    showToast(
      isLostFound.value
        ? next === "done"
          ? "已标记为已找回"
          : "已重新标记为进行中"
        : next === "sold"
          ? "已标记为已售出"
          : "已重新上架",
      "success"
    );
  } catch {
    // client.ts 已自动 Toast
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    v-if="meta"
    class="mb-3 overflow-hidden rounded-xl border border-line bg-surface"
  >
    <!-- 封面图（有才渲染，点击进原图由正文图片逻辑处理，这里只做展示） -->
    <img
      v-if="meta.data.cover"
      :src="meta.data.cover"
      alt=""
      class="max-h-64 w-full object-cover"
      loading="lazy"
    />

    <div class="space-y-2 p-3">
      <!-- 主标签 + 状态 -->
      <div class="flex items-center gap-2">
        <span
          v-if="isLostFound"
          class="rounded px-1.5 py-0.5 text-[11px] font-medium"
          :class="modeLabel === '招领' ? 'text-primary' : 'text-accent'"
          :style="{ background: 'color-mix(in srgb, currentColor 12%, transparent)' }"
        >
          {{ modeLabel }}
        </span>
        <span v-else class="text-lg font-bold text-accent">
          ¥{{ marketData?.price }}
        </span>

        <span
          v-if="finished"
          class="rounded bg-line px-1.5 py-0.5 text-[11px] text-ink-soft"
        >
          {{ isLostFound ? "已找回" : "已售出" }}
        </span>

        <!-- 作者：一键改状态 -->
        <button
          v-if="canToggle"
          type="button"
          class="ml-auto rounded-full border border-line px-2.5 py-1 text-[11px] text-ink-soft transition-colors active:text-primary disabled:opacity-60"
          :disabled="busy"
          @click="onToggleState"
        >
          {{
            busy
              ? "处理中…"
              : isLostFound
                ? finished
                  ? "重新标记进行中"
                  : "标记已找回"
                : finished
                  ? "重新上架"
                  : "标记已售出"
          }}
        </button>
      </div>

      <!-- 明细行 -->
      <div class="space-y-1 text-xs text-ink-soft">
        <p v-if="isLostFound" class="flex items-center gap-1.5">
          <AppSvgIcon name="search" :size="13" class="shrink-0" />
          <span class="truncate">{{ lostData?.place }}</span>
          <span v-if="lostData?.happenedAt" class="shrink-0">· {{ lostData.happenedAt }}</span>
        </p>
        <p v-else class="flex items-center gap-1.5">
          <AppSvgIcon name="tag" :size="13" class="shrink-0" />
          <span class="truncate">{{ CONDITION_LABELS[marketData?.condition ?? "good"] }}</span>
        </p>

        <p v-if="meta.data.contact" class="flex items-center gap-1.5">
          <AppSvgIcon name="message" :size="13" class="shrink-0" />
          <span class="truncate">联系方式：{{ meta.data.contact }}</span>
        </p>
      </div>
    </div>
  </section>
</template>
