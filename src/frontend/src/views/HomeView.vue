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
import AdCarousel from "../components/home/AdCarousel.vue";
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
/** 站点名（运势卡里「你已经在 XX 连续打卡了 N 天」） */
const siteName = ref("本站");

/** 读站点配置（bootstrap 有内存缓存，不会多一次请求） */
async function loadAd(): Promise<void> {
  try {
    const data = await getBootstrap();
    if (data.config?.siteName) siteName.value = data.config.siteName;
    const cfg = data.config?.homeAd;
    if (cfg) ad.value = { ...DEFAULT_AD, ...cfg };
  } catch {
    // 配置拿不到就用兜底文案，不影响首页
  }
}

// ------------------------------------------------------------
//  每日打卡（每日一签）
// ------------------------------------------------------------

const checkin = ref<CheckinState | null>(null);
const checkinLoading = ref(false);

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

/** 打卡框里的用户名颜色：服务端按角色 / 已购档位算好（管理员紫、普通用户灰蓝绿橙红） */
const nameColor = computed(() => checkin.value?.nameColor ?? "var(--c-primary)");

/** 点打卡框：未登录去登录，已打卡只提示，否则直接打卡 */
function onCheckinCard(): void {
  if (!auth.isLoggedIn) {
    router.push({ name: "login" });
    return;
  }
  if (checkinLoading.value) return;
  if (checkin.value?.checkedIn) {
    showToast("今天已经打过卡了", "info");
    return;
  }
  void submitCheckin();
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
    <!-- 首排：左广告 2:1 + 右打卡 1:1，整排 3:1 占满一行 -->
    <div
      class="flex items-stretch gap-2"
      :style="ad.enabled ? 'aspect-ratio: 3 / 1' : undefined"
    >
      <AdCarousel v-if="ad.enabled" :ad="ad" fill class="min-w-0 flex-[2]" />

      <!-- 打卡框：1:1（用户名 / 日期 / 农历 / 吉凶 / 打卡） -->
      <button
        type="button"
        class="flex min-w-0 flex-col items-center justify-between overflow-hidden rounded-xl border border-line bg-surface px-1 py-1.5 text-center transition-colors active:bg-page"
        :class="ad.enabled ? 'flex-1' : 'aspect-square w-[6.5rem] shrink-0'"
        @click="onCheckinCard"
      >
        <span
          class="w-full truncate text-[10px] font-semibold leading-tight"
          :style="{ color: auth.isLoggedIn ? nameColor : 'var(--c-text-soft)' }"
        >
          {{ auth.isLoggedIn ? (auth.username ?? "我") : "未登录" }}
        </span>
        <span class="text-[9px] leading-none text-ink-soft">
          {{ today.shortDate }} {{ today.week }}
        </span>
        <span class="text-[9px] leading-none text-ink-soft">{{ today.lunarText }}</span>
        <span class="text-[22px] font-bold leading-none" :style="{ color: fortuneColor }">
          {{ checkin?.fortune ? checkin.fortune.levelName : "？" }}
        </span>
        <span
          class="w-full rounded-md py-0.5 text-[9px] font-medium leading-tight"
          :class="checkin?.checkedIn ? 'bg-page text-ink-soft' : 'bg-primary text-white'"
        >
          {{
            checkinLoading
              ? "打卡中…"
              : checkin?.checkedIn
                ? "已打卡"
                : auth.isLoggedIn
                  ? `打卡 +${checkin?.reward ?? 2}`
                  : "登录打卡"
          }}
        </span>
      </button>
    </div>

    <!-- 今日运势详情：打卡后揭晓（宜忌 + 连签） -->
    <section
      v-if="checkin?.fortune"
      class="mt-2 rounded-xl border border-line bg-surface px-3 py-2.5"
    >
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-sm font-semibold leading-tight">今日运势</h2>
        <span class="shrink-0 text-[10px] leading-relaxed text-ink-soft">
          {{ today.fullDate }} {{ today.week }} · 农历{{ today.lunarText }}
        </span>
      </div>

      <p
        class="mt-1.5 text-center text-xl font-bold leading-none"
        :style="{ color: fortuneColor }"
      >
        § {{ checkin.fortune.levelName }} §
      </p>
      <p class="mt-1 text-center text-[11px] leading-relaxed text-ink-soft">
        {{ checkin.fortune.comment }}
      </p>

      <!-- 两宜两忌：左红右素，每条带一句点评 -->
      <div class="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 text-left">
        <div class="min-w-0 space-y-1.5">
          <p v-for="item in checkin.fortune.yi" :key="`yi-${item.name}`" class="leading-tight">
            <span class="text-xs font-semibold text-[#DC2626]">宜：</span>
            <span class="text-[13px] font-medium">{{ item.name }}</span>
            <br />
            <span class="text-[11px] text-ink-soft">{{ item.tip }}</span>
          </p>
        </div>
        <div class="min-w-0 space-y-1.5">
          <p v-for="item in checkin.fortune.ji" :key="`ji-${item.name}`" class="leading-tight">
            <span class="text-xs font-semibold text-ink-soft">忌：</span>
            <span class="text-[13px] font-medium">{{ item.name }}</span>
            <br />
            <span class="text-[11px] text-ink-soft">{{ item.tip }}</span>
          </p>
        </div>
      </div>

      <p class="mt-2.5 text-center text-[11px] leading-relaxed text-ink-soft">
        你已经在{{ siteName }}连续打卡了
        <strong class="text-ink">{{ checkin.streak }}</strong> 天
        <span v-if="checkin.pointsAwarded > 0"> · 今日活跃度 +{{ checkin.pointsAwarded }}</span>
      </p>
    </section>

    <!-- 未打卡：引导（点右上角日历也能打） -->
    <section
      v-else
      class="mt-2 rounded-xl border border-line bg-surface px-3 py-3 text-center"
    >
      <p class="text-[11px] leading-relaxed text-ink-soft">
        今日签文还没揭晓，打卡后立刻查看宜忌
      </p>
      <button
        type="button"
        class="mt-2 rounded-full bg-primary px-5 py-1.5 text-xs font-medium text-white disabled:opacity-60"
        :disabled="checkinLoading"
        @click="submitCheckin"
      >
        {{
          checkinLoading
            ? "打卡中…"
            : auth.isLoggedIn
              ? `打卡 +${checkin?.reward ?? 2} 活跃度`
              : "登录后打卡"
        }}
      </button>
    </section>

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

  </div>
</template>
