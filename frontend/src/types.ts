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
