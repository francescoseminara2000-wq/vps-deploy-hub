import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router, type Request } from 'express';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { requireAuth } from '../middleware/auth';
import { cloneGitHubRepo, getGitStatus, pullAndDeployProject } from '../services/gitService';
import { sanitizeSlug } from '../services/zipDeployService';

const router = Router();

// Public webhook endpoint (verified via X-Hub-Signature-256)
router.post('/webhook/:slug', async (req: Request & { rawBody?: Buffer }, res) => {
  const slug = sanitizeSlug(req.params.slug);
  const project = await prisma.project.findUnique({ where: { slug } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  if (project.webhookSecret) {
    const sig = req.headers['x-hub-signature-256'];
    const payload = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const expected =
      'sha256=' +
      crypto.createHmac('sha256', project.webhookSecret).update(payload).digest('hex');

    if (
      typeof sig !== 'string' ||
      sig.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
    ) {
      res.status(401).json({ error: 'Firma webhook non valida' });
      return;
    }
  }

  const result = await pullAndDeployProject(project);
  res.status(result.ok ? 200 : 500).json(result);
});

router.use(requireAuth);

router.post('/clone', async (req, res) => {
  const { name, slug, repoUrl, branch, token, type, buildCommand, pm2Name, internalPort } =
    req.body as {
      name?: string;
      slug?: string;
      repoUrl?: string;
      branch?: string;
      token?: string;
      type?: string;
      buildCommand?: string;
      pm2Name?: string;
      internalPort?: number;
    };

  if (!repoUrl?.trim()) {
    res.status(400).json({ error: 'repoUrl obbligatorio' });
    return;
  }

  const inferredName =
    name?.trim() || path.basename(repoUrl.trim(), '.git').replace(/[^a-zA-Z0-9-_]/g, '-');
  const finalSlug = sanitizeSlug(slug || inferredName);
  if (!finalSlug) {
    res.status(400).json({ error: 'Slug non valido' });
    return;
  }

  const existing = await prisma.project.findUnique({ where: { slug: finalSlug } });
  if (existing) {
    res.status(409).json({ error: `Esiste già un progetto con slug "${finalSlug}"` });
    return;
  }

  const targetBase = fs.existsSync(env.vpsScanRoot) ? env.vpsScanRoot : env.deployRoot;
  const targetDir = path.join(targetBase, finalSlug);
  const webhookSecret = crypto.randomBytes(20).toString('hex');

  try {
    const cloneLog = await cloneGitHubRepo({
      repoUrl: repoUrl.trim(),
      targetDir,
      branch: branch?.trim() || 'main',
      token,
    });

    const hasUpdateScript = fs.existsSync(path.join(targetDir, 'update.sh'));

    const project = await prisma.project.create({
      data: {
        name: inferredName,
        slug: finalSlug,
        type: type || 'NODE_PM2',
        sourceType: 'EXISTING_PATH',
        rootPath: targetDir,
        gitRepoUrl: repoUrl.trim(),
        gitBranch: branch?.trim() || 'main',
        buildCommand: buildCommand?.trim() || null,
        deployScript: hasUpdateScript ? './update.sh' : null,
        pm2Name: pm2Name?.trim() || null,
        internalPort: internalPort ? Number(internalPort) : null,
        webhookSecret,
        status: 'ACTIVE',
      },
    });

    res.status(201).json({
      project,
      cloneLog,
      webhookUrl: `/api/github/webhook/${project.slug}`,
      webhookSecret,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore clone GitHub: ${msg}` });
  }
});

router.get('/projects/:id/status', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  let webhookSecret = project.webhookSecret;
  if (!webhookSecret) {
    webhookSecret = crypto.randomBytes(20).toString('hex');
    await prisma.project.update({
      where: { id: project.id },
      data: { webhookSecret },
    });
  }

  const git = await getGitStatus(project.rootPath);
  res.json({
    git,
    webhookUrl: `/api/github/webhook/${project.slug}`,
    webhookSecret,
    buildCommand: project.buildCommand,
  });
});

router.post('/projects/:id/pull', async (req, res) => {
  const project = await prisma.project.findUnique({ where: { id: Number(req.params.id) } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  const result = await pullAndDeployProject(project);
  res.status(result.ok ? 200 : 500).json(result);
});

export default router;
