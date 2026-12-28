import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  LoadedModulePackSchema,
  ModuleManifestSchema,
  PublicModuleSummarySchema,
  type LoadedModulePack,
  type MapAsset,
  type ModuleManifest,
  type PublicModuleSummary,
} from '@coc-kp/shared';

// ============================================================================
// Generic Module Pack Loader & Safe Public Map Path Resolver
// ============================================================================

export class ModulePackLoadError extends Error {
  constructor(
    public readonly moduleId: string,
    message: string,
    public readonly issues: string[] = []
  ) {
    super(message);
    this.name = 'ModulePackLoadError';
  }
}

const SAFE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

function assertSafeModuleId(moduleId: string): void {
  if (!SAFE_ID_PATTERN.test(moduleId) || moduleId.includes('..')) {
    throw new ModulePackLoadError(moduleId, `非法模组 ID（禁止路径穿越或特殊字符）: "${moduleId}"`);
  }
}

function resolveInsideDir(baseDir: string, relPath: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relPath);
  const relative = path.relative(normalizedBase, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`路径越界: "${relPath}" 超出目录 "${normalizedBase}"`);
  }
  return resolved;
}

async function readJsonFile(filePath: string, moduleId: string, label: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(filePath, 'utf-8');
  } catch (err) {
    throw new ModulePackLoadError(
      moduleId,
      `读取模组文件失败 (${label}: ${filePath}): ${(err as Error).message}`
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (err) {
    throw new ModulePackLoadError(
      moduleId,
      `解析模组 JSON 失败 (${label}: ${filePath}): ${(err as Error).message}`
    );
  }
}

/**
 * Projects strictly L0 spoiler-free `PublicModuleSummary` from a validated `ModuleManifest`.
 */
export function projectPublicModuleSummary(manifest: ModuleManifest): PublicModuleSummary {
  const playableActsCount = manifest.acts.filter((a) => a.playable).length;
  return PublicModuleSummarySchema.parse({
    id: manifest.id,
    title: manifest.title,
    ...(manifest.subtitle ? { subtitle: manifest.subtitle } : {}),
    version: manifest.version,
    author: manifest.author,
    license: manifest.license,
    ruleset: manifest.ruleset,
    era: manifest.era,
    tags: manifest.tags,
    publicSummary: manifest.publicSummary,
    playerCreationGuide: manifest.playerCreationGuide,
    playableActsCount: Math.max(1, playableActsCount),
    totalActsCount: manifest.acts.length,
    supportedFeatures: manifest.supportedFeatures,
  });
}

/**
 * Scans `modulesRoot` for module packs containing a valid `manifest.json`
 * and returns their L0 spoiler-free summaries sorted by ID.
 */
export async function listAvailableModules(modulesRoot: string): Promise<PublicModuleSummary[]> {
  let entries;
  try {
    entries = await readdir(modulesRoot, { withFileTypes: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const summaries: PublicModuleSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || !SAFE_ID_PATTERN.test(entry.name)) continue;

    const manifestPath = path.join(modulesRoot, entry.name, 'manifest.json');
    try {
      const raw = await readJsonFile(manifestPath, entry.name, 'manifest.json');
      const parsed = ModuleManifestSchema.safeParse(raw);
      if (!parsed.success) {
        continue;
      }
      summaries.push(projectPublicModuleSummary(parsed.data));
    } catch {
      // Skip incomplete or non-module subdirectories during directory listing
      continue;
    }
  }

  return summaries.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Loads a complete Module Pack from `modulesRoot/<moduleId>` and strictly validates it
 * against `@coc-kp/shared`'s `LoadedModulePackSchema`.
 */
export async function loadModulePack(
  modulesRoot: string,
  moduleId: string
): Promise<LoadedModulePack> {
  assertSafeModuleId(moduleId);

  const packDir = resolveInsideDir(modulesRoot, moduleId);
  const manifestRaw = await readJsonFile(
    resolveInsideDir(packDir, 'manifest.json'),
    moduleId,
    'manifest.json'
  );

  const manifestParsed = ModuleManifestSchema.safeParse(manifestRaw);
  if (!manifestParsed.success) {
    const issues = manifestParsed.error.issues.map(
      (i) => `manifest.${i.path.join('.')}: ${i.message}`
    );
    throw new ModulePackLoadError(
      moduleId,
      `模组 manifest.json Schema 校验失败:\n- ${issues.join('\n- ')}`,
      issues
    );
  }

  const manifest = manifestParsed.data;
  const df = manifest.dataFiles;

  const [
    maps,
    locations,
    npcs,
    clues,
    items,
    spells,
    events,
    companions,
    rules,
    backgroundSlices,
  ] = await Promise.all([
    readJsonFile(resolveInsideDir(packDir, df.maps), moduleId, df.maps),
    readJsonFile(resolveInsideDir(packDir, df.locations), moduleId, df.locations),
    readJsonFile(resolveInsideDir(packDir, df.npcs), moduleId, df.npcs),
    readJsonFile(resolveInsideDir(packDir, df.clues), moduleId, df.clues),
    readJsonFile(resolveInsideDir(packDir, df.items), moduleId, df.items),
    readJsonFile(resolveInsideDir(packDir, df.spells), moduleId, df.spells),
    readJsonFile(resolveInsideDir(packDir, df.events), moduleId, df.events),
    readJsonFile(resolveInsideDir(packDir, df.companions), moduleId, df.companions),
    readJsonFile(resolveInsideDir(packDir, df.rules), moduleId, df.rules),
    readJsonFile(resolveInsideDir(packDir, df.background), moduleId, df.background),
  ]);

  const assembled = {
    manifest,
    maps,
    locations,
    npcs,
    clues,
    items,
    spells,
    events,
    companions,
    rules,
    backgroundSlices,
  };

  const fullParsed = LoadedModulePackSchema.safeParse(assembled);
  if (!fullParsed.success) {
    const issues = fullParsed.error.issues.map(
      (i) => `${i.path.join('.') || 'pack'}: ${i.message}`
    );
    throw new ModulePackLoadError(
      moduleId,
      `模组包 "${moduleId}" 完整 Schema 校验失败 (${issues.length} 处错误):\n- ${issues
        .slice(0, 20)
        .join('\n- ')}`,
      issues
    );
  }

  return fullParsed.data;
}

/**
 * Physical security helper for map asset serving:
 * Returns an absolute file path ONLY when:
 * - `mapAsset.visibility === 'public'`
 * - normalized `filePath` starts with `public/` (no `kp_internal/`, no `..`)
 * - resolved path stays strictly inside `<modulesRoot>/<moduleId>/assets/maps/public/`
 * Otherwise returns `null`.
 */
export function resolvePublicMapAssetPath(
  modulesRoot: string,
  moduleId: string,
  mapAsset: MapAsset
): string | null {
  if (mapAsset.visibility !== 'public') {
    return null;
  }
  if (!SAFE_ID_PATTERN.test(moduleId) || moduleId.includes('..')) {
    return null;
  }

  const unixPath = mapAsset.filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!unixPath.startsWith('public/') || unixPath.includes('..') || unixPath.includes('kp_internal')) {
    return null;
  }

  const publicDir = path.resolve(modulesRoot, moduleId, 'assets', 'maps', 'public');
  const mapsDir = path.resolve(modulesRoot, moduleId, 'assets', 'maps');
  const candidate = path.resolve(mapsDir, unixPath);
  const relToPublic = path.relative(publicDir, candidate);
  if (relToPublic.startsWith('..') || path.isAbsolute(relToPublic) || relToPublic === '') {
    return null;
  }
  return candidate;
}
