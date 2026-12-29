import React, { useEffect, useState } from 'react';
import { Database, Plus, Trash2, Download, Copy, Check } from 'lucide-react';
import { apiFetch, getToken } from '../api/client';
import { formatBytes, type ManagedDatabase, type Project } from '../types';

interface Props {
  projects: Project[];
  onToast: (type: 'ok' | 'err', text: string) => void;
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
      a.download = `${db.name}.${db.engine === 'SQLITE' ? 'db' : 'sql'}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore backup');
    }
  }

  async function handleDelete(db: ManagedDatabase) {
    if (!confirm(`Eliminare definitivamente il database "${db.name}"?`)) return;
    try {
      await apiFetch(`/api/databases/${db.id}`, { method: 'DELETE' });
      onToast('ok', `Database "${db.name}" eliminato`);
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
            Crea piccoli database isolati per i tuoi progetti ed esporta backup in un clic.
          </p>
        </div>
        <span
          className={`text-xs px-2.5 py-1 rounded-full border ${
            mysqlConfigured
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
          }`}
        >
          {mysqlConfigured ? 'MySQL Admin connesso' : 'MySQL Admin non configurato (.env)'}
        </span>
      </div>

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
          <p className="text-xs text-slate-500">Nessun database creato finora.</p>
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
                    <span className="text-slate-400 font-mono">{formatBytes(db.sizeBytes)}</span>
                  </div>
                  <div className="text-slate-400 font-mono mt-0.5">
                    {db.engine === 'SQLITE'
                      ? db.filePath
                      : `${db.username}@${db.host}:${db.port}`}
                    {db.project ? ` • Progetto: ${db.project.name}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleBackup(db)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                  >
                    <Download className="w-3.5 h-3.5" /> Backup
                  </button>
                  <button
                    onClick={() => handleDelete(db)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10"
                    title="Elimina database"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
