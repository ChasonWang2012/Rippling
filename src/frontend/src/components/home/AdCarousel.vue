<!--
  首页广告轮播（参考洛谷首页 banner）

  - 有多张 slides 时自动轮播（3.8s），底部圆点可点
  - 只有一张时退化成静态横幅，不显示圆点
  - 每张可各自配跳转链接；没有链接的「招租」位点了去发工单
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import type { SiteConfigHomeAd, SiteConfigHomeAdSlide } from "../../types";

const props = defineProps<{
  ad: SiteConfigHomeAd;
  /**
   * 撑满父容器（首页首排 3:1 布局里用）
   *
   * 为 true 时不自己设 aspect-ratio，高度由父容器决定 ——
   * 父容器 3:1、本组件占 2/3 宽，于是恰好是 2:1。
   */
  fill?: boolean;
}>();

const router = useRouter();

/** 实际要展示的几张（旧配置只有单张字段，这里兜成一张） */
const slides = computed<SiteConfigHomeAdSlide[]>(() => {
  const list = (props.ad.slides ?? []).filter((s) => s.image || s.title);
  if (list.length) return list;
  return [
    {
      image: props.ad.image,
      link: props.ad.link,
      title: props.ad.title,
      subtitle: props.ad.subtitle,
      badge: props.ad.badge,
    },
  ];
});

const index = ref(0);

let timer: number | undefined;

function stop(): void {
  if (timer !== undefined) {
    window.clearInterval(timer);
    timer = undefined;
  }
}

function start(): void {
  stop();
  if (slides.value.length <= 1) return;
  timer = window.setInterval(() => {
    index.value = (index.value + 1) % slides.value.length;
  }, 3800);
}

function go(i: number): void {
  index.value = i;
  // 手动切过之后重新计时，避免刚点完就被自动切走
  start();
}

/** 点某一张：有链接外跳，没链接就是「招租」→ 去发工单 */
function onClick(slide: SiteConfigHomeAdSlide): void {
  if (slide.link) {
    window.open(slide.link, "_blank", "noopener,noreferrer");
    return;
  }
  router.push({ name: "ticket-create" });
}

onMounted(start);
onBeforeUnmount(stop);

// 配置异步到位（bootstrap 回来）后要重启定时器
watch(
  () => slides.value.length,
  () => {
    index.value = 0;
    start();
  }
);
</script>

<template>
  <!-- 默认 3:1 横幅；fill 时高度交给父容器（首排 2:1 广告用） -->
  <div
    class="relative w-full overflow-hidden rounded-xl border border-line bg-page"
    :class="fill ? 'h-full' : ''"
    :style="fill ? undefined : 'aspect-ratio: 3 / 1'"
  >
    <div
      v-for="(s, i) in slides"
      v-show="i === index"
      :key="i"
      class="absolute inset-0 cursor-pointer"
      role="button"
      tabindex="0"
      @click="onClick(s)"
      @keydown.enter="onClick(s)"
    >
      <img v-if="s.image" :src="s.image" alt="" class="h-full w-full object-cover" loading="lazy" />
      <div
        v-else
        class="h-full w-full"
        style="background: linear-gradient(135deg, var(--c-primary), var(--c-accent))"
      />

      <!-- 压一层暗色：保证任何底图上白字都读得清（没文字时不动图） -->
      <div v-if="s.title || s.subtitle || s.badge" class="absolute inset-0 bg-black/35" />

      <div class="relative flex h-full flex-col justify-between p-2.5">
        <span
          v-if="s.badge"
          class="self-start rounded bg-black/35 px-1.5 py-0.5 text-[10px] leading-none text-white"
        >
          {{ s.badge }}
        </span>
        <div class="min-w-0">
          <p class="truncate text-[13px] font-semibold leading-tight text-white">{{ s.title }}</p>
          <p v-if="s.subtitle" class="mt-0.5 line-clamp-2 text-[10px] leading-tight text-white/85">
            {{ s.subtitle }}
          </p>
        </div>
      </div>
    </div>

    <!-- 分页圆点 -->
    <div
      v-if="slides.length > 1"
      class="absolute bottom-1.5 left-1/2 flex -translate-x-1/2 items-center gap-1.5"
    >
      <button
        v-for="(s, i) in slides"
        :key="`dot-${i}`"
        type="button"
        class="h-1.5 rounded-full transition-all"
        :class="i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/50'"
        :aria-label="`第 ${i + 1} 张`"
        @click.stop="go(i)"
      />
    </div>
  </div>
</template>
