<!--
  犇犇（短动态）信息流

  两个口径：
    - 全网犇犇：所有人发的，游客也能看
    - 关注的：只看我关注的人 + 我自己发的，需要登录

  内容本体是「没有标题的帖子」（post 表 title 为 NULL、blockId 为 NULL），
  但犇犇不是帖子：没有详情页、没有楼层。点赞与评论都在这张卡片里完成，
  评论只有一层（见 BenbenCard / CommentItem 的 flat 模式）。
-->
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import AppSvgIcon from "../components/layout/AppSvgIcon.vue";
import BenbenCard from "../components/benben/BenbenCard.vue";
import ImageLightbox from "../components/common/ImageLightbox.vue";
import LoadingSpinner from "../components/common/LoadingSpinner.vue";
import EmptyState from "../components/common/EmptyState.vue";
import ErrorState from "../components/common/ErrorState.vue";
import { getBenbenFeed } from "../api/benben";
import { useAuthStore } from "../stores/auth";
import type { BenbenItem, BenbenScope } from "../types";

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();

/** 每页条数 */
const PAGE_SIZE = 20;

/** 两个口径 */
const TABS: Array<{ key: BenbenScope; label: string }> = [
  { key: "all", label: "全网犇犇" },
  { key: "following", label: "关注的" },
];

const scope = ref<BenbenScope>("all");

const loading = ref(true);
const error = ref(false);
const items = ref<BenbenItem[]>([]);
const hasMore = ref(false);
const loadingMore = ref(false);
const followingCount = ref(0);

/** 关注流未登录 */
const needLogin = ref(false);

/** 图片灯箱 */
const lightboxOpen = ref(false);
const lightboxUrls = ref<string[]>([]);
const lightboxIndex = ref(0);

/** 空状态文案：区分「没关注人」和「关注的人没发」 */
const emptyText = computed(() => {
  if (scope.value !== "following") return "还没有人发犇犇，来发第一条";
  return followingCount.value === 0 ? "你还没关注任何人，先去逛逛吧" : "你关注的人还没发犇犇";
});

/** 拉第一页 */
async function load(): Promise<void> {
  if (scope.value === "following" && !auth.isLoggedIn) {
    needLogin.value = true;
    items.value = [];
    loading.value = false;
    return;
  }
  needLogin.value = false;
  loading.value = true;
  error.value = false;
  try {
    const result = await getBenbenFeed({ scope: scope.value, limit: PAGE_SIZE, offset: 0 });
    items.value = result.items;
    hasMore.value = result.hasMore;
    followingCount.value = result.followingCount;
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
    const result = await getBenbenFeed({
      scope: scope.value,
      limit: PAGE_SIZE,
      offset: items.value.length,
    });
    items.value = [...items.value, ...result.items];
    hasMore.value = result.hasMore;
  } catch {
    // client.ts 已统一 Toast
  } finally {
    loadingMore.value = false;
  }
}

/** 切口径：清空重拉 */
function switchScope(key: BenbenScope): void {
  if (scope.value === key) return;
  scope.value = key;
  items.value = [];
  hasMore.value = false;
  void load();
}

/** 自己删掉一条 → 直接从列表移除，不用整页重拉 */
function onDeleted(id: string): void {
  items.value = items.value.filter((item) => item.id !== id);
}

/** 打开图片 */
function openLightbox(urls: string[], index: number): void {
  lightboxUrls.value = urls;
  lightboxIndex.value = index;
  lightboxOpen.value = true;
}

/** 去发布 */
function openCreate(): void {
  if (!auth.isLoggedIn) {
    router.push({ name: "login", query: { redirect: "/benben/new" } });
    return;
  }
  router.push({ name: "benben-new" });
}

/** 去登录 */
function goLogin(): void {
  router.push({ name: "login", query: { redirect: "/benben" } });
}

/**
 * 发布完回来定位到刚发的那条
 *
 * 犇犇没有详情页，所以发完是回信息流而不是跳 /post/:id；
 * 刚发的排在最前面，滚过去闪一下边框就够了。
 */
async function focusPosted(): Promise<void> {
  const id = typeof route.query.focus === "string" ? route.query.focus : "";
  if (!id) return;
  await nextTick();
  const el = document.querySelector<HTMLElement>(`[data-benben-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.add("ring-2", "ring-primary");
  window.setTimeout(() => el.classList.remove("ring-2", "ring-primary"), 2000);
}

onMounted(async () => {
  await load();
  void focusPosted();
});

// 登录态变化后重新拉：从「关注的」页去登录再回来，得把数据补上
watch(
  () => auth.loaded,
  (loaded) => {
    if (loaded) void load();
  }
);
</script>

<template>
  <div class="px-3 pb-24 pt-3">
    <!-- 口径切换 -->
    <div class="mb-3 flex items-center gap-2">
      <div
        class="flex flex-1 items-center gap-0.5 rounded-full border border-line bg-surface p-0.5 text-sm sm:max-w-xs"
      >
        <button
          v-for="tab in TABS"
          :key="tab.key"
          type="button"
          class="flex-1 rounded-full py-1.5 transition-colors"
          :class="scope === tab.key ? 'bg-primary text-white' : 'text-ink-soft'"
          @click="switchScope(tab.key)"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <!-- 未登录看关注流 -->
    <div v-if="needLogin" class="card-base flex flex-col items-center gap-3 py-8">
      <AppSvgIcon name="users" :size="36" class="text-ink-soft opacity-40" />
      <p class="text-sm text-ink-soft">登录后可以只看你关注的人</p>
      <button type="button" class="btn-primary !px-6 !py-2 text-sm" @click="goLogin">去登录</button>
    </div>

    <LoadingSpinner v-else-if="loading" />
    <ErrorState v-else-if="error" @retry="load" />

    <template v-else>
      <div v-if="items.length > 0" class="space-y-3">
        <BenbenCard
          v-for="item in items"
          :key="item.id"
          :item="item"
          :data-benben-id="item.id"
          @open-image="openLightbox"
          @deleted="onDeleted"
        />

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

      <EmptyState v-else :text="emptyText" icon="inbox" />
    </template>

    <!-- 右下角发布 -->
    <button
      type="button"
      class="fixed right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full bg-primary text-white shadow-lg pressable"
      style="bottom: calc(4.5rem + env(safe-area-inset-bottom, 0px))"
      aria-label="发一条犇犇"
      @click="openCreate"
    >
      <AppSvgIcon name="edit" :size="20" />
    </button>

    <ImageLightbox
      :open="lightboxOpen"
      :urls="lightboxUrls"
      :index="lightboxIndex"
      @close="lightboxOpen = false"
      @update:index="lightboxIndex = $event"
    />
  </div>
</template>
