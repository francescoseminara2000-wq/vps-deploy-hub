import fs from 'fs';
import mysql from 'mysql2/promise';
import initSqlJs from 'sql.js';
import { env } from '../config/env';

export interface TableInfo {
  name: string;
  rowCount: number;
  sizeBytes: number;
}

export interface TableRowsResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  totalRows: number;
  page: number;
  limit: number;
}

export interface SqlQueryResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  affectedRows?: number;
  message: string;
}

let sqlJsPromise: ReturnType<typeof initSqlJs> | null = null;
function getSqlJs() {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs();
  }
  return sqlJsPromise;
}

function assertSafeIdentifier(name: string): string {
  if (!/^[a-zA-Z0-9_.$ -]{1,128}$/.test(name)) {
    throw new Error('Identificatore tabella non valido');
  }
  return name;
}

async function openSqliteDb(filePath: string) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File SQLite non trovato: ${filePath}`);
  }
  const SQL = await getSqlJs();
  const buffer = fs.readFileSync(filePath);
  return new SQL.Database(buffer);
}

export async function listTablesForDb(db: {
  engine: string;
  name: string;
  filePath: string | null;
  mysqlUrl?: string | null;
}): Promise<TableInfo[]> {
  if (db.engine === 'SQLITE') {
    if (!db.filePath) return [];
    const sqlite = await openSqliteDb(db.filePath);
    try {
      const res = sqlite.exec(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      );
      const tableNames = (res[0]?.values || []).map((v) => String(v[0]));
      return tableNames.map((tName) => {
        const safe = tName.replace(/"/g, '""');
        const countRes = sqlite.exec(`SELECT COUNT(*) FROM "${safe}"`);
        const rowCount = Number(countRes[0]?.values?.[0]?.[0] || 0);
        return { name: tName, rowCount, sizeBytes: 0 };
      });
    } finally {
      sqlite.close();
    }
  }

  const connUrl = db.mysqlUrl || env.mysqlAdminUrl;
  if (!connUrl) {
    throw new Error('MYSQL_ADMIN_URL non configurato in backend/.env');
  }
  const conn = await mysql.createConnection(connUrl);
  try {
    const [rows] = await conn.query(
      `SELECT TABLE_NAME AS name, COALESCE(TABLE_ROWS, 0) AS rowCount,
              COALESCE(DATA_LENGTH + INDEX_LENGTH, 0) AS sizeBytes
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ?
       ORDER BY TABLE_NAME ASC`,
      [db.name]
    );
    return (rows as Array<{ name: string; rowCount: number | string; sizeBytes: number | string }>).map(
      (r) => ({
        name: r.name,
        rowCount: Number(r.rowCount || 0),
        sizeBytes: Number(r.sizeBytes || 0),
      })
    );
  } finally {
    await conn.end();
  }
}

export async function getTableRowsForDb(
  db: { engine: string; name: string; filePath: string | null; mysqlUrl?: string | null },
  tableName: string,
  page = 1,
  limit = 50
): Promise<TableRowsResult> {
  assertSafeIdentifier(tableName);
  const safeLimit = Math.max(1, Math.min(200, limit));
  const safePage = Math.max(1, page);
  const offset = (safePage - 1) * safeLimit;

  if (db.engine === 'SQLITE') {
    if (!db.filePath) throw new Error('Percorso SQLite mancante');
    const sqlite = await openSqliteDb(db.filePath);
    try {
      const safe = tableName.replace(/"/g, '""');
      const countRes = sqlite.exec(`SELECT COUNT(*) FROM "${safe}"`);
      const totalRows = Number(countRes[0]?.values?.[0]?.[0] || 0);

      const dataRes = sqlite.exec(`SELECT * FROM "${safe}" LIMIT ${safeLimit} OFFSET ${offset}`);
      if (!dataRes[0]) {
        const pragma = sqlite.exec(`PRAGMA table_info("${safe}")`);
        const cols = (pragma[0]?.values || []).map((v) => String(v[1]));
        return { columns: cols, rows: [], totalRows, page: safePage, limit: safeLimit };
      }
      const columns = dataRes[0].columns;
      const rows = dataRes[0].values.map((vals) => {
        const obj: Record<string, unknown> = {};
        columns.forEach((col, i) => {
          obj[col] = vals[i];
        });
        return obj;
      });
      return { columns, rows, totalRows, page: safePage, limit: safeLimit };
    } finally {
      sqlite.close();
    }
  }

  const connUrl = db.mysqlUrl || env.mysqlAdminUrl;
  if (!connUrl) {
    throw new Error('MYSQL_ADMIN_URL non configurato in backend/.env');
  }
  const conn = await mysql.createConnection(connUrl);
  try {
    await conn.query(`USE \`${db.name}\``);
    const safeTbl = tableName.replace(/`/g, '``');
    const [countRows] = await conn.query(`SELECT COUNT(*) AS cnt FROM \`${safeTbl}\``);
    const totalRows = Number((countRows as Array<{ cnt: number }>)[0]?.cnt || 0);

    const [rows, fields] = await conn.query(
      `SELECT * FROM \`${safeTbl}\` LIMIT ? OFFSET ?`,
      [safeLimit, offset]
    );
    const columns = (fields || []).map((f) => f.name);
    return {
      columns,
      rows: rows as Array<Record<string, unknown>>,
      totalRows,
      page: safePage,
      limit: safeLimit,
    };
  } finally {
    await conn.end();
  }
}

export async function runSqlForDb(
  db: { engine: string; name: string; filePath: string | null; mysqlUrl?: string | null },
  sql: string
): Promise<SqlQueryResult> {
  const trimmed = sql.trim();
  if (!trimmed) {
    throw new Error('Query SQL vuota');
  }

  if (db.engine === 'SQLITE') {
    if (!db.filePath) throw new Error('Percorso SQLite mancante');
    const sqlite = await openSqliteDb(db.filePath);
    try {
      const results = sqlite.exec(trimmed);
      const isWrite = /^\s*(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE)\b/i.test(trimmed);
      if (isWrite) {
        const exported = sqlite.export();
        fs.writeFileSync(db.filePath, Buffer.from(exported));
      }
      if (results.length === 0) {
        return {
          columns: [],
          rows: [],
          affectedRows: sqlite.getRowsModified(),
          message: `Query eseguita (${sqlite.getRowsModified()} righe modificate)`,
        };
      }
      const first = results[0];
      const rows = first.values.map((vals) => {
        const obj: Record<string, unknown> = {};
        first.columns.forEach((col, i) => {
          obj[col] = vals[i];
        });
        return obj;
      });
      return {
        columns: first.columns,
        rows,
        message: `${rows.length} righe restituite`,
      };
    } finally {
      sqlite.close();
    }
  }

  const connUrl = db.mysqlUrl || env.mysqlAdminUrl;
  if (!connUrl) {
    throw new Error('MYSQL_ADMIN_URL non configurato in backend/.env');
  }
  const conn = await mysql.createConnection(connUrl);
  try {
    await conn.query(`USE \`${db.name}\``);
    const [result, fields] = await conn.query(trimmed);
    if (Array.isArray(result)) {
      const columns = (fields || []).map((f) => f.name);
      return {
        columns,
        rows: result as Array<Record<string, unknown>>,
        message: `${result.length} righe restituite`,
      };
    }
    const header = result as mysql.ResultSetHeader;
    return {
      columns: [],
      rows: [],
      affectedRows: header.affectedRows,
      message: `Query eseguita (${header.affectedRows} righe interessate)`,
    };
  } finally {
    await conn.end();
  }
}
