<!--
  单条犇犇

  和帖子卡片的区别：犇犇没有详情页，所以点卡片什么都不发生。
  点赞就地切换，评论点一下在卡片下方展开 —— 评论区只有一层，
  不能回复某条评论，也不会跳「评论详情」（那同样是楼层形态）。

  数据本体是「没有标题的帖子」，所以点赞 / 评论走的还是 /api/like 与 /api/post/comment，
  没有另开一套接口。
-->
<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useRouter } from "vue-router";
import AppSvgIcon from "../layout/AppSvgIcon.vue";
import UserAvatar from "../user/UserAvatar.vue";
import PostImageStrip from "../post/PostImageStrip.vue";
import CommentComposer from "../post/CommentComposer.vue";
import CommentItem from "../post/CommentItem.vue";
import ReportDialog from "../common/ReportDialog.vue";
import { createComment, deletePost, getComments } from "../../api/post";
import { toggleLike } from "../../api/like";
import { useAuthStore } from "../../stores/auth";
import { showToast } from "../../utils/toast";
import { formatNumber, formatRelativeTime } from "../../utils/format";
import type { BenbenItem, PostInfo } from "../../types";

const props = defineProps<{
  /** 一条犇犇（后端已附加 author / likeCount / commentCount / liked） */
  item: BenbenItem;
}>();

const emit = defineEmits<{
  /** 点图片 → 由列表统一管灯箱 */
  openImage: [urls: string[], index: number];
  /** 自己发的犇犇被删掉 → 列表里移除 */
  deleted: [id: string];
}>();

const router = useRouter();
const auth = useAuthStore();

const rootEl = ref<HTMLElement | null>(null);

/** 点赞本地状态 */
const liked = ref(props.item.liked ?? false);
const likeCount = ref(props.item.likeCount ?? 0);
const likeBusy = ref(false);

/** 评论数（发一条 +1，不用整页重拉） */
const commentCount = ref(props.item.commentCount ?? 0);

/** 评论区展开状态 */
const expanded = ref(false);
const comments = ref<PostInfo[] | null>(null);
const commentsLoading = ref(false);
const submitting = ref(false);

const composerEl = ref<InstanceType<typeof CommentComposer> | null>(null);

/** 正文：去掉 Markdown 图片语法，图已经在下面的图片条里 */
const text = computed(() => props.item.content.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim());

/** 去登录，回来还在这一条 */
function goLogin(): void {
  router.push({ path: "/login", query: { redirect: router.currentRoute.value.fullPath } });
}

/** 点赞（就地切换，不跳页） */
async function onToggleLike(): Promise<void> {
  if (!auth.isLoggedIn) {
    goLogin();
    return;
  }
  if (likeBusy.value) return;
  likeBusy.value = true;
  // 乐观更新：网络慢的时候按钮要立刻有反馈，失败再回滚
  const prevLiked = liked.value;
  const prevCount = likeCount.value;
  liked.value = !prevLiked;
  likeCount.value = prevCount + (prevLiked ? -1 : 1);
  try {
    const result = await toggleLike("post", props.item.id);
    liked.value = result.liked;
    likeCount.value = result.likeCount;
  } catch {
    liked.value = prevLiked;
    likeCount.value = prevCount;
    showToast("点赞失败，请稍后重试", "error");
  } finally {
    likeBusy.value = false;
  }
}

/** 展开 / 收起评论 */
async function toggleComments(): Promise<void> {
  if (expanded.value) {
    expanded.value = false;
    return;
  }
  expanded.value = true;
  await loadComments();
  // 展开后把输入框带到可见区域，否则在小屏上会落在折叠线以下
  await nextTick();
  rootEl.value?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/** 拉这一条的评论（只有顶级，没有子回复） */
async function loadComments(): Promise<void> {
  if (commentsLoading.value) return;
  commentsLoading.value = true;
  try {
    comments.value = await getComments(props.item.id);
  } catch {
    // client.ts 已统一 Toast
  } finally {
    commentsLoading.value = false;
  }
}

/** 发评论 */
async function onSubmitComment(
  payload: {
    content: string;
    authorVisible: boolean;
    captchaToken: string;
    captchaAnswer: string;
  },
  done: (ok: boolean) => void
): Promise<void> {
  if (!auth.isLoggedIn) {
    done(false);
    goLogin();
    return;
  }
  submitting.value = true;
  try {
    await createComment({
      parentId: props.item.id,
      content: payload.content,
      authorVisible: payload.authorVisible,
      captchaToken: payload.captchaToken,
      captchaAnswer: payload.captchaAnswer,
    });
    showToast("评论成功", "success");
    commentCount.value += 1;
    await loadComments();
    done(true);
  } catch {
    done(false);
  } finally {
    submitting.value = false;
  }
}

/** 评论被删 → 从列表移除并同步计数 */
function onCommentDeleted(id: string): void {
  if (comments.value) comments.value = comments.value.filter((c) => c.id !== id);
  commentCount.value = Math.max(0, commentCount.value - 1);
}

/**
 * 能不能删：只有作者本人
 *
 * 犇犇没有详情页，删除入口只能放在卡片上 ——
 * 不然发错了就再也删不掉。
 */
const canDelete = computed(() => auth.userId != null && props.item.authorId === auth.userId);
const deleting = ref(false);

/** 举报弹窗（不是自己发的才给入口；游客藏起来，免得点了只说"请先登录"） */
const reportOpen = ref(false);

/** 删除这条犇犇 */
async function onDelete(): Promise<void> {
  if (deleting.value) return;
  if (!window.confirm("确定删除这条犇犇吗？")) return;
  deleting.value = true;
  try {
    await deletePost(props.item.id);
    showToast("已删除", "success");
    emit("deleted", props.item.id);
  } catch {
    // client.ts 已自动 Toast
  } finally {
    deleting.value = false;
  }
}

/** 去作者主页 */
function openAuthor(): void {
  const id = props.item.author?.id;
  if (!id) return;
  router.push({ name: "user-profile", params: { id } });
}
</script>

<template>
  <article ref="rootEl" class="card-base">
    <div class="flex gap-2.5">
      <UserAvatar
        size="lg"
        :src="item.author?.avatar ?? null"
        :name="item.author?.username ?? '匿名用户'"
        :name-color="item.author?.nameColor ?? null"
        :anonymous="!item.author"
        class="shrink-0"
        @click="openAuthor"
      />

      <div class="min-w-0 flex-1">
        <!-- 作者 + 时间 -->
        <div class="flex items-baseline gap-1.5">
          <button
            v-if="item.author"
            type="button"
            class="truncate text-sm font-medium"
            :style="{ color: item.author.nameColor ?? undefined }"
            @click="openAuthor"
          >
            {{ item.author.username }}
          </button>
          <span v-else class="text-sm font-medium text-ink-soft">匿名用户</span>
          <span class="shrink-0 text-[11px] text-ink-soft">
            {{ formatRelativeTime(item.createdAt) }}
          </span>
        </div>

        <!-- 正文 -->
        <p v-if="text" class="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">
          {{ text }}
        </p>

        <!-- 图片 -->
        <PostImageStrip
          :urls="item.images"
          @open="(url, index) => emit('openImage', item.images, index)"
        />

        <!-- 互动行：都在这里点，不跳页 -->
        <div class="mt-2 flex items-center gap-5 text-xs">
          <button
            type="button"
            class="flex items-center gap-1 transition-colors active:opacity-60"
            :class="liked ? 'text-primary' : 'text-ink-soft'"
            :aria-pressed="liked"
            aria-label="点赞"
            @click="onToggleLike"
          >
            <AppSvgIcon name="thumbUp" :size="14" />
            {{ formatNumber(likeCount) }}
          </button>
          <button
            type="button"
            class="flex items-center gap-1 transition-colors active:opacity-60"
            :class="expanded ? 'text-primary' : 'text-ink-soft'"
            aria-label="评论"
            @click="toggleComments"
          >
            <AppSvgIcon name="comment" :size="14" />
            {{ formatNumber(commentCount) }}
          </button>
          <!-- 自己的 → 删除；别人的 → 举报。同一个位置，二选一 -->
          <button
            v-if="canDelete"
            type="button"
            class="ml-auto flex items-center gap-1 text-ink-soft transition-colors active:text-accent disabled:opacity-60"
            :disabled="deleting"
            aria-label="删除"
            @click="onDelete"
          >
            <AppSvgIcon name="trash" :size="14" />
          </button>
          <button
            v-else-if="auth.isLoggedIn"
            type="button"
            class="ml-auto flex items-center gap-1 text-ink-soft transition-colors active:text-accent"
            aria-label="举报"
            @click="reportOpen = true"
          >
            <AppSvgIcon name="flag" :size="14" />
          </button>
        </div>
      </div>
    </div>

    <!-- 展开的评论区：单层，没有楼层也没有回复 -->
    <div v-if="expanded" class="mt-3 border-t border-line pt-2.5">
      <div v-if="commentsLoading && !comments" class="py-3 text-center text-xs text-ink-soft">
        加载中…
      </div>
      <div v-else-if="comments && comments.length > 0" class="mb-2 divide-y divide-line">
        <CommentItem
          v-for="comment in comments"
          :key="comment.id"
          :comment="comment"
          flat
          @deleted="onCommentDeleted"
        />
      </div>
      <p v-else class="mb-2 py-2 text-xs text-ink-soft">还没有评论，来说两句</p>

      <CommentComposer
        ref="composerEl"
        placeholder="说两句…"
        :busy="submitting"
        @submit="onSubmitComment"
      />
    </div>

    <!-- 举报弹窗（挂在根节点内，避免多根） -->
    <ReportDialog
      :open="reportOpen"
      target-type="post"
      :target-id="item.id"
      target-label="犇犇"
      :excerpt="text.slice(0, 60)"
      @close="reportOpen = false"
    />
  </article>
</template>
