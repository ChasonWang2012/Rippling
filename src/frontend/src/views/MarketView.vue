<!--
  二手市场页

  列表逻辑与失物招领共用（components/classified/ClassifiedList.vue），
  这里只负责传入 kind 与页面说明。
-->
<script setup lang="ts">
import ClassifiedList from "../components/classified/ClassifiedList.vue";
</script>

<template>
  <div>
    <p class="px-4 pt-3 text-xs leading-relaxed text-ink-soft">
      校园内二手转让，买卖双方自行沟通。交易完成记得标成「已售出」。
    </p>
    <ClassifiedList kind="market" />
  </div>
</template>
