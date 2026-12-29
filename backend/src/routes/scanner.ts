import { Router } from 'express';
import { prisma } from '../config/prisma';
import { requireAuth } from '../middleware/auth';
import { autoSyncEntireVps } from '../services/autoSyncService';
import { scanVpsEnvironment } from '../services/vpsScannerService';
import { sanitizeSlug } from '../services/zipDeployService';

const router = Router();

router.use(requireAuth);

router.post('/sync-all', async (_req, res) => {
  try {
    const summary = await autoSyncEntireVps();
    res.json(summary);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore auto-sync VPS: ${msg}` });
  }
});

router.get('/scan', async (_req, res) => {
  try {
    const result = await scanVpsEnvironment();
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore scansione VPS: ${msg}` });
  }
});

router.post('/import', async (req, res) => {
  const { name, slug, type, rootPath, pm2Name, internalPort, deployScript, hostname } = req.body as {
    name?: string;
    slug?: string;
    type?: string;
    rootPath?: string;
    pm2Name?: string;
    internalPort?: number;
    deployScript?: string;
    hostname?: string;
  };

  if (!name || !rootPath) {
    res.status(400).json({ error: 'Nome e rootPath sono obbligatori' });
    return;
  }

  const finalSlug = sanitizeSlug(slug || name);
  if (!finalSlug) {
    res.status(400).json({ error: 'Slug non valido' });
    return;
  }

  const existing = await prisma.project.findUnique({ where: { slug: finalSlug } });
  if (existing) {
    res.status(409).json({ error: `Esiste già un progetto con slug "${finalSlug}"` });
    return;
  }

  const project = await prisma.project.create({
    data: {
      name: name.trim(),
      slug: finalSlug,
      type: type || 'IMPORTED',
      sourceType: 'EXISTING_PATH',
      rootPath: rootPath.trim(),
      pm2Name: pm2Name?.trim() || null,
      internalPort: internalPort ? Number(internalPort) : null,
      deployScript: deployScript?.trim() || null,
      status: 'ACTIVE',
      domains: hostname
        ? {
            create: {
              hostname: hostname.trim(),
              routingMode: 'CUSTOM',
              sslStatus: 'ACTIVE',
            },
          }
        : undefined,
    },
    include: { domains: true, deployments: true },
  });

  res.status(201).json({ project });
});

export default router;
