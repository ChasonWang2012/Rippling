<!--
  首页 — 推荐流

  功能：
    - /api/recommend 游标分页拉取（第一页含置顶）
    - 置顶区：可折叠；已查看过的置顶（localStorage 记录）下次自动折叠
    - 多类型卡片分发（帖子 / 表白墙 / 大事记 / 投票）
    - IntersectionObserver 无限滚动（防重复加载 + 失败重试）
    - 顶部刷新按钮；右下角悬浮发帖按钮
-->
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from "vue";
import { useRouter } from "vue-router";
import FeedItem from "../components/post/FeedItem.vue";
import AppSvgIcon from "../components/layout/AppSvgIcon.vue";
import Collapse from "../components/common/Collapse.vue";
import FeedSkeleton from "../components/common/FeedSkeleton.vue";
import EmptyState from "../components/common/EmptyState.vue";
import ErrorState from "../components/common/ErrorState.vue";
import { getRecommendFeed } from "../api/recommend";
import { getBootstrap } from "../api/bootstrap";
import { getCheckin, doCheckin, type CheckinState } from "../api/checkin";
import { showToast } from "../utils/toast";
import { toCalendar } from "../utils/lunar";
import { useThemeStore } from "../stores/theme";
import type { SiteConfigHomeAd } from "../types";
import { setTourFirstPostId } from "../utils/onboarding";
import { readFeedSnapshot, writeFeedSnapshot } from "../utils/feedCache";
import { useAuthStore } from "../stores/auth";
import type { PinnedItemInfo, RecommendItem } from "../types";

const router = useRouter();
// 快照要按人分开存，所以这里要拿到当前用户
const auth = useAuthStore();
// 每日一签：深色主题下「凶」的黑色要换成浅灰，否则看不见
const theme = useThemeStore();

// ------------------------------------------------------------
//  首页横幅广告位
// ------------------------------------------------------------

/** 兜底文案（D1 里还没有 homeAd 字段时用） */
const DEFAULT_AD: SiteConfigHomeAd = {
  enabled: true,
  title: "广告位招租",
  subtitle: "发工单联系管理员，把你的广告放上首页",
  image: "",
  link: "",
  badge: "广告",
};

const ad = ref<SiteConfigHomeAd>({ ...DEFAULT_AD });

/** 读站点配置里的广告位（bootstrap 有内存缓存，不会多一次请求） */
async function loadAd(): Promise<void> {
  try {
    const data = await getBootstrap();
    const cfg = data.config?.homeAd;
    if (cfg) ad.value = { ...DEFAULT_AD, ...cfg };
  } catch {
    // 配置拿不到就用兜底文案，不影响首页
  }
}

/** 点广告：有链接就外跳，没链接就是「招租」→ 去发工单 */
function onAdClick(): void {
  if (ad.value.link) {
    window.open(ad.value.link, "_blank", "noopener,noreferrer");
    return;
  }
  router.push({ name: "ticket-create" });
}

// ------------------------------------------------------------
//  每日打卡（每日一签）
// ------------------------------------------------------------

const checkin = ref<CheckinState | null>(null);
const checkinLoading = ref(false);
const checkinOpen = ref(false);

/**
 * 今天（按北京时间取）
 *
 * 服务端打卡日用的是 todayInChina()，这里跟着用 UTC+8，
 * 避免非东八区设备出现「显示昨天、却提示今日已打卡」。
 */
function todayCN(): Date {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date())
    .split("-")
    .map(Number);
  return new Date(y, m - 1, d);
}

const todayDate = ref(todayCN());
/** 日历信息：公历 + 星期 + 农历（日历样式展示用） */
const today = computed(() => toCalendar(todayDate.value));

/** 今日运势展示用颜色（凶：浅色主题纯黑，深色主题浅灰） */
const fortuneColor = computed(() => {
  const f = checkin.value?.fortune;
  if (!f) return "var(--c-text-soft)";
  if (f.group === "bad") return theme.preset === "dark" ? "#D1D5DB" : "#111827";
  if (f.group === "neutral") return "#16A34A";
  return "#DC2626";
});

/** 加载今日运势（未登录不请求） */
async function loadCheckin(): Promise<void> {
  if (!auth.isLoggedIn) return;
  try {
    checkin.value = await getCheckin();
  } catch {
    // 运势是锦上添花，失败就不显示详情
  }
}

/** 打开运势详情；未登录引导去登录 */
function openCheckin(): void {
  if (!auth.isLoggedIn) {
    showToast("登录后才能打卡", "info");
    router.push({ name: "login" });
    return;
  }
  checkinOpen.value = true;
  if (!checkin.value) void loadCheckin();
}

/** 打卡 */
async function submitCheckin(): Promise<void> {
  if (!auth.isLoggedIn) {
    router.push({ name: "login" });
    return;
  }
  if (checkinLoading.value) return;
  checkinLoading.value = true;
  try {
    const res = await doCheckin();
    checkin.value = res;
    if (res.already) showToast("今天已经打过卡了", "info");
    else showToast(`打卡成功，活跃度 +${res.gained}`, "success");
  } catch {
    // client 层已统一 Toast
  } finally {
    checkinLoading.value = false;
  }
}

/** 已查看置顶 ID 的 localStorage 键 */
const VIEWED_PINNED_KEY = "rippling.viewedPinned";

// ------------------------------------------------------------
//  状态
// ------------------------------------------------------------

const loading = ref(true);
const error = ref(false);

/** 置顶内容（仅第一页返回） */
const pinned = ref<PinnedItemInfo[]>([]);
/** 推荐流内容 */
const items = ref<RecommendItem[]>([]);
/** 下一页游标（null = 没有更多） */
const nextCursor = ref<{ lastScore: number; lastId: string } | null>(null);

/** 无限滚动状态 */
const loadingMore = ref(false);
const loadMoreError = ref(false);

/** 置顶区折叠状态 */
const pinnedCollapsed = ref(false);
/** 本次会话手动展开过（展开后不再因 viewed 记录自动折叠） */
const pinnedTouched = ref(false);

/** 底部哨兵元素（IntersectionObserver 监听目标） */
const sentinelEl = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

// ------------------------------------------------------------
//  置顶已查看记录（localStorage）
// ------------------------------------------------------------

/** 读取已查看的置顶 ID 列表 */
function readViewedPinned(): string[] {
  try {
    const raw = localStorage.getItem(VIEWED_PINNED_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

/** 记录置顶为已查看 */
function markPinnedViewed(targetId: string): void {
  const viewed = new Set(readViewedPinned());
  if (viewed.has(targetId)) return;
  viewed.add(targetId);
  try {
    // 只保留最近 100 条，避免无限增长
    const list = [...viewed].slice(-100);
    localStorage.setItem(VIEWED_PINNED_KEY, JSON.stringify(list));
  } catch {
    // 存储不可用时忽略
  }
}

// ------------------------------------------------------------
//  数据加载
// ------------------------------------------------------------

/** 拉取第一页（含置顶）；silent = 已有快照内容，不显示 loading 骨架 */
async function loadFeed(silent = false): Promise<void> {
  if (!silent) loading.value = true;
  error.value = false;
  loadMoreError.value = false;
  try {
    const feed = await getRecommendFeed();
    pinned.value = feed.pinned ?? [];
    items.value = feed.items ?? [];
    nextCursor.value = feed.nextCursor;
    writeFeedSnapshot(auth.userId ?? null, {
      pinned: pinned.value,
      items: items.value,
      nextCursor: nextCursor.value,
    });
    // 给首次使用引导用：帖子详情那一步需要一条真实帖子
    const firstPost = items.value.find((item) => item.type === "post");
    setTourFirstPostId(firstPost ? firstPost.id : null);
    // 置顶全部已查看过 → 默认折叠
    if (!pinnedTouched.value) {
      const viewed = new Set(readViewedPinned());
      pinnedCollapsed.value =
        pinned.value.length > 0 && pinned.value.every((p) => viewed.has(p.targetId));
    }
  } catch {
    error.value = true;
  } finally {
    loading.value = false;
  }
}

/** 加载下一页（游标分页，防止重复触发） */
async function loadMore(): Promise<void> {
  if (loadingMore.value || !nextCursor.value) return;
  loadingMore.value = true;
  loadMoreError.value = false;
  try {
    const feed = await getRecommendFeed(nextCursor.value.lastScore, nextCursor.value.lastId);
    items.value.push(...feed.items);
    nextCursor.value = feed.nextCursor;
  } catch {
    loadMoreError.value = true;
  } finally {
    loadingMore.value = false;
  }
}

/** 刷新（重新加载第一页） */
function refresh(): void {
  pinnedTouched.value = false;
  void loadFeed();
}

// ------------------------------------------------------------
//  置顶交互
// ------------------------------------------------------------

/** 切换置顶区折叠 */
function togglePinned(): void {
  pinnedTouched.value = true;
  pinnedCollapsed.value = !pinnedCollapsed.value;
}

/** 置顶内容转推荐流卡片数据（data 结构一致，补齐缺失的 likeCount） */
function toFeedItem(p: PinnedItemInfo): RecommendItem | null {
  if (!p.data) return null;
  const data = { likeCount: 0, ...p.data } as Record<string, unknown>;
  return {
    type: p.targetType,
    id: p.targetId,
    score: 0,
    data,
  } as unknown as RecommendItem;
}

/**
 * 置顶区点击委托：捕获卡片点击并记录为已查看
 * （卡片内部自行跳转，这里只做记录）
 */
function onPinnedClick(event: MouseEvent): void {
  const target = (event.target as HTMLElement).closest("[data-pinned-id]");
  const id = target?.getAttribute("data-pinned-id");
  if (id) markPinnedViewed(id);
}

// ------------------------------------------------------------
//  无限滚动
// ------------------------------------------------------------

function setupObserver(): void {
  if (!sentinelEl.value) return;
  observer = new IntersectionObserver(
    (entries) => {
      // 哨兵进入视口 → 尝试加载下一页
      if (entries.some((entry) => entry.isIntersecting)) {
        void loadMore();
      }
    },
    { rootMargin: "200px 0px" }
  );
  observer.observe(sentinelEl.value);
}

onMounted(() => {
  // 广告位与运势跟推荐流并行：互不阻塞
  void loadAd();
  void loadCheckin();

  // 有快照就先画出来（0 请求、0 等待），同时后台拉最新的一页
  const snapshot = readFeedSnapshot(auth.userId ?? null);
  if (snapshot) {
    pinned.value = snapshot.pinned ?? [];
    items.value = snapshot.items;
    nextCursor.value = snapshot.nextCursor;
    loading.value = false;
    const firstPost = items.value.find((item) => item.type === "post");
    setTourFirstPostId(firstPost ? firstPost.id : null);
  }
  void loadFeed(Boolean(snapshot)).then(setupObserver);
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});

/** 跳转发帖页 */
function goCreatePost(): void {
  router.push({ name: "post-create" });
}
</script>

<template>
  <div class="px-3 pb-24 pt-3">
    <!-- 顶部：左上 2:1 横幅广告 + 右上 1:1 打卡框，整排 3:1 占满一行 -->
    <div class="mb-2 flex gap-2" :style="ad.enabled ? 'aspect-ratio: 3 / 1' : undefined">
      <!-- 广告位：有图用图，没图用主题渐变；点「招租」直接去发工单 -->
      <div
        v-if="ad.enabled"
        class="relative min-w-0 flex-[2] cursor-pointer overflow-hidden rounded-xl border border-line"
        role="button"
        tabindex="0"
        @click="onAdClick"
        @keydown.enter="onAdClick"
      >
        <img
          v-if="ad.image"
          :src="ad.image"
          alt=""
          class="absolute inset-0 h-full w-full object-cover"
          loading="lazy"
        />
        <div
          v-else
          class="absolute inset-0"
          style="background: linear-gradient(135deg, var(--c-primary), var(--c-accent))"
        />
        <!-- 压一层暗色：保证任何底图上白字都读得清（没文字时不动图） -->
        <div v-if="ad.title || ad.subtitle || ad.badge" class="absolute inset-0 bg-black/35" />
        <div class="relative flex h-full flex-col justify-between p-2">
          <span
            v-if="ad.badge"
            class="self-start rounded bg-black/35 px-1.5 py-0.5 text-[10px] leading-none text-white"
          >
            {{ ad.badge }}
          </span>
          <div class="min-w-0">
            <p class="truncate text-xs font-semibold leading-tight text-white">
              {{ ad.title }}
            </p>
            <p v-if="ad.subtitle" class="mt-0.5 line-clamp-2 text-[9px] leading-tight text-white/80">
              {{ ad.subtitle }}
            </p>
          </div>
        </div>
      </div>

      <!-- 每日一签：日历样式（公历 + 农历 + 今日吉凶） -->
      <button
        type="button"
        class="flex min-w-0 flex-col items-center justify-between overflow-hidden rounded-xl border border-line bg-surface px-1 py-1.5 text-center"
        :class="ad.enabled ? 'flex-1' : 'aspect-square w-[6rem] shrink-0'"
        @click="openCheckin"
      >
        <!-- 公历：11/29 周日 -->
        <span class="text-[10px] font-medium leading-none text-ink">
          {{ today.shortDate }} {{ today.week }}
        </span>
        <!-- 农历：十月廿一 -->
        <span class="text-[10px] leading-none text-ink-soft">{{ today.lunarText }}</span>
        <!-- 今日吉凶 -->
        <span class="text-[30px] font-bold leading-none" :style="{ color: fortuneColor }">
          {{ checkin?.fortune ? checkin.fortune.levelName : "？" }}
        </span>
        <span
          class="w-full rounded-md py-0.5 text-[9px] font-medium leading-tight"
          :class="checkin?.checkedIn ? 'bg-page text-ink-soft' : 'bg-primary text-white'"
        >
          {{ checkin?.checkedIn ? "已打卡" : auth.isLoggedIn ? "打卡 +2" : "登录打卡" }}
        </span>
      </button>
    </div>

    <!-- 顶部工具行：刷新 -->
    <div class="mb-2 flex items-center justify-end">
      <button
        type="button"
        class="flex items-center gap-1 rounded-full px-2 py-1 text-xs text-ink-soft transition-colors active:text-primary"
        :disabled="loading"
        @click="refresh"
      >
        <AppSvgIcon name="refresh" :size="14" />
        刷新
      </button>
    </div>

    <!-- 首屏用骨架而不是转圈：形状先出来，内容到位时几乎不跳 -->
    <FeedSkeleton v-if="loading" />
    <ErrorState v-else-if="error" @retry="loadFeed" />

    <template v-else>
      <!-- 置顶区（可折叠） -->
      <section v-if="pinned.length > 0" data-tour="home-pinned" class="mb-3">
        <button
          type="button"
          class="mb-2 flex w-full items-center gap-1 px-1 text-sm font-semibold text-accent"
          @click="togglePinned"
        >
          <AppSvgIcon name="pin" :size="14" />
          置顶内容（{{ pinned.length }}）
          <AppSvgIcon
            :name="pinnedCollapsed ? 'chevronDown' : 'chevronUp'"
            :size="14"
            class="ml-auto"
          />
        </button>
        <Collapse :open="!pinnedCollapsed">
          <div class="space-y-3" @click="onPinnedClick">
            <div v-for="p in pinned" :key="p.id" :data-pinned-id="p.targetId">
              <FeedItem v-if="toFeedItem(p)" :item="toFeedItem(p)!" />
            </div>
          </div>
        </Collapse>
      </section>

      <!-- 推荐流 -->
      <section v-if="items.length > 0" data-tour="home-feed" class="space-y-3">
        <FeedItem v-for="item in items" :key="`${item.type}-${item.id}`" :item="item" />
      </section>

      <!-- 空状态 -->
      <EmptyState
        v-if="pinned.length === 0 && items.length === 0"
        text="还没有内容，来发布第一篇帖子吧"
      />

      <!-- 底部哨兵 + 加载状态 -->
      <div ref="sentinelEl" class="py-4">
        <div v-if="loadingMore" class="text-center text-xs text-ink-soft">加载中…</div>
        <div v-else-if="loadMoreError" class="text-center">
          <button type="button" class="text-xs text-primary underline" @click="loadMore">
            加载失败，点击重试
          </button>
        </div>
        <div v-else-if="!nextCursor && items.length > 0" class="text-center text-xs text-ink-soft">
          已经到底啦
        </div>
      </div>
    </template>

    <!-- 悬浮发帖按钮（位于最顶层，避开底部导航栏） -->
    <button
      type="button"
      data-tour="home-fab"
      class="fixed right-4 z-50 flex h-12 w-12 items-center justify-center rounded-full bg-primary text-white shadow-lg pressable"
      style="bottom: calc(4.5rem + env(safe-area-inset-bottom, 0px))"
      aria-label="发帖"
      @click="goCreatePost"
    >
      <AppSvgIcon name="plusSquare" :size="22" />
    </button>

    <!-- 每日一签详情（底部弹层，放在组件根级，避免被祖先 v-if 连坐） -->
    <div
      v-if="checkinOpen"
      class="fixed inset-0 z-50 flex items-end bg-black/40"
      @click.self="checkinOpen = false"
    >
      <div
        class="mx-auto w-full max-w-app rounded-t-2xl bg-surface p-4"
        style="padding-bottom: calc(1rem + env(safe-area-inset-bottom))"
      >
        <div class="mb-3 flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h3 class="font-semibold">每日一签</h3>
            <p class="mt-0.5 text-[11px] leading-relaxed text-ink-soft">
              {{ today.fullDate }} {{ today.week }} · 农历{{ today.lunarText }}
              <br />
              {{ today.lunarYear }}
            </p>
          </div>
          <span
            class="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
            :class="checkin?.checkedIn ? 'bg-page text-ink-soft' : 'bg-primary/10 text-primary'"
          >
            {{ checkin?.checkedIn ? "已打卡" : "未打卡" }}
          </span>
        </div>

        <template v-if="checkin">
          <!-- 未打卡：签文不揭晓 -->
          <div v-if="!checkin.fortune" class="py-6 text-center">
            <p class="text-4xl font-bold leading-none text-ink-soft">？</p>
            <p class="mt-3 text-xs leading-relaxed text-ink-soft">
              今日签文还没揭晓<br />打卡后立刻查看运势
            </p>
          </div>

          <template v-else>
          <div class="text-center">
            <p class="text-3xl font-bold" :style="{ color: fortuneColor }">
              {{ checkin.fortune.levelName }}
            </p>
            <p class="mt-1 text-xs text-ink-soft">{{ checkin.fortune.comment }}</p>
          </div>

          <div class="mt-4 grid grid-cols-2 gap-2 text-left">
            <div class="rounded-xl border border-line p-2.5">
              <p class="mb-1.5 text-[11px] font-semibold text-accent">宜</p>
              <p
                v-for="(item, i) in checkin.fortune.yi"
                :key="`yi-${i}`"
                class="text-sm leading-relaxed"
              >
                {{ item }}
              </p>
            </div>
            <div class="rounded-xl border border-line p-2.5">
              <p class="mb-1.5 text-[11px] font-semibold text-ink-soft">忌</p>
              <p
                v-for="(item, i) in checkin.fortune.ji"
                :key="`ji-${i}`"
                class="text-sm leading-relaxed"
              >
                {{ item }}
              </p>
            </div>
          </div>
          </template>

          <p class="mt-3 text-center text-[11px] text-ink-soft">
            连续打卡 {{ checkin.streak }} 天 · 当前活跃度 {{ checkin.activityPoints }}
          </p>

          <button
            type="button"
            class="mt-3 w-full rounded-xl py-2.5 text-sm font-medium"
            :class="checkin.checkedIn ? 'bg-page text-ink-soft' : 'bg-primary text-white'"
            :disabled="checkin.checkedIn || checkinLoading"
            @click="submitCheckin"
          >
            {{
              checkin.checkedIn
                ? "今日已打卡"
                : checkinLoading
                  ? "打卡中…"
                  : `打卡 +${checkin.reward} 活跃度`
            }}
          </button>
        </template>
        <p v-else class="py-8 text-center text-sm text-ink-soft">正在求签…</p>

        <button type="button" class="btn-secondary mt-2 w-full" @click="checkinOpen = false">
          关闭
        </button>
      </div>
    </div>
  </div>
</template>
