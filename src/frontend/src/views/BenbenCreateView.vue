<!--
  发一条犇犇

  和「发帖」的区别只有三点：没有标题、正文上限 300 字、最多 3 张图。
  图片不走 extra 字段，拼成 Markdown 交给正文 —— 详情页的渲染器和灯箱直接就能用。
-->
<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import AppSvgIcon from "../components/layout/AppSvgIcon.vue";
import ImageCaptcha from "../components/common/ImageCaptcha.vue";
import { createBenben } from "../api/benben";
import { uploadImage, MAX_IMAGE_SIZE } from "../api/upload";
import { compressImage } from "../utils/compressImage";
import { showToast } from "../utils/toast";

const router = useRouter();

/** 字数 / 图片上限（与后端一致） */
const CONTENT_LIMIT = 300;
const IMAGE_LIMIT = 3;

const content = ref("");
const images = ref<string[]>([]);
const uploading = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);

/** 图形验证码 */
const captchaEl = ref<InstanceType<typeof ImageCaptcha> | null>(null);
const captchaAnswer = ref("");
const captchaToken = ref("");

const submitting = ref(false);

/** 还能再选几张 */
const canAddImage = computed(() => images.value.length < IMAGE_LIMIT);

/** 校验提示（空串表示可以提交） */
const validationError = computed(() => {
  const text = content.value.trim();
  if (!text && images.value.length === 0) return "说点什么，或者放张图";
  if (text.length > CONTENT_LIMIT) return `最多 ${CONTENT_LIMIT} 字`;
  return "";
});

/** 打开系统图片选择 */
function pickImage(): void {
  if (uploading.value || !canAddImage.value) return;
  fileInput.value?.click();
}

/** 选图：压缩 → 上传 → 入列 */
async function onImagesPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = ""; // 允许重复选同一张

  if (!files.length) return;

  // 一次最多补满剩余名额，多出来的直接忽略并提示
  const room = IMAGE_LIMIT - images.value.length;
  const accepted = files.slice(0, room);
  if (files.length > room) showToast(`最多 ${IMAGE_LIMIT} 张图，多余的已忽略`, "info");

  uploading.value = true;
  try {
    for (const file of accepted) {
      if (!file.type.startsWith("image/")) {
        showToast("只能选图片文件", "error");
        continue;
      }
      if (file.size > MAX_IMAGE_SIZE) showToast("图片较大，正在压缩…", "info");
      const compressed = await compressImage(file, MAX_IMAGE_SIZE);
      const { url } = await uploadImage(compressed);
      images.value = [...images.value, url];
    }
  } catch {
    // uploadImage 已经 Toast 过具体原因（含「图床未配置」）
  } finally {
    uploading.value = false;
  }
}

/** 移除一张 */
function removeImage(index: number): void {
  images.value = images.value.filter((_, i) => i !== index);
}

/** 提交 */
async function onSubmit(): Promise<void> {
  if (validationError.value || submitting.value) return;

  if (!captchaToken.value || !captchaAnswer.value.trim()) {
    showToast("请先输入图形验证码", "info");
    return;
  }

  submitting.value = true;
  try {
    const { id } = await createBenben({
      content: content.value.trim(),
      images: images.value,
      captchaToken: captchaToken.value,
      captchaAnswer: captchaAnswer.value.trim(),
    });
    showToast("发布成功", "success");
    // 回信息流并定位到刚发的那条：犇犇没有详情页，发完不该甩进一个帖子页
    router.replace({ name: "benben", query: { focus: id } });
  } catch {
    // client.ts 已自动 Toast；验证码一次性，失败就换一张
    captchaEl.value?.refresh();
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="px-3 pb-8 pt-3">
    <!-- 正文 -->
    <section class="mb-3">
      <textarea
        v-model="content"
        class="input-base min-h-32 resize-y"
        :maxlength="CONTENT_LIMIT"
        placeholder="这一刻的想法…"
      />
      <div class="mt-1 flex items-center justify-between px-1">
        <span class="text-[11px] text-ink-soft">支持 @ 提醒同学</span>
        <span class="text-[10px] text-ink-soft">{{ content.length }}/{{ CONTENT_LIMIT }}</span>
      </div>
    </section>

    <!-- 图片：最多 3 张 -->
    <section class="mb-3">
      <p class="mb-1.5 px-1 text-[11px] text-ink-soft">图片（最多 {{ IMAGE_LIMIT }} 张，可不填）</p>
      <div class="flex flex-wrap items-center gap-2">
        <div
          v-for="(url, index) in images"
          :key="url"
          class="relative h-24 w-24 overflow-hidden rounded-lg border border-line"
        >
          <img :src="url" alt="" class="h-full w-full object-cover" />
          <button
            type="button"
            class="absolute right-0 top-0 flex h-5 w-5 items-center justify-center bg-black/50 text-white"
            :aria-label="`移除第 ${index + 1} 张图片`"
            @click="removeImage(index)"
          >
            <AppSvgIcon name="close" :size="12" />
          </button>
        </div>

        <button
          v-if="canAddImage"
          type="button"
          class="flex h-24 w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line text-[11px] text-ink-soft disabled:opacity-60"
          :disabled="uploading"
          @click="pickImage"
        >
          <AppSvgIcon name="image" :size="18" />
          {{ uploading ? "上传中…" : "添加" }}
        </button>
      </div>
      <input
        ref="fileInput"
        type="file"
        accept="image/*"
        multiple
        class="hidden"
        @change="onImagesPicked"
      />
    </section>

    <!-- 图形验证码 -->
    <section class="mb-3">
      <p class="mb-1.5 px-1 text-[11px] text-ink-soft">图形验证码（防机器人发布）</p>
      <ImageCaptcha
        ref="captchaEl"
        v-model="captchaAnswer"
        @update:token="captchaToken = $event"
      />
    </section>

    <p v-if="validationError && content" class="px-1 text-xs text-red-400">
      {{ validationError }}
    </p>

    <button
      type="button"
      class="btn-primary mt-2 w-full !py-3 text-base disabled:opacity-50"
      :disabled="!!validationError || submitting"
      @click="onSubmit"
    >
      {{ submitting ? "发布中…" : "发布" }}
    </button>
  </div>
</template>
