import React, { useEffect, useState } from 'react';
import {
  Folder,
  FileText,
  Upload,
  Trash2,
  Save,
  Play,
  ArrowLeft,
  X,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatBytes, type Project } from '../types';

interface Props {
  project: Project;
  onClose: () => void;
  onToast: (type: 'ok' | 'err', text: string) => void;
}

interface FileEntry {
  name: string;
  isDirectory: boolean;
  sizeBytes: number;
  mtime: string;
}

export default function ProjectDetailModal({ project, onClose, onToast }: Props) {
  const [section, setSection] = useState<'files' | 'env' | 'deploy'>('files');

  // File explorer state
  const [subpath, setSubpath] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);

  // .env editor state
  const [envPath, setEnvPath] = useState('');
  const [envContent, setEnvContent] = useState('');
  const [restartOnSave, setRestartOnSave] = useState(Boolean(project.pm2Name));
  const [savingEnv, setSavingEnv] = useState(false);

  // Deploy script state
  const [deployOutput, setDeployOutput] = useState<string | null>(null);
  const [runningDeploy, setRunningDeploy] = useState(false);

  async function loadFiles(targetSubpath = subpath) {
    setLoadingFiles(true);
    try {
      const data = await apiFetch<{ subpath: string; entries: FileEntry[] }>(
        `/api/projects/${project.id}/files?subpath=${encodeURIComponent(targetSubpath)}`
      );
      setSubpath(data.subpath);
      setEntries(data.entries);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore lettura file');
    } finally {
      setLoadingFiles(false);
    }
  }

  async function loadEnv() {
    try {
      const data = await apiFetch<{ envPath: string; content: string }>(
        `/api/projects/${project.id}/env`
      );
      setEnvPath(data.envPath);
      setEnvContent(data.content);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore lettura .env');
    }
  }

  useEffect(() => {
    loadFiles('');
    loadEnv();
  }, [project.id]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    form.append('subpath', subpath);
    try {
      await apiFetch(`/api/projects/${project.id}/files/upload`, {
        method: 'POST',
        body: form,
      });
      onToast('ok', `File "${file.name}" caricato`);
      await loadFiles(subpath);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore upload file');
    }
  }

  async function handleDeleteFile(entry: FileEntry) {
    const rel = subpath ? `${subpath}/${entry.name}` : entry.name;
    if (!confirm(`Eliminare "${rel}"?`)) return;
    try {
      await apiFetch(
        `/api/projects/${project.id}/files?path=${encodeURIComponent(rel)}`,
        { method: 'DELETE' }
      );
      onToast('ok', 'Elemento eliminato');
      await loadFiles(subpath);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore eliminazione');
    }
  }

  async function handleSaveEnv() {
    setSavingEnv(true);
    try {
      await apiFetch(`/api/projects/${project.id}/env`, {
        method: 'PUT',
        body: JSON.stringify({ content: envContent, restartPm2: restartOnSave }),
      });
      onToast('ok', '.env salvato con successo');
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore salvataggio .env');
    } finally {
      setSavingEnv(false);
    }
  }

  async function handleRunDeploy() {
    setRunningDeploy(true);
    setDeployOutput(null);
    try {
      const res = await apiFetch<{ ok: boolean; output: string }>(
        `/api/projects/${project.id}/run-update`,
        { method: 'POST' }
      );
      setDeployOutput(res.output || 'Script completato.');
      onToast('ok', 'Script di deploy completato');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore esecuzione script';
      setDeployOutput(msg);
      onToast('err', msg);
    } finally {
      setRunningDeploy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-white">{project.name}</h3>
            <p className="text-xs text-slate-400 font-mono">{project.rootPath}</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="px-5 pt-3 border-b border-slate-800 flex gap-2">
          <button
            onClick={() => setSection('files')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition ${
              section === 'files'
                ? 'border-emerald-400 text-emerald-300'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            File Explorer
          </button>
          <button
            onClick={() => setSection('env')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition ${
              section === 'env'
                ? 'border-emerald-400 text-emerald-300'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            Variabili .env
          </button>
          {project.deployScript && (
            <button
              onClick={() => setSection('deploy')}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition ${
                section === 'deploy'
                  ? 'border-emerald-400 text-emerald-300'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Script Deploy ({project.deployScript})
            </button>
          )}
        </div>

        {/* Content */}
        <div className="p-5 overflow-auto flex-1">
          {section === 'files' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-mono text-slate-300">
                  {subpath && (
                    <button
                      onClick={() => {
                        const parent = subpath.split('/').slice(0, -1).join('/');
                        loadFiles(parent);
                      }}
                      className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Su
                    </button>
                  )}
                  <span>/{subpath}</span>
                </div>
                <label className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 cursor-pointer hover:bg-emerald-500/25">
                  <Upload className="w-3.5 h-3.5" /> Carica File
                  <input type="file" className="hidden" onChange={handleFileUpload} />
                </label>
              </div>

              {loadingFiles ? (
                <p className="text-xs text-slate-400">Caricamento...</p>
              ) : entries.length === 0 ? (
                <p className="text-xs text-slate-500">Cartella vuota.</p>
              ) : (
                <div className="divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-950/60">
                  {entries.map((entry) => (
                    <div
                      key={entry.name}
                      className="flex items-center justify-between px-3 py-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.isDirectory) {
                            loadFiles(subpath ? `${subpath}/${entry.name}` : entry.name);
                          }
                        }}
                        className={`flex items-center gap-2 font-mono ${
                          entry.isDirectory
                            ? 'text-sky-300 hover:underline cursor-pointer'
                            : 'text-slate-200 cursor-default'
                        }`}
                      >
                        {entry.isDirectory ? (
                          <Folder className="w-4 h-4 text-sky-400" />
                        ) : (
                          <FileText className="w-4 h-4 text-slate-400" />
                        )}
                        {entry.name}
                      </button>
                      <div className="flex items-center gap-3">
                        <span className="text-slate-500 font-mono">
                          {entry.isDirectory ? 'DIR' : formatBytes(entry.sizeBytes)}
                        </span>
                        <button
                          onClick={() => handleDeleteFile(entry)}
                          className="text-slate-500 hover:text-red-400"
                          title="Elimina"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {section === 'env' && (
            <div className="space-y-3">
              <div className="text-xs text-slate-400 font-mono">File: {envPath}</div>
              <textarea
                value={envContent}
                onChange={(e) => setEnvContent(e.target.value)}
                rows={12}
                placeholder="PORT=3001&#10;DATABASE_URL=..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs font-mono text-emerald-300 focus:border-emerald-500 focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                {project.pm2Name ? (
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={restartOnSave}
                      onChange={(e) => setRestartOnSave(e.target.checked)}
                    />
                    Riavvia processo PM2 ({project.pm2Name}) dopo il salvataggio
                  </label>
                ) : (
                  <span />
                )}
                <button
                  onClick={handleSaveEnv}
                  disabled={savingEnv}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingEnv ? 'Salvataggio...' : 'Salva .env'}
                </button>
              </div>
            </div>
          )}

          {section === 'deploy' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-300">
                  Esegue <code>bash {project.deployScript}</code> nella cartella del progetto.
                </p>
                <button
                  onClick={handleRunDeploy}
                  disabled={runningDeploy}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
                >
                  <Play className="w-3.5 h-3.5" />
                  {runningDeploy ? 'Esecuzione...' : 'Esegui Deploy'}
                </button>
              </div>
              {deployOutput !== null && (
                <pre className="max-h-80 overflow-auto rounded-xl bg-slate-950 p-4 text-xs font-mono text-emerald-300 border border-slate-800">
                  {deployOutput}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
