import path from 'path';
import { Router } from 'express';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { requireAuth } from '../middleware/auth';
import {
  generateSftpPassword,
  provisionSftpAccount,
  removeSftpAccount,
  sanitizeSftpUsername,
} from '../services/ftpService';

const router = Router();
router.use(requireAuth);

router.get('/', async (_req, res) => {
  const accounts = await prisma.ftpAccount.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      project: {
        select: { id: true, name: true, slug: true, rootPath: true },
      },
    },
  });

  res.json({
    host: env.publicBaseIp,
    port: 22,
    accounts,
  });
});

router.post('/', async (req, res) => {
  const { projectId, username, password } = req.body as {
    projectId?: number;
    username?: string;
    password?: string;
  };

  if (!projectId) {
    res.status(400).json({ error: 'projectId obbligatorio' });
    return;
  }

  const project = await prisma.project.findUnique({ where: { id: Number(projectId) } });
  if (!project) {
    res.status(404).json({ error: 'Progetto non trovato' });
    return;
  }

  const finalUsername = sanitizeSftpUsername(username || project.slug);
  const existing = await prisma.ftpAccount.findUnique({ where: { username: finalUsername } });
  if (existing) {
    res.status(409).json({ error: `Username SFTP "${finalUsername}" già esistente` });
    return;
  }

  const finalPassword = password?.trim() || generateSftpPassword();
  const homeDir = project.sourceType === 'UPLOAD'
    ? path.join(project.rootPath, 'current')
    : project.rootPath;

  const result = await provisionSftpAccount(finalUsername, homeDir, finalPassword);

  const account = await prisma.ftpAccount.create({
    data: {
      projectId: project.id,
      username: finalUsername,
      homeDir,
      protocol: 'SFTP',
      isActive: true,
    },
    include: {
      project: { select: { id: true, name: true, slug: true, rootPath: true } },
    },
  });

  res.status(201).json({
    account,
    credentials: {
      protocol: 'SFTP',
      host: env.publicBaseIp,
      port: 22,
      username: finalUsername,
      password: finalPassword,
      remotePath: homeDir,
    },
    system: result,
  });
});

router.delete('/:id', async (req, res) => {
  const account = await prisma.ftpAccount.findUnique({ where: { id: Number(req.params.id) } });
  if (!account) {
    res.status(404).json({ error: 'Account SFTP non trovato' });
    return;
  }

  const systemResult = await removeSftpAccount(account.username);
  await prisma.ftpAccount.delete({ where: { id: account.id } });
  res.json({ ok: true, system: systemResult });
});

export default router;
