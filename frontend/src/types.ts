export interface Deployment {
  id: number;
  version: number;
  releasePath: string;
  sizeBytes: number;
  status: string;
  createdAt: string;
}

export interface Domain {
  id: number;
  hostname: string;
  routingMode: string;
  sslStatus: string;
}

export interface ProjectUrls {
  pathUrl: string;
  nipIoUrl: string;
  subdomainUrl: string | null;
  customUrls: string[];
}

export interface Project {
  id: number;
  name: string;
  slug: string;
  type: string;
  sourceType: string;
  rootPath: string;
  pm2Name: string | null;
  internalPort: number | null;
  deployScript: string | null;
  status: string;
  updatedAt: string;
  deployments: Deployment[];
  domains: Domain[];
  urls: ProjectUrls;
}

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

export interface Pm2ProcessInfo {
  name: string;
  pm_id: number;
  status: string;
  memoryBytes: number;
  cpuPercent: number;
  cwd?: string;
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

export interface SystemOverview {
  hostname: string;
  platform: string;
  arch: string;
  uptimeSeconds: number;
  cpu: {
    model: string;
    cores: number;
    loadAvg: [number, number, number];
    usagePercent: number;
  };
  memory: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPercent: number;
    swapTotalBytes: number;
    swapUsedBytes: number;
  };
  disks: Array<{
    filesystem: string;
    mountpoint: string;
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    usedPercent: number;
  }>;
  services: Array<{
    name: string;
    active: boolean;
    status: string;
  }>;
  ports: Array<{
    protocol: string;
    localAddress: string;
    port: string;
    process: string;
  }>;
}

export interface FolderUsage {
  name: string;
  path: string;
  sizeBytes: number;
}

export interface FtpAccount {
  id: number;
  projectId: number;
  username: string;
  homeDir: string;
  protocol: string;
  isActive: boolean;
  createdAt: string;
  project?: {
    id: number;
    name: string;
    slug: string;
    rootPath: string;
  };
}

export interface ManagedDatabase {
  id: number;
  projectId: number | null;
  name: string;
  engine: 'MYSQL' | 'SQLITE';
  username: string | null;
  host: string;
  port: number;
  filePath: string | null;
  sizeBytes: number;
  isImported?: boolean;
  createdAt: string;
  project?: {
    id: number;
    name: string;
    slug: string;
  } | null;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}
