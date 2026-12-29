import fs from 'fs';
import { Router } from 'express';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { requireAuth } from '../middleware/auth';
import {
  createMysqlDatabase,
  createSqliteFile,
  dropMysqlDatabase,
  dumpMysqlDatabase,
  getMysqlDbSizeBytes,
  getSqliteFileSize,
  sanitizeDbName,
} from '../services/databaseService';

const router = Router();
router.use(requireAuth);

router.get('/', async (_req, res) => {
  const databases = await prisma.managedDatabase.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      project: { select: { id: true, name: true, slug: true } },
    },
  });

  const enriched = await Promise.all(
    databases.map(async (db) => {
      const sizeBytes =
        db.engine === 'SQLITE'
          ? getSqliteFileSize(db.filePath)
          : await getMysqlDbSizeBytes(db.name);
      return { ...db, sizeBytes };
    })
  );

  res.json({
    mysqlConfigured: Boolean(env.mysqlAdminUrl),
    databases: enriched,
  });
});

router.post('/', async (req, res) => {
  const { name, engine, projectId } = req.body as {
    name?: string;
    engine?: 'MYSQL' | 'SQLITE';
    projectId?: number | null;
  };

  if (!name) {
    res.status(400).json({ error: 'Nome database obbligatorio' });
    return;
  }

  const dbName = sanitizeDbName(name);
  if (!dbName) {
    res.status(400).json({ error: 'Nome database non valido' });
    return;
  }

  const existing = await prisma.managedDatabase.findUnique({ where: { name: dbName } });
  if (existing) {
    res.status(409).json({ error: `Database "${dbName}" già esistente` });
    return;
  }

  const chosenEngine = engine === 'SQLITE' ? 'SQLITE' : 'MYSQL';

  try {
    if (chosenEngine === 'SQLITE') {
      const { filePath, sizeBytes } = createSqliteFile(dbName);
      const db = await prisma.managedDatabase.create({
        data: {
          name: dbName,
          engine: 'SQLITE',
          filePath,
          sizeBytes,
          projectId: projectId ? Number(projectId) : null,
        },
        include: { project: { select: { id: true, name: true, slug: true } } },
      });

      res.status(201).json({
        database: db,
        connectionString: `file:${filePath}`,
      });
      return;
    }

    const mysqlInfo = await createMysqlDatabase(dbName);
    const db = await prisma.managedDatabase.create({
      data: {
        name: dbName,
        engine: 'MYSQL',
        username: mysqlInfo.username,
        host: mysqlInfo.host,
        port: mysqlInfo.port,
        projectId: projectId ? Number(projectId) : null,
      },
      include: { project: { select: { id: true, name: true, slug: true } } },
    });

    res.status(201).json({
      database: db,
      credentials: {
        host: mysqlInfo.host,
        port: mysqlInfo.port,
        database: dbName,
        username: mysqlInfo.username,
        password: mysqlInfo.password,
      },
      connectionString: mysqlInfo.connectionString,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: msg });
  }
});

router.get('/:id/backup', async (req, res) => {
  const db = await prisma.managedDatabase.findUnique({ where: { id: Number(req.params.id) } });
  if (!db) {
    res.status(404).json({ error: 'Database non trovato' });
    return;
  }

  try {
    if (db.engine === 'SQLITE') {
      if (!db.filePath || !fs.existsSync(db.filePath)) {
        res.status(404).json({ error: 'File SQLite non trovato su disco' });
        return;
      }
      res.download(db.filePath, `${db.name}.db`);
      return;
    }

    const sqlDump = await dumpMysqlDatabase(db.name);
    res.setHeader('Content-Type', 'application/sql');
    res.setHeader('Content-Disposition', `attachment; filename="${db.name}.sql"`);
    res.send(sqlDump);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore backup: ${msg}` });
  }
});

router.delete('/:id', async (req, res) => {
  const db = await prisma.managedDatabase.findUnique({ where: { id: Number(req.params.id) } });
  if (!db) {
    res.status(404).json({ error: 'Database non trovato' });
    return;
  }

  try {
    if (db.engine === 'SQLITE') {
      if (db.filePath && fs.existsSync(db.filePath)) {
        fs.unlinkSync(db.filePath);
      }
    } else {
      await dropMysqlDatabase(db.name, db.username);
    }

    await prisma.managedDatabase.delete({ where: { id: db.id } });
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore eliminazione DB: ${msg}` });
  }
});

export default router;
