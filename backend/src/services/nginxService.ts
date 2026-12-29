import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { env } from '../config/env';

const execFileAsync = promisify(execFile);

export interface NginxProjectInput {
  slug: string;
  type: string; // STATIC | SPA | NODE_PM2 | IMPORTED
  rootPath: string;
  internalPort?: number | null;
  customDomains?: string[];
}

export function buildPublicUrls(
  slug: string,
  customDomains: string[] = [],
  requestHost?: string
): {
  pathUrl: string;
  nipIoUrl: string;
  subdomainUrl: string | null;
  customUrls: string[];
} {
  const ip = env.publicBaseIp || '127.0.0.1';
  const isLocal = ip === '127.0.0.1' || ip === 'localhost';
  const baseHost = requestHost || (isLocal ? `${ip}:${env.port}` : ip);
  const pathUrl = `http://${baseHost}/sites/${slug}/`;
  const nipIoUrl = `http://${slug}.${ip}.nip.io`;
  const subdomainUrl = env.publicBaseDomain
    ? `https://${slug}.${env.publicBaseDomain}`
    : null;
  const customUrls = customDomains.map((d) => `http://${d}`);

  return { pathUrl, nipIoUrl, subdomainUrl, customUrls };
}

export function generateNginxSnippet(project: NginxProjectInput): string {
  const currentDir = path.join(project.rootPath, 'current');
  const isNode = project.type === 'NODE_PM2' && project.internalPort;
  const ip = env.publicBaseIp || '127.0.0.1';

  const nipHost = `${project.slug}.${ip}.nip.io`;
  const subHost = env.publicBaseDomain ? `${project.slug}.${env.publicBaseDomain}` : '';
  const serverNames = [nipHost, subHost, ...(project.customDomains || [])]
    .filter(Boolean)
    .join(' ');

  const locationBlock = isNode
    ? `    location / {
        proxy_pass http://127.0.0.1:${project.internalPort};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }`
    : project.type === 'STATIC'
      ? `    root ${currentDir};
    index index.html;
    location / {
        try_files $uri $uri/ =404;
    }`
      : `    root ${currentDir};
    index index.html;
    location / {
        try_files $uri $uri/ /index.html;
    }`;

  const pathLocationBlock = isNode
    ? `    location /sites/${project.slug}/ {
        proxy_pass http://127.0.0.1:${project.internalPort}/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }`
    : `    location ^~ /sites/${project.slug}/ {
        alias ${currentDir}/;
        index index.html;
        try_files $uri $uri/ /sites/${project.slug}/index.html;
    }`;

  const listenDirectives =
    ip && ip !== '127.0.0.1' && ip !== 'localhost'
      ? `    listen 80;\n    listen ${ip}:80;`
      : `    listen 80;`;

  return `# Configurazione generata da vps-deploy-hub per: ${project.slug}
# 1) Routing basato su host (nip.io / sottodominio / dominio custom)
server {
${listenDirectives}
    server_name ${serverNames};

${locationBlock}
}

# 2) Snippet opzionale da includere nel server block principale su IP (${ip}) per /sites/${project.slug}/
# --- COPY INTO MAIN IP SERVER BLOCK ---
${pathLocationBlock}
`;
}

export async function applyNginxConfig(project: NginxProjectInput): Promise<{
  applied: boolean;
  configPath: string;
  message: string;
}> {
  const snippet = generateNginxSnippet(project);
  const fileName = `hub-${project.slug}.conf`;
  const configPath = path.join(env.nginxSitesAvailable, fileName);

  if (!env.enableSystemCommands) {
    return {
      applied: false,
      configPath,
      message: 'ENABLE_SYSTEM_COMMANDS=false: configurazione generata in anteprima (non applicata al sistema).',
    };
  }

  try {
    await execFileAsync('sudo', ['/usr/local/bin/vps-panel-helper', 'write-nginx', project.slug], {
      input: snippet,
    } as never);
    return {
      applied: true,
      configPath,
      message: 'Configurazione Nginx applicata e ricaricata con successo.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      applied: false,
      configPath,
      message: `Errore applicazione Nginx: ${msg}`,
    };
  }
}
