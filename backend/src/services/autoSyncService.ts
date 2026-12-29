import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import {
  discoverProjectDatabases,
  getMysqlDbSizeBytes,
  getSqliteFileSize,
  listAllExistingMysqlDatabases,
} from './databaseService';
import { scanVpsEnvironment } from './vpsScannerService';
import { sanitizeSlug } from './zipDeployService';

const execFileAsync = promisify(execFile);

export interface AutoSyncSummary {
  projectsCreated: number;
  projectsUpdated: number;
  domainsAdded: number;
  databasesImported: number;
  details: string[];
}

function readEnvPort(rootPath: string): number | null {
  const candidates = [path.join(rootPath, '.env'), path.join(rootPath, 'backend', '.env')];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf-8');
    const m = content.match(/^PORT\s*=\s*["']?(\d+)["']?/m);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

async function readGitRemoteAndBranch(
  rootPath: string
): Promise<{ gitRepoUrl: string | null; gitBranch: string | null }> {
  if (!fs.existsSync(path.join(rootPath, '.git'))) {
    return { gitRepoUrl: null, gitBranch: null };
  }
  try {
    const [remote, branch] = await Promise.all([
      execFileAsync('git', ['remote', 'get-url', 'origin'], { cwd: rootPath }).catch(() => ({
        stdout: '',
      })),
      execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: rootPath }).catch(
        () => ({ stdout: 'main' })
      ),
    ]);
    return {
      gitRepoUrl: remote.stdout.trim() || null,
      gitBranch: branch.stdout.trim() || 'main',
    };
  } catch {
    return { gitRepoUrl: null, gitBranch: null };
  }
}

export async function autoSyncEntireVps(): Promise<AutoSyncSummary> {
  const scan = await scanVpsEnvironment();
  const summary: AutoSyncSummary = {
    projectsCreated: 0,
    projectsUpdated: 0,
    domainsAdded: 0,
    databasesImported: 0,
    details: [],
  };

  const importedProjects: Array<{ id: number; name: string; slug: string; rootPath: string }> = [];

  for (const folder of scan.folders) {
    if (folder.name === 'vps-deploy-hub') continue;

    const slug = sanitizeSlug(folder.name);
    if (!slug) continue;

    const matchingPm2 = scan.pm2Processes.find(
      (p) => p.cwd && path.resolve(p.cwd).startsWith(path.resolve(folder.path))
    );
    const matchingNginx = scan.nginxSites.find(
      (s) => s.rootPath && path.resolve(s.rootPath).startsWith(path.resolve(folder.path))
    );

    const envPort = readEnvPort(folder.path);
    const nginxProxyPort = matchingNginx?.proxyPass?.match(/:(\d+)/)?.[1];
    const internalPort = envPort || (nginxProxyPort ? parseInt(nginxProxyPort, 10) : null);

    const { gitRepoUrl, gitBranch } = await readGitRemoteAndBranch(folder.path);
    const deployScript = folder.hasUpdateScript ? './update.sh' : null;
    const pm2Name = matchingPm2?.name || null;

    let project = await prisma.project.findUnique({ where: { slug } });
    if (!project) {
      project = await prisma.project.create({
        data: {
          name: folder.name,
          slug,
          type: folder.suggestedType,
          sourceType: 'EXISTING_PATH',
          rootPath: folder.path,
          pm2Name,
          internalPort,
          deployScript,
          gitRepoUrl,
          gitBranch,
          status: matchingPm2?.status === 'online' ? 'ACTIVE' : 'ACTIVE',
        },
      });
      summary.projectsCreated++;
      summary.details.push(`+ Progetto importato: ${folder.name} (${folder.path})`);
    } else {
      project = await prisma.project.update({
        where: { id: project.id },
        data: {
          pm2Name: pm2Name || project.pm2Name,
          internalPort: internalPort || project.internalPort,
          deployScript: deployScript || project.deployScript,
          gitRepoUrl: gitRepoUrl || project.gitRepoUrl,
          gitBranch: gitBranch || project.gitBranch,
        },
      });
      summary.projectsUpdated++;
    }

    importedProjects.push({
      id: project.id,
      name: project.name,
      slug: project.slug,
      rootPath: project.rootPath,
    });

    // Attach Nginx server_names as domains if not already present
    if (matchingNginx) {
      for (const host of matchingNginx.serverNames) {
        if (!host || host === '_' || host === 'localhost') continue;
        const existsDom = await prisma.domain.findFirst({
          where: { projectId: project.id, hostname: host },
        });
        if (!existsDom) {
          await prisma.domain.create({
            data: {
              projectId: project.id,
              hostname: host,
              routingMode: 'CUSTOM',
              sslStatus: 'ACTIVE',
            },
          });
          summary.domainsAdded++;
        }
      }
    }
  }

  // 1) Import project-level DBs (.env DATABASE_URL + .sqlite/.db files)
  const allProjects = await prisma.project.findMany({
    select: { id: true, name: true, slug: true, rootPath: true },
  });
  const projectDbs = discoverProjectDatabases(allProjects);

  for (const db of projectDbs) {
    const existing = await prisma.managedDatabase.findUnique({ where: { name: db.name } });
    if (!existing) {
      const sizeBytes =
        db.engine === 'SQLITE'
          ? getSqliteFileSize(db.filePath || null)
          : await getMysqlDbSizeBytes(db.name);
      await prisma.managedDatabase.create({
        data: {
          name: db.name,
          engine: db.engine,
          filePath: db.filePath || null,
          sizeBytes,
          isImported: true,
          projectId: db.projectId,
        },
      });
      summary.databasesImported++;
      summary.details.push(`+ DB progetto collegato: ${db.name} (${db.engine} -> ${db.projectName})`);
    }
  }

  // 2) Import any remaining MySQL databases on the server (if MYSQL_ADMIN_URL is configured)
  if (env.mysqlAdminUrl) {
    const mysqlDbs = await listAllExistingMysqlDatabases();
    for (const mdb of mysqlDbs) {
      const existing = await prisma.managedDatabase.findUnique({ where: { name: mdb.name } });
      if (!existing) {
        await prisma.managedDatabase.create({
          data: {
            name: mdb.name,
            engine: 'MYSQL',
            sizeBytes: mdb.sizeBytes,
            isImported: true,
          },
        });
        summary.databasesImported++;
        summary.details.push(`+ DB MySQL importato: ${mdb.name} (${mdb.tableCount} tabelle)`);
      }
    }
  }

  return summary;
}
