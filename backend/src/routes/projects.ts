import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { requireAuth } from '../middleware/auth';
import { applyNginxConfig, buildPublicUrls, generateNginxSnippet } from '../services/nginxService';
import { controlPm2Process, getPm2Logs } from '../services/pm2Service';
import { extractZipRelease, sanitizeSlug, switchCurrentSymlink } from '../services/zipDeployService';

const execFileAsync = promisify(execFile);

fs.mkdirSync(env.uploadTmpDir, { recursive: true });
fs.mkdirSync(env.deployRoot, { recursive: true });

const upload = multer({
  dest: env.uploadTmpDir,
  limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB
});

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const projects = await prisma.project.findMany({
    orderBy: { updatedAt: 'desc' },
    include: {
      domains: true,
      ftpAccounts: true,
      databases: true,
      deployments: {
        orderBy: { version: 'desc' },
        take: 10,
      },
    },
  });

  const requestHost = typeof req.headers.host === 'string' ? req.headers.host : undefined;
  const enriched = projects.map((p) => ({
    ...p,
    urls: buildPublicUrls(
      p.slug,
      p.domains.filter((d) => d.routingMode === 'CUSTOM').map((d) => d.hostname),
      requestHost
    ),
  }));

  res.json({ projects: enriched });
});

router.post('/deploy-zip', upload.single('archive'), async (req, res) => {
  const file = req.file;
  const { name, slug, type } = req.body as {
    name?: string;
    slug?: string;
    type?: 'STATIC' | 'SPA';
  };

  if (!file) {
    res.status(400).json({ error: 'File .zip mancante' });
    return;
  }

  try {
    const rawSlug = slug || name || path.basename(file.originalname, path.extname(file.originalname));
    const safeSlug = sanitizeSlug(rawSlug);
    if (!safeSlug) {
      res.status(400).json({ error: 'Slug non valido' });
      return;
    }

    const projectName = (name || safeSlug).trim();
    const projectType = type === 'STATIC' ? 'STATIC' : 'SPA';

    const extracted = extractZipRelease(file.path, safeSlug);

    let project = await prisma.project.findUnique({ where: { slug: safeSlug } });
    let nextVersion = 1;

    if (!project) {
      project = await prisma.project.create({
        data: {
          name: projectName,
          slug: safeSlug,
          type: projectType,
          sourceType: 'UPLOAD',
          rootPath: extracted.projectRoot,
          status: 'ACTIVE',
          domains: {
            create: [
              {
                hostname: `${env.publicBaseIp}/sites/${safeSlug}`,
                routingMode: 'PATH',
                sslStatus: 'NONE',
              },
              {
                hostname: `${safeSlug}.${env.publicBaseIp}.nip.io`,
                routingMode: 'NIP_IO',
                sslStatus: 'NONE',
              },
            ],
          },
        },
      });
    } else {
      const latest = await prisma.deployment.findFirst({
        where: { projectId: project.id },
        orderBy: { version: 'desc' },
      });
      nextVersion = (latest?.version || 0) + 1;

      await prisma.deployment.updateMany({
        where: { projectId: project.id, status: 'LIVE' },
        data: { status: 'ARCHIVED' },
      });
    }

    const deployment = await prisma.deployment.create({
      data: {
        projectId: project.id,
        version: nextVersion,
        releasePath: extracted.releasePath,
        sizeBytes: extracted.sizeBytes,
        status: 'LIVE',
      },
    });

    const nginxResult = await applyNginxConfig({
      slug: safeSlug,
      type: projectType,
      rootPath: extracted.projectRoot,
    });

    const fullProject = await prisma.project.findUnique({
      where: { id: project.id },
      include: { domains: true, deployments: { orderBy: { version: 'desc' }, take: 10 } },
    });

    res.status(201).json({
      project: fullProject,
      deployment,
      urls: buildPublicUrls(safeSlug),
      nginx: nginxResult,
      hasIndexHtml: extracted.hasIndexHtml,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore durante il deploy ZIP: ${msg}` });
  } finally {
    if (file && fs.existsSync(file.path)) {
      fs.unlinkSync(file.path);
    }
  }
});

router.post('/:id/rollback/:deploymentId', async (req, res) => {
  const projectId = Number(req.params.id);
  const deploymentId = Number(req.params.deploymentId);

  const deployment = await prisma.deployment.findFirst({
    where: { id: deploymentId, projectId },
    include: { project: true },
  });

  if (!deployment) {
    res.status(404).json({ error: 'Deployment non trovato' });
    return;
  }

  if (!fs.existsSync(deployment.releasePath)) {
    res.status(400).json({ error: 'La cartella della release selezionata non esiste più sul disco' });
    return;
  }

  switchCurrentSymlink(deployment.project.rootPath, deployment.releasePath);

  await prisma.deployment.updateMany({
    where: { projectId, status: 'LIVE' },
    data: { status: 'ARCHIVED' },
  });

  const updated = await prisma.deployment.update({
    where: { id: deploymentId },
    data: { status: 'LIVE' },
  });

  res.json({ ok: true, deployment: updated });
});

router.get('/:id/nginx-config', async (req, res) => {
  const project = await prisma.project.findUnique({
    where: { id: Number(req.params.id) },
    include: { domains: true },
  });

  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  const snippet = generateNginxSnippet({
    slug: project.slug,
    type: project.type,
    rootPath: project.rootPath,
    internalPort: project.internalPort,
    customDomains: project.domains.filter((d) => d.routingMode === 'CUSTOM').map((d) => d.hostname),
  });

  res.json({ snippet });
});

router.post('/:id/pm2/:action', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  const action = req.params.action as 'start' | 'stop' | 'restart';

  if (!project || !project.pm2Name) {
    res.status(404).json({ error: 'Progetto o processo PM2 non associato' });
    return;
  }

  if (!['start', 'stop', 'restart'].includes(action)) {
    res.status(400).json({ error: 'Azione PM2 non valida' });
    return;
  }

  const result = await controlPm2Process(project.pm2Name, action);
  if (result.ok) {
    await prisma.project.update({
      where: { id: project.id },
      data: { status: action === 'stop' ? 'STOPPED' : 'ACTIVE' },
    });
  }
  res.json(result);
});

router.get('/:id/logs', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project || !project.pm2Name) {
    res.status(404).json({ error: 'Progetto o processo PM2 non associato' });
    return;
  }

  const result = await getPm2Logs(project.pm2Name);
  res.json(result);
});

router.post('/:id/run-update', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project || !project.deployScript) {
    res.status(400).json({ error: 'Nessuno script di deploy configurato per questo progetto' });
    return;
  }

  const scriptPath = path.resolve(project.rootPath, project.deployScript);
  if (!fs.existsSync(scriptPath)) {
    res.status(404).json({ error: `Script non trovato: ${scriptPath}` });
    return;
  }

  try {
    const { stdout, stderr } = await execFileAsync('bash', [scriptPath], {
      cwd: project.rootPath,
      timeout: 120000,
    });
    res.json({ ok: true, output: (stdout + '\n' + stderr).trim() });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: msg });
  }
});

router.delete('/:id', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  await prisma.project.delete({ where: { id: project.id } });
  res.json({ ok: true });
});

function resolveProjectEnvPath(rootPath: string): string {
  const backendEnv = path.join(rootPath, 'backend', '.env');
  if (fs.existsSync(backendEnv)) return backendEnv;
  return path.join(rootPath, '.env');
}

function resolveSafeProjectSubpath(rootPath: string, subpath = ''): string {
  const baseDir = fs.existsSync(path.join(rootPath, 'current'))
    ? path.join(rootPath, 'current')
    : rootPath;
  const resolvedBase = path.resolve(baseDir);
  const cleanSub = subpath.replace(/^\/+/, '');
  const target = path.resolve(resolvedBase, cleanSub);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    throw new Error('Percorso non consentito');
  }
  return target;
}

router.get('/:id/env', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  const envPath = resolveProjectEnvPath(project.rootPath);
  const exists = fs.existsSync(envPath);
  const content = exists ? fs.readFileSync(envPath, 'utf-8') : '';
  res.json({ envPath, exists, content });
});

router.put('/:id/env', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  const { content, restartPm2 } = req.body as { content?: string; restartPm2?: boolean };
  if (typeof content !== 'string') {
    res.status(400).json({ error: 'Contenuto .env non valido' });
    return;
  }

  const envPath = resolveProjectEnvPath(project.rootPath);
  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  if (fs.existsSync(envPath)) {
    fs.copyFileSync(envPath, `${envPath}.bak`);
  }
  fs.writeFileSync(envPath, content, 'utf-8');

  let pm2Result = null;
  if (restartPm2 && project.pm2Name) {
    pm2Result = await controlPm2Process(project.pm2Name, 'restart');
  }

  res.json({ ok: true, envPath, pm2Result });
});

router.get('/:id/files', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  try {
    const subpath = typeof req.query.subpath === 'string' ? req.query.subpath : '';
    const targetDir = resolveSafeProjectSubpath(project.rootPath, subpath);
    if (!fs.existsSync(targetDir)) {
      res.status(404).json({ error: 'Cartella non trovata' });
      return;
    }

    const entries = fs
      .readdirSync(targetDir, { withFileTypes: true })
      .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
      .map((e) => {
        const full = path.join(targetDir, e.name);
        let sizeBytes = 0;
        let mtime = '';
        try {
          const stat = fs.statSync(full);
          sizeBytes = stat.size;
          mtime = stat.mtime.toISOString();
        } catch {
          // ignore
        }
        return {
          name: e.name,
          isDirectory: e.isDirectory(),
          sizeBytes,
          mtime,
        };
      })
      .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));

    res.json({ subpath, entries });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: msg });
  }
});

router.post('/:id/files/upload', upload.single('file'), async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  const file = req.file;
  if (!project || !file) {
    if (file && fs.existsSync(file.path)) fs.unlinkSync(file.path);
    res.status(400).json({ error: 'Progetto o file mancante' });
    return;
  }

  try {
    const subpath = typeof req.body.subpath === 'string' ? req.body.subpath : '';
    const targetDir = resolveSafeProjectSubpath(project.rootPath, subpath);
    fs.mkdirSync(targetDir, { recursive: true });
    const safeName = path.basename(file.originalname);
    const destPath = path.join(targetDir, safeName);
    fs.renameSync(file.path, destPath);
    res.json({ ok: true, filename: safeName });
  } catch (err) {
    if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: msg });
  }
});

router.delete('/:id/files', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  try {
    const targetRel = typeof req.query.path === 'string' ? req.query.path : '';
    if (!targetRel) {
      res.status(400).json({ error: 'Parametro path mancante' });
      return;
    }
    const targetPath = resolveSafeProjectSubpath(project.rootPath, targetRel);
    if (!fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'File non trovato' });
      return;
    }
    fs.rmSync(targetPath, { recursive: true, force: true });
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: msg });
  }
});

export default router;
