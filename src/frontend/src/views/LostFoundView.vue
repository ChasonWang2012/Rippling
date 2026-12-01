<!--
  失物招领页

  列表逻辑与二手市场共用（components/classified/ClassifiedList.vue），
  这里只负责传入 kind 与页面说明。
-->
<script setup lang="ts">
import ClassifiedList from "../components/classified/ClassifiedList.vue";
</script>

<template>
  <div>
    <p class="px-4 pt-3 text-xs leading-relaxed text-ink-soft">
      丢了东西或者捡到东西，都可以发在这里。找到后记得把状态改成「已找回」。
    </p>
    <ClassifiedList kind="lost_found" />
  </div>
</template>
