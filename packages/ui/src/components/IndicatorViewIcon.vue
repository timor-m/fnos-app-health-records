<script setup lang="ts">
import {ChartNoAxesCombined} from '@lucide/vue';
withDefaults(defineProps<{size?:number}>(),{size:24});
</script>
<template>
 <ChartNoAxesCombined class="indicator-view-icon health-category-icon" :size="size" aria-hidden="true" />
</template>
<style scoped>
.indicator-view-icon{display:inline-block;flex-shrink:0;vertical-align:middle;color:var(--brand-strong)}
</style>
