import React, { useEffect, useState } from 'react';
import { GitBranch, GitCommit, RefreshCw, Plus, Copy, Check } from 'lucide-react';
import { apiFetch } from '../api/client';
import type { Project } from '../types';

interface Props {
  projects: Project[];
  onReloadProjects: () => Promise<void>;
  onToast: (type: 'ok' | 'err', text: string) => void;
}

interface GitStatusResponse {
  git: {
    isGit: boolean;
    branch?: string;
    remoteUrl?: string;
    dirtyCount?: number;
    commits?: Array<{ hash: string; message: string; author: string; date: string }>;
  };
  webhookUrl: string;
  webhookSecret: string;
  buildCommand?: string | null;
}

export default function GitHubTab({ projects, onReloadProjects, onToast }: Props) {
  const [repoUrl, setRepoUrl] = useState('');
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('main');
  const [token, setToken] = useState('');
  const [buildCommand, setBuildCommand] = useState('npm install && npm run build');
  const [pm2Name, setPm2Name] = useState('');
  const [cloning, setCloning] = useState(false);

  const [selectedId, setSelectedId] = useState<number>(projects[0]?.id || 0);
  const [gitInfo, setGitInfo] = useState<GitStatusResponse | null>(null);
  const [pullOutput, setPullOutput] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId && projects.length > 0) {
      setSelectedId(projects[0].id);
    }
  }, [projects, selectedId]);

  async function loadGitStatus(id = selectedId) {
    if (!id) return;
    try {
      const data = await apiFetch<GitStatusResponse>(`/api/github/projects/${id}/status`);
      setGitInfo(data);
    } catch {
      setGitInfo(null);
    }
  }

  useEffect(() => {
    if (selectedId) loadGitStatus(selectedId);
  }, [selectedId]);

  async function handleClone(e: React.FormEvent) {
    e.preventDefault();
    if (!repoUrl.trim()) return;
    setCloning(true);
    try {
      const res = await apiFetch<{ project: Project }>('/api/github/clone', {
        method: 'POST',
        body: JSON.stringify({
          repoUrl: repoUrl.trim(),
          name: name.trim() || undefined,
          branch: branch.trim() || 'main',
          token: token.trim() || undefined,
          buildCommand: buildCommand.trim() || undefined,
          pm2Name: pm2Name.trim() || undefined,
        }),
      });
      onToast('ok', `Repository "${res.project.name}" clonato su VPS`);
      setRepoUrl('');
      setName('');
      setToken('');
      await onReloadProjects();
      setSelectedId(res.project.id);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore clone GitHub');
    } finally {
      setCloning(false);
    }
  }

  async function handlePullDeploy() {
    if (!selectedId) return;
    setPulling(true);
    setPullOutput(null);
    try {
      const res = await apiFetch<{ ok: boolean; output: string }>(
        `/api/github/projects/${selectedId}/pull`,
        { method: 'POST' }
      );
      setPullOutput(res.output);
      onToast(res.ok ? 'ok' : 'err', res.ok ? 'Pull & Deploy completato' : 'Errore durante pull');
      await loadGitStatus(selectedId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore pull';
      setPullOutput(msg);
      onToast('err', msg);
    } finally {
      setPulling(false);
    }
  }

  function copyText(key: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-white">Integrazione GitHub & Auto-Deploy</h2>
        <p className="text-xs text-slate-400">
          Clona repository GitHub direttamente in <code>/var/www</code>, aggiorna con{' '}
          <code>git pull</code> in 1 clic o configura il Webhook per il deploy automatico ad ogni{' '}
          <code>git push</code>.
        </p>
      </div>

      {/* Clone form */}
      <form
        onSubmit={handleClone}
        className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4"
      >
        <h3 className="text-sm font-semibold text-white flex items-center gap-2">
          <Plus className="w-4 h-4 text-emerald-400" /> Clona Nuovo Progetto da GitHub
        </h3>
        <div className="grid gap-3 md:grid-cols-3">
          <input
            type="text"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://github.com/utente/repo.git"
            className="md:col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white font-mono"
            required
          />
          <input
            type="text"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="Branch (es. main)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white font-mono"
          />
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome progetto (opzionale)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
          />
          <input
            type="text"
            value={buildCommand}
            onChange={(e) => setBuildCommand(e.target.value)}
            placeholder="Comando build (opzionale)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white font-mono"
          />
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Token PAT (solo se repo privato)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white font-mono"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={pm2Name}
            onChange={(e) => setPm2Name(e.target.value)}
            placeholder="Nome processo PM2 da riavviare (opzionale)"
            className="w-72 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white font-mono"
          />
          <button
            type="submit"
            disabled={cloning}
            className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
          >
            {cloning ? 'Clonazione...' : 'Clona sul VPS'}
          </button>
        </div>
      </form>

      {/* Project Git Status + Pull + Webhook */}
      {projects.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-400">Progetto:</label>
              <select
                value={selectedId}
                onChange={(e) => {
                  setSelectedId(Number(e.target.value));
                  setPullOutput(null);
                }}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.rootPath})
                  </option>
                ))}
              </select>
            </div>
            <button
              onClick={handlePullDeploy}
              disabled={pulling || !gitInfo?.git.isGit}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pulling ? 'animate-spin' : ''}`} />
              {pulling ? 'Aggiornamento...' : 'Pull & Aggiorna da GitHub'}
            </button>
          </div>

          {gitInfo && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2 text-xs">
                <div className="font-semibold text-white flex items-center gap-1.5">
                  <GitBranch className="w-4 h-4 text-emerald-400" /> Stato Repository
                </div>
                {!gitInfo.git.isGit ? (
                  <p className="text-slate-500">Questa cartella non è un repository Git.</p>
                ) : (
                  <>
                    <div className="font-mono text-slate-300">
                      Branch: <b className="text-emerald-300">{gitInfo.git.branch}</b> • File
                      modificati: {gitInfo.git.dirtyCount}
                    </div>
                    <div className="font-mono text-slate-400 truncate">
                      Remote: {gitInfo.git.remoteUrl}
                    </div>
                    <div className="pt-2 space-y-1.5">
                      {gitInfo.git.commits?.map((c) => (
                        <div key={c.hash} className="flex items-center gap-2 text-[11px]">
                          <GitCommit className="w-3 h-3 text-slate-500 shrink-0" />
                          <span className="font-mono text-sky-300">{c.hash}</span>
                          <span className="text-slate-200 truncate">{c.message}</span>
                          <span className="text-slate-500 ml-auto shrink-0">{c.date}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2.5 text-xs">
                <div className="font-semibold text-white">Webhook Auto-Deploy (GitHub)</div>
                <p className="text-slate-400">
                  Aggiungi questo Webhook in <i>GitHub → Settings → Webhooks</i> (Content type:{' '}
                  <code>application/json</code>):
                </p>
                <div className="flex items-center justify-between gap-2 rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-emerald-300">
                  <span className="truncate">
                    {window.location.origin}
                    {gitInfo.webhookUrl}
                  </span>
                  <button
                    onClick={() =>
                      copyText('url', `${window.location.origin}${gitInfo.webhookUrl}`)
                    }
                    className="shrink-0 text-slate-400 hover:text-white"
                  >
                    {copiedKey === 'url' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 rounded bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-amber-300">
                  <span className="truncate">Secret: {gitInfo.webhookSecret}</span>
                  <button
                    onClick={() => copyText('sec', gitInfo.webhookSecret)}
                    className="shrink-0 text-slate-400 hover:text-white"
                  >
                    {copiedKey === 'sec' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {pullOutput !== null && (
            <pre className="max-h-72 overflow-auto rounded-xl bg-slate-950 p-4 text-xs font-mono text-emerald-300 border border-slate-800">
              {pullOutput}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
