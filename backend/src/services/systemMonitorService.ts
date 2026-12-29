import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { env } from '../config/env';
import { prisma } from '../config/prisma';

const execFileAsync = promisify(execFile);

export interface DiskPartition {
  filesystem: string;
  mountpoint: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usedPercent: number;
}

export interface FolderUsage {
  name: string;
  path: string;
  sizeBytes: number;
}

export interface ServiceStatus {
  name: string;
  active: boolean;
  status: string;
}

export interface ListeningPort {
  protocol: string;
  localAddress: string;
  port: string;
  process: string;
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
  disks: DiskPartition[];
  services: ServiceStatus[];
  ports: ListeningPort[];
}

function getCpuTimes(): { idle: number; total: number } {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

async function measureCpuPercent(): Promise<number> {
  const start = getCpuTimes();
  await new Promise((r) => setTimeout(r, 150));
  const end = getCpuTimes();
  const totalDiff = end.total - start.total;
  const idleDiff = end.idle - start.idle;
  if (totalDiff <= 0) return 0;
  return Math.round(((totalDiff - idleDiff) / totalDiff) * 1000) / 10;
}

function readMemInfo(): SystemOverview['memory'] {
  const totalFallback = os.totalmem();
  const freeFallback = os.freemem();

  try {
    const raw = fs.readFileSync('/proc/meminfo', 'utf-8');
    const getKb = (key: string): number => {
      const m = raw.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm'));
      return m ? parseInt(m[1], 10) * 1024 : 0;
    };
    const total = getKb('MemTotal') || totalFallback;
    const available = getKb('MemAvailable') || freeFallback;
    const used = Math.max(0, total - available);
    const swapTotal = getKb('SwapTotal');
    const swapFree = getKb('SwapFree');
    const swapUsed = Math.max(0, swapTotal - swapFree);

    return {
      totalBytes: total,
      usedBytes: used,
      freeBytes: available,
      usedPercent: total > 0 ? Math.round((used / total) * 1000) / 10 : 0,
      swapTotalBytes: swapTotal,
      swapUsedBytes: swapUsed,
    };
  } catch {
    const used = totalFallback - freeFallback;
    return {
      totalBytes: totalFallback,
      usedBytes: used,
      freeBytes: freeFallback,
      usedPercent: totalFallback > 0 ? Math.round((used / totalFallback) * 1000) / 10 : 0,
      swapTotalBytes: 0,
      swapUsedBytes: 0,
    };
  }
}

async function readDisks(): Promise<DiskPartition[]> {
  try {
    const { stdout } = await execFileAsync('df', ['-B1', '-P'], { timeout: 5000 });
    const lines = stdout.trim().split('\n').slice(1);
    const partitions: DiskPartition[] = [];

    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 6) continue;
      const [filesystem, totalStr, usedStr, availStr, pctStr, mountpoint] = parts;
      if (
        filesystem.startsWith('tmpfs') ||
        filesystem.startsWith('devtmpfs') ||
        filesystem.startsWith('udev') ||
        mountpoint.startsWith('/snap')
      ) {
        continue;
      }

      const totalBytes = parseInt(totalStr, 10) || 0;
      const usedBytes = parseInt(usedStr, 10) || 0;
      const availableBytes = parseInt(availStr, 10) || 0;
      const usedPercent = parseInt(pctStr.replace('%', ''), 10) || 0;

      partitions.push({
        filesystem,
        mountpoint,
        totalBytes,
        usedBytes,
        availableBytes,
        usedPercent,
      });
    }
    return partitions;
  } catch {
    return [];
  }
}

async function checkServices(): Promise<ServiceStatus[]> {
  const names = ['nginx', 'mysql', 'mariadb', 'ssh'];
  const results = await Promise.all(
    names.map(async (name): Promise<ServiceStatus> => {
      try {
        const { stdout } = await execFileAsync('systemctl', ['is-active', name], {
          timeout: 2000,
        });
        const status = stdout.trim();
        return { name, active: status === 'active', status };
      } catch (err) {
        const out = (err as { stdout?: string })?.stdout?.trim() || 'inactive';
        return { name, active: false, status: out };
      }
    })
  );
  return results;
}

async function readListeningPorts(): Promise<ListeningPort[]> {
  try {
    const { stdout } = await execFileAsync('ss', ['-tulpn'], { timeout: 3000 });
    const lines = stdout.trim().split('\n').slice(1);
    const ports: ListeningPort[] = [];

    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5) continue;
      const protocol = parts[0];
      const local = parts[4];
      const lastColon = local.lastIndexOf(':');
      const localAddress = lastColon >= 0 ? local.slice(0, lastColon) : local;
      const port = lastColon >= 0 ? local.slice(lastColon + 1) : '';
      const procMatch = line.match(/users:\(\("([^"]+)"/);
      const processName = procMatch ? procMatch[1] : '-';

      if (port) {
        ports.push({ protocol, localAddress, port, process: processName });
      }
    }
    return ports.slice(0, 30);
  } catch {
    return [];
  }
}

export async function getSystemOverview(): Promise<SystemOverview> {
  const cpus = os.cpus();
  const load = os.loadavg();
  const [usagePercent, disks, services, ports] = await Promise.all([
    measureCpuPercent(),
    readDisks(),
    checkServices(),
    readListeningPorts(),
  ]);

  return {
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    arch: os.arch(),
    uptimeSeconds: os.uptime(),
    cpu: {
      model: cpus[0]?.model || 'Unknown CPU',
      cores: cpus.length,
      loadAvg: [
        Math.round(load[0] * 100) / 100,
        Math.round(load[1] * 100) / 100,
        Math.round(load[2] * 100) / 100,
      ],
      usagePercent,
    },
    memory: readMemInfo(),
    disks,
    services,
    ports,
  };
}

export async function getWwwStorageUsage(): Promise<FolderUsage[]> {
  const scanRoots = [env.vpsScanRoot, env.deployRoot].filter(
    (p, idx, arr) => fs.existsSync(p) && arr.indexOf(p) === idx
  );

  const usages: FolderUsage[] = [];
  for (const root of scanRoots) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.name.startsWith('.')) continue;

      const full = path.join(root, entry.name);
      try {
        const { stdout } = await execFileAsync('du', ['-sb', full], { timeout: 5000 });
        const bytes = parseInt(stdout.trim().split(/\s+/)[0], 10) || 0;
        usages.push({ name: entry.name, path: full, sizeBytes: bytes });
      } catch {
        // Ignore permission errors
      }
    }
  }

  return usages.sort((a, b) => b.sizeBytes - a.sizeBytes);
}

export async function cleanupOldReleases(keepCount = 3): Promise<{
  removedCount: number;
  freedBytes: number;
}> {
  const projects = await prisma.project.findMany({
    where: { sourceType: 'UPLOAD' },
    include: {
      deployments: { orderBy: { version: 'desc' } },
    },
  });

  let removedCount = 0;
  let freedBytes = 0;

  for (const project of projects) {
    const archived = project.deployments.filter((d) => d.status !== 'LIVE');
    const toRemove = archived.slice(Math.max(0, keepCount - 1));

    for (const dep of toRemove) {
      if (fs.existsSync(dep.releasePath)) {
        fs.rmSync(dep.releasePath, { recursive: true, force: true });
        freedBytes += dep.sizeBytes;
      }
      await prisma.deployment.delete({ where: { id: dep.id } });
      removedCount++;
    }
  }

  return { removedCount, freedBytes };
}
