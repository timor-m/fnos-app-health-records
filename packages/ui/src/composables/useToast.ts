import { readonly, ref, shallowRef } from "vue";

const message = ref("");
const visible = ref(false);
const action = shallowRef<{label:string;run:()=>void}|null>(null);
let timer: ReturnType<typeof setTimeout> | null = null;

/** Global lightweight toast; the toast element is mounted once in App.vue. */
export function useToast() {
  function show(text: string, duration = 1800, nextAction?:{label:string;run:()=>void}) {
    action.value=nextAction||null;
    message.value = text;
    visible.value = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { visible.value = false; }, duration);
  }
  return { message: readonly(message), visible: readonly(visible), action:readonly(action), invokeAction(){const current=action.value;action.value=null;visible.value=false;if(timer)clearTimeout(timer);current?.run();}, show };
}
