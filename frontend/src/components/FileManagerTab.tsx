import React, { useEffect, useState } from 'react';
import {
  Folder,
  FileText,
  Upload,
  Download,
  Trash2,
  FolderPlus,
  ArrowUp,
  Save,
  X,
  Edit3,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, getToken } from '../api/client';
import { formatBytes } from '../types';

interface Props {
  onToast: (type: 'ok' | 'err', text: string) => void;
}

interface FsEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  isSymlink: boolean;
  sizeBytes: number;
  mtime: string;
}

export default function FileManagerTab({ onToast }: Props) {
  const [currentPath, setCurrentPath] = useState('/var/www');
  const [pathInput, setPathInput] = useState('/var/www');
  const [parentPath, setParentPath] = useState<string | null>('/var');
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(false);

  // Text editor modal
  const [editingFile, setEditingFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [savingFile, setSavingFile] = useState(false);

  async function loadDir(target = currentPath) {
    setLoading(true);
    try {
      const data = await apiFetch<{
        currentPath: string;
        parentPath: string | null;
        entries: FsEntry[];
      }>(`/api/files/list?path=${encodeURIComponent(target)}`);
      setCurrentPath(data.currentPath);
      setPathInput(data.currentPath);
      setParentPath(data.parentPath);
      setEntries(data.entries);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore lettura directory');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDir('/var/www');
  }, []);

  async function handleOpenFile(entry: FsEntry) {
    if (entry.isDirectory) {
      loadDir(entry.path);
      return;
    }
    try {
      const data = await apiFetch<{ path: string; content: string }>(
        `/api/files/read?path=${encodeURIComponent(entry.path)}`
      );
      setEditingFile(data.path);
      setFileContent(data.content);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Impossibile aprire file');
    }
  }

  async function handleSaveFile() {
    if (!editingFile) return;
    setSavingFile(true);
    try {
      await apiFetch('/api/files/write', {
        method: 'PUT',
        body: JSON.stringify({ path: editingFile, content: fileContent }),
      });
      onToast('ok', 'File salvato');
      setEditingFile(null);
      await loadDir(currentPath);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore salvataggio');
    } finally {
      setSavingFile(false);
    }
  }

  async function handleMkdir() {
    const name = prompt('Nome nuova cartella:');
    if (!name?.trim()) return;
    const target = `${currentPath.replace(/\/$/, '')}/${name.trim()}`;
    try {
      await apiFetch('/api/files/mkdir', {
        method: 'POST',
        body: JSON.stringify({ path: target }),
      });
      onToast('ok', 'Cartella creata');
      await loadDir(currentPath);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore creazione cartella');
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    form.append('dir', currentPath);
    try {
      await apiFetch('/api/files/upload', { method: 'POST', body: form });
      onToast('ok', `"${file.name}" caricato in ${currentPath}`);
      await loadDir(currentPath);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore upload');
    }
  }

  async function handleDownload(entry: FsEntry) {
    const token = getToken();
    const res = await fetch(`/api/files/download?path=${encodeURIComponent(entry.path)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      onToast('err', 'Errore download file');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = entry.name;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleRename(entry: FsEntry) {
    const newName = prompt('Nuovo nome:', entry.name);
    if (!newName?.trim() || newName.trim() === entry.name) return;
    const newPath = `${currentPath.replace(/\/$/, '')}/${newName.trim()}`;
    try {
      await apiFetch('/api/files/rename', {
        method: 'POST',
        body: JSON.stringify({ oldPath: entry.path, newPath }),
      });
      onToast('ok', 'Rinominato');
      await loadDir(currentPath);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore rinomina');
    }
  }

  async function handleDelete(entry: FsEntry) {
    if (!confirm(`Eliminare "${entry.path}"?`)) return;
    try {
      await apiFetch(`/api/files?path=${encodeURIComponent(entry.path)}`, { method: 'DELETE' });
      onToast('ok', 'Eliminato');
      await loadDir(currentPath);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore eliminazione');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">File Manager VPS</h2>
          <p className="text-xs text-slate-400">
            Esplora, modifica, carica o scarica qualsiasi file e cartella del server.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {['/var/www', '/etc/nginx', '/var/log', '/'].map((quick) => (
            <button
              key={quick}
              onClick={() => loadDir(quick)}
              className={`px-2.5 py-1 rounded-lg border font-mono ${
                currentPath === quick
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {quick}
            </button>
          ))}
        </div>
      </div>

      {/* Path Bar & Actions */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
        <button
          onClick={() => parentPath && loadDir(parentPath)}
          disabled={!parentPath}
          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200"
          title="Cartella superiore"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadDir(pathInput);
          }}
          className="flex-1 flex gap-2 min-w-[200px]"
        >
          <input
            type="text"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-mono text-white"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
          >
            Vai
          </button>
        </form>
        <button
          onClick={() => loadDir(currentPath)}
          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
          title="Aggiorna"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
        <button
          onClick={handleMkdir}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
        >
          <FolderPlus className="w-3.5 h-3.5" /> Nuova Cartella
        </button>
        <label className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 text-xs cursor-pointer">
          <Upload className="w-3.5 h-3.5" /> Carica
          <input type="file" className="hidden" onChange={handleUpload} />
        </label>
      </div>

      {/* Directory Listing */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden">
        {entries.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">Cartella vuota.</div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {entries.map((entry) => (
              <div
                key={entry.path}
                className="flex items-center justify-between px-4 py-2.5 text-xs hover:bg-slate-800/40"
              >
                <button
                  type="button"
                  onClick={() => handleOpenFile(entry)}
                  className="flex items-center gap-2.5 font-mono text-left min-w-0 flex-1"
                >
                  {entry.isDirectory ? (
                    <Folder className="w-4 h-4 text-sky-400 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span
                    className={`truncate ${
                      entry.isDirectory ? 'text-sky-300 hover:underline' : 'text-slate-200'
                    }`}
                  >
                    {entry.name}
                  </span>
                </button>
                <div className="flex items-center gap-3 shrink-0 ml-3">
                  <span className="text-slate-500 font-mono w-20 text-right">
                    {entry.isDirectory ? 'DIR' : formatBytes(entry.sizeBytes)}
                  </span>
                  {!entry.isDirectory && (
                    <button
                      onClick={() => handleDownload(entry)}
                      className="text-slate-400 hover:text-emerald-300"
                      title="Scarica"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => handleRename(entry)}
                    className="text-slate-400 hover:text-sky-300"
                    title="Rinomina"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleDelete(entry)}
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

      {/* Editor Modal */}
      {editingFile !== null && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl flex flex-col max-h-[88vh]">
            <div className="flex items-center justify-between mb-3">
              <div className="font-mono text-xs text-emerald-300 truncate">{editingFile}</div>
              <button
                onClick={() => setEditingFile(null)}
                className="p-1 rounded text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <textarea
              value={fileContent}
              onChange={(e) => setFileContent(e.target.value)}
              rows={20}
              className="flex-1 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs font-mono text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2 mt-3">
              <button
                onClick={() => setEditingFile(null)}
                className="px-3 py-2 rounded-lg border border-slate-700 text-xs text-slate-300"
              >
                Annulla
              </button>
              <button
                onClick={handleSaveFile}
                disabled={savingFile}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs"
              >
                <Save className="w-3.5 h-3.5" />
                {savingFile ? 'Salvataggio...' : 'Salva File'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
