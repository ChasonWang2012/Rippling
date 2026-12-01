<!--
  分类信息列表（失物招领 / 二手市场共用）

  两个页面只有「口径」和「卡片第二行文案」不同：
    - 失物招领：寻物 / 招领 分栏，卡片显示 地点 · 日期
    - 二手市场：在售 / 已售 分栏，卡片显示 价格 · 成色
  所以列表逻辑写一份，用 kind 切换文案与筛选项。

  卡片点击进 /post/:id（帖子详情会渲染结构化信息卡片），
  评论、点赞、收藏、举报全部复用帖子那一套。
-->
<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import AppSvgIcon from "../layout/AppSvgIcon.vue";
import LoadingSpinner from "../common/LoadingSpinner.vue";
import EmptyState from "../common/EmptyState.vue";
import ErrorState from "../common/ErrorState.vue";
import { getClassifiedList } from "../../api/classified";
import { formatNumber, formatRelativeTime } from "../../utils/format";
import type { ClassifiedItem, ClassifiedKind, LostFoundData, MarketData } from "../../types";

const props = defineProps<{
  /** 功能归属 */
  kind: ClassifiedKind;
}>();

const router = useRouter();

/** 每页条数 */
const PAGE_SIZE = 20;

/** 二手成色中文名 */
const CONDITION_LABELS: Record<string, string> = {
  new: "全新",
  like_new: "几乎全新",
  good: "成色良好",
  fair: "有使用痕迹",
};

/** 筛选项（key 为空表示全部） */
const FILTERS = computed(() =>
  props.kind === "lost_found"
    ? [
        { key: "", label: "全部" },
        { key: "lost", label: "寻物" },
        { key: "found", label: "招领" },
      ]
    : [
        { key: "", label: "全部" },
        { key: "onsale", label: "在售" },
        { key: "sold", label: "已售" },
      ]
);

/** 当前筛选值 */
const filter = ref("");

const loading = ref(true);
const error = ref(false);
const items = ref<ClassifiedItem[]>([]);
const total = ref(0);

/** 分页 */
const loadingMore = ref(false);
const hasMore = ref(false);

/** 拉第一页 */
async function load(): Promise<void> {
  loading.value = true;
  error.value = false;
  try {
    const result = await getClassifiedList({
      kind: props.kind,
      // 失物招领按 sub 筛，二手按 state 筛，值都在同一个 key 上
      sub: props.kind === "lost_found" && filter.value ? filter.value : undefined,
      state: props.kind === "market" && filter.value ? filter.value : undefined,
      limit: PAGE_SIZE,
      offset: 0,
    });
    items.value = result.items;
    total.value = result.total;
    hasMore.value = result.items.length >= PAGE_SIZE;
  } catch {
    error.value = true;
  } finally {
    loading.value = false;
  }
}

/** 加载更多 */
async function loadMore(): Promise<void> {
  if (loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  try {
    const result = await getClassifiedList({
      kind: props.kind,
      sub: props.kind === "lost_found" && filter.value ? filter.value : undefined,
      state: props.kind === "market" && filter.value ? filter.value : undefined,
      limit: PAGE_SIZE,
      offset: items.value.length,
    });
    items.value = [...items.value, ...result.items];
    hasMore.value = result.items.length >= PAGE_SIZE;
  } catch {
    // client.ts 已自动 Toast
  } finally {
    loadingMore.value = false;
  }
}

/** 切筛选：重置列表重新拉 */
function switchFilter(key: string): void {
  if (filter.value === key) return;
  filter.value = key;
  items.value = [];
  void load();
}

/** 进详情 */
function openDetail(item: ClassifiedItem): void {
  router.push({ name: "post-detail", params: { id: item.id } });
}

/** 去发布 */
function openCreate(): void {
  router.push({ name: props.kind === "lost_found" ? "lost-found-new" : "market-new" });
}

/** 卡片右上角：主标签（寻物 / 招领 / 价格） */
function primaryTag(item: ClassifiedItem): { text: string; tone: "accent" | "primary" } {
  if (item.classified.kind === "lost_found") {
    return item.classified.sub === "found"
      ? { text: "招领", tone: "primary" }
      : { text: "寻物", tone: "accent" };
  }
  const data = item.classified.data as MarketData;
  return { text: `¥${data.price}`, tone: "accent" };
}

/** 状态标签（已解决 / 已售 才显示，正常状态不占位） */
function stateTag(item: ClassifiedItem): string | null {
  if (item.classified.kind === "lost_found") {
    return item.classified.state === "done" ? "已找回" : null;
  }
  return item.classified.state === "sold" ? "已售出" : null;
}

/** 卡片第二行：地点 + 日期 / 成色 + 联系方式 */
function subtitle(item: ClassifiedItem): string {
  if (item.classified.kind === "lost_found") {
    const data = item.classified.data as LostFoundData;
    const parts = [data.place];
    if (data.happenedAt) parts.push(data.happenedAt);
    return parts.filter(Boolean).join(" · ");
  }
  const data = item.classified.data as MarketData;
  return CONDITION_LABELS[data.condition] ?? "成色良好";
}

/** 首图（没有就不占位） */
function cover(item: ClassifiedItem): string | null {
  return item.classified.data.cover ?? null;
}

onMounted(load);
</script>

<template>
  <div class="px-3 pb-24 pt-3">
    <!-- 筛选 + 计数 -->
    <div class="mb-3 flex items-center gap-2">
      <div class="flex items-center gap-0.5 rounded-full bg-surface p-0.5 text-xs">
        <button
          v-for="item in FILTERS"
          :key="item.key"
          type="button"
          class="rounded-full px-2.5 py-1 transition-colors"
          :class="filter === item.key ? 'bg-primary text-white' : 'text-ink-soft'"
          @click="switchFilter(item.key)"
        >
          {{ item.label }}
        </button>
      </div>
      <span v-if="total > 0" class="ml-auto text-[11px] text-ink-soft">共 {{ total }} 条</span>
    </div>

    <LoadingSpinner v-if="loading" />
    <ErrorState v-else-if="error" @retry="load" />

    <template v-else>
      <div v-if="items.length > 0" class="space-y-3">
        <article
          v-for="item in items"
          :key="item.id"
          class="card-base flex cursor-pointer gap-3 pressable"
          role="button"
          tabindex="0"
          @click="openDetail(item)"
          @keydown.enter="openDetail(item)"
        >
          <img
            v-if="cover(item)"
            :src="cover(item)!"
            alt=""
            class="h-20 w-20 shrink-0 rounded-lg object-cover"
            loading="lazy"
          />

          <div class="min-w-0 flex-1">
            <div class="flex items-start gap-2">
              <h3 class="min-w-0 flex-1 truncate text-sm font-medium" :class="{ 'opacity-60': stateTag(item) }">
                {{ item.title || "（无标题）" }}
              </h3>
              <span
                class="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium"
                :class="
                  primaryTag(item).tone === 'accent'
                    ? 'text-accent'
                    : 'text-primary'
                "
                :style="{ background: 'color-mix(in srgb, currentColor 12%, transparent)' }"
              >
                {{ primaryTag(item).text }}
              </span>
            </div>

            <p class="mt-1 flex items-center gap-1.5 truncate text-xs text-ink-soft">
              <span class="truncate">{{ subtitle(item) }}</span>
              <span
                v-if="stateTag(item)"
                class="shrink-0 rounded bg-line px-1 py-0.5 text-[10px]"
              >
                {{ stateTag(item) }}
              </span>
            </p>

            <div class="mt-2 flex items-center gap-3 text-[11px] text-ink-soft">
              <span class="truncate" :style="{ color: item.author?.nameColor ?? undefined }">
                {{ item.author?.username ?? "匿名用户" }}
              </span>
              <span class="shrink-0">{{ formatRelativeTime(item.createdAt) }}</span>
              <span class="ml-auto flex shrink-0 items-center gap-1">
                <AppSvgIcon name="comment" :size="12" />
                {{ formatNumber(item.commentCount ?? 0) }}
              </span>
            </div>
          </div>
        </article>

        <!-- 加载更多 -->
        <div class="py-2 text-center">
          <button
            v-if="hasMore"
            type="button"
            class="btn-secondary !py-1.5 text-sm"
            :disabled="loadingMore"
            @click="loadMore"
          >
            {{ loadingMore ? "加载中…" : "加载更多" }}
          </button>
          <span v-else class="text-xs text-ink-soft">已经到底啦</span>
        </div>
      </div>

      <EmptyState
        v-else
        :text="kind === 'lost_found' ? '还没有相关信息，来发一条' : '还没有人在卖东西，来发一个'"
        :icon="kind === 'lost_found' ? 'search' : 'tag'"
      />
    </template>

    <!-- 右下角发布按钮 -->
    <button
      type="button"
      class="fixed right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full bg-primary text-white shadow-lg pressable"
      style="bottom: calc(4.5rem + env(safe-area-inset-bottom, 0px))"
      :aria-label="kind === 'lost_found' ? '发布失物招领' : '发布二手物品'"
      @click="openCreate"
    >
      <AppSvgIcon name="edit" :size="20" />
    </button>
  </div>
</template>
