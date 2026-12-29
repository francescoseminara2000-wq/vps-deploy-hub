import React, { useEffect, useState } from 'react';
import {
  UploadCloud,
  Server,
  FolderGit2,
  ExternalLink,
  RotateCcw,
  Trash2,
  RefreshCw,
  Terminal,
  FileCode2,
  Play,
  Square,
  LogOut,
  CheckCircle2,
  AlertCircle,
  HardDrive,
  Activity,
  KeyRound,
  Database,
  Settings2,
  FolderOpen,
  GitBranch,
} from 'lucide-react';
import { apiFetch, clearToken, getToken, setToken } from './api/client';
import { formatBytes, type Project, type VpsScanResult } from './types';
import SystemMonitorTab from './components/SystemMonitorTab';
import FtpManagerTab from './components/FtpManagerTab';
import DatabaseManagerTab from './components/DatabaseManagerTab';
import ProjectDetailModal from './components/ProjectDetailModal';
import FileManagerTab from './components/FileManagerTab';
import GitHubTab from './components/GitHubTab';
import TerminalTab from './components/TerminalTab';

type Tab =
  | 'system'
  | 'projects'
  | 'files'
  | 'github'
  | 'drop'
  | 'ftp'
  | 'databases'
  | 'scanner'
  | 'terminal';

export default function App() {
  const [authed, setAuthed] = useState<boolean>(Boolean(getToken()));
  const [email, setEmail] = useState('admin@localhost');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [tab, setTab] = useState<Tab>('system');
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);

  // Quick Drop state
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [dropName, setDropName] = useState('');
  const [dropSlug, setDropSlug] = useState('');
  const [dropType, setDropType] = useState<'SPA' | 'STATIC'>('SPA');
  const [deploying, setDeploying] = useState(false);
  const [deployFeedback, setDeployFeedback] = useState<string | null>(null);

  // Scanner state
  const [scanResult, setScanResult] = useState<VpsScanResult | null>(null);
  const [scanning, setScanning] = useState(false);

  // Modal state (Nginx config / PM2 logs)
  const [modalTitle, setModalTitle] = useState('');
  const [modalContent, setModalContent] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  function showToast(type: 'ok' | 'err', text: string) {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  }

  async function loadProjects() {
    setLoadingProjects(true);
    try {
      const data = await apiFetch<{ projects: Project[] }>('/api/projects');
      setProjects(data.projects);
    } catch (err) {
      if (!getToken()) setAuthed(false);
      showToast('err', err instanceof Error ? err.message : 'Errore caricamento progetti');
    } finally {
      setLoadingProjects(false);
    }
  }

  async function runScan() {
    setScanning(true);
    try {
      const data = await apiFetch<VpsScanResult>('/api/scanner/scan');
      setScanResult(data);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore scansione VPS');
    } finally {
      setScanning(false);
    }
  }

  async function handleAutoSyncVps() {
    setScanning(true);
    try {
      const res = await apiFetch<{
        projectsCreated: number;
        projectsUpdated: number;
        domainsAdded: number;
        databasesImported: number;
      }>('/api/scanner/sync-all', { method: 'POST' });
      showToast(
        'ok',
        `Sync completato: +${res.projectsCreated} progetti, ${res.projectsUpdated} aggiornati, +${res.databasesImported} DB`
      );
      await Promise.all([loadProjects(), runScan()]);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore auto-sync VPS');
    } finally {
      setScanning(false);
    }
  }

  useEffect(() => {
    if (authed) {
      loadProjects();
    }
  }, [authed]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    try {
      const data = await apiFetch<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setToken(data.token);
      setAuthed(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Login fallito');
    }
  }

  async function handleZipDeploy(e: React.FormEvent) {
    e.preventDefault();
    if (!zipFile) return;

    setDeploying(true);
    setDeployFeedback(null);
    try {
      const form = new FormData();
      form.append('archive', zipFile);
      if (dropName.trim()) form.append('name', dropName.trim());
      if (dropSlug.trim()) form.append('slug', dropSlug.trim());
      form.append('type', dropType);

      const res = await apiFetch<{
        project: Project;
        urls: { pathUrl: string; nipIoUrl: string };
        nginx: { message: string };
      }>('/api/projects/deploy-zip', {
        method: 'POST',
        body: form,
      });

      setDeployFeedback(
        `Deploy completato! URL: ${res.urls.pathUrl} | Host nip.io: ${res.urls.nipIoUrl}`
      );
      showToast('ok', `Progetto "${res.project.slug}" pubblicato`);
      setZipFile(null);
      setDropName('');
      setDropSlug('');
      await loadProjects();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore deploy ZIP');
    } finally {
      setDeploying(false);
    }
  }

  async function handleRollback(projectId: number, deploymentId: number) {
    try {
      await apiFetch(`/api/projects/${projectId}/rollback/${deploymentId}`, { method: 'POST' });
      showToast('ok', 'Rollback completato');
      await loadProjects();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore rollback');
    }
  }

  async function handlePm2(projectId: number, action: 'start' | 'stop' | 'restart') {
    try {
      const res = await apiFetch<{ ok: boolean; output: string }>(
        `/api/projects/${projectId}/pm2/${action}`,
        { method: 'POST' }
      );
      showToast(res.ok ? 'ok' : 'err', res.ok ? `PM2 ${action} eseguito` : res.output);
      await loadProjects();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore PM2');
    }
  }

  async function handleViewNginx(project: Project) {
    try {
      const data = await apiFetch<{ snippet: string }>(`/api/projects/${project.id}/nginx-config`);
      setModalTitle(`Configurazione Nginx — ${project.slug}`);
      setModalContent(data.snippet);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore lettura config');
    }
  }

  async function handleViewLogs(project: Project) {
    try {
      const data = await apiFetch<{ logs: string }>(`/api/projects/${project.id}/logs`);
      setModalTitle(`Log PM2 — ${project.pm2Name}`);
      setModalContent(data.logs || '(Nessun log disponibile)');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore lettura log');
    }
  }

  async function handleDelete(project: Project) {
    if (!confirm(`Rimuovere "${project.name}" dal pannello?`)) return;
    try {
      await apiFetch(`/api/projects/${project.id}`, { method: 'DELETE' });
      showToast('ok', 'Progetto rimosso dal pannello');
      await loadProjects();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore eliminazione');
    }
  }

  async function handleImportFolder(folder: VpsScanResult['folders'][number]) {
    const matchingPm2 = scanResult?.pm2Processes.find(
      (p) => p.cwd && p.cwd.startsWith(folder.path)
    );
    try {
      await apiFetch('/api/scanner/import', {
        method: 'POST',
        body: JSON.stringify({
          name: folder.name,
          slug: folder.name,
          type: folder.suggestedType,
          rootPath: folder.path,
          pm2Name: matchingPm2?.name,
          deployScript: folder.hasUpdateScript ? './update.sh' : undefined,
        }),
      });
      showToast('ok', `"${folder.name}" importato nel pannello`);
      setTab('projects');
      await loadProjects();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Errore importazione');
    }
  }

  if (!authed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl"
        >
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-400">
              <Server className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">VPS Deploy Hub</h1>
              <p className="text-xs text-slate-400">Mini-Netlify & Gestione VPS</p>
            </div>
          </div>

          {authError && (
            <div className="mb-4 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-sm text-red-300">
              {authError}
            </div>
          )}

          <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full mb-4 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            required
          />

          <label className="block text-xs font-medium text-slate-400 mb-1">Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full mb-6 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            required
          />

          <button
            type="submit"
            className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-2.5 text-sm transition"
          >
            Accedi al Pannello
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-emerald-500/15 text-emerald-400">
              <Server className="w-5 h-5" />
            </div>
            <span className="font-bold tracking-tight text-white">VPS Deploy Hub</span>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setTab('system')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                tab === 'system'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Activity className="w-4 h-4 text-emerald-400" />
              Risorse VPS
            </button>
            <button
              onClick={() => setTab('projects')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                tab === 'projects'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Progetti ({projects.length})
            </button>
            <button
              onClick={() => setTab('files')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                tab === 'files'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <FolderOpen className="w-4 h-4 text-amber-400" />
              File Manager
            </button>
            <button
              onClick={() => setTab('github')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                tab === 'github'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <GitBranch className="w-4 h-4 text-violet-400" />
              GitHub
            </button>
            <button
              onClick={() => setTab('drop')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                tab === 'drop'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <UploadCloud className="w-4 h-4" />
              Quick Drop
            </button>
            <button
              onClick={() => setTab('ftp')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                tab === 'ftp'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <KeyRound className="w-4 h-4" />
              SFTP
            </button>
            <button
              onClick={() => setTab('databases')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                tab === 'databases'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Database className="w-4 h-4" />
              Database
            </button>
            <button
              onClick={() => {
                setTab('scanner');
                if (!scanResult) runScan();
              }}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                tab === 'scanner'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <HardDrive className="w-4 h-4" />
              Scanner
            </button>
            <button
              onClick={() => setTab('terminal')}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-1.5 transition ${
                tab === 'terminal'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Terminal className="w-4 h-4" />
              Terminale
            </button>
          </nav>

          <button
            onClick={() => {
              clearToken();
              setAuthed(false);
            }}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            title="Esci"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm shadow-xl bg-slate-900 border-slate-700">
          {toast.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-400" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      <main className="max-w-6xl mx-auto px-4 py-8">
        {tab === 'system' && <SystemMonitorTab onToast={showToast} />}

        {/* TAB 1: PROJECTS */}
        {tab === 'projects' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">Progetti Gestiti</h2>
              <button
                onClick={loadProjects}
                disabled={loadingProjects}
                className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingProjects ? 'animate-spin' : ''}`} />
                Aggiorna
              </button>
            </div>

            {projects.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 p-12 text-center">
                <p className="text-slate-400 text-sm mb-4">
                  Nessun progetto ancora configurato. Carica uno ZIP con <b>Quick Drop</b> oppure
                  scansiona il VPS con <b>VPS Scanner</b>.
                </p>
                <div className="flex justify-center gap-3">
                  <button
                    onClick={() => setTab('drop')}
                    className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-medium text-sm"
                  >
                    Carica ZIP
                  </button>
                  <button
                    onClick={() => {
                      setTab('scanner');
                      runScan();
                    }}
                    className="px-4 py-2 rounded-lg border border-slate-700 text-slate-200 text-sm"
                  >
                    Scansiona VPS
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {projects.map((p) => {
                  const liveDep = p.deployments.find((d) => d.status === 'LIVE');
                  return (
                    <div
                      key={p.id}
                      className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-semibold text-white">{p.name}</h3>
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                                {p.type}
                              </span>
                            </div>
                            <p className="text-xs text-slate-400 font-mono mt-1">{p.rootPath}</p>
                          </div>
                          <span
                            className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                              p.status === 'ACTIVE'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {p.status}
                          </span>
                        </div>

                        {/* URLs */}
                        <div className="mt-4 space-y-1.5 text-xs">
                          <a
                            href={`${window.location.origin}/sites/${p.slug}/`}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1.5 text-emerald-400 hover:underline font-mono"
                          >
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            {`${window.location.origin}/sites/${p.slug}/`}
                          </a>
                          <a
                            href={p.urls.nipIoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1.5 text-sky-400 hover:underline font-mono truncate"
                          >
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            {p.urls.nipIoUrl}
                          </a>
                        </div>

                        {/* Deployments / Rollback */}
                        {p.deployments.length > 0 && (
                          <div className="mt-4 pt-3 border-t border-slate-800/80">
                            <div className="text-xs text-slate-400 mb-2 flex justify-between">
                              <span>
                                Release attiva:{' '}
                                <b className="text-slate-200">
                                  v{liveDep?.version ?? p.deployments[0].version}
                                </b>{' '}
                                ({formatBytes(liveDep?.sizeBytes ?? 0)})
                              </span>
                              <span>{p.deployments.length} versioni</span>
                            </div>
                            {p.deployments.length > 1 && (
                              <div className="flex flex-wrap gap-1.5">
                                {p.deployments
                                  .filter((d) => d.status !== 'LIVE')
                                  .slice(0, 3)
                                  .map((d) => (
                                    <button
                                      key={d.id}
                                      onClick={() => handleRollback(p.id, d.id)}
                                      className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      Rollback v{d.version}
                                    </button>
                                  ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800">
                        {p.pm2Name && (
                          <>
                            <button
                              onClick={() => handlePm2(p.id, 'restart')}
                              className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Restart
                            </button>
                            <button
                              onClick={() => handlePm2(p.id, p.status === 'ACTIVE' ? 'stop' : 'start')}
                              className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                            >
                              {p.status === 'ACTIVE' ? (
                                <>
                                  <Square className="w-3.5 h-3.5" /> Stop
                                </>
                              ) : (
                                <>
                                  <Play className="w-3.5 h-3.5" /> Start
                                </>
                              )}
                            </button>
                            <button
                              onClick={() => handleViewLogs(p)}
                              className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                            >
                              <Terminal className="w-3.5 h-3.5" /> Log
                            </button>
                          </>
                        )}

                        <button
                          onClick={() => handleViewNginx(p)}
                          className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                        >
                          <FileCode2 className="w-3.5 h-3.5" /> Nginx
                        </button>

                        <button
                          onClick={() => setSelectedProject(p)}
                          className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30"
                        >
                          <Settings2 className="w-3.5 h-3.5" /> Gestisci
                        </button>

                        <button
                          onClick={() => handleDelete(p)}
                          className="ml-auto p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-red-500/10"
                          title="Rimuovi dal pannello"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: QUICK DROP */}
        {tab === 'drop' && (
          <form
            onSubmit={handleZipDeploy}
            className="max-w-2xl mx-auto rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-5"
          >
            <div>
              <h2 className="text-lg font-semibold text-white">Quick Drop — Deploy Rapido ZIP</h2>
              <p className="text-xs text-slate-400 mt-1">
                Carica un archivio <code>.zip</code> con i file statici o la cartella{' '}
                <code>dist/</code> compilata. Verrà pubblicato subito su <code>/sites/&lt;slug&gt;</code>{' '}
                e <code>&lt;slug&gt;.&lt;IP&gt;.nip.io</code>.
              </p>
            </div>

            <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-700 hover:border-emerald-500/60 bg-slate-950/60 p-8 cursor-pointer transition">
              <UploadCloud className="w-10 h-10 text-emerald-400 mb-3" />
              <span className="text-sm font-medium text-slate-200">
                {zipFile ? zipFile.name : 'Clicca per selezionare un file .zip'}
              </span>
              <span className="text-xs text-slate-500 mt-1">
                {zipFile ? formatBytes(zipFile.size) : 'Max 100 MB (HTML, CSS, JS, build Vite/React)'}
              </span>
              <input
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setZipFile(f);
                  if (f && !dropName) {
                    const base = f.name.replace(/\.zip$/i, '');
                    setDropName(base);
                    setDropSlug(base.toLowerCase().replace(/[^a-z0-9-]+/g, '-'));
                  }
                }}
              />
            </label>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Nome Progetto
                </label>
                <input
                  type="text"
                  value={dropName}
                  onChange={(e) => setDropName(e.target.value)}
                  placeholder="es. Landing Cliente"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Slug URL (opzionale)
                </label>
                <input
                  type="text"
                  value={dropSlug}
                  onChange={(e) => setDropSlug(e.target.value)}
                  placeholder="es. landing-cliente"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">Modalità</label>
              <div className="flex gap-3">
                {(['SPA', 'STATIC'] as const).map((mode) => (
                  <button
                    type="button"
                    key={mode}
                    onClick={() => setDropType(mode)}
                    className={`px-4 py-2 rounded-lg text-xs font-medium border transition ${
                      dropType === mode
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'border-slate-700 text-slate-400 hover:text-white'
                    }`}
                  >
                    {mode === 'SPA' ? 'SPA (React/Vite fallback index.html)' : 'Statico HTML puro'}
                  </button>
                ))}
              </div>
            </div>

            {deployFeedback && (
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-300 font-mono">
                {deployFeedback}
              </div>
            )}

            <button
              type="submit"
              disabled={!zipFile || deploying}
              className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold py-2.5 text-sm transition"
            >
              {deploying ? 'Estrazione e pubblicazione in corso...' : 'Pubblica Progetto'}
            </button>
          </form>
        )}

        {/* TAB 3: VPS SCANNER */}
        {tab === 'scanner' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-white">VPS Scanner</h2>
                <p className="text-xs text-slate-400">
                  Rileva cartelle in <code>{scanResult?.scanRoot || '/var/www'}</code>, processi
                  PM2 e siti Nginx attivi.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleAutoSyncVps}
                  disabled={scanning}
                  className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  Auto-Intercetta Tutto il VPS
                </button>
                <button
                  onClick={runScan}
                  disabled={scanning}
                  className="flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-sky-500 text-slate-950 font-semibold"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  Scansiona Ora
                </button>
              </div>
            </div>

            {scanResult && (
              <div className="grid gap-6 md:grid-cols-2">
                {/* Folders */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
                  <h3 className="font-semibold text-white text-sm mb-3 flex items-center gap-2">
                    <FolderGit2 className="w-4 h-4 text-sky-400" />
                    Cartelle in {scanResult.scanRoot}
                  </h3>
                  {!scanResult.scanRootExists ? (
                    <p className="text-xs text-slate-500">
                      La directory {scanResult.scanRoot} non esiste in questo ambiente.
                    </p>
                  ) : scanResult.folders.length === 0 ? (
                    <p className="text-xs text-slate-500">Nessun progetto trovato.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {scanResult.folders.map((f) => (
                        <div
                          key={f.path}
                          className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                        >
                          <div>
                            <div className="text-sm font-medium text-white">{f.name}</div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {f.suggestedType} {f.hasUpdateScript ? '• update.sh' : ''}
                            </div>
                          </div>
                          <button
                            onClick={() => handleImportFolder(f)}
                            className="text-xs px-3 py-1.5 rounded-lg bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 border border-sky-500/30"
                          >
                            Importa
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* PM2 & Nginx */}
                <div className="space-y-6">
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
                    <h3 className="font-semibold text-white text-sm mb-3">
                      Processi PM2 ({scanResult.pm2Processes.length})
                    </h3>
                    {!scanResult.pm2Available ? (
                      <p className="text-xs text-slate-500">PM2 non rilevato su questo host.</p>
                    ) : (
                      <div className="space-y-2">
                        {scanResult.pm2Processes.map((proc) => (
                          <div
                            key={proc.pm_id}
                            className="flex items-center justify-between text-xs rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                          >
                            <span className="font-mono text-white">{proc.name}</span>
                            <span className="text-emerald-400">{proc.status}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
                    <h3 className="font-semibold text-white text-sm mb-3">
                      Siti Nginx Attivi ({scanResult.nginxSites.length})
                    </h3>
                    {scanResult.nginxSites.length === 0 ? (
                      <p className="text-xs text-slate-500">Nessun vhost Nginx trovato.</p>
                    ) : (
                      <div className="space-y-2">
                        {scanResult.nginxSites.map((s) => (
                          <div
                            key={s.file}
                            className="text-xs rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
                          >
                            <div className="font-mono text-white">{s.file}</div>
                            <div className="text-slate-400 truncate">
                              {s.serverNames.join(', ')}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'files' && <FileManagerTab onToast={showToast} />}
        {tab === 'github' && (
          <GitHubTab projects={projects} onReloadProjects={loadProjects} onToast={showToast} />
        )}
        {tab === 'ftp' && <FtpManagerTab projects={projects} onToast={showToast} />}
        {tab === 'databases' && <DatabaseManagerTab projects={projects} onToast={showToast} />}
        {tab === 'terminal' && <TerminalTab onToast={showToast} />}
      </main>

      {selectedProject && (
        <ProjectDetailModal
          project={selectedProject}
          onClose={() => setSelectedProject(null)}
          onToast={showToast}
        />
      )}

      {/* Modal */}
      {modalContent !== null && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-white text-sm">{modalTitle}</h3>
              <button
                onClick={() => setModalContent(null)}
                className="text-xs px-2.5 py-1 rounded bg-slate-800 text-slate-300 hover:text-white"
              >
                Chiudi
              </button>
            </div>
            <pre className="max-h-[65vh] overflow-auto rounded-xl bg-slate-950 p-4 text-xs font-mono text-emerald-300 border border-slate-800">
              {modalContent}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
