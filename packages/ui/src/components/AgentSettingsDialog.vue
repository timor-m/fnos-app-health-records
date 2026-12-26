<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { X } from '@lucide/vue';
import { useScrollLock } from '../composables/useScrollLock';
const props = defineProps<{ open: boolean; title: string; description?: string; busy?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
let trigger: HTMLElement | null = null;
useScrollLock(computed(() => props.open));
watch(() => [props.open, props.title] as const, async ([open], previous) => {
  if (open) {
    if (!previous?.[0]) trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    await nextTick();
    if (props.open) panel.value?.focus({ preventScroll: true });
  } else {
    await nextTick();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    trigger = null;
  }
}, { immediate: true });
function close() { if (!props.busy) emit('close'); }
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
  if (event.key !== 'Tab' || !panel.value) return;
  const controls = [...panel.value.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),a[href],summary,[tabindex="0"]')]
    .filter(element => !element.closest('details:not([open])') || element.tagName === 'SUMMARY');
  const first = controls[0], last = controls[controls.length - 1];
  if (!first) { event.preventDefault(); panel.value.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.value)) { event.preventDefault(); last?.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.value)) { event.preventDefault(); first.focus(); }
}
onBeforeUnmount(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); });
</script>
<template>
  <Teleport to="body">
    <div v-if="open" class="modal-backdrop agent-dialog-backdrop" @click.self="close" @keydown="keydown">
      <section ref="panel" class="modal-panel agent-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-dialog-title" :aria-describedby="description ? 'agent-dialog-description' : undefined" tabindex="-1">
        <header><div><h3 id="agent-dialog-title">{{ title }}</h3></div><button type="button" class="agent-dialog-close" aria-label="关闭弹窗" :disabled="busy" @click="close"><X :size="20" /></button></header>
        <div class="agent-dialog-body"><p v-if="description" id="agent-dialog-description" class="agent-dialog-description">{{ description }}</p><slot /></div>
        <footer v-if="$slots.footer" class="agent-dialog-footer"><slot name="footer" /></footer>
      </section>
    </div>
  </Teleport>
</template>
<style scoped>
.agent-dialog { width: min(760px, 100%); display: flex; flex-direction: column; overflow: hidden; }
.agent-dialog-body { padding: 22px; overflow: auto; min-height: 0; }
.agent-dialog-description { margin: 0 0 20px; color: var(--muted); font-size: 14px; line-height: 1.7; }
.agent-dialog-close { display: grid; place-items: center; width: 34px; height: 34px; border: 0; border-radius: 9px; background: transparent; color: var(--muted); }
.agent-dialog-close:hover { background: var(--fill-3); color: var(--ink); }
.agent-dialog-footer { display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 10px; padding: 16px 22px; border-top: 1px solid var(--line); background: var(--surface); }
@media (max-width: 640px) { .agent-dialog-backdrop { padding: 12px; } .agent-dialog-body { padding: 16px; } .agent-dialog-footer { padding: 14px 16px; } }
</style>
