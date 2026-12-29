import fs from 'fs';
import path from 'path';
import { env } from '../config/env';
import { listPm2Processes, Pm2ProcessInfo } from './pm2Service';

export interface DiscoveredFolder {
  name: string;
  path: string;
  hasPackageJson: boolean;
  hasIndexHtml: boolean;
  hasDist: boolean;
  hasUpdateScript: boolean;
  hasGit: boolean;
  suggestedType: 'SPA' | 'STATIC' | 'NODE_PM2';
}

export interface DiscoveredNginxSite {
  file: string;
  serverNames: string[];
  rootPath?: string;
  proxyPass?: string;
}

export interface VpsScanResult {
  scanRoot: string;
  scanRootExists: boolean;
  folders: DiscoveredFolder[];
  pm2Available: boolean;
  pm2Processes: Pm2ProcessInfo[];
  nginxSites: DiscoveredNginxSite[];
}

function scanNginxEnabledDir(): DiscoveredNginxSite[] {
  if (!fs.existsSync(env.nginxSitesEnabled)) return [];

  const sites: DiscoveredNginxSite[] = [];
  for (const file of fs.readdirSync(env.nginxSitesEnabled)) {
    const full = path.join(env.nginxSitesEnabled, file);
    try {
      const content = fs.readFileSync(full, 'utf-8');
      const serverNameMatches = [...content.matchAll(/server_name\s+([^;]+);/g)]
        .flatMap((m) => m[1].trim().split(/\s+/))
        .filter(Boolean);
      const rootMatch = content.match(/root\s+([^;]+);/);
      const proxyMatch = content.match(/proxy_pass\s+([^;]+);/);

      sites.push({
        file,
        serverNames: [...new Set(serverNameMatches)],
        rootPath: rootMatch?.[1]?.trim(),
        proxyPass: proxyMatch?.[1]?.trim(),
      });
    } catch {
      // Ignore unreadable files
    }
  }
  return sites;
}

export async function scanVpsEnvironment(): Promise<VpsScanResult> {
  const scanRootExists = fs.existsSync(env.vpsScanRoot);
  const folders: DiscoveredFolder[] = [];

  if (scanRootExists) {
    for (const entry of fs.readdirSync(env.vpsScanRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (
        entry.name === 'html' ||
        entry.name === 'deployments' ||
        entry.name === 'webalizer' ||
        entry.name === 'vhosts' ||
        entry.name.startsWith('.')
      ) {
        continue;
      }

      const folderPath = path.join(env.vpsScanRoot, entry.name);
      const hasPackageJson =
        fs.existsSync(path.join(folderPath, 'package.json')) ||
        fs.existsSync(path.join(folderPath, 'backend', 'package.json'));
      const hasIndexHtml = fs.existsSync(path.join(folderPath, 'index.html'));
      const hasDist =
        fs.existsSync(path.join(folderPath, 'dist')) ||
        fs.existsSync(path.join(folderPath, 'frontend', 'dist'));
      const hasUpdateScript = fs.existsSync(path.join(folderPath, 'update.sh'));
      const hasGit = fs.existsSync(path.join(folderPath, '.git'));

      const suggestedType: 'SPA' | 'STATIC' | 'NODE_PM2' = hasPackageJson
        ? 'NODE_PM2'
        : hasDist
          ? 'SPA'
          : 'STATIC';

      folders.push({
        name: entry.name,
        path: folderPath,
        hasPackageJson,
        hasIndexHtml,
        hasDist,
        hasUpdateScript,
        hasGit,
        suggestedType,
      });
    }
  }

  const pm2 = await listPm2Processes();
  const nginxSites = scanNginxEnabledDir();

  return {
    scanRoot: env.vpsScanRoot,
    scanRootExists,
    folders,
    pm2Available: pm2.available,
    pm2Processes: pm2.processes,
    nginxSites,
  };
}
