import React, { useEffect, useState } from 'react';
import { Database, Plus, Trash2, Download, Copy, Check, Search, Table2 } from 'lucide-react';
import { apiFetch, getToken } from '../api/client';
import { formatBytes, type ManagedDatabase, type Project } from '../types';
import DbExplorerModal from './DbExplorerModal';

interface Props {
  projects: Project[];
  onToast: (type: 'ok' | 'err', text: string) => void;
}

interface DiscoveredMysqlDb {
  name: string;
  tableCount: number;
  sizeBytes: number;
  alreadyImported: boolean;
}

interface DiscoveredProjectDb {
  name: string;
  engine: 'MYSQL' | 'SQLITE';
  projectId: number;
  projectName: string;
  filePath?: string;
  sizeBytes: number;
  sourceHint: string;
  alreadyImported: boolean;
}

export default function DatabaseManagerTab({ projects, onToast }: Props) {
  const [databases, setDatabases] = useState<ManagedDatabase[]>([]);
  const [mysqlConfigured, setMysqlConfigured] = useState(false);
  const [name, setName] = useState('');
  const [engine, setEngine] = useState<'MYSQL' | 'SQLITE'>('SQLITE');
  const [projectId, setProjectId] = useState<string>('');
  const [creating, setCreating] = useState(false);
  const [createdConn, setCreatedConn] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Discovery state
  const [discovering, setDiscovering] = useState(false);
  const [discoveredMysql, setDiscoveredMysql] = useState<DiscoveredMysqlDb[] | null>(null);
  const [discoveredProj, setDiscoveredProj] = useState<DiscoveredProjectDb[] | null>(null);
  const [exploringDb, setExploringDb] = useState<ManagedDatabase | null>(null);

  async function loadDatabases() {
    try {
      const data = await apiFetch<{
        mysqlConfigured: boolean;
        databases: ManagedDatabase[];
      }>('/api/databases');
      setMysqlConfigured(data.mysqlConfigured);
      setDatabases(data.databases);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore caricamento database');
    }
  }

  useEffect(() => {
    loadDatabases();
  }, []);

  async function handleDiscover() {
    setDiscovering(true);
    try {
      const data = await apiFetch<{
        mysqlConfigured: boolean;
        mysqlDatabases: DiscoveredMysqlDb[];
        projectDatabases: DiscoveredProjectDb[];
      }>('/api/databases/discover');
      setMysqlConfigured(data.mysqlConfigured);
      setDiscoveredMysql(data.mysqlDatabases);
      setDiscoveredProj(data.projectDatabases);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore scansione database');
    } finally {
      setDiscovering(false);
    }
  }

  async function handleImport(payload: {
    name: string;
    engine: 'MYSQL' | 'SQLITE';
    filePath?: string;
    projectId?: number | null;
  }) {
    try {
      await apiFetch('/api/databases/import', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onToast('ok', `Database "${payload.name}" importato nel pannello`);
      await Promise.all([loadDatabases(), handleDiscover()]);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore importazione DB');
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setCreatedConn(null);
    try {
      const res = await apiFetch<{
        database: ManagedDatabase;
        connectionString: string;
      }>('/api/databases', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          engine,
          projectId: projectId ? Number(projectId) : null,
        }),
      });
      setCreatedConn(res.connectionString);
      setName('');
      onToast('ok', `Database "${res.database.name}" (${res.database.engine}) creato`);
      await loadDatabases();
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore creazione database');
    } finally {
      setCreating(false);
    }
  }

  async function handleBackup(db: ManagedDatabase) {
    try {
      const token = getToken();
      const res = await fetch(`/api/databases/${db.id}/backup`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error || 'Errore download backup');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${db.name}.${db.engine === 'SQLITE' ? 'db' : 'sql.gz'}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore backup');
    }
  }

  async function handleDelete(db: ManagedDatabase) {
    const msg = db.isImported
      ? `Scollegare "${db.name}" dal pannello? (I dati sul server NON verranno cancellati)`
      : `Eliminare definitivamente il database "${db.name}"?`;
    if (!confirm(msg)) return;
    try {
      await apiFetch(`/api/databases/${db.id}`, { method: 'DELETE' });
      onToast('ok', db.isImported ? `"${db.name}" scollegato` : `Database "${db.name}" eliminato`);
      await loadDatabases();
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore eliminazione DB');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white">Gestione Database (MySQL & SQLite)</h2>
          <p className="text-xs text-slate-400">
            Crea nuovi DB leggeri oppure scopri e gestisci i database esistenti (anche di grandi
            dimensioni con backup streaming <code>.sql.gz</code>).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleDiscover}
            disabled={discovering}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-300 hover:bg-sky-500/25"
          >
            <Search className="w-3.5 h-3.5" />
            {discovering ? 'Scansione...' : 'Scopri DB esistenti'}
          </button>
          <span
            className={`text-xs px-2.5 py-1.5 rounded-lg border ${
              mysqlConfigured
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            {mysqlConfigured ? 'MySQL connesso' : 'MySQL non configurato'}
          </span>
        </div>
      </div>

      {/* Discovery results */}
      {(discoveredMysql !== null || discoveredProj !== null) && (
        <div className="rounded-2xl border border-sky-500/30 bg-slate-900/80 p-5 space-y-4">
          <h3 className="text-sm font-semibold text-sky-300">
            Database Rilevati sul VPS e nei Progetti
          </h3>

          {discoveredMysql && discoveredMysql.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs text-slate-400 font-medium">Server MySQL / MariaDB</div>
              <div className="grid gap-2 md:grid-cols-2">
                {discoveredMysql.map((db) => (
                  <div
                    key={db.name}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-mono text-white font-medium">{db.name}</div>
                      <div className="text-slate-400 font-mono">
                        {db.tableCount} tabelle • {formatBytes(db.sizeBytes)}
                      </div>
                    </div>
                    {db.alreadyImported ? (
                      <span className="text-[11px] text-emerald-400 font-medium">Già gestito</span>
                    ) : (
                      <button
                        onClick={() => handleImport({ name: db.name, engine: 'MYSQL' })}
                        className="px-2.5 py-1 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30"
                      >
                        Importa
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {discoveredProj && discoveredProj.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs text-slate-400 font-medium">
                Trovati nei Progetti (.env / file .sqlite)
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {discoveredProj.map((db, idx) => (
                  <div
                    key={`${db.name}-${idx}`}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-mono text-white font-medium truncate">
                        {db.name}{' '}
                        <span className="text-[10px] text-slate-400">({db.engine})</span>
                      </div>
                      <div className="text-slate-400 truncate">
                        {db.projectName} • {formatBytes(db.sizeBytes)}
                      </div>
                    </div>
                    {db.alreadyImported ? (
                      <span className="text-[11px] text-emerald-400 font-medium shrink-0">
                        Già gestito
                      </span>
                    ) : (
                      <button
                        onClick={() =>
                          handleImport({
                            name: db.name,
                            engine: db.engine,
                            filePath: db.filePath,
                            projectId: db.projectId,
                          })
                        }
                        className="px-2.5 py-1 rounded bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 shrink-0"
                      >
                        Importa
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {(!discoveredMysql || discoveredMysql.length === 0) &&
            (!discoveredProj || discoveredProj.length === 0) && (
              <p className="text-xs text-slate-500">
                Nessun database aggiuntivo rilevato. Importa prima i progetti nello Scanner o
                configura <code>MYSQL_ADMIN_URL</code> in <code>backend/.env</code>.
              </p>
            )}
        </div>
      )}

      {/* Create form */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 grid gap-4 md:grid-cols-4 items-end"
      >
        <div>
          <label className="block text-xs font-medium text-slate-400 mb-1">Nome Database</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="es. landing_leads"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
            required
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-400 mb-1">Motore</label>
          <select
            value={engine}
            onChange={(e) => setEngine(e.target.value as 'MYSQL' | 'SQLITE')}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            <option value="SQLITE">SQLite (file .db leggero)</option>
            <option value="MYSQL">MySQL (DB + Utente dedicato)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-400 mb-1">
            Progetto (opzionale)
          </label>
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            <option value="">Nessun collegamento</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          disabled={creating}
          className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold py-2 px-4 text-sm"
        >
          <Plus className="w-4 h-4" />
          {creating ? 'Creazione...' : 'Crea Database'}
        </button>
      </form>

      {createdConn && (
        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-emerald-300 mb-1">
              Stringa di connessione (DATABASE_URL):
            </div>
            <div className="text-xs font-mono text-white truncate">{createdConn}</div>
          </div>
          <button
            onClick={() => {
              navigator.clipboard.writeText(createdConn);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="shrink-0 flex items-center gap-1 text-xs px-3 py-1.5 rounded bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copiato' : 'Copia'}
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
          <Database className="w-4 h-4 text-violet-400" /> Database Gestiti ({databases.length})
        </h3>
        {databases.length === 0 ? (
          <p className="text-xs text-slate-500">Nessun database creato o importato finora.</p>
        ) : (
          <div className="space-y-2.5">
            {databases.map((db) => (
              <div
                key={db.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-medium text-white">{db.name}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[11px]">
                      {db.engine}
                    </span>
                    {db.isImported && (
                      <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono text-[10px]">
                        IMPORTATO
                      </span>
                    )}
                    <span className="text-slate-400 font-mono">{formatBytes(db.sizeBytes)}</span>
                  </div>
                  <div className="text-slate-400 font-mono mt-0.5">
                    {db.engine === 'SQLITE'
                      ? db.filePath
                      : `${db.username || 'server'}@${db.host}:${db.port}`}
                    {db.project ? ` • Progetto: ${db.project.name}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setExploringDb(db)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30"
                  >
                    <Table2 className="w-3.5 h-3.5" /> Tabelle / SQL
                  </button>
                  <button
                    onClick={() => handleBackup(db)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    <Download className="w-3.5 h-3.5" /> Backup
                  </button>
                  <button
                    onClick={() => handleDelete(db)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10"
                    title={db.isImported ? 'Scollega dal pannello' : 'Elimina database'}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {exploringDb && (
        <DbExplorerModal
          database={exploringDb}
          onClose={() => setExploringDb(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}
