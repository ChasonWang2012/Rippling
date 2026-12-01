<!--
  评论输入组件

  支持 Markdown（textarea + 预览切换）、匿名选项（authorVisible=false）。
  通过 ref 暴露 focus() 供「回复某条评论」时聚焦。
-->
<script setup lang="ts">
import { computed, ref } from "vue";
import MarkdownRenderer from "../markdown/MarkdownRenderer.vue";
import AppSvgIcon from "../layout/AppSvgIcon.vue";
import ImageCaptcha from "../common/ImageCaptcha.vue";
import MentionSuggestList from "../common/MentionSuggestList.vue";
import { useMentionSuggest } from "../../composables/useMentionSuggest";
import { showToast } from "../../utils/toast";

const props = withDefaults(
  defineProps<{
    /** 输入框占位文案 */
    placeholder?: string;
    /** 提交中状态（禁用发送按钮） */
    busy?: boolean;
  }>(),
  { placeholder: "写下你的评论…（支持 Markdown）", busy: false }
);

/** 提交载荷（含图形验证码） */
interface CommentSubmitPayload {
  content: string;
  authorVisible: boolean;
  captchaToken: string;
  captchaAnswer: string;
}

const emit = defineEmits<{
  /**
   * 提交评论
   *
   * @param payload 内容 + 署名 + 验证码
   * @param done    提交结果回调：成功才清空输入，失败保留内容并换一张验证码
   */
  submit: [payload: CommentSubmitPayload, done: (ok: boolean) => void];
}>();

const content = ref("");
const textareaEl = ref<HTMLTextAreaElement | null>(null);

/** @ 联想：输入 @ 后弹候选用户名 */
const {
  open: mentionOpen,
  items: mentionItems,
  active: mentionActive,
  detect: detectMention,
  pick: pickMention,
  onKeydown: onMentionKeydown,
} = useMentionSuggest(content, textareaEl);

/** 匿名发布（不公开署名） */
const anonymous = ref(false);
/** 预览模式 */
const preview = ref(false);

/** 图形验证码 */
const captchaEl = ref<InstanceType<typeof ImageCaptcha> | null>(null);
const captchaAnswer = ref("");
const captchaToken = ref("");

/** 预览内容（空时占位） */
const previewContent = computed(() => content.value || "（暂无内容）");

/** 发送（先过图形验证码） */
function onSubmit(): void {
  const text = content.value.trim();
  if (!text || props.busy) return;
  if (!captchaToken.value || !captchaAnswer.value.trim()) {
    showToast("请先输入图形验证码", "info");
    return;
  }

  emit(
    "submit",
    {
      content: text,
      authorVisible: !anonymous.value,
      captchaToken: captchaToken.value,
      captchaAnswer: captchaAnswer.value.trim(),
    },
    (ok: boolean) => {
      // 验证码一次性：无论成败都换一张
      captchaEl.value?.refresh();
      if (!ok) return;
      content.value = "";
      preview.value = false;
    }
  );
}

/** 聚焦输入框（回复定位用） */
function focus(): void {
  preview.value = false;
  textareaEl.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <div class="card-base !p-2">
    <!-- 编辑 / 预览切换 -->
    <div v-if="preview" class="min-h-[72px] rounded-lg bg-page px-3 py-2">
      <MarkdownRenderer :content="previewContent" />
    </div>
    <div v-else class="relative">
      <textarea
        ref="textareaEl"
        v-model="content"
        class="min-h-[72px] w-full resize-y rounded-lg bg-page px-3 py-2 text-base sm:text-sm outline-none placeholder:text-ink-soft/60"
        :placeholder="placeholder"
        maxlength="300"
        @input="detectMention"
        @click="detectMention"
        @keydown="onMentionKeydown"
      />

      <!-- @ 联想候选 -->
      <MentionSuggestList
        v-if="mentionOpen"
        :items="mentionItems"
        :active="mentionActive"
        @pick="pickMention"
        @hover="mentionActive = $event"
      />
    </div>

    <!-- 图形验证码 -->
    <div class="mt-1.5 px-1">
      <ImageCaptcha
        ref="captchaEl"
        v-model="captchaAnswer"
        @update:token="captchaToken = $event"
      />
    </div>

    <!-- 工具行：匿名 + 预览切换 + 发送 -->
    <div class="mt-1.5 flex items-center gap-3 px-1">
      <label class="flex items-center gap-1 text-xs text-ink-soft">
        <input v-model="anonymous" type="checkbox" class="accent-[var(--c-primary)]" />
        匿名
      </label>
      <button
        type="button"
        class="text-xs text-ink-soft transition-colors active:text-primary"
        @click="preview = !preview"
      >
        {{ preview ? "继续编辑" : "预览" }}
      </button>
      <span class="ml-auto text-[10px] text-ink-soft">{{ content.length }}/300</span>
      <button
        type="button"
        class="flex items-center gap-1 rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
        :disabled="!content.trim() || busy"
        @click="onSubmit"
      >
        <AppSvgIcon name="send" :size="12" />
        {{ busy ? "发送中…" : "发送" }}
      </button>
    </div>
  </div>
</template>
