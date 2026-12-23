'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BMC_EXPORT_HEADER,
  BmcExportRow,
  BmcSyncStats,
  DEFAULT_BMC_YEAR,
  convertBmcFormToExport,
  serializeBmcExportCsv,
} from '@/lib/bmc_export_formatter';

type ViewFilter = 'all' | 'new' | 'warnings';

const CRITICAL_FIELDS = new Set<keyof BmcExportRow>(['Dob', 'Postcode', 'Email', 'Mobile Tel.']);

function hasMissingCriticalField(row: BmcExportRow): boolean {
  return !row.Dob || !row.Postcode || !row.Email || !row['Mobile Tel.'];
}

interface CsvDropzoneProps {
  id: string;
  label: string;
  helperText: string;
  fileName: string;
  required?: boolean;
  onFileLoaded: (name: string, text: string) => void;
  onClear: () => void;
}

function CsvDropzone({
  id,
  label,
  helperText,
  fileName,
  required = false,
  onFileLoaded,
  onClear,
}: CsvDropzoneProps) {
  const [isDragging, setIsDragging] = useState(false);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    onFileLoaded(file.name, text);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <label
          htmlFor={id}
          className="block text-xs font-mono font-bold uppercase tracking-wider text-[#FFBD59]"
        >
          {label}{' '}
          <span className="text-[10px] font-normal text-zinc-400">
            {required ? '(Required)' : '(Optional)'}
          </span>
        </label>
        {fileName && (
          <button
            type="button"
            onClick={onClear}
            className="text-[11px] font-mono text-zinc-400 hover:text-red-300 transition-colors cursor-pointer"
          >
            ✕ Clear
          </button>
        )}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          void readFile(dropped);
        }}
        className={`rounded-xl border border-dashed p-3 transition-colors bg-[#041F1E] ${
          isDragging ? 'border-[#FFBD59] bg-[#084746]/40' : 'border-[#084746]'
        }`}
      >
        <input
          id={id}
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            const selected = e.target.files?.[0];
            void readFile(selected);
            e.target.value = '';
          }}
          className="block w-full text-xs text-zinc-300 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-mono file:font-bold file:bg-[#FFBD59] file:text-[#041F1E] hover:file:bg-white cursor-pointer"
        />
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] font-mono">
          {fileName ? (
            <span className="text-emerald-300 truncate">✓ Loaded: {fileName}</span>
          ) : (
            <span className="text-zinc-400">Drop a .csv file here or click to browse</span>
          )}
        </div>
      </div>

      <p className="text-[11px] text-zinc-400 mt-2 font-mono">{helperText}</p>
    </div>
  );
}

export default function BmcFormFormatterPage() {
  const [formFileName, setFormFileName] = useState('');
  const [formCsvText, setFormCsvText] = useState('');
  const [existingFileName, setExistingFileName] = useState('');
  const [existingCsvText, setExistingCsvText] = useState('');
  const [year, setYear] = useState<string>(DEFAULT_BMC_YEAR);
  const [newOnly, setNewOnly] = useState(false);
  const [searchFilter, setSearchFilter] = useState('');
  const [viewFilter, setViewFilter] = useState<ViewFilter>('all');
  const [warningsExpanded, setWarningsExpanded] = useState(true);
  const [copiedCsv, setCopiedCsv] = useState(false);

  const formattedResult = useMemo<{
    rows: BmcExportRow[];
    stats: BmcSyncStats | null;
    error: string | null;
  }>(() => {
    if (!formFileName && !formCsvText) {
      return { rows: [], stats: null, error: null };
    }
    try {
      const { rows, stats } = convertBmcFormToExport(
        formCsvText,
        existingCsvText || undefined,
        { year, newOnly }
      );
      return { rows, stats, error: null };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to parse or format the uploaded CSV.';
      return { rows: [], stats: null, error: message };
    }
  }, [formFileName, formCsvText, existingCsvText, year, newOnly]);

  const { rows, stats, error } = formattedResult;
  const serializedCsv = useMemo(() => (rows.length > 0 ? serializeBmcExportCsv(rows) : ''), [rows]);

  const filteredRows = useMemo(() => {
    const query = searchFilter.trim().toLowerCase();
    return rows.filter((row) => {
      if (viewFilter === 'new' && row['BMC Ref']) return false;
      if (viewFilter === 'warnings' && !hasMissingCriticalField(row)) return false;
      if (!query) return true;
      return (
        row.Forenames.toLowerCase().includes(query) ||
        row.Surname.toLowerCase().includes(query) ||
        row.Email.toLowerCase().includes(query) ||
        row.Postcode.toLowerCase().includes(query) ||
        row['BMC Ref'].toLowerCase().includes(query)
      );
    });
  }, [rows, searchFilter, viewFilter]);

  const effectiveYear = year.trim() || DEFAULT_BMC_YEAR;

  const handleDownloadCsv = () => {
    if (!serializedCsv) return;
    const blob = new Blob([serializedCsv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = newOnly
      ? `bmc_new_members_only_${effectiveYear}.csv`
      : `bmc_members_updated_${effectiveYear}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCopyCsv = async () => {
    if (!serializedCsv) return;
    await navigator.clipboard.writeText(serializedCsv);
    setCopiedCsv(true);
    setTimeout(() => setCopiedCsv(false), 3000);
  };

  return (
    <div className="min-h-screen bg-[#041F1E] text-slate-100 p-6 md:p-10 font-sans relative overflow-hidden topo-pattern">
      <div className="max-w-7xl mx-auto relative z-10">
        {/* Navigation Breadcrumb */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/admin"
            className="inline-flex items-center gap-2 text-xs font-mono text-[#FFBD59] hover:text-white transition-colors"
          >
            ← Back to Committee Dashboard
          </Link>
          <span className="text-[11px] font-mono text-emerald-300 bg-emerald-950/90 px-3 py-1 rounded-lg border border-emerald-800">
            🔒 100% Client-Side — No PII Uploaded / No DB Writes
          </span>
        </div>

        {/* Header */}
        <div className="border-b border-[#084746] pb-6 mb-8">
          <div className="flex items-center gap-2 mb-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#FFBD59] animate-pulse"></span>
            <span className="text-xs font-mono uppercase tracking-wider text-[#FFBD59]">
              Committee Member Utility
            </span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black font-heading uppercase tracking-wide text-white">
            BMC Form Formatter
          </h1>
          <p className="text-sm text-zinc-300 mt-2 max-w-3xl leading-relaxed">
            Convert raw Google Form insurance responses from Climbers into the exact 20-column CSV required by the BMC club portal. Separate from{' '}
            <Link href="/admin/bmc" className="text-[#FFBD59] underline hover:text-white">
              BMC Form Release
            </Link>
            , this tool formats and validates files locally in your browser without modifying the database.
          </p>
        </div>

        {/* Upload & Options Card */}
        <div className="bg-[#052322] border border-[#084746] rounded-2xl p-6 shadow-xl mb-8 space-y-6">
          <div className="grid md:grid-cols-2 gap-6">
            <CsvDropzone
              id="bmc-form-csv"
              label="1. Google Form Responses CSV"
              required
              fileName={formFileName}
              helperText="Export from Google Forms ('BMC Personal Information Insurance Form'). Normalizes DOBs, UK postcodes, names, and phone numbers."
              onFileLoaded={(name, text) => {
                setFormFileName(name);
                setFormCsvText(text);
              }}
              onClear={() => {
                setFormFileName('');
                setFormCsvText('');
              }}
            />

            <CsvDropzone
              id="bmc-existing-csv"
              label="2. Existing BMC Portal export.csv"
              fileName={existingFileName}
              helperText="Optional. Preserves assigned BMC Ref (C-numbers), committee titles, and club contact designations for existing Climbers."
              onFileLoaded={(name, text) => {
                setExistingFileName(name);
                setExistingCsvText(text);
              }}
              onClear={() => {
                setExistingFileName('');
                setExistingCsvText('');
              }}
            />
          </div>

          <div className="pt-4 border-t border-[#084746] flex flex-wrap items-center gap-6">
            <div>
              <label
                htmlFor="bmc-year"
                className="block text-xs font-mono font-bold uppercase tracking-wider text-[#FFBD59] mb-1.5"
              >
                Membership Year
              </label>
              <input
                id="bmc-year"
                type="text"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder={DEFAULT_BMC_YEAR}
                className="w-32 bg-[#041F1E] border border-[#084746] rounded-xl px-3.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#FFBD59]"
              />
            </div>

            <div className="flex flex-col">
              <label className="flex items-center gap-2.5 bg-[#041F1E] px-4 py-2.5 rounded-xl border border-[#084746] cursor-pointer text-xs font-mono select-none hover:border-[#FFBD59]/60 transition-colors mt-5">
                <input
                  type="checkbox"
                  checked={newOnly}
                  onChange={(e) => setNewOnly(e.target.checked)}
                  className="accent-[#FFBD59] w-4 h-4 rounded cursor-pointer"
                />
                <span className="text-zinc-200 font-bold">New Members Only</span>
              </label>
              {newOnly && !existingCsvText && (
                <span className="text-[11px] font-mono text-amber-300 mt-1.5">
                  No existing export.csv loaded — all Climbers in the form will be treated as new.
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Error Banner */}
        {error && (
          <div
            role="alert"
            className="mb-8 rounded-2xl border border-red-700/80 bg-red-950/60 p-4 text-xs font-mono text-red-200"
          >
            ❌ {error}
          </div>
        )}

        {/* Summary Metrics Ribbon */}
        {stats && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 mb-8">
            <div className="bg-[#052322] border border-[#084746] p-4 rounded-xl">
              <p className="text-zinc-400 text-[10px] font-mono uppercase">Form Submissions</p>
              <p className="text-2xl font-black font-heading text-white">{stats.totalSubmissions}</p>
            </div>
            <div className="bg-[#052322] border border-[#084746] p-4 rounded-xl">
              <p className="text-zinc-400 text-[10px] font-mono uppercase">Unique Climbers</p>
              <p className="text-2xl font-black font-heading text-white">
                {stats.uniqueFormMembers}
              </p>
              <p className="text-[10px] font-mono text-zinc-400 mt-1">
                {stats.duplicatesResolved} duplicate{stats.duplicatesResolved === 1 ? '' : 's'} merged
              </p>
            </div>
            <div className="bg-[#052322] border border-[#084746] p-4 rounded-xl">
              <p className="text-zinc-400 text-[10px] font-mono uppercase">Matched Existing</p>
              <p className="text-2xl font-black font-heading text-zinc-200">
                {stats.existingMatchedCount}
                <span className="text-sm text-zinc-400 font-mono">
                  {' '}
                  / {stats.existingRecordsCount}
                </span>
              </p>
            </div>
            <div className="bg-[#052322] border border-emerald-800/80 p-4 rounded-xl bg-emerald-950/20">
              <p className="text-emerald-400 text-[10px] font-mono uppercase">New Climbers</p>
              <p className="text-2xl font-black font-heading text-emerald-400">
                {stats.newMembersCount}
              </p>
            </div>
            <div className="bg-[#052322] border border-[#FFBD59]/40 p-4 rounded-xl">
              <p className="text-[#FFBD59] text-[10px] font-mono uppercase">Output Rows</p>
              <p className="text-2xl font-black font-heading text-[#FFBD59]">
                {stats.totalOutputRows}
              </p>
            </div>
            <div
              className={`bg-[#052322] border p-4 rounded-xl ${
                stats.warnings.length > 0 || stats.skippedRowsCount > 0
                  ? 'border-amber-700/80 bg-amber-950/20'
                  : 'border-[#084746]'
              }`}
            >
              <p className="text-amber-300 text-[10px] font-mono uppercase">Skipped &amp; Warnings</p>
              <p className="text-2xl font-black font-heading text-amber-300">
                {stats.skippedRowsCount} / {stats.warnings.length}
              </p>
            </div>
          </div>
        )}

        {/* Validation Warnings Banner */}
        {stats && (stats.warnings.length > 0 || stats.skippedRowsCount > 0) && (
          <div className="mb-8 rounded-2xl border border-amber-700/70 bg-amber-950/30 p-4">
            <div className="flex items-center justify-between gap-4">
              <div className="text-xs font-mono text-amber-200">
                <span className="font-bold">⚠️ Validation Summary:</span>{' '}
                {stats.warnings.length} output row{stats.warnings.length === 1 ? '' : 's'} missing critical BMC fields
                {stats.skippedRowsCount > 0
                  ? `, ${stats.skippedRowsCount} blank row${stats.skippedRowsCount === 1 ? '' : 's'} skipped (missing name)`
                  : ''}
                .
              </div>
              {stats.warnings.length > 0 && (
                <button
                  type="button"
                  onClick={() => setWarningsExpanded((v) => !v)}
                  className="text-[11px] font-mono text-amber-300 hover:text-white cursor-pointer"
                >
                  {warningsExpanded ? 'Hide Details' : 'Show Details'}
                </button>
              )}
            </div>

            {warningsExpanded && stats.warnings.length > 0 && (
              <ul className="mt-3 grid sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px] font-mono text-amber-100">
                {stats.warnings.map((w, idx) => (
                  <li
                    key={`${w.memberName}-${idx}`}
                    className="bg-[#041F1E]/80 border border-amber-800/50 rounded-lg px-3 py-1.5"
                  >
                    <span className="font-bold text-white">{w.memberName}:</span> missing{' '}
                    {w.missingFields.join(', ')}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Actions & Filter Bar */}
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6 bg-[#052322] p-4 rounded-2xl border border-[#084746]">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="px-4 py-2 bg-[#FFBD59] hover:bg-white text-[#041F1E] font-heading font-black text-xs uppercase tracking-wider rounded-xl transition-colors shadow-md cursor-pointer"
              >
                📥 Download CSV ({rows.length})
              </button>
              <button
                type="button"
                onClick={() => void handleCopyCsv()}
                className="px-4 py-2 bg-[#084746] hover:bg-[#0d5f5e] text-white font-mono text-xs font-bold rounded-xl border border-[#0D5F5E] transition-colors cursor-pointer"
              >
                {copiedCsv ? '✓ Copied CSV!' : '📋 Copy CSV'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex rounded-xl bg-[#041F1E] p-1 border border-[#084746] text-[11px] font-mono">
                {(
                  [
                    { key: 'all', label: `All (${rows.length})` },
                    { key: 'new', label: `New Only (${rows.filter((r) => !r['BMC Ref']).length})` },
                    {
                      key: 'warnings',
                      label: `Warnings (${rows.filter(hasMissingCriticalField).length})`,
                    },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setViewFilter(tab.key)}
                    className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                      viewFilter === tab.key
                        ? 'bg-[#084746] text-[#FFBD59] font-bold'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Search name, email, postcode, BMC Ref..."
                className="w-64 bg-[#041F1E] border border-[#084746] rounded-xl px-3.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#FFBD59]"
              />
            </div>
          </div>
        )}

        {/* Preview Table */}
        {rows.length > 0 && (
          <div className="bg-[#052322] border border-[#084746] rounded-2xl shadow-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#084746] flex items-center justify-between text-xs font-mono text-zinc-400">
              <span>
                Showing {filteredRows.length} of {rows.length} formatted rows (20 BMC columns)
              </span>
              <span>Missing Dob / Postcode / Email / Mobile Tel. highlighted in amber</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead>
                  <tr className="bg-[#031817] border-b border-[#084746] text-[#FFBD59]">
                    <th className="px-3 py-2.5 whitespace-nowrap">Status</th>
                    {BMC_EXPORT_HEADER.map((col) => (
                      <th key={col} className="px-3 py-2.5 whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#084746]/60">
                  {filteredRows.map((row, idx) => {
                    const isNew = !row['BMC Ref'];
                    return (
                      <tr
                        key={`${row.Forenames}-${row.Surname}-${row.Email}-${idx}`}
                        className="hover:bg-[#084746]/30 transition-colors"
                      >
                        <td className="px-3 py-2 whitespace-nowrap">
                          {isNew ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-950 text-emerald-300 border border-emerald-700/70">
                              NEW
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#084746] text-zinc-200 border border-[#0D5F5E]">
                              EXISTING
                            </span>
                          )}
                        </td>
                        {BMC_EXPORT_HEADER.map((col) => {
                          const value = row[col] || '';
                          const isMissingCritical = CRITICAL_FIELDS.has(col) && !value;
                          return (
                            <td
                              key={col}
                              className={`px-3 py-2 whitespace-nowrap ${
                                isMissingCritical
                                  ? 'bg-amber-950/50 text-amber-300 font-bold'
                                  : 'text-zinc-200'
                              }`}
                            >
                              {value || (isMissingCritical ? 'MISSING' : '—')}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {filteredRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={BMC_EXPORT_HEADER.length + 1}
                        className="px-4 py-8 text-center text-zinc-400"
                      >
                        No rows match the current filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
