<!--
  举报弹窗（帖子 / 评论 / 表白墙共用）

  提交后落到既有的 report 工单里（ticket 表），管理面板「待办」Tab 处理，
  所以这里只负责收集理由 + 说明，不重复造一套举报数据模型。

  用法：
    <ReportDialog
      :open="reportOpen"
      target-type="post"
      :target-id="postId"
      target-label="帖子"
      :excerpt="post.content.slice(0, 60)"
      @close="reportOpen = false"
    />
-->
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import AppSvgIcon from "../layout/AppSvgIcon.vue";
import TurnstileBox from "./TurnstileBox.vue";
import { createTicket } from "../../api/ticket";
import { getCaptchaConfig } from "../../api/captcha";
import { showToast } from "../../utils/toast";

const props = defineProps<{
  /** 是否打开 */
  open: boolean;
  /** 被举报对象类型 */
  targetType: "post" | "comment" | "confession";
  /** 被举报对象 ID */
  targetId: string;
  /** 对象中文名（帖子 / 评论 / 表白） */
  targetLabel?: string;
  /** 内容摘要（让举报人确认没点错） */
  excerpt?: string | null;
}>();

const emit = defineEmits<{
  close: [];
  /** 提交成功（父级可据此提示或刷新） */
  submitted: [];
}>();

/** 举报理由选项 */
const REASONS = [
  { value: "spam", label: "垃圾广告 / 刷屏" },
  { value: "abuse", label: "辱骂攻击 / 人身攻击" },
  { value: "porn", label: "色情低俗" },
  { value: "illegal", label: "违法违规内容" },
  { value: "privacy", label: "泄露他人隐私" },
  { value: "other", label: "其他" },
] as const;

type ReasonValue = (typeof REASONS)[number]["value"];

const reason = ref<ReasonValue>("spam");
const detail = ref("");
const submitting = ref(false);

/** Turnstile（服务端启用时才渲染） */
const turnstileSiteKey = ref("");
const turnstileToken = ref("");
const turnstileEl = ref<InstanceType<typeof TurnstileBox> | null>(null);

/** 理由中文名 */
const reasonLabel = computed(
  () => REASONS.find((r) => r.value === reason.value)?.label ?? "其他"
);

/** 说明字数上限 */
const DETAIL_LIMIT = 200;

/** 打开时拉一次人机校验配置（配置可能被管理员改动） */
async function loadConfig(): Promise<void> {
  try {
    const cfg = await getCaptchaConfig();
    if (cfg.turnstile.enabled) turnstileSiteKey.value = cfg.turnstile.siteKey;
  } catch {
    // 拿不到配置就按「未启用」处理，不挡住举报
  }
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    reason.value = "spam";
    detail.value = "";
    turnstileToken.value = "";
    void loadConfig();
  }
);

/** 关闭（提交中不允许误关） */
function close(): void {
  if (submitting.value) return;
  emit("close");
}

/** 提交举报 */
async function submit(): Promise<void> {
  if (submitting.value) return;
  if (turnstileSiteKey.value && !turnstileToken.value) {
    showToast("请先完成人机验证", "info");
    return;
  }

  submitting.value = true;
  try {
    await createTicket({
      type: "report",
      // 标题带理由，管理员在待办列表里一眼看到轻重
      title: `举报${props.targetLabel ?? "内容"}：${reasonLabel.value}`,
      content: detail.value.trim() || reasonLabel.value,
      targetType: props.targetType,
      targetId: props.targetId,
      turnstileToken: turnstileToken.value || undefined,
    });
    showToast("举报已提交，管理员会尽快处理", "success");
    emit("submitted");
    emit("close");
  } catch {
    // client.ts 已自动 Toast；Turnstile token 一次性，失败换一个新的
    turnstileEl.value?.reset();
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center"
    @click.self="close"
  >
    <div class="w-full max-w-app rounded-t-2xl bg-surface p-4 sm:rounded-2xl">
      <div class="mb-3 flex items-center justify-between">
        <h3 class="text-base font-semibold">举报{{ targetLabel ?? "内容" }}</h3>
        <button type="button" aria-label="关闭" @click="close">
          <AppSvgIcon name="close" :size="18" class="text-ink-soft" />
        </button>
      </div>

      <!-- 被举报内容摘要（确认没点错） -->
      <p
        v-if="excerpt"
        class="mb-3 rounded-lg bg-page px-3 py-2 text-xs leading-relaxed text-ink-soft"
      >
        <span class="text-ink-soft/70">被举报内容：</span>{{ excerpt }}
      </p>

      <!-- 理由 -->
      <p class="mb-1.5 text-[11px] text-ink-soft">举报理由</p>
      <div class="mb-3 grid grid-cols-2 gap-2">
        <button
          v-for="item in REASONS"
          :key="item.value"
          type="button"
          class="rounded-lg border px-2 py-2 text-xs transition-colors"
          :class="
            reason === item.value
              ? 'border-accent text-accent'
              : 'border-line text-ink-soft'
          "
          :style="
            reason === item.value
              ? { background: 'color-mix(in srgb, var(--c-accent) 10%, transparent)' }
              : {}
          "
          @click="reason = item.value"
        >
          {{ item.label }}
        </button>
      </div>

      <!-- 补充说明 -->
      <p class="mb-1.5 text-[11px] text-ink-soft">补充说明（可不填）</p>
      <textarea
        v-model="detail"
        class="input-base min-h-20 resize-y"
        :maxlength="DETAIL_LIMIT"
        placeholder="说说具体情况，方便管理员判断"
      />
      <p class="mt-1 text-right text-[10px] text-ink-soft">{{ detail.length }}/{{ DETAIL_LIMIT }}</p>

      <!-- 人机验证（服务端启用时才出现） -->
      <div v-if="turnstileSiteKey" class="mt-2">
        <TurnstileBox
          ref="turnstileEl"
          :site-key="turnstileSiteKey"
          @update:token="turnstileToken = $event"
        />
      </div>

      <button
        type="button"
        class="btn-primary mt-3 w-full !py-2.5 disabled:opacity-50"
        :disabled="submitting || (!!turnstileSiteKey && !turnstileToken)"
        @click="submit"
      >
        {{ submitting ? "提交中…" : "提交举报" }}
      </button>
    </div>
  </div>
</template>
