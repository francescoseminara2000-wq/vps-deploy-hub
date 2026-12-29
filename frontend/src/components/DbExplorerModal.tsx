import { useEffect, useState } from 'react';
import { Table2, Play, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiFetch } from '../api/client';
import { formatBytes, type ManagedDatabase } from '../types';

interface Props {
  database: ManagedDatabase;
  onClose: () => void;
  onToast: (type: 'ok' | 'err', text: string) => void;
}

interface TableInfo {
  name: string;
  rowCount: number;
  sizeBytes: number;
}

export default function DbExplorerModal({ database, onClose, onToast }: Props) {
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const [loadingTables, setLoadingTables] = useState(false);

  // SQL Console
  const [sql, setSql] = useState('SELECT 1 AS test;');
  const [sqlMsg, setSqlMsg] = useState<string | null>(null);
  const [runningSql, setRunningSql] = useState(false);

  async function loadTables() {
    setLoadingTables(true);
    try {
      const data = await apiFetch<{ tables: TableInfo[] }>(
        `/api/databases/${database.id}/tables`
      );
      setTables(data.tables);
      if (data.tables.length > 0 && !selectedTable) {
        loadTableRows(data.tables[0].name, 1);
      }
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore lettura tabelle');
    } finally {
      setLoadingTables(false);
    }
  }

  async function loadTableRows(tableName: string, targetPage = 1) {
    setSelectedTable(tableName);
    setPage(targetPage);
    setSqlMsg(null);
    try {
      const data = await apiFetch<{
        columns: string[];
        rows: Array<Record<string, unknown>>;
        totalRows: number;
      }>(`/api/databases/${database.id}/tables/${encodeURIComponent(tableName)}/rows?page=${targetPage}&limit=50`);
      setColumns(data.columns);
      setRows(data.rows);
      setTotalRows(data.totalRows);
      setSql(`SELECT * FROM ${tableName} LIMIT 50;`);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore lettura righe');
    }
  }

  useEffect(() => {
    loadTables();
  }, [database.id]);

  async function handleRunSql() {
    setRunningSql(true);
    setSqlMsg(null);
    try {
      const res = await apiFetch<{
        columns: string[];
        rows: Array<Record<string, unknown>>;
        message: string;
      }>(`/api/databases/${database.id}/query`, {
        method: 'POST',
        body: JSON.stringify({ sql }),
      });
      setSqlMsg(res.message);
      if (res.columns.length > 0) {
        setColumns(res.columns);
        setRows(res.rows);
        setTotalRows(res.rows.length);
      } else {
        await loadTables();
      }
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Errore query SQL');
    } finally {
      setRunningSql(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-6xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl flex flex-col h-[88vh] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-white text-sm">
              DB Explorer — <span className="font-mono text-emerald-300">{database.name}</span> (
              {database.engine})
            </h3>
          </div>
          <button onClick={onClose} className="p-1 rounded text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          {/* Left: Tables list */}
          <div className="w-60 border-r border-slate-800 bg-slate-950/50 p-3 overflow-auto shrink-0">
            <div className="text-xs font-semibold text-slate-400 mb-2">
              Tabelle ({tables.length})
            </div>
            {loadingTables ? (
              <p className="text-xs text-slate-500">Caricamento...</p>
            ) : tables.length === 0 ? (
              <p className="text-xs text-slate-500">Nessuna tabella presente.</p>
            ) : (
              <div className="space-y-1">
                {tables.map((t) => (
                  <button
                    key={t.name}
                    onClick={() => loadTableRows(t.name, 1)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition flex items-center justify-between ${
                      selectedTable === t.name
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span className="font-mono truncate flex items-center gap-1.5">
                      <Table2 className="w-3.5 h-3.5 shrink-0" />
                      {t.name}
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono ml-1 shrink-0">
                      {t.rowCount}
                      {t.sizeBytes > 0 ? ` • ${formatBytes(t.sizeBytes)}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: SQL Console + Data Grid */}
          <div className="flex-1 flex flex-col min-w-0 p-4 gap-3">
            <div className="space-y-2">
              <div className="flex gap-2">
                <textarea
                  value={sql}
                  onChange={(e) => setSql(e.target.value)}
                  rows={2}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs font-mono text-emerald-300 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  onClick={handleRunSql}
                  disabled={runningSql}
                  className="px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 shrink-0"
                >
                  <Play className="w-3.5 h-3.5" />
                  {runningSql ? 'Eseguo...' : 'Esegui SQL'}
                </button>
              </div>
              {sqlMsg && <div className="text-xs text-emerald-400 font-mono">{sqlMsg}</div>}
            </div>

            {/* Table Data */}
            <div className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950/60">
              {columns.length === 0 ? (
                <div className="p-6 text-xs text-slate-500">Seleziona una tabella o esegui una query.</div>
              ) : (
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 sticky top-0 text-slate-300 border-b border-slate-800">
                    <tr>
                      {columns.map((c) => (
                        <th key={c} className="px-3 py-2 font-mono whitespace-nowrap border-r border-slate-800/60">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono">
                    {rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-800/30">
                        {columns.map((c) => {
                          const val = row[c];
                          const display =
                            val === null || val === undefined
                              ? 'NULL'
                              : typeof val === 'object'
                                ? JSON.stringify(val)
                                : String(val);
                          return (
                            <td
                              key={c}
                              className="px-3 py-1.5 max-w-xs truncate border-r border-slate-800/40 text-slate-300"
                              title={display}
                            >
                              {display}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {selectedTable && totalRows > 50 && (
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  Totale righe: {totalRows} (Pagina {page})
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => page > 1 && loadTableRows(selectedTable, page - 1)}
                    disabled={page <= 1}
                    className="p-1.5 rounded bg-slate-800 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => page * 50 < totalRows && loadTableRows(selectedTable, page + 1)}
                    disabled={page * 50 >= totalRows}
                    className="p-1.5 rounded bg-slate-800 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
