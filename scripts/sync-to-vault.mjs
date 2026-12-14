import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const DEFAULT_VAULT_PLUGIN_DIR = path.resolve(
  PROJECT_ROOT,
  "test-vault",
  ".obsidian",
  "plugins",
  "mindmap-lens"
);
const ARTIFACTS = ["main.js", "manifest.json", "styles.css"];

/**
 * 读取仓库根目录 .env.local 中的 OBSIDIAN_PLUGIN_DIR 配置（若存在）。
 */
function readEnvLocalPluginDir() {
  const envPath = path.join(PROJECT_ROOT, ".env.local");
  if (!fs.existsSync(envPath)) return "";
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (key !== "OBSIDIAN_PLUGIN_DIR") continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1).trim();
      }
      if (val) return val;
    }
  } catch {
    return "";
  }
  return "";
}

function resolveTargetPluginDir(explicitDir) {
  const configured =
    explicitDir ||
    process.env.OBSIDIAN_PLUGIN_DIR ||
    readEnvLocalPluginDir() ||
    DEFAULT_VAULT_PLUGIN_DIR;
  // 若传入的是笔记库根目录（含 .obsidian），自动补全插件子路径
  if (
    fs.existsSync(path.join(configured, ".obsidian")) &&
    !configured.toLowerCase().includes(`${path.sep}.obsidian${path.sep}`)
  ) {
    return path.join(configured, ".obsidian", "plugins", "mindmap-lens");
  }
  return configured;
}

/**
 * 将构建产物（main.js、manifest.json、styles.css）同步到 Obsidian 笔记库插件目录。
 */
export function syncToVault(explicitTargetDir) {
  const targetPluginDir = resolveTargetPluginDir(explicitTargetDir);
  const vaultPluginsParent = path.dirname(targetPluginDir);
  if (!fs.existsSync(vaultPluginsParent)) {
    throw new Error(
      `目标 Obsidian 插件根目录不存在：${vaultPluginsParent}（可在 .env.local 或 OBSIDIAN_PLUGIN_DIR 环境变量中指定）`
    );
  }

  fs.mkdirSync(targetPluginDir, { recursive: true });

  const copied = [];
  const missing = [];
  for (const file of ARTIFACTS) {
    const srcPath = path.join(PROJECT_ROOT, file);
    if (fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, path.join(targetPluginDir, file));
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

