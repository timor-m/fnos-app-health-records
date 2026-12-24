<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ text: string }>();

const parts = computed(() => {
  const result: { text: string; href?: string }[] = [];
  let offset = 0;
  const links = /\b(?:https?:\/\/|www\.)[^\s<>"“”‘’。，、；：！？（）【】《》]+/gi;
  for (const match of props.text.matchAll(links)) {
    const start = match.index;
    if (start && /[@/]/.test(props.text[start - 1])) continue;
    let text = match[0].replace(/[.,;!:'"]+$/, '');
    // Keep balanced parentheses inside paths, but leave wrapping punctuation in the note.
    if (text.endsWith(')') && text.split(')').length > text.split('(').length)
      text = text.slice(0, -1);
    const href = /^www\./i.test(text) ? 'https://' + text : text;
    if (!/^https?:\/\/[^/?#\\]/i.test(href)) continue;
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (url.username || url.password || url.hostname === 'www.') continue;
    if (start > offset) result.push({ text: props.text.slice(offset, start) });
    result.push({ text, href });
    offset = start + text.length;
  }
  if (offset < props.text.length) result.push({ text: props.text.slice(offset) });
  return result;
});
</script>

<template>
  <p class="report-note-text"><template v-for="(part, i) in parts" :key="i"><a
    v-if="part.href"
    :href="part.href"
    target="_blank"
    rel="noopener noreferrer"
    title="在新窗口打开"
  >{{ part.text }}</a><template v-else>{{ part.text }}</template></template></p>
</template>

<style scoped>
a {
  color: var(--brand-strong);
  text-decoration: underline;
  text-underline-offset: 0.16em;
}
</style>
