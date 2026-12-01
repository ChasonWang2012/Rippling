<!--
  管理面板 — 待办子面板（举报队列）

  只列 status = open 的举报工单，每条把「被举报内容摘要 + 作者」一起带出来，
  管理员在列表里就能判断轻重缓急，点「去处理」进工单详情执行 忽略 / 警告 / 处罚 / 封禁。

  为什么不做成「一键处罚」：处罚会累加违规次数并可能自动封禁，
  这种不可逆操作放在详情页、需要二次确认，避免列表里手滑。
-->
<script setup lang="ts">
import { onMounted, ref } from "vue";
import AppSvgIcon from "../layout/AppSvgIcon.vue";
import LoadingSpinner from "../common/LoadingSpinner.vue";
import ErrorState from "../common/ErrorState.vue";
import EmptyState from "../common/EmptyState.vue";
import { getReportQueue } from "../../api/admin";
import type { ReportQueueItem } from "../../api/admin";
import { formatRelativeTime } from "../../utils/format";

const loading = ref(true);
const error = ref(false);
const items = ref<ReportQueueItem[]>([]);
const total = ref(0);

/** 被举报对象类型中文名 */
const TARGET_LABELS: Record<string, string> = {
  post: "帖子",
  comment: "评论",
  confession: "表白墙",
};

async function load(): Promise<void> {
  loading.value = true;
  error.value = false;
  try {
    const result = await getReportQueue();
    items.value = result.items;
    total.value = result.total;
  } catch {
    error.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div>
    <!-- 计数 + 刷新 -->
    <div class="mb-3 flex items-center gap-2 px-1">
      <h3 class="text-sm font-semibold text-ink-soft">
        待处理举报
        <span v-if="total > 0" class="ml-1 text-accent">{{ total }}</span>
      </h3>
      <button
        type="button"
        class="ml-auto flex items-center gap-1 rounded-full px-2 py-1 text-xs text-ink-soft active:text-primary"
        :disabled="loading"
        @click="load"
      >
        <AppSvgIcon name="refresh" :size="14" />
        刷新
      </button>
    </div>

    <LoadingSpinner v-if="loading" />
    <ErrorState v-else-if="error" @retry="load" />

    <EmptyState
      v-else-if="items.length === 0"
      text="没有待处理的举报，站里很干净"
      icon="check"
    />

    <div v-else class="space-y-3">
      <article v-for="item in items" :key="item.id" class="card-base">
        <div class="flex items-center gap-2 text-[11px] text-ink-soft">
          <span class="rounded bg-[color-mix(in_srgb,var(--c-accent)_14%,transparent)] px-1.5 py-0.5 text-accent">
            {{ TARGET_LABELS[item.targetType ?? ""] ?? "内容" }}
          </span>
          <span class="truncate">{{ item.title }}</span>
          <span class="ml-auto shrink-0">{{ formatRelativeTime(item.createdAt) }}</span>
        </div>

        <!-- 被举报内容 -->
        <p
          v-if="item.targetAlive"
          class="mt-2 break-all rounded-lg bg-page px-2.5 py-2 text-xs leading-relaxed text-ink-soft"
        >
          {{ item.targetExcerpt || "（内容为空）" }}
        </p>
        <p v-else class="mt-2 text-xs text-ink-soft">（被举报内容已被删除）</p>

        <!-- 补充说明 -->
        <p v-if="item.reason" class="mt-2 text-xs leading-relaxed">
          <span class="text-ink-soft">说明：</span>{{ item.reason }}
        </p>

        <div class="mt-2 flex items-center gap-3 text-[11px] text-ink-soft">
          <span class="truncate">
            被举报：
            <template v-if="item.targetAuthorName">{{ item.targetAuthorName }}</template>
            <template v-else>未知用户</template>
          </span>
          <span class="truncate">举报人：{{ item.reporterName ?? "未知" }}</span>
          <RouterLink
            :to="{ name: 'ticket-detail', params: { id: item.id } }"
            class="ml-auto shrink-0 rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-white pressable"
          >
            去处理
          </RouterLink>
        </div>
      </article>
    </div>
  </div>
</template>
