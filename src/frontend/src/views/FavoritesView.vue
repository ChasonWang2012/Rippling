<!--
  我的收藏

  数据源：GET /api/favorite（当前用户收藏的帖子，按收藏时间倒序）

  卡片直接复用 FeedItem —— 收藏接口返回的结构与推荐流一致，
  所以点赞数、评论数、作者、板块样式全都和首页一样。
-->
<script setup lang="ts">
import { onMounted, ref } from "vue";
import FeedItem from "../components/post/FeedItem.vue";
import FeedSkeleton from "../components/common/FeedSkeleton.vue";
import EmptyState from "../components/common/EmptyState.vue";
import ErrorState from "../components/common/ErrorState.vue";
import { getFavorites } from "../api/favorite";
import type { RecommendItem } from "../types";

const items = ref<RecommendItem[]>([]);
const loading = ref(true);
const error = ref(false);

async function load(): Promise<void> {
  loading.value = true;
  error.value = false;
  try {
    const data = await getFavorites();
    items.value = data.items ?? [];
  } catch {
    error.value = true; // client.ts 已统一 Toast
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="px-3 pt-3">
    <!-- 顶栏已经显示了页面标题，这里只留一行统计，避免两行「我的收藏」重复 -->
    <p class="mb-3 px-1 text-xs text-ink-soft">
      共 {{ items.length }} 条 · 进帖子详情页可以取消收藏
    </p>

    <FeedSkeleton v-if="loading" />
    <ErrorState v-else-if="error" @retry="load" />

    <template v-else>
      <div v-if="items.length > 0" class="space-y-3">
        <FeedItem
          v-for="item in items"
          :key="`${item.type}-${item.id}`"
          :item="item"
        />
      </div>

      <EmptyState
        v-else
        text="还没有收藏。看到有用的帖子，点右上角的星标就能存下来"
        icon="inbox"
      />
    </template>
  </div>
</template>
