import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import RuntimeSettingsPage from "../src/pages/settings/RuntimeSettingsPage.vue";

const request = vi.hoisted(() => vi.fn());
vi.mock("../src/utils/api", () => ({ request }));
vi.mock("../src/composables/useAppContext", () => ({
  useAppContext: () => ({ session: { value: { isAdmin: true } } })
}));

afterEach(() => { vi.useRealTimers(); });

it.each(["success", "failed"])("stops showing the installation notice after OCR reports %s", async (state) => {
  vi.useFakeTimers();
  const ready = state === "success";
  const runner = { queued: 0, processing: 0, failed: 0 };
  request.mockImplementation(async (path: string) => {
    if (path === "ocr/settings") return { mirrors: [] };
    return { runner, installing: path === "ocr/install", available: false };
  });
  const page = mount(RuntimeSettingsPage, { global: { stubs: { SubPageHeader: true, FormSelect: true } } });
  try {
    await flushPromises();
    await page.get(".header-action").trigger("click");
    await flushPromises();
    expect(page.text()).toContain("正在后台安装");
    request.mockResolvedValueOnce({
      runner, installing: false, available: ready, tableEnhancementAvailable: ready,
      lastInstall: { state, error: ready ? undefined : "自检失败" }
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(page.text()).toContain(ready ? "OCR 已安装" : "自检失败");
    expect(page.text()).not.toContain("正在后台安装");
  } finally {
    page.unmount();
  }
});
