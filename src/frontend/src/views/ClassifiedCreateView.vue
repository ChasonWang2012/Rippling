<!--
  分类信息发布页（失物招领 / 二手市场共用）

  字段差异：
    失物招领：寻物 / 招领、地点、日期
    二手市场：价格、成色
  其余（标题、联系方式、描述、封面图、图形验证码）两边一致。

  发布成功后跳 /post/:id —— 详情页、评论、点赞、收藏、举报全部复用帖子那一套。
-->
<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import AppSvgIcon from "../components/layout/AppSvgIcon.vue";
import ImageCaptcha from "../components/common/ImageCaptcha.vue";
import { createClassified } from "../api/classified";
import { uploadImage, MAX_IMAGE_SIZE } from "../api/upload";
import { compressImage } from "../utils/compressImage";
import { showToast } from "../utils/toast";
import type { ClassifiedKind, MarketCondition } from "../types";

const props = defineProps<{
  /** 功能归属（由路由传入） */
  kind: ClassifiedKind;
}>();

const router = useRouter();

/** 二手成色选项 */
const CONDITIONS: Array<{ value: MarketCondition; label: string }> = [
  { value: "new", label: "全新" },
  { value: "like_new", label: "几乎全新" },
  { value: "good", label: "成色良好" },
  { value: "fair", label: "有使用痕迹" },
];

const isLostFound = computed(() => props.kind === "lost_found");

/** 失物招领：寻物 / 招领 */
const mode = ref<"lost" | "found">("lost");

const title = ref("");
const place = ref("");
const happenedAt = ref("");
const price = ref("");
const condition = ref<MarketCondition>("good");
const contact = ref("");
const description = ref("");

/** 封面图 */
const cover = ref<string | null>(null);
const uploading = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);

/** 图形验证码 */
const captchaEl = ref<InstanceType<typeof ImageCaptcha> | null>(null);
const captchaAnswer = ref("");
const captchaToken = ref("");

const submitting = ref(false);

/** 字数上限（与后端一致） */
const TITLE_LIMIT = 60;
const DESC_LIMIT = 500;

/** 校验提示（空串表示可以提交） */
const validationError = computed(() => {
  if (!title.value.trim()) return isLostFound.value ? "请填写物品名称" : "请填写物品名称";
  if (title.value.trim().length > TITLE_LIMIT) return `物品名称最多 ${TITLE_LIMIT} 字`;
  if (isLostFound.value) {
    if (!place.value.trim()) return "请填写丢失 / 拾获地点";
    if (place.value.trim().length > 40) return "地点最多 40 字";
  } else {
    const num = Number(price.value);
    if (price.value.trim() === "") return "请填写价格（送人可以填 0）";
    if (!Number.isFinite(num) || num < 0) return "价格需为不小于 0 的数字";
  }
  if (contact.value.trim().length > 40) return "联系方式最多 40 字";
  if (description.value.length > DESC_LIMIT) return `描述最多 ${DESC_LIMIT} 字`;
  return "";
});

/** 点「封面」→ 打开系统文件选择 */
function pickCover(): void {
  if (uploading.value) return;
  fileInput.value?.click();
}

/** 选完图：压缩 → 上传 → 存地址 */
async function onCoverPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ""; // 允许重复选同一张
  if (!file) return;

  if (!file.type.startsWith("image/")) {
    showToast("只能选图片文件", "error");
    return;
  }
  if (file.size > MAX_IMAGE_SIZE) {
    showToast("图片较大，正在压缩…", "info");
  }

  uploading.value = true;
  try {
    const compressed = await compressImage(file, MAX_IMAGE_SIZE);
    const { url } = await uploadImage(compressed);
    cover.value = url;
    showToast("封面已上传", "success");
  } catch {
    // uploadTo 已经 Toast 过具体原因（含「图床未配置」）
  } finally {
    uploading.value = false;
  }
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
    const { id } = await createClassified({
      kind: props.kind,
      title: title.value.trim(),
      content: description.value.trim() || undefined,
      sub: isLostFound.value ? mode.value : undefined,
      place: isLostFound.value ? place.value.trim() : undefined,
      happenedAt: isLostFound.value && happenedAt.value ? happenedAt.value : undefined,
      price: isLostFound.value ? undefined : Number(price.value),
      condition: isLostFound.value ? undefined : condition.value,
      contact: contact.value.trim() || undefined,
      cover: cover.value ?? undefined,
      captchaToken: captchaToken.value,
      captchaAnswer: captchaAnswer.value.trim(),
    });
    showToast("发布成功", "success");
    router.replace({ name: "post-detail", params: { id } });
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
    <!-- 失物招领：寻物 / 招领 -->
    <section v-if="isLostFound" class="mb-3">
      <p class="mb-1.5 px-1 text-[11px] text-ink-soft">发布类型</p>
      <div class="grid grid-cols-2 gap-2">
        <button
          type="button"
          class="rounded-lg border py-2.5 text-sm font-medium transition-colors"
          :class="mode === 'lost' ? 'border-accent text-accent' : 'border-line text-ink-soft'"
          :style="mode === 'lost' ? { background: 'color-mix(in srgb, var(--c-accent) 10%, transparent)' } : {}"
          @click="mode = 'lost'"
        >
          我丢了东西
        </button>
        <button
          type="button"
          class="rounded-lg border py-2.5 text-sm font-medium transition-colors"
          :class="mode === 'found' ? 'border-primary text-primary' : 'border-line text-ink-soft'"
          :style="mode === 'found' ? { background: 'color-mix(in srgb, var(--c-primary) 10%, transparent)' } : {}"
          @click="mode = 'found'"
        >
          我捡到东西
        </button>
      </div>
    </section>

    <!-- 标题 -->
    <section class="mb-3">
      <p class="mb-1.5 px-1 text-[11px] text-ink-soft">
        {{ isLostFound ? "物品名称" : "商品名称" }}
      </p>
      <input
        v-model="title"
        class="input-base"
        :maxlength="TITLE_LIMIT"
        :placeholder="isLostFound ? '例如：黑色雨伞 / 校园卡' : '例如：考研数学全套教材'"
      />
    </section>

    <!-- 二手：价格 + 成色 -->
    <section v-if="!isLostFound" class="mb-3 grid grid-cols-2 gap-2">
      <div>
        <p class="mb-1.5 px-1 text-[11px] text-ink-soft">价格（元）</p>
        <input
          v-model="price"
          class="input-base"
          type="number"
          min="0"
          step="1"
          inputmode="numeric"
          placeholder="0 表示送人"
        />
      </div>
      <div>
        <p class="mb-1.5 px-1 text-[11px] text-ink-soft">成色</p>
        <select v-model="condition" class="input-base">
          <option v-for="item in CONDITIONS" :key="item.value" :value="item.value">
            {{ item.label }}
          </option>
        </select>
      </div>
    </section>

    <!-- 失物招领：地点 + 日期 -->
    <section v-if="isLostFound" class="mb-3 grid grid-cols-2 gap-2">
      <div>
        <p class="mb-1.5 px-1 text-[11px] text-ink-soft">地点</p>
        <input v-model="place" class="input-base" maxlength="40" placeholder="例如：三号教学楼" />
      </div>
      <div>
        <p class="mb-1.5 px-1 text-[11px] text-ink-soft">日期（可不填）</p>
        <input v-model="happenedAt" class="input-base" type="date" />
      </div>
    </section>

    <!-- 联系方式 -->
    <section class="mb-3">
      <p class="mb-1.5 px-1 text-[11px] text-ink-soft">联系方式（可不填）</p>
      <input
        v-model="contact"
        class="input-base"
        maxlength="40"
        placeholder="微信 / QQ / 班级，留空就在评论里聊"
      />
    </section>

    <!-- 描述 -->
    <section class="mb-3">
      <p class="mb-1.5 px-1 text-[11px] text-ink-soft">详细描述（可不填）</p>
      <textarea
        v-model="description"
        class="input-base min-h-24 resize-y"
        :maxlength="DESC_LIMIT"
        :placeholder="
          isLostFound
            ? '补充特征、颜色、有没有贴纸之类，方便认领'
            : '新旧程度、有没有缺页、交易地点等'
        "
      />
      <p class="mt-1 px-1 text-right text-[10px] text-ink-soft">{{ description.length }}/{{ DESC_LIMIT }}</p>
    </section>

    <!-- 封面图 -->
    <section class="mb-3">
      <p class="mb-1.5 px-1 text-[11px] text-ink-soft">封面图（可不填）</p>
      <div class="flex items-center gap-3">
        <div
          v-if="cover"
          class="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-line"
        >
          <img :src="cover" alt="封面" class="h-full w-full object-cover" />
          <button
            type="button"
            class="absolute right-0 top-0 flex h-5 w-5 items-center justify-center bg-black/50 text-white"
            aria-label="移除封面"
            @click="cover = null"
          >
            <AppSvgIcon name="close" :size="12" />
          </button>
        </div>

        <button
          type="button"
          class="flex h-20 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line text-[11px] text-ink-soft disabled:opacity-60"
          :disabled="uploading"
          @click="pickCover"
        >
          <AppSvgIcon name="image" :size="18" />
          {{ uploading ? "上传中…" : "上传" }}
        </button>

        <input ref="fileInput" type="file" accept="image/*" class="hidden" @change="onCoverPicked" />
      </div>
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

    <p v-if="validationError && title" class="px-1 text-xs text-red-400">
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
