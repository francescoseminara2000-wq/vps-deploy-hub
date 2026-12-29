import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';
import { env } from '../config/env';

export function sanitizeSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function switchCurrentSymlink(projectRoot: string, releasePath: string): void {
  const currentLink = path.join(projectRoot, 'current');
  const tmpLink = path.join(projectRoot, `.current-tmp-${Date.now()}`);

  fs.symlinkSync(releasePath, tmpLink, 'dir');
  fs.renameSync(tmpLink, currentLink);
}

function getDirSizeBytes(dirPath: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirSizeBytes(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

/**
 * If the extracted directory contains only a single subdirectory (e.g. `dist/` or `my-site/`)
 * and no `index.html` at the top level, move its contents up to `releaseDir`.
 */
function unwrapSingleRootFolderIfNeeded(releaseDir: string): void {
  const entries = fs.readdirSync(releaseDir, { withFileTypes: true }).filter(
    (e) => e.name !== '__MACOSX' && e.name !== '.DS_Store'
  );

  if (entries.length === 1 && entries[0].isDirectory()) {
    const innerDir = path.join(releaseDir, entries[0].name);
    const hasInnerIndex = fs.existsSync(path.join(innerDir, 'index.html'));
    const hasInnerPkg = fs.existsSync(path.join(innerDir, 'package.json'));

    if (hasInnerIndex || hasInnerPkg) {
      for (const child of fs.readdirSync(innerDir)) {
        fs.renameSync(path.join(innerDir, child), path.join(releaseDir, child));
      }
      fs.rmdirSync(innerDir);
    }
  }
}

export interface ExtractResult {
  projectRoot: string;
  releasePath: string;
  sizeBytes: number;
  hasIndexHtml: boolean;
}

export function extractZipRelease(zipFilePath: string, slug: string): ExtractResult {
  const safeSlug = sanitizeSlug(slug);
  if (!safeSlug) {
    throw new Error('Slug non valido');
  }

  const projectRoot = path.join(env.deployRoot, safeSlug);
  const releasesDir = path.join(projectRoot, 'releases');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const releasePath = path.join(releasesDir, timestamp);

  fs.mkdirSync(releasePath, { recursive: true });

  const zip = new AdmZip(zipFilePath);
  const entries = zip.getEntries();
  const resolvedBase = path.resolve(releasePath) + path.sep;

  for (const entry of entries) {
    const entryName = entry.entryName.replace(/\\/g, '/');
    if (!entryName || entryName.startsWith('__MACOSX/')) continue;

    const targetPath = path.resolve(releasePath, entryName);
    if (!targetPath.startsWith(resolvedBase) && targetPath !== path.resolve(releasePath)) {
      throw new Error(`Percorso non sicuro rilevato nello ZIP: ${entry.entryName}`);
    }

    if (entry.isDirectory) {
      fs.mkdirSync(targetPath, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, entry.getData());
    }
  }

  unwrapSingleRootFolderIfNeeded(releasePath);
  switchCurrentSymlink(projectRoot, releasePath);

  const sizeBytes = getDirSizeBytes(releasePath);
  const hasIndexHtml = fs.existsSync(path.join(releasePath, 'index.html'));

  return {
    projectRoot,
    releasePath,
    sizeBytes,
    hasIndexHtml,
  };
}
