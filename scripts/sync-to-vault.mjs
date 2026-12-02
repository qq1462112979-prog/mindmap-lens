import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_VAULT_PLUGIN_DIR = path.resolve(
  __dirname,
  "..",
  "test-vault",
  ".obsidian",
  "plugins",
  "mindmap-lens"
);
const ARTIFACTS = ["main.js", "manifest.json", "styles.css"];

/**
 * 将构建产物（main.js、manifest.json、styles.css）同步到 Obsidian 测试笔记库插件目录。
 */
export function syncToVault(
  targetPluginDir = process.env.OBSIDIAN_PLUGIN_DIR || DEFAULT_VAULT_PLUGIN_DIR
) {
  const vaultPluginsParent = path.dirname(targetPluginDir);
  if (!fs.existsSync(vaultPluginsParent)) {
    throw new Error(
      `目标 Obsidian 插件根目录不存在：${vaultPluginsParent}（可通过 OBSIDIAN_PLUGIN_DIR 环境变量指定）`
    );
  }

  fs.mkdirSync(targetPluginDir, { recursive: true });

  const copied = [];
  const missing = [];
  for (const file of ARTIFACTS) {
    if (fs.existsSync(file)) {
      fs.copyFileSync(file, path.join(targetPluginDir, file));
      copied.push(file);
    } else {
      missing.push(file);
    }
  }

  console.log(
    `[mindmap-lens] 已同步到 ${targetPluginDir}：${copied.join(", ")}${
      missing.length > 0 ? `（跳过缺失文件：${missing.join(", ")}）` : ""
    }`
  );
  return { targetPluginDir, copied, missing };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  try {
    syncToVault();
  } catch (err) {
    console.error(
      `[mindmap-lens] 同步失败：${err instanceof Error ? err.message : String(err)}`
    );
    process.exit(1);
  }
}

