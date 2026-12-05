<script setup lang="ts">
import {formatProcessPrintDate} from '../utils/process-export-date';
import {computed} from 'vue';
import {buildExportChart,type ExportChartPoint} from '../utils/process-export-chart';
const props=defineProps<{points:ExportChartPoint[];name:string;unit?:string|null}>();
const chart=computed(()=>buildExportChart(props.points));
</script>
<template>
<div class="process-export-chart">
 <svg v-if="chart" :viewBox="'0 0 620 '+(chart.sameDayCaption?210:194)" role="img" :aria-label="name+'趋势，包含数值和日期刻度'">
  <text class="axis-unit" :x="chart.left" y="16">{{unit||'数值'}}</text>
  <g v-for="tick in chart.ticks" :key="tick.label" class="value-tick"><line :x1="chart.left" :x2="chart.right" :y1="tick.y" :y2="tick.y"/><text :x="chart.left-8" :y="tick.y+4" text-anchor="end">{{tick.label}}</text></g>
  <path :d="`M${chart.left},${chart.top}V${chart.bottom}H${chart.right}`" class="axis-line"/>
  <g v-for="tick in chart.dateTicks" :key="tick.time" class="date-tick"><line :x1="tick.x" :x2="tick.x" :y1="chart.bottom" :y2="chart.bottom+5"/><text :x="tick.x" :y="chart.bottom+21" :text-anchor="tick.anchor">{{formatProcessPrintDate(tick.label)}}</text></g>
  <text v-if="chart.sameDayCaption" :x="chart.left" y="205" class="date-caption">{{formatProcessPrintDate(chart.sameDayCaption)}}</text>
  <polyline v-for="(path,index) in chart.segments" :key="index" :points="path" class="data-line"/>
  <circle v-for="node in chart.nodes" :key="node.id" :cx="node.x" :cy="node.y" r="3" class="data-node"><title>{{formatProcessPrintDate(node.date)}} · {{node.result}} {{unit}}</title></circle>
  <text v-for="node in chart.nodes" :key="'value-'+node.id" class="data-value" :x="node.x" :y="node.labelY" :text-anchor="node.x===chart.left?'start':node.x===chart.right?'end':'middle'">{{node.value}}</text>
 </svg>
 <p v-else class="muted">暂无可绘制的数值结果，请查看明细。</p>
</div>
</template>
<style scoped>
.process-export-chart{min-width:0}.process-export-chart svg{display:block;width:100%;height:auto;max-height:140px;color:var(--brand-strong)}.process-export-chart text{font-family:Arial,"PingFang SC","Microsoft YaHei",sans-serif;font-size:16px;fill:var(--ink-2)}.value-tick line{stroke:var(--line-strong);stroke-width:.7;stroke-dasharray:3 3}.date-tick line,.axis-line{stroke:var(--muted);stroke-width:1;fill:none}.data-line{fill:none;stroke:currentColor;stroke-width:2}.data-node{fill:currentColor}.data-value{font-weight:600;paint-order:stroke;stroke:var(--surface);stroke-width:3px;stroke-linejoin:round}
</style>
