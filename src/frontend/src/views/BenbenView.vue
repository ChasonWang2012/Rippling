<!--
  犇犇（短动态）信息流

  两个口径：
    - 全网犇犇：所有人发的，游客也能看
    - 关注的：只看我关注的人 + 我自己发的，需要登录

  内容本体是「没有标题的帖子」（post 表 title 为 NULL、blockId 为 NULL），
  所以点进 /post/:id 就有完整的评论、点赞、收藏、举报，一样都不用重写。
-->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import AppSvgIcon from "../components/layout/AppSvgIcon.vue";
import UserAvatar from "../components/user/UserAvatar.vue";
import PostImageStrip from "../components/post/PostImageStrip.vue";
import ImageLightbox from "../components/common/ImageLightbox.vue";
import LoadingSpinner from "../components/common/LoadingSpinner.vue";
import EmptyState from "../components/common/EmptyState.vue";
import ErrorState from "../components/common/ErrorState.vue";
import { getBenbenFeed } from "../api/benben";
import { useAuthStore } from "../stores/auth";
import { formatNumber, formatRelativeTime } from "../utils/format";
import type { BenbenItem, BenbenScope } from "../types";

const router = useRouter();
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

/** 正文预览：去掉 Markdown 图片语法（图已经在下面的图片条里了） */
function previewText(item: BenbenItem): string {
  return item.content.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
}

/** 打开图片 */
function openLightbox(urls: string[], index: number): void {
  lightboxUrls.value = urls;
  lightboxIndex.value = index;
  lightboxOpen.value = true;
}

/** 进详情 */
function openDetail(item: BenbenItem): void {
  router.push({ name: "post-detail", params: { id: item.id } });
}

/** 进作者主页 */
function openAuthor(item: BenbenItem): void {
  if (!item.author?.id) return;
  router.push({ name: "user-profile", params: { id: item.author.id } });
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

onMounted(load);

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
        <article
          v-for="item in items"
          :key="item.id"
          class="card-base cursor-pointer pressable"
          role="button"
          tabindex="0"
          @click="openDetail(item)"
          @keydown.enter="openDetail(item)"
        >
          <div class="flex gap-2.5">
            <UserAvatar
              size="lg"
              :src="item.author?.avatar ?? null"
              :name="item.author?.username ?? '匿名用户'"
              :name-color="item.author?.nameColor ?? null"
              :anonymous="!item.author"
              class="shrink-0"
              @click.stop="openAuthor(item)"
            />

            <div class="min-w-0 flex-1">
              <!-- 作者 + 时间 -->
              <div class="flex items-baseline gap-1.5">
                <button
                  v-if="item.author"
                  type="button"
                  class="truncate text-sm font-medium"
                  :style="{ color: item.author.nameColor ?? undefined }"
                  @click.stop="openAuthor(item)"
                >
                  {{ item.author.username }}
                </button>
                <span v-else class="text-sm font-medium text-ink-soft">匿名用户</span>
                <span class="shrink-0 text-[11px] text-ink-soft">
                  {{ formatRelativeTime(item.createdAt) }}
                </span>
              </div>

              <!-- 正文 -->
              <p
                v-if="previewText(item)"
                class="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed"
              >
                {{ previewText(item) }}
              </p>

              <!-- 图片 -->
              <PostImageStrip
                :urls="item.images"
                @open="(url, index) => openLightbox(item.images, index)"
              />

              <!-- 互动数 -->
              <div class="mt-2 flex items-center gap-4 text-[11px] text-ink-soft">
                <span class="flex items-center gap-1" :class="item.liked ? 'text-primary' : ''">
                  <AppSvgIcon name="thumbUp" :size="13" />
                  {{ formatNumber(item.likeCount ?? 0) }}
                </span>
                <span class="flex items-center gap-1">
                  <AppSvgIcon name="comment" :size="13" />
                  {{ formatNumber(item.commentCount ?? 0) }}
                </span>
              </div>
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
