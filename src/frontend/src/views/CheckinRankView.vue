<!--
  打卡排行榜

  三个口径共用一套列表：
    近 7 天（滚动窗口）/ 累计 / 当前连签（昨天打过仍算连着）

  数据源：GET /api/checkin/leaderboard?range=week|total|streak
  名字颜色由服务端算好（管理员紫、普通用户按购买档位），前端直接用。
-->
<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import LoadingSpinner from "../components/common/LoadingSpinner.vue";
import EmptyState from "../components/common/EmptyState.vue";
import ErrorState from "../components/common/ErrorState.vue";
import AppSvgIcon from "../components/layout/AppSvgIcon.vue";
import { useAuthStore } from "../stores/auth";
import {
  getCheckinLeaderboard,
  type LeaderboardEntry,
  type LeaderboardRange,
} from "../api/checkin";

const router = useRouter();
const auth = useAuthStore();

/** 三个口径的元信息（顺序即 tab 顺序） */
const RANGES: ReadonlyArray<{
  key: LeaderboardRange;
  label: string;
  /** 数值单位 */
  unit: string;
  /** 一句话说明口径 */
  hint: string;
}> = [
  { key: "week", label: "近 7 天", unit: "天", hint: "最近 7 天打卡天数，最容易追上" },
  { key: "total", label: "累计", unit: "天", hint: "历史累计打卡天数，老用户的主场" },
  { key: "streak", label: "连签", unit: "天", hint: "当前连续打卡天数，断一天就归零" },
];

const range = ref<LeaderboardRange>("week");
const entries = ref<LeaderboardEntry[]>([]);
const me = ref<{ rank: number; value: number } | null>(null);
const loading = ref(true);
const error = ref(false);

/** 当前口径的元信息 */
const current = computed(() => RANGES.find((r) => r.key === range.value) ?? RANGES[0]);

/** 我是否已经出现在榜单里（出现了就不再重复显示「我的排名」卡） */
const meInList = computed(() =>
  Boolean(auth.userId) && entries.value.some((e) => e.userId === auth.userId)
);

async function load(): Promise<void> {
  loading.value = true;
  error.value = false;
  try {
    const data = await getCheckinLeaderboard(range.value);
    entries.value = data.entries ?? [];
    me.value = data.me;
  } catch {
    error.value = true; // client.ts 已统一 Toast
  } finally {
    loading.value = false;
  }
}

/** 切口径（每次都重新拉，避免看到过期排名） */
function switchRange(key: LeaderboardRange): void {
  if (range.value === key) return;
  range.value = key;
  void load();
}

/** 前三名的配色（金 / 银 / 铜） */
function rankClass(rank: number): string {
  if (rank === 1) return "text-[#D97706]";
  if (rank === 2) return "text-[#64748B]";
  if (rank === 3) return "text-[#B45309]";
  return "text-ink-soft";
}

function openUser(userId: string): void {
  void router.push({ name: "user-profile", params: { id: userId } });
}

onMounted(load);
</script>

<template>
  <div class="px-3 pb-24 pt-3">
    <!-- 口径切换 -->
    <div class="mb-2 flex items-center gap-0.5 rounded-full bg-surface p-0.5 text-xs">
      <button
        v-for="item in RANGES"
        :key="item.key"
        type="button"
        class="flex-1 rounded-full px-2.5 py-1.5 transition-colors"
        :class="range === item.key ? 'bg-primary text-white' : 'text-ink-soft'"
        @click="switchRange(item.key)"
      >
        {{ item.label }}
      </button>
    </div>

    <p class="mb-3 px-1 text-[11px] text-ink-soft">{{ current.hint }}</p>

    <LoadingSpinner v-if="loading" />
    <ErrorState v-else-if="error" @retry="load" />

    <template v-else>
      <!-- 名次列表 -->
      <div v-if="entries.length > 0" class="card-base divide-y divide-line !py-1">
        <button
          v-for="(entry, index) in entries"
          :key="entry.userId"
          type="button"
          class="flex w-full items-center gap-3 py-2.5 text-left pressable"
          @click="openUser(entry.userId)"
        >
          <span
            class="w-6 shrink-0 text-center text-sm font-bold tabular-nums"
            :class="rankClass(index + 1)"
          >
            {{ index + 1 }}
          </span>
          <span
            class="min-w-0 flex-1 truncate text-sm font-medium"
            :style="{ color: entry.nameColor }"
          >
            {{ entry.username }}
          </span>
          <span class="shrink-0 text-sm font-semibold tabular-nums">
            {{ entry.value }}<span class="ml-0.5 text-[11px] font-normal text-ink-soft">{{ current.unit }}</span>
          </span>
        </button>
      </div>

      <EmptyState
        v-else
        text="还没有人上榜，今天的第一个打卡就是你"
        icon="calendar"
      />

      <!-- 我的排名（不在列表里时补一条） -->
      <div
        v-if="me && !meInList"
        class="mt-3 flex items-center gap-3 rounded-xl border border-primary/30 bg-surface px-3 py-2.5"
      >
        <span class="w-6 shrink-0 text-center text-sm font-bold tabular-nums text-primary">
          {{ me.rank }}
        </span>
        <span class="min-w-0 flex-1 text-sm font-medium">我的排名</span>
        <span class="shrink-0 text-sm font-semibold tabular-nums">
          {{ me.value }}<span class="ml-0.5 text-[11px] font-normal text-ink-soft">{{ current.unit }}</span>
        </span>
      </div>

      <p class="mt-4 flex items-center justify-center gap-1 text-[11px] text-ink-soft">
        <AppSvgIcon name="calendar" :size="12" />
        每天打卡一次，连签越多、榜越靠前
      </p>
    </template>
  </div>
</template>
