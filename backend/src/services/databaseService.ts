import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import mysql from 'mysql2/promise';
import { env } from '../config/env';

const execFileAsync = promisify(execFile);

fs.mkdirSync(env.sqliteDbRoot, { recursive: true });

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
  // Minimal valid empty SQLite 3 header (100 bytes)
  const header = Buffer.alloc(100);
  header.write('SQLite format 3\0', 0, 'ascii');
  header.writeUInt16BE(4096, 16); // page size 4096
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
    await conn.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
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

export async function getMysqlDbSizeBytes(dbName: string): Promise<number> {
  if (!env.mysqlAdminUrl) return 0;
  try {
    const conn = await mysql.createConnection(env.mysqlAdminUrl);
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

export async function dumpMysqlDatabase(dbName: string): Promise<string> {
  if (!env.mysqlAdminUrl) {
    throw new Error('MYSQL_ADMIN_URL non configurato');
  }
  const parsed = new URL(env.mysqlAdminUrl);
  const args = [
    '-h',
    parsed.hostname || '127.0.0.1',
    '-P',
    parsed.port || '3306',
    '-u',
    decodeURIComponent(parsed.username),
    dbName,
  ];
  const pass = decodeURIComponent(parsed.password || '');
  const { stdout } = await execFileAsync('mysqldump', args, {
    env: { ...process.env, MYSQL_PWD: pass },
    maxBuffer: 50 * 1024 * 1024,
  });
  return stdout;
}
