import fs from 'node:fs';
import path from 'node:path';
import type { LoadedModulePack, MapAsset, PublicModuleSummary } from '@coc-kp/shared';
import {
  loadModulePackFromDiskSync,
  projectPublicModuleSummary,
  resolvePublicMapAssetPath,
} from './engine-bridge.js';

export interface RegisteredModule {
  packId: string;
  packDir: string;
  pack: LoadedModulePack;
  publicSummary: PublicModuleSummary;
  publicMapsById: Map<string, MapAsset>;
  publicMapsByFileName: Map<string, MapAsset>;
}

export class ModuleRegistry {
  private readonly modules = new Map<string, RegisteredModule>();

  constructor(private readonly modulesRoot: string) {}

  reload(): void {
    this.modules.clear();
    if (!fs.existsSync(this.modulesRoot)) return;

    const entries = fs.readdirSync(this.modulesRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const packDir = path.join(this.modulesRoot, entry.name);
      const manifestPath = path.join(packDir, 'manifest.json');
      if (!fs.existsSync(manifestPath)) continue;

      try {
        const pack = loadModulePackFromDiskSync(packDir);
        const publicMapsById = new Map<string, MapAsset>();
        const publicMapsByFileName = new Map<string, MapAsset>();

        for (const mapAsset of pack.maps) {
          if (mapAsset.visibility !== 'public') continue;
          const safeAbs = resolvePublicMapAssetPath(this.modulesRoot, entry.name, mapAsset);
          if (!safeAbs) continue;
          publicMapsById.set(mapAsset.id, mapAsset);
          publicMapsByFileName.set(path.basename(safeAbs), mapAsset);
        }

        const publicSummary = projectPublicModuleSummary(pack.manifest);

        this.modules.set(pack.manifest.id, {
          packId: pack.manifest.id,
          packDir,
          pack,
          publicSummary,
          publicMapsById,
          publicMapsByFileName,
        });
      } catch (err) {
        console.warn(
          `[ModuleRegistry] Skipped invalid module pack "${entry.name}":`,
          err instanceof Error ? err.message : err
        );
      }
    }
  }

  listSummaries(): PublicModuleSummary[] {
    return Array.from(this.modules.values()).map((m) => m.publicSummary);
  }

  get(moduleId: string): RegisteredModule | undefined {
    return this.modules.get(moduleId);
  }

  /**
   * Resolve a strictly whitelisted public map file path.
   * Rejects path traversal, kp_internal, and any non-public map asset.
   */
  resolveSafePublicMapFile(moduleId: string, mapIdOrFile: string): string | null {
    const mod = this.modules.get(moduleId);
    if (!mod) return null;

    if (
      !mapIdOrFile ||
      mapIdOrFile.includes('..') ||
      mapIdOrFile.includes('/') ||
      mapIdOrFile.includes('\\') ||
      mapIdOrFile.toLowerCase().includes('kp_internal') ||
      mapIdOrFile.toLowerCase().includes('_kp.')
    ) {
      return null;
    }

    const publicDir = path.resolve(mod.packDir, 'assets', 'maps', 'public');
    const asset =
      mod.publicMapsById.get(mapIdOrFile) ?? mod.publicMapsByFileName.get(mapIdOrFile);

    let candidatePath: string | null;
    if (asset) {
      candidatePath = resolvePublicMapAssetPath(
        this.modulesRoot,
        path.basename(mod.packDir),
        asset
      );
    } else {
      candidatePath = path.resolve(publicDir, mapIdOrFile);
    }

    if (!candidatePath) return null;
    const rel = path.relative(publicDir, candidatePath);
    if (rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(path.sep)) {
      return null;
    }
    if (!fs.existsSync(candidatePath) || !fs.statSync(candidatePath).isFile()) {
      return null;
    }
    return candidatePath;
  }
}
