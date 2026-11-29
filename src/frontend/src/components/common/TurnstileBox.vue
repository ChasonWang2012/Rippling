<!--
  Cloudflare Turnstile 人机校验（工单提交用）

  用法：
    <TurnstileBox v-if="turnstileSiteKey" :site-key="turnstileSiteKey" @update:token="token = $event" />

  - 脚本懒加载，多个实例共用同一份 api.js
  - token 一次性；提交失败后父组件调 reset() 重新渲染
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { showToast } from "../../utils/toast";

const props = defineProps<{
  /** Cloudflare Turnstile site key（公开值） */
  siteKey: string;
}>();

const emit = defineEmits<{
  "update:token": [value: string];
}>();

const box = ref<HTMLElement | null>(null);
let widgetId: string | undefined;

/** 懒加载 api.js（只加载一次） */
function loadScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const w = window as unknown as { turnstile?: { render: unknown } };
    if (w.turnstile) return resolve();

    const existing = document.querySelector<HTMLScriptElement>("script[data-turnstile]");
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("TURNSTILE_LOAD_FAILED")));
      return;
    }

    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.dataset.turnstile = "1";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("TURNSTILE_LOAD_FAILED"));
    document.head.appendChild(script);
  });
}

/** 渲染（或重新渲染）组件 */
async function render(): Promise<void> {
  if (!box.value || !props.siteKey) return;

  try {
    await loadScript();
  } catch {
    showToast("人机校验组件加载失败，请检查网络后刷新", "error");
    return;
  }

  const ts = (
    window as unknown as {
      turnstile?: {
        render: (el: HTMLElement, opts: Record<string, unknown>) => string;
        remove: (id: string) => void;
      };
    }
  ).turnstile;
  if (!ts) return;

  if (widgetId) {
    try {
      ts.remove(widgetId);
    } catch {
      // 已卸载时忽略
    }
    widgetId = undefined;
  }

  box.value.innerHTML = "";
  emit("update:token", "");
  widgetId = ts.render(box.value, {
    sitekey: props.siteKey,
    theme: "auto",
    callback: (token: string) => emit("update:token", token),
    "expired-callback": () => emit("update:token", ""),
    "error-callback": () => emit("update:token", ""),
  });
}

/** 重置（token 一次性，提交失败后必须重来） */
function reset(): void {
  void render();
}

onMounted(render);

onBeforeUnmount(() => {
  const ts = (window as unknown as { turnstile?: { remove: (id: string) => void } }).turnstile;
  if (widgetId && ts) {
    try {
      ts.remove(widgetId);
    } catch {
      // 忽略
    }
  }
  widgetId = undefined;
});

defineExpose({ reset });
</script>

<template>
  <div ref="box" class="min-h-[65px]"></div>
</template>
