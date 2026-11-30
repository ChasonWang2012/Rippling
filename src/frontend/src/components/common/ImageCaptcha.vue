<!--
  图形验证码输入（发帖 / 回帖用）

  用法：
    <ImageCaptcha ref="captchaEl" v-model="answer" @update:token="token = $event" />

  - 挂载时自动取一张
  - 点图片 / 「换一张」重取（会清空已输入内容）
  - 提交失败后父组件可 captchaEl.value?.refresh() 换新图
-->
<script setup lang="ts">
import { onMounted, ref } from "vue";
import { getImageCaptcha } from "../../api/captcha";
import { useAuthStore } from "../../stores/auth";

const props = withDefaults(
  defineProps<{
    /** v-model：用户输入的字母 */
    modelValue: string;
    /**
     * 游客也要加载（登录页用）
     *
     * 注册/发帖场景下游客不请求，避免 401 被踢；但登录页本身
     * 就是未登录状态，必须能取到图。
     */
    force?: boolean;
  }>(),
  { force: false }
);

const emit = defineEmits<{
  "update:modelValue": [value: string];
  "update:token": [value: string];
}>();

const auth = useAuthStore();

const image = ref("");
const loading = ref(false);
const failed = ref(false);

/** 重新取一张（同时清空输入与旧 token） */
async function refresh(): Promise<void> {
  // 游客不请求：那里会 401，进而被踢去登录页（软墙下看帖不该被踢）
  if (!auth.isLoggedIn && !props.force) return;
  if (loading.value) return;
  loading.value = true;
  failed.value = false;
  try {
    const data = await getImageCaptcha();
    image.value = data.image;
    emit("update:token", data.token);
    emit("update:modelValue", "");
  } catch {
    failed.value = true;
    emit("update:token", "");
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (auth.isLoggedIn || props.force) void refresh();
});

defineExpose({ refresh });
</script>

<template>
  <div v-if="!auth.isLoggedIn && !force" class="text-[11px] text-ink-soft">
    登录后填写验证码
  </div>
  <div v-else class="flex flex-wrap items-center gap-2">
    <input
      :value="modelValue"
      type="text"
      inputmode="text"
      autocomplete="off"
      autocapitalize="characters"
      spellcheck="false"
      maxlength="5"
      placeholder="验证码"
      class="input-base h-11 w-20 text-center font-mono text-base uppercase tracking-widest"
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value.toUpperCase())"
    />

    <!-- 图片按原图比例 180×64 显示（2.8125:1），不裁切，字母才看得全 -->
    <button
      type="button"
      class="h-11 w-[124px] shrink-0 overflow-hidden rounded-lg border border-line bg-page"
      :disabled="loading"
      title="点击换一张"
      @click="refresh"
    >
      <img
        v-if="image"
        :src="image"
        alt="图形验证码"
        class="h-full w-full object-contain select-none"
      />
      <span v-else class="text-[10px] text-ink-soft">
        {{ loading ? "加载中…" : failed ? "加载失败" : "点击获取" }}
      </span>
    </button>

    <button
      type="button"
      class="shrink-0 text-xs text-ink-soft transition-colors active:text-primary"
      :disabled="loading"
      @click="refresh"
    >
      换一张
    </button>
  </div>
</template>
