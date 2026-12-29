import fs from 'fs';
import { Router } from 'express';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { requireAuth } from '../middleware/auth';
import {
  createMysqlDatabase,
  createSqliteFile,
  discoverProjectDatabases,
  dropMysqlDatabase,
  getMysqlDbSizeBytes,
  getSqliteFileSize,
  listAllExistingMysqlDatabases,
  resolveProjectMysqlUrl,
  sanitizeDbName,
  streamMysqlBackupGzip,
} from '../services/databaseService';
import {
  getTableRowsForDb,
  listTablesForDb,
  runSqlForDb,
} from '../services/dbExplorerService';

const router = Router();
router.use(requireAuth);

router.get('/', async (_req, res) => {
  const databases = await prisma.managedDatabase.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      project: { select: { id: true, name: true, slug: true, rootPath: true } },
    },
  });

  const enriched = await Promise.all(
    databases.map(async (db) => {
      const mysqlUrl = resolveProjectMysqlUrl(db.project?.rootPath);
      const sizeBytes =
        db.engine === 'SQLITE'
          ? getSqliteFileSize(db.filePath)
          : await getMysqlDbSizeBytes(db.name, mysqlUrl);
      return { ...db, sizeBytes };
    })
  );

  res.json({
    mysqlConfigured: Boolean(env.mysqlAdminUrl),
    databases: enriched,
  });
});

router.get('/discover', async (_req, res) => {
  try {
    const [existingManaged, projects, mysqlDbs] = await Promise.all([
      prisma.managedDatabase.findMany({ select: { name: true, filePath: true } }),
      prisma.project.findMany({ select: { id: true, name: true, slug: true, rootPath: true } }),
      listAllExistingMysqlDatabases(),
    ]);

    const managedNames = new Set(existingManaged.map((d) => d.name));
    const managedPaths = new Set(existingManaged.map((d) => d.filePath).filter(Boolean));

    const projectDbs = discoverProjectDatabases(projects);

    res.json({
      mysqlConfigured: Boolean(env.mysqlAdminUrl),
      mysqlDatabases: mysqlDbs.map((db) => ({
        ...db,
        alreadyImported: managedNames.has(db.name),
      })),
      projectDatabases: projectDbs.map((db) => ({
        ...db,
        alreadyImported:
          db.engine === 'SQLITE'
            ? Boolean(db.filePath && managedPaths.has(db.filePath))
            : managedNames.has(db.name),
      })),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore discovery database: ${msg}` });
  }
});

router.post('/import', async (req, res) => {
  const { name, engine, filePath, projectId } = req.body as {
    name?: string;
    engine?: 'MYSQL' | 'SQLITE';
    filePath?: string;
    projectId?: number | null;
  };

  if (!name) {
    res.status(400).json({ error: 'Nome database obbligatorio' });
    return;
  }

  const chosenEngine = engine === 'SQLITE' ? 'SQLITE' : 'MYSQL';
  const cleanName = name.trim();

  const existing = await prisma.managedDatabase.findUnique({ where: { name: cleanName } });
  if (existing) {
    res.status(409).json({ error: `Database "${cleanName}" già importato nel pannello` });
    return;
  }

  const sizeBytes =
    chosenEngine === 'SQLITE'
      ? getSqliteFileSize(filePath || null)
      : await getMysqlDbSizeBytes(cleanName);

  const db = await prisma.managedDatabase.create({
    data: {
      name: cleanName,
      engine: chosenEngine,
      filePath: chosenEngine === 'SQLITE' ? filePath || null : null,
      sizeBytes,
      isImported: true,
      projectId: projectId ? Number(projectId) : null,
    },
    include: { project: { select: { id: true, name: true, slug: true } } },
  });

  res.status(201).json({ database: db });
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
          isImported: false,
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
        isImported: false,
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
  const db = await prisma.managedDatabase.findUnique({
    where: { id: Number(req.params.id) },
    include: { project: { select: { rootPath: true } } },
  });
  if (!db) {
    res.status(404).json({ error: 'Database non trovato' });
    return;
  }

  if (db.engine === 'SQLITE') {
    if (!db.filePath || !fs.existsSync(db.filePath)) {
      res.status(404).json({ error: 'File SQLite non trovato su disco' });
      return;
    }
    res.download(db.filePath, `${db.name}.db`);
    return;
  }

  const mysqlUrl = resolveProjectMysqlUrl(db.project?.rootPath);
  streamMysqlBackupGzip(db.name, res, mysqlUrl);
});

router.delete('/:id', async (req, res) => {
  const db = await prisma.managedDatabase.findUnique({ where: { id: Number(req.params.id) } });
  if (!db) {
    res.status(404).json({ error: 'Database non trovato' });
    return;
  }

  try {
    // Imported external DBs are only unlinked from the panel so live data is never dropped accidentally
    if (!db.isImported) {
      if (db.engine === 'SQLITE') {
        if (db.filePath && fs.existsSync(db.filePath)) {
          fs.unlinkSync(db.filePath);
        }
      } else {
        await dropMysqlDatabase(db.name, db.username);
      }
    }

    await prisma.managedDatabase.delete({ where: { id: db.id } });
    res.json({ ok: true, unlinkedOnly: db.isImported });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore eliminazione DB: ${msg}` });
  }
});

router.get('/:id/tables', async (req, res) => {
  const db = await prisma.managedDatabase.findUnique({
    where: { id: Number(req.params.id) },
    include: { project: { select: { rootPath: true } } },
  });
  if (!db) {
    res.status(404).json({ error: 'Database non trovato' });
    return;
  }

  try {
    const mysqlUrl = resolveProjectMysqlUrl(db.project?.rootPath);
    const tables = await listTablesForDb({ ...db, mysqlUrl });
    res.json({ tables });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore lettura tabelle: ${msg}` });
  }
});

router.get('/:id/tables/:table/rows', async (req, res) => {
  const db = await prisma.managedDatabase.findUnique({
    where: { id: Number(req.params.id) },
    include: { project: { select: { rootPath: true } } },
  });
  if (!db) {
    res.status(404).json({ error: 'Database non trovato' });
    return;
  }

  try {
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 50);
    const mysqlUrl = resolveProjectMysqlUrl(db.project?.rootPath);
    const data = await getTableRowsForDb({ ...db, mysqlUrl }, req.params.table, page, limit);
    res.json(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: `Errore lettura righe: ${msg}` });
  }
});

router.post('/:id/query', async (req, res) => {
  const db = await prisma.managedDatabase.findUnique({
    where: { id: Number(req.params.id) },
    include: { project: { select: { rootPath: true } } },
  });
  if (!db) {
    res.status(404).json({ error: 'Database non trovato' });
    return;
  }

  const sql = typeof req.body?.sql === 'string' ? req.body.sql : '';
  try {
    const mysqlUrl = resolveProjectMysqlUrl(db.project?.rootPath);
    const result = await runSqlForDb({ ...db, mysqlUrl }, sql);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(400).json({ error: `Errore SQL: ${msg}` });
  }
});

export default router;
