import React, { useEffect, useState } from 'react';
import { KeyRound, Plus, Trash2, Copy, Check } from 'lucide-react';
import { apiFetch } from '../api/client';
import type { FtpAccount, Project } from '../types';

interface Props {
  projects: Project[];
  onToast: (type: 'ok' | 'err', text: string) => void;
}

export default function FtpManagerTab({ projects, onToast }: Props) {
  const [accounts, setAccounts] = useState<FtpAccount[]>([]);
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState(22);
  const [projectId, setProjectId] = useState<number>(projects[0]?.id || 0);
  const [username, setUsername] = useState('');
  const [creating, setCreating] = useState(false);
  const [newCreds, setNewCreds] = useState<{
    host: string;
    port: number;
    username: string;
    password: string;
    remotePath: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  async function loadAccounts() {
    try {
      const data = await apiFetch<{ host: string; port: number; accounts: FtpAccount[] }>(
        '/api/ftp'
      );
      setHost(data.host);
      setPort(data.port);
      setAccounts(data.accounts);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore caricamento SFTP');
    }
  }

  useEffect(() => {
    loadAccounts();
  }, []);

  useEffect(() => {
    if (!projectId && projects.length > 0) {
      setProjectId(projects[0].id);
    }
  }, [projects, projectId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!projectId) return;
    setCreating(true);
    try {
      const res = await apiFetch<{
        credentials: {
          host: string;
          port: number;
          username: string;
          password: string;
          remotePath: string;
        };
      }>('/api/ftp', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          username: username.trim() || undefined,
        }),
      });
      setNewCreds(res.credentials);
      setUsername('');
      onToast('ok', `Account SFTP "${res.credentials.username}" creato`);
      await loadAccounts();
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore creazione SFTP');
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(acc: FtpAccount) {
    if (!confirm(`Eliminare l'account SFTP "${acc.username}"?`)) return;
    try {
      await apiFetch(`/api/ftp/${acc.id}`, { method: 'DELETE' });
      onToast('ok', 'Account SFTP eliminato');
      await loadAccounts();
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore eliminazione SFTP');
    }
  }

  function copyCreds() {
    if (!newCreds) return;
    const text = `Host: sftp://${newCreds.host}\nPorta: ${newCreds.port}\nUsername: ${newCreds.username}\nPassword: ${newCreds.password}\nCartella: ${newCreds.remotePath}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">Accessi SFTP (FileZilla / Deploy Rapido)</h2>
        <p className="text-xs text-slate-400">
          Crea credenziali SFTP isolate sulla porta <code>{port}</code> (<code>{host}</code>) per
          caricare file direttamente nelle cartelle dei progetti.
        </p>
      </div>

      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 grid gap-4 md:grid-cols-3 items-end"
      >
        <div>
          <label className="block text-xs font-medium text-slate-400 mb-1">Progetto</label>
          <select
            value={projectId}
            onChange={(e) => setProjectId(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            required
          >
            {projects.length === 0 && <option value={0}>Nessun progetto disponibile</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.slug})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-400 mb-1">
            Suffisso Username (opzionale)
          </label>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="es. cliente1 -> hub_cliente1"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
          />
        </div>

        <button
          type="submit"
          disabled={creating || projects.length === 0}
          className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold py-2 px-4 text-sm"
        >
          <Plus className="w-4 h-4" />
          {creating ? 'Creazione...' : 'Crea Account SFTP'}
        </button>
      </form>

      {newCreds && (
        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-emerald-300">
              Credenziali SFTP generate (salva la password ora)
            </span>
            <button
              onClick={copyCreds}
              className="flex items-center gap-1 text-xs px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiato' : 'Copia tutto'}
            </button>
          </div>
          <div className="grid sm:grid-cols-2 gap-2 text-xs font-mono text-slate-200">
            <div>Host: sftp://{newCreds.host}</div>
            <div>Porta: {newCreds.port}</div>
            <div>Username: {newCreds.username}</div>
            <div>Password: {newCreds.password}</div>
            <div className="sm:col-span-2">Percorso: {newCreds.remotePath}</div>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-emerald-400" /> Account SFTP Attivi ({accounts.length})
        </h3>
        {accounts.length === 0 ? (
          <p className="text-xs text-slate-500">Nessun account SFTP creato.</p>
        ) : (
          <div className="space-y-2.5">
            {accounts.map((acc) => (
              <div
                key={acc.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs"
              >
                <div>
                  <div className="font-mono text-sm text-white font-medium">{acc.username}</div>
                  <div className="text-slate-400 font-mono mt-0.5">
                    {acc.project?.name} • {acc.homeDir}
                  </div>
                </div>
                <button
                  onClick={() => handleDelete(acc)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10"
                  title="Elimina account SFTP"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
