import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { getAppConfig } from '../utils/runtime-config';

export type LocalImportRoot = {
  id: string;
  label: string;
  path: string;
};


export type LocalImportAvailability = {
  state: "ready" | "not_configured" | "unavailable";
  configuredCount: number;
  unavailableCount: number;
  message: string | null;
};

function parseConfiguredPaths(value: string | undefined) {
  const raw = String(value || "").trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String).map((item) => item.trim()).filter(Boolean);
    } catch {
      // Continue with delimiter parsing so a malformed value is reported as unavailable, not a startup failure.
    }
  }
  const lineParts = raw.split(/[\r\n,;]+/).map((item) => item.trim()).filter(Boolean);
  if (lineParts.length > 1) return lineParts;
  return raw.split(sep === "/" ? ":" : ";").map((item) => item.trim()).filter(Boolean);
}

export function configuredPaths() {
  const config = getAppConfig();
  if (config.authMode === "fnos") {
    const snapshotPath = join(config.runtimeDir, "config", "fnos-authorized-paths");
    if (existsSync(snapshotPath)) {
      try {
        return parseConfiguredPaths(readFileSync(snapshotPath, "utf8"));
      } catch {
        // Fall back to the startup environment if a concurrent lifecycle update cannot be read.
      }
    }
    return parseConfiguredPaths(process.env.TRIM_DATA_ACCESSIBLE_PATHS);
  }
  if (config.authMode === "local" || config.authMode === "development") {
    return parseConfiguredPaths(process.env.IMPORT_ROOTS);
  }
  return [];
}

function emptyAvailability(configuredCount: number, unavailableCount: number): LocalImportAvailability {
  const authMode = getAppConfig().authMode;
  if (!configuredCount) {
    const message = authMode === "fnos"
      ? "飞牛尚未向应用提供授权目录。若刚完成授权，请在应用中心停止并重新启动“健康档案”，然后点击重新检测。"
      : authMode === "local"
        ? "尚未配置 Docker 导入目录，请检查 IMPORT_ROOTS 和只读目录挂载后重建容器。"
        : "尚未配置可导入目录，请检查 IMPORT_ROOTS 后重启开发服务。";
    return { state: "not_configured", configuredCount, unavailableCount, message };
  }
  const message = authMode === "fnos"
    ? `飞牛已提供 ${configuredCount} 个授权目录，但应用当前无法读取。请确认目录仍存在，并在应用中心停止后重新启动“健康档案”。`
    : authMode === "local"
      ? `已配置 ${configuredCount} 个 Docker 导入目录，但容器当前无法读取。请检查只读挂载和容器 UID 1000 的目录权限。`
      : `已配置 ${configuredCount} 个导入目录，但开发服务当前无法读取。请检查路径和本机权限。`;
  return { state: "unavailable", configuredCount, unavailableCount, message };
}


function rootId(path: string) {
  return createHash("sha256").update(path).digest("hex").slice(0, 20);
}

export function inspectLocalImportRoots(configured = configuredPaths()) {
  const roots = new Map<string, LocalImportRoot>();
  let unavailableCount = 0;
  for (const configuredPath of configured) {
    try {
      const path = realpathSync(resolve(configuredPath));
      if (!statSync(path).isDirectory()) {
        unavailableCount += 1;
        continue;
      }
      if (roots.has(path)) continue;
      roots.set(path, { id: rootId(path), label: basename(path) || path, path });
    } catch {
      unavailableCount += 1;
    }
  }
  const availableRoots = [...roots.values()];
  const availability = availableRoots.length
    ? {
        state: "ready" as const,
        configuredCount: configured.length,
        unavailableCount,
        message: unavailableCount
          ? `${unavailableCount} 个已配置目录当前不可读取，未在列表中显示。`
          : null
      }
    : emptyAvailability(configured.length, unavailableCount);
  return { roots: availableRoots, availability };
}

export function listLocalImportRoots(): LocalImportRoot[] {
  return inspectLocalImportRoots().roots;
}
