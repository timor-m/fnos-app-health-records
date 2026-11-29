<script setup lang="ts">
import {computed} from 'vue';
import type {ReferenceRule,RuleSelection} from '../../../shared/reference-rules';
import {hasReferenceGroups,referenceConditionLabel,referenceValueLabel} from '../utils/reference-rule-labels';
const props=defineProps<{rules:ReferenceRule[];selection?:RuleSelection;preview?:boolean;compact?:boolean}>();
const visible=computed(()=>props.rules.length&&(!props.compact||hasReferenceGroups(props.rules)));
</script>
<template>
 <section v-if="visible" class="reference-rule-summary" aria-label="适用条件与参考值">
  <strong>{{ preview?'适用条件与参考值（原文预览）':'适用条件与参考值' }}</strong>
  <ul><li v-for="rule in rules" :key="rule.id"><span>{{ rule.condition.kind==='unknown'?'原文待核对':referenceConditionLabel(rule.condition) }}</span><span>{{ referenceValueLabel(rule) }}<em v-if="selection?.status==='selected'&&selection.ruleId===rule.id">本次采用</em></span></li></ul>
  <p v-if="preview">此处仅预览原文分组；修改后需保存，再核对本次适用范围。</p>
  <p v-else-if="selection&&selection.status!=='selected'">适用范围待确认，暂不判定正常或异常。</p>
 </section>
</template>
<style scoped>
.reference-rule-summary{grid-column:1 / -1;min-width:0;display:grid;gap:6px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--brand-softer);font-size:12px;}
.reference-rule-summary>strong{font-size:12px;font-weight:600;}
.reference-rule-summary ul{list-style:none;padding:0;margin:0;display:grid;gap:6px;}
.reference-rule-summary li{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);align-items:start;gap:4px 10px;line-height:1.6;overflow-wrap:anywhere;}
.reference-rule-summary small{grid-column:1 / -1;color:var(--muted);font-size:12px;}
.reference-rule-summary p{color:var(--muted);font-size:12px;line-height:1.6;}
.reference-rule-summary em{display:inline-block;margin-left:6px;font-style:normal;color:var(--brand-strong);}
</style>
