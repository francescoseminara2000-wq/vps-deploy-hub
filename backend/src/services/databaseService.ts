import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { Response } from 'express';
import mysql from 'mysql2/promise';
import { env } from '../config/env';

fs.mkdirSync(env.sqliteDbRoot, { recursive: true });

const SYSTEM_MYSQL_SCHEMAS = new Set([
  'mysql',
  'information_schema',
  'performance_schema',
  'sys',
  'psa',
  'apsc',
  'phpmyadmin',
  'roundcubemail',
  'horde',
]);

export function sanitizeDbName(input: string): string {
  const clean = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  return clean ? `hub_${clean}` : '';
}

export function generateDbPassword(): string {
  return crypto.randomBytes(14).toString('base64url');
}

export function createSqliteFile(dbName: string): { filePath: string; sizeBytes: number } {
  const filePath = path.join(env.sqliteDbRoot, `${dbName}.db`);
  if (fs.existsSync(filePath)) {
    throw new Error(`Il file SQLite "${dbName}.db" esiste già`);
  }
  const header = Buffer.alloc(100);
  header.write('SQLite format 3\0', 0, 'ascii');
  header.writeUInt16BE(4096, 16);
  header[18] = 1;
  header[19] = 1;
  fs.writeFileSync(filePath, header);
  return { filePath, sizeBytes: fs.statSync(filePath).size };
}

export function getSqliteFileSize(filePath: string | null): number {
  if (!filePath || !fs.existsSync(filePath)) return 0;
  return fs.statSync(filePath).size;
}

export async function createMysqlDatabase(dbName: string): Promise<{
  username: string;
  password: string;
  host: string;
  port: number;
  connectionString: string;
}> {
  if (!env.mysqlAdminUrl) {
    throw new Error(
      'MYSQL_ADMIN_URL non configurato in backend/.env (es. mysql://root:password@127.0.0.1:3306)'
    );
  }
  if (!/^hub_[a-z0-9_]{1,32}$/.test(dbName)) {
    throw new Error('Nome database non valido');
  }

  const parsed = new URL(env.mysqlAdminUrl);
  const host = parsed.hostname || '127.0.0.1';
  const port = parsed.port ? parseInt(parsed.port, 10) : 3306;
  const username = dbName.slice(0, 32);
  const password = generateDbPassword();

  const conn = await mysql.createConnection(env.mysqlAdminUrl);
  try {
    await conn.query(
      `CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(`CREATE USER ?@'localhost' IDENTIFIED BY ?`, [username, password]);
    await conn.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO ?@'localhost'`, [username]);
    await conn.query('FLUSH PRIVILEGES');
  } finally {
    await conn.end();
  }

  return {
    username,
    password,
    host,
    port,
    connectionString: `mysql://${username}:${password}@${host}:${port}/${dbName}`,
  };
}

export function resolveProjectMysqlUrl(rootPath?: string | null): string | null {
  if (!rootPath) return null;
  const candidates = [path.join(rootPath, '.env'), path.join(rootPath, 'backend', '.env')];
  for (const envFile of candidates) {
    if (!fs.existsSync(envFile)) continue;
    try {
      const content = fs.readFileSync(envFile, 'utf-8');
      const match = content.match(/^DATABASE_URL\s*=\s*["']?(mysql:\/\/[^"'\r\n]+)["']?/m);
      if (match) return match[1].trim();
    } catch {
      // ignore
    }
  }
  return null;
}

export async function getMysqlDbSizeBytes(dbName: string, customUrl?: string | null): Promise<number> {
  const connUrl = customUrl || env.mysqlAdminUrl;
  if (!connUrl) return 0;
  try {
    const conn = await mysql.createConnection(connUrl);
    try {
      const [rows] = await conn.query(
        'SELECT COALESCE(SUM(data_length + index_length), 0) AS sizeBytes FROM information_schema.TABLES WHERE table_schema = ?',
        [dbName]
      );
      const row = (rows as Array<{ sizeBytes?: number | string }>)[0];
      return Number(row?.sizeBytes || 0);
    } finally {
      await conn.end();
    }
  } catch {
    return 0;
  }
}

export interface DiscoveredMysqlDb {
  name: string;
  tableCount: number;
  sizeBytes: number;
}

export async function listAllExistingMysqlDatabases(): Promise<DiscoveredMysqlDb[]> {
  if (!env.mysqlAdminUrl) return [];
  try {
    const conn = await mysql.createConnection(env.mysqlAdminUrl);
    try {
      const [rows] = await conn.query(`
        SELECT
          s.SCHEMA_NAME AS name,
          COUNT(t.TABLE_NAME) AS tableCount,
          COALESCE(SUM(t.DATA_LENGTH + t.INDEX_LENGTH), 0) AS sizeBytes
        FROM information_schema.SCHEMATA s
        LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = s.SCHEMA_NAME
        GROUP BY s.SCHEMA_NAME
        ORDER BY sizeBytes DESC, s.SCHEMA_NAME ASC
      `);
      return (rows as Array<{ name: string; tableCount: number | string; sizeBytes: number | string }>)
        .filter((r) => !SYSTEM_MYSQL_SCHEMAS.has(r.name))
        .map((r) => ({
          name: r.name,
          tableCount: Number(r.tableCount || 0),
          sizeBytes: Number(r.sizeBytes || 0),
        }));
    } finally {
      await conn.end();
    }
  } catch {
    return [];
  }
}

export interface DiscoveredProjectDb {
  name: string;
  engine: 'MYSQL' | 'SQLITE';
  projectId: number;
  projectName: string;
  filePath?: string;
  sizeBytes: number;
  sourceHint: string;
}

export function discoverProjectDatabases(
  projects: Array<{ id: number; name: string; slug: string; rootPath: string }>
): DiscoveredProjectDb[] {
  const found: DiscoveredProjectDb[] = [];

  for (const p of projects) {
    // 1) Check .env or backend/.env for DATABASE_URL
    const envCandidates = [path.join(p.rootPath, '.env'), path.join(p.rootPath, 'backend', '.env')];
    for (const envFile of envCandidates) {
      if (!fs.existsSync(envFile)) continue;
      try {
        const content = fs.readFileSync(envFile, 'utf-8');
        const match = content.match(/^DATABASE_URL\s*=\s*["']?([^"'\r\n]+)["']?/m);
        if (match) {
          const urlVal = match[1].trim();
          if (urlVal.startsWith('mysql://')) {
            const parsed = new URL(urlVal);
            const dbName = parsed.pathname.replace(/^\//, '');
            if (dbName) {
              found.push({
                name: dbName,
                engine: 'MYSQL',
                projectId: p.id,
                projectName: p.name,
                sizeBytes: 0,
                sourceHint: envFile,
              });
            }
          } else if (urlVal.startsWith('file:')) {
            const relPath = urlVal.slice('file:'.length);
            const absPath = path.resolve(path.dirname(envFile), relPath);
            if (fs.existsSync(absPath)) {
              found.push({
                name: `${p.slug}_${path.basename(absPath, path.extname(absPath))}`,
                engine: 'SQLITE',
                projectId: p.id,
                projectName: p.name,
                filePath: absPath,
                sizeBytes: fs.statSync(absPath).size,
                sourceHint: envFile,
              });
            }
          }
        }
      } catch {
        // ignore parse errors
      }
    }

    // 2) Check common .sqlite / .db files in project root & prisma dirs
    const searchDirs = [
      p.rootPath,
      path.join(p.rootPath, 'prisma'),
      path.join(p.rootPath, 'backend', 'prisma'),
    ];
    for (const dir of searchDirs) {
      if (!fs.existsSync(dir)) continue;
      try {
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith('.db') && !f.endsWith('.sqlite') && !f.endsWith('.sqlite3')) continue;
          const full = path.join(dir, f);
          if (!fs.statSync(full).isFile()) continue;
          if (found.some((item) => item.filePath === full)) continue;
          found.push({
            name: `${p.slug}_${path.basename(f, path.extname(f))}`,
            engine: 'SQLITE',
            projectId: p.id,
            projectName: p.name,
            filePath: full,
            sizeBytes: fs.statSync(full).size,
            sourceHint: full,
          });
        }
      } catch {
        // ignore
      }
    }
  }

  return found;
}

export async function dropMysqlDatabase(dbName: string, username?: string | null): Promise<void> {
  if (!env.mysqlAdminUrl) return;
  if (!/^hub_[a-z0-9_]{1,32}$/.test(dbName)) return;

  const conn = await mysql.createConnection(env.mysqlAdminUrl);
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
    if (username && /^hub_[a-z0-9_]{1,32}$/.test(username)) {
      await conn.query(`DROP USER IF EXISTS ?@'localhost'`, [username]);
    }
    await conn.query('FLUSH PRIVILEGES');
  } finally {
    await conn.end();
  }
}

export function streamMysqlBackupGzip(
  dbName: string,
  res: Response,
  customUrl?: string | null
): void {
  const connUrl = customUrl || env.mysqlAdminUrl;
  if (!connUrl) {
    res.status(400).json({ error: 'MYSQL_ADMIN_URL non configurato' });
    return;
  }
  if (!/^[a-zA-Z0-9_.-]+$/.test(dbName)) {
    res.status(400).json({ error: 'Nome database non valido' });
    return;
  }

  const parsed = new URL(connUrl);
  const args = [
    '--single-transaction',
    '--quick',
    '--routines',
    '--triggers',
    '-h',
    parsed.hostname || '127.0.0.1',
    '-P',
    parsed.port || '3306',
    '-u',
    decodeURIComponent(parsed.username),
    dbName,
  ];
  const pass = decodeURIComponent(parsed.password || '');

  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename="${dbName}.sql.gz"`);

  const dump = spawn('mysqldump', args, {
    env: { ...process.env, MYSQL_PWD: pass },
  });
  const gzip = zlib.createGzip();

  dump.stdout.pipe(gzip).pipe(res);

  dump.stderr.on('data', (chunk) => {
    console.error(`[mysqldump ${dbName}]`, chunk.toString());
  });
  dump.on('error', (err) => {
    if (!res.headersSent) {
      res.status(500).json({ error: `Errore mysqldump: ${err.message}` });
    }
  });
}
