<!--
  运势分享卡弹窗

  打开时用 Canvas 现画一张图，再提供「保存图片 / 分享」。
  图片完全在本地生成，不上传服务器，也不记录分享行为。
-->
<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import AppSvgIcon from "../layout/AppSvgIcon.vue";
import { showToast } from "../../utils/toast";
import { fortuneCardToDataUrl, type FortuneCardData } from "../../utils/fortuneCard";

const props = defineProps<{
  open: boolean;
  data: FortuneCardData | null;
}>();

const emit = defineEmits<{ close: [] }>();

/** 预览图（dataURL） */
const preview = ref("");
/** 生成中的 PNG Blob（保存 / 分享共用，避免重复绘制） */
const blob = ref<Blob | null>(null);
const busy = ref(false);

/** 系统分享是否可用（部分桌面浏览器没有 share） */
const canShareFiles = typeof navigator !== "undefined"
  && typeof navigator.canShare === "function"
  && typeof navigator.share === "function";

/** 生成图片（每次打开都重画，保证数据是最新的） */
function generate(): void {
  if (!props.data) return;
  busy.value = true;
  try {
    preview.value = fortuneCardToDataUrl(props.data);
    blob.value = null;
  } catch (err) {
    console.error("[fortune-card] 生成失败:", err);
    preview.value = "";
    showToast("分享卡生成失败，请重试", "error");
  } finally {
    busy.value = false;
  }
}

/** 保存到本地（移动端会进相册 / 下载目录） */
function save(): void {
  if (!preview.value || !props.data) return;

  const stamp = props.data.fullDate.replace(/[年月]/g, "-").replace("日", "");
  const link = document.createElement("a");
  link.href = preview.value;
  link.download = `今日运势-${stamp}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();

  showToast("已保存，去相册看看", "success");
}

/** 调起系统分享（不支持文件分享的浏览器自动隐藏按钮） */
async function share(): Promise<void> {
  if (!props.data) return;

  try {
    // 首次分享时才生成 Blob：多半用户只看不分享
    if (!blob.value) {
      const res = await fetch(preview.value);
      blob.value = await res.blob();
    }

    const file = new File([blob.value], "今日运势.png", { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: "今日运势" });
      return;
    }
    await navigator.share({ title: "今日运势", url: props.data.siteUrl });
  } catch (err) {
    // 用户取消不算错误，静默处理
    if ((err as Error)?.name !== "AbortError") {
      showToast("分享失败，可以先保存图片再发", "info");
    }
  }
}

function close(): void {
  emit("close");
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return;
  if (event.key === "Escape") {
    event.preventDefault();
    close();
  }
}

/** 打开时锁滚动 + 挂键盘；关闭时还原 */
function bind(open: boolean): void {
  if (open) {
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeydown);
    generate();
  } else {
    document.body.style.overflow = "";
    window.removeEventListener("keydown", onKeydown);
    preview.value = "";
    blob.value = null;
  }
}

watch(() => props.open, bind, { immediate: true });
onBeforeUnmount(() => bind(false));
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-[120] flex flex-col bg-black/80"
    role="dialog"
    aria-modal="true"
    aria-label="分享今日运势"
    @click.self="close"
  >
    <!-- 顶部栏 -->
    <div class="flex shrink-0 items-center bg-gradient-to-b from-black/50 to-transparent px-4 py-3 text-white/80">
      <span class="text-sm font-medium">今日运势</span>
      <span class="ml-2 text-[11px] text-white/40">长按图片也能保存</span>
      <button
        type="button"
        class="ml-auto flex h-9 w-9 items-center justify-center rounded-full bg-white/10 active:bg-white/20"
        aria-label="关闭"
        @click="close"
      >
        <AppSvgIcon name="close" :size="18" />
      </button>
    </div>

    <!-- 预览 -->
    <!-- 预览：高度用 100dvh 推算，不依赖 flex 的高度解析（否则图会压扁/溢出） -->
    <div
      class="flex min-h-0 flex-1 items-center justify-center overflow-hidden px-6 py-2"
      @click.self="close"
    >
      <img
        v-if="preview"
        :src="preview"
        alt="今日运势分享卡"
        class="w-auto max-w-full rounded-xl object-contain shadow-2xl"
        style="max-height: calc(100dvh - 13rem)"
      />
      <p v-else class="text-center text-xs text-white/60">正在生成…</p>
    </div>

    <!-- 底部操作 -->
    <div class="flex shrink-0 items-center gap-3 bg-gradient-to-t from-black/60 to-transparent px-6 pb-5 pt-4">
      <button
        type="button"
        class="flex-1 rounded-full bg-white/10 py-2.5 text-sm text-white active:bg-white/20"
        :disabled="busy || !preview"
        @click="save"
      >
        保存图片
      </button>
      <button
        v-if="canShareFiles"
        type="button"
        class="flex-1 rounded-full bg-primary py-2.5 text-sm font-medium text-white disabled:opacity-50"
        :disabled="busy || !preview"
        @click="share"
      >
        分享
      </button>
    </div>
  </div>
</template>
