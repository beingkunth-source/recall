import { useState, useCallback, useEffect } from 'react';
import {
  Search as SearchIcon,
  FileText,
  Image,
  StickyNote,
  Layers,
  Globe,
  Youtube,
  Calculator,
  Check,
  Copy,
  AppWindow,
  SlidersHorizontal,
  ExternalLink,
  FolderOpen,
} from 'lucide-react';
import SearchBar from '@/components/SearchBar';
import FileCard, { formatDate, formatFileSize, openLocalPath } from '@/components/FileCard';
import { useApi } from '@/hooks/useApi';
import { api, type FilePreviewData } from '@/services/api';
import type { SearchResult, PaginatedResponse } from '@/services/api';

type FilterType = 'all' | 'app' | 'settings' | 'image' | 'pdf' | 'note';

const filterOptions: { label: string; value: FilterType; icon: React.ReactNode }[] = [
  { label: 'All', value: 'all', icon: <Layers size={15} /> },
  { label: 'Apps', value: 'app', icon: <AppWindow size={15} /> },
  { label: 'Settings', value: 'settings', icon: <SlidersHorizontal size={15} /> },
  { label: 'Images', value: 'image', icon: <Image size={15} /> },
  { label: 'PDFs', value: 'pdf', icon: <FileText size={15} /> },
  { label: 'Notes', value: 'note', icon: <StickyNote size={15} /> },
];

function Search() {
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<FilterType>('all');
  const [copied, setCopied] = useState(false);
  const [selectedHit, setSelectedHit] = useState<SearchResult | null>(null);
  const [preview, setPreview] = useState<FilePreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Safe client-side math calculation preview for instant feedback
  const calcResult = (() => {
    const q = query.trim();
    if (!q) return null;
    const sanitized = q.replace(/^(?:calc(?:ulate)?|=|what\s+is\s+|eval(?:uate)?\s+)/i, '').trim();
    const pct = sanitized.match(/^(\d+(?:\.\d+)?)\s*%\s*(?:of|\*)\s*(\d+(?:\.\d+)?)$/i);
    if (pct) {
      const res = (parseFloat(pct[1]) / 100) * parseFloat(pct[2]);
      return { expr: q, display: Number.isInteger(res) ? String(res) : res.toLocaleString() };
    }
    if (/^[0-9\s+\-*/().^%]+$/.test(sanitized) && /[+\-*/^%]/.test(sanitized)) {
      try {
        const clean = sanitized.replace(/\^/g, '**');
        // eslint-disable-next-line no-eval
        const val = Function(`'use strict'; return (${clean})`)();
        if (typeof val === 'number' && !Number.isNaN(val) && Number.isFinite(val)) {
          return { expr: q, display: Number.isInteger(val) ? String(val) : val.toLocaleString() };
        }
      } catch {
        /* ignore invalid syntax */
      }
    }
    return null;
  })();

  const handleSearch = useCallback((value: string) => {
    setQuery(value);
  }, []);

  const {
    data: results,
    loading,
    error,
  } = useApi<PaginatedResponse<SearchResult>>(
    useCallback(() => {
      if (!query.trim()) {
        return Promise.resolve({ items: [], total: 0, page: 1, page_size: 20 });
      }
      const params: Record<string, string> = {};
      if (activeFilter !== 'all') {
        params.file_type = activeFilter;
      }
      return api.search(query, params);
    }, [query, activeFilter]),
    [query, activeFilter]
  );

  useEffect(() => {
    if (results?.items?.length) {
      setSelectedHit(results.items[0]);
    } else {
      setSelectedHit(null);
      setPreview(null);
    }
  }, [results]);

  useEffect(() => {
    if (!selectedHit) {
      setPreview(null);
      return;
    }
    const id = String(selectedHit.file.id || '');
    if (!id || id.startsWith('app-') || id.startsWith('settings-')) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    void api
      .getFilePreview(id)
      .then((data) => {
        if (!cancelled) setPreview(data);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedHit]);

  const hasQuery = query.trim().length > 0;

  return (
    <div className="space-y-5 page-enter max-w-6xl mx-auto">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">Search</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Search files, OCR text, PDFs, apps & Windows Settings — supports filters like{' '}
          <code className="px-1.5 py-0.5 rounded bg-slate-100 text-xs">ext:pdf</code>,{' '}
          <code className="px-1.5 py-0.5 rounded bg-slate-100 text-xs">size:&gt;5MB</code>,{' '}
          <code className="px-1.5 py-0.5 rounded bg-slate-100 text-xs">modified:today</code>
        </p>
      </div>

      {/* Search input */}
      <SearchBar
        placeholder="Search content, files, apps, settings:, ext:pdf, or wildcards *…"
        onSearch={handleSearch}
        className="max-w-3xl"
      />

      {/* Filter pills */}
      <div className="flex flex-wrap gap-2">
        {filterOptions.map((filter) => {
          const isActive = activeFilter === filter.value;
          return (
            <button
              key={filter.value}
              type="button"
              onClick={() => setActiveFilter(filter.value)}
              className={`liquid-btn flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                isActive
                  ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-sm'
                  : 'bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 shadow-sm'
              }`}
            >
              {filter.icon}
              {filter.label}
            </button>
          );
        })}
      </div>

      {/* Local AI Calculation Card */}
      {calcResult && (
        <div className="liquid-card p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-md shadow-emerald-500/25">
              <Calculator size={20} />
            </div>
            <div>
              <p className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Local Calculator
              </p>
              <p className="text-xl font-bold text-slate-900 tracking-tight">= {calcResult.display}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(calcResult.display);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="liquid-btn px-4 py-2 rounded-xl bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 border border-emerald-200/80 text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all"
          >
            {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      )}

      {/* Quick Web Actions */}
      {hasQuery && (
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              const ytQuery = query.replace(/^(?:search\s+youtube\s*(?:for)?|youtube\s*:?|yt\s*:?)\s*/i, '').trim() || query;
              const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(ytQuery)}`;
              if (window.recall?.shell?.openExternal) {
                void window.recall.shell.openExternal(url);
              } else {
                window.open(url, '_blank');
              }
            }}
            className="liquid-btn inline-flex items-center gap-2 px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200/60 rounded-xl text-xs font-medium transition-all"
          >
            <Youtube size={15} className="text-red-600" />
            <span>Search <strong>"{query}"</strong> on YouTube</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
              if (window.recall?.shell?.openExternal) {
                void window.recall.shell.openExternal(url);
              } else {
                window.open(url, '_blank');
              }
            }}
            className="liquid-btn inline-flex items-center gap-2 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/60 rounded-xl text-xs font-medium transition-all"
          >
            <Globe size={15} className="text-blue-600" />
            <span>Search on Google</span>
          </button>
        </div>
      )}

      {/* Results + Split-Pane Preview */}
      {!hasQuery && (
        <div className="liquid-card flex flex-col items-center justify-center py-16 text-center rounded-3xl p-8">
          <div className="w-14 h-14 rounded-2xl bg-violet-100/70 flex items-center justify-center mb-4 text-violet-600 shadow-sm">
            <SearchIcon size={26} />
          </div>
          <p className="text-base text-slate-800 font-semibold">Ready to search</p>
          <p className="text-xs text-slate-500 mt-1 max-w-md">
            Search filenames, OCR screenshots, PDF passages, Windows apps, or Settings. Click any hit to preview passages and thumbnails before opening.
          </p>
        </div>
      )}

      {hasQuery && loading && (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 liquid-card rounded-2xl animate-pulse" />
          ))}
        </div>
      )}

      {hasQuery && error && (
        <div className="liquid-card rounded-2xl p-8 text-center">
          <p className="text-sm text-rose-600 font-medium">{error}</p>
        </div>
      )}

      {hasQuery && !loading && !error && results && results.items.length === 0 && (
        <div className="liquid-card flex flex-col items-center justify-center py-16 text-center rounded-3xl p-8">
          <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mb-3 text-slate-400">
            <SearchIcon size={24} />
          </div>
          <p className="text-base text-slate-800 font-semibold">No results found</p>
          <p className="text-xs text-slate-500 mt-1">
            Try adjusting your search terms, filter syntax, or category.
          </p>
        </div>
      )}

      {hasQuery && !loading && !error && results && results.items.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 space-y-2.5">
            <p className="text-xs font-semibold text-slate-500 px-1 mb-1">
              {results.total} match{results.total !== 1 ? 'es' : ''} found
            </p>
            {results.items.map((result, index) => {
              const isSelected = selectedHit?.file.id === result.file.id && selectedHit?.file.file_path === result.file.file_path;
              return (
                <div
                  key={`${result.file.id}-${index}`}
                  onClick={() => setSelectedHit(result)}
                  className={isSelected ? 'ring-2 ring-violet-400 rounded-2xl' : ''}
                >
                  <FileCard
                    filename={result.file.filename}
                    fileType={result.file.file_type}
                    fileSize={result.file.file_size}
                    date={result.file.created_at}
                    status={result.file.status}
                    snippet={result.snippet}
                    filePath={result.file.file_path}
                    className="liquid-card-stagger"
                    style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
                  />
                </div>
              );
            })}
          </div>

          {/* VectorDash-style Split-Pane Live Preview */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sticky top-4 space-y-4">
            {!selectedHit ? (
              <p className="text-xs text-slate-400 text-center py-12">Select a result to preview</p>
            ) : (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 truncate">
                      {selectedHit.file.filename}
                    </h3>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5" title={selectedHit.file.file_path}>
                      {selectedHit.file.file_path}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
                  <span className="px-2 py-0.5 rounded bg-slate-100 font-semibold uppercase">
                    {selectedHit.file.file_type}
                  </span>
                  {selectedHit.file.file_size > 0 && (
                    <span className="px-2 py-0.5 rounded bg-slate-100">
                      {formatFileSize(selectedHit.file.file_size)}
                    </span>
                  )}
                  {preview?.page_count != null && (
                    <span className="px-2 py-0.5 rounded bg-slate-100">
                      {preview.page_count} page(s)
                    </span>
                  )}
                  {preview?.updated_at && (
                    <span className="px-2 py-0.5 rounded bg-slate-100">
                      {formatDate(preview.updated_at)}
                    </span>
                  )}
                </div>

                {previewLoading && (
                  <div className="h-32 rounded-xl bg-slate-50 border border-slate-200 animate-pulse" />
                )}

                {!previewLoading && preview?.image_data_url && (
                  <img
                    src={preview.image_data_url}
                    alt={preview.filename}
                    className="w-full max-h-60 object-contain rounded-xl border border-slate-200 bg-slate-50"
                  />
                )}

                {!previewLoading && (preview?.text || selectedHit.snippet) && (
                  <pre className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 whitespace-pre-wrap break-words max-h-64 overflow-y-auto font-mono leading-relaxed">
                    {preview?.text || selectedHit.snippet}
                  </pre>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void openLocalPath(selectedHit.file.file_path)}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <ExternalLink size={13} /> Open
                  </button>
                  {selectedHit.file.file_path &&
                    !selectedHit.file.file_path.startsWith('app://') &&
                    !selectedHit.file.file_path.startsWith('ms-settings:') && (
                      <button
                        type="button"
                        onClick={() => void window.recall?.shell?.showItemInFolder?.(selectedHit.file.file_path)}
                        className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
                      >
                        <FolderOpen size={13} /> Reveal
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(selectedHit.file.file_path)}
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Copy size={13} /> Copy path
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default Search;
