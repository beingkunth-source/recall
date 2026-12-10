import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clipboard as ClipboardIcon,
  Copy,
  Pin,
  Bookmark,
  Trash2,
  Link2,
  Image as ImageIcon,
  FileText,
  Pause,
  Play,
  SkipForward,
  Download,
  Upload,
  Edit3,
  Check,
  X,
  Search as SearchIcon,
} from 'lucide-react';
import { api, type ClipboardRecord } from '@/services/api';
import { useToast } from '@/components/Toast';

type ClipFilter = 'all' | 'pinned' | 'saved' | 'text' | 'image' | 'link';

const FILTERS: { id: ClipFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pinned', label: 'Pinned' },
  { id: 'saved', label: 'Saved' },
  { id: 'text', label: 'Text' },
  { id: 'image', label: 'Images' },
  { id: 'link', label: 'Links' },
];

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const diffSec = Math.round((Date.now() - dt.getTime()) / 1000);
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return dt.toLocaleDateString();
}

function Clipboard() {
  const { toast } = useToast();
  const [filter, setFilter] = useState<ClipFilter>('all');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ClipboardRecord[]>([]);
  const [totalStored, setTotalStored] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paused, setPaused] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editContent, setEditContent] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.listClipboard(filter, query, 100);
      setItems(res.items);
      setTotalStored(res.total_stored);
      if (res.items.length > 0) {
        setSelectedId((prev) =>
          prev && res.items.some((x) => x.id === prev) ? prev : res.items[0].id
        );
      } else {
        setSelectedId(null);
      }
    } catch {
      /* ignore transient fetch errors */
    } finally {
      setLoading(false);
    }
  }, [filter, query]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const id = window.setInterval(() => void load(), 2500);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => {
    void (async () => {
      try {
        const s = await window.recall?.settings?.get?.();
        if (s) setPaused(Boolean(s.clipboardPaused));
      } catch {
        /* outside electron */
      }
    })();
  }, []);

  const selected = items.find((i) => i.id === selectedId) || null;

  const copyItem = async (item: ClipboardRecord) => {
    try {
      if (item.kind === 'image' && item.image_b64) {
        if (window.recall?.clipboard?.writeImage) {
          await window.recall.clipboard.writeImage(item.image_b64);
        }
      } else if (item.content_text) {
        if (window.recall?.clipboard?.writeText) {
          await window.recall.clipboard.writeText(item.content_text);
        } else {
          await navigator.clipboard.writeText(item.content_text);
        }
      }
      toast('Copied to clipboard', 'success');
    } catch {
      toast('Failed to copy item', 'error');
    }
  };

  const togglePause = async () => {
    const next = !paused;
    setPaused(next);
    try {
      await window.recall?.settings?.update?.({ clipboardPaused: next });
      toast(next ? 'Clipboard capture paused' : 'Clipboard capture resumed', 'info');
    } catch {
      setPaused(!next);
    }
  };

  const skipNext = async () => {
    await window.recall?.clipboard?.skipNext?.();
    toast('Next clipboard copy will be skipped', 'info');
  };

  const togglePin = async (item: ClipboardRecord) => {
    await api.updateClipboard(item.id, { pinned: !item.pinned });
    void load();
  };

  const toggleSave = async (item: ClipboardRecord) => {
    await api.updateClipboard(item.id, { saved: !item.saved });
    void load();
  };

  const removeItem = async (item: ClipboardRecord) => {
    await api.deleteClipboard(item.id);
    void load();
  };

  const clearUnsaved = async () => {
    if (!window.confirm('Clear all unsaved clipboard history? Saved and pinned items stay intact.')) return;
    const res = await api.clearClipboard(true);
    toast(`Cleared ${res.deleted} unsaved item(s)`, 'success');
    void load();
  };

  const handleExport = async () => {
    const jsonl = await api.exportClipboard();
    if (!jsonl.trim()) {
      toast('No saved or pinned items to export', 'info');
      return;
    }
    const blob = new Blob([jsonl], { type: 'application/x-ndjson' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `recall-clipboard-${new Date().toISOString().slice(0, 10)}.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Saved items exported', 'success');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = await api.importClipboard(text);
    toast(`Imported ${res.imported} clipboard item(s)`, 'success');
    e.target.value = '';
    void load();
  };

  const startEdit = (item: ClipboardRecord) => {
    setEditingId(item.id);
    setEditTitle(item.title || '');
    setEditTags(item.tags || '');
    setEditContent(item.content_text || '');
  };

  const saveEdit = async (item: ClipboardRecord) => {
    await api.updateClipboard(item.id, {
      title: editTitle,
      tags: editTags,
      content_text: item.kind !== 'image' ? editContent : undefined,
    });
    setEditingId(null);
    toast('Clipboard item updated', 'success');
    void load();
  };

  return (
    <div className="space-y-5 page-enter max-w-6xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            Clipboard Manager
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Search, pin, save, and reuse copied text, links, and images ({totalStored} stored)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void togglePause()}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              paused
                ? 'bg-amber-50 border-amber-200 text-amber-700'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            <span>{paused ? 'Resume capture' : 'Pause'}</span>
          </button>
          <button
            type="button"
            onClick={() => void skipNext()}
            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <SkipForward size={14} />
            <span>Skip next</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport()}
            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Download size={14} />
            <span>Export</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
          >
            <Upload size={14} />
            <span>Import</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".jsonl,.ndjson,.json,.txt"
            className="hidden"
            onChange={(e) => void handleImport(e)}
          />
          <button
            type="button"
            onClick={() => void clearUnsaved()}
            className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            Clear unsaved
          </button>
        </div>
      </div>

      {/* Search & Filter Row */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <SearchIcon size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clipboard text, titles, tags, or links…"
            className="w-full h-10 pl-10 pr-4 bg-white border border-slate-200 rounded-xl text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-violet-400"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                filter === f.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Split Pane: List + Live Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 space-y-2">
          {loading ? (
            <div className="h-24 bg-white border border-slate-200 rounded-2xl animate-pulse" />
          ) : items.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
              <ClipboardIcon size={28} className="mx-auto text-slate-300 mb-3" />
              <p className="text-sm font-semibold text-slate-700">No clipboard items here</p>
              <p className="text-xs text-slate-500 mt-1">
                Copy any text, URL, or screenshot on Windows and it will appear automatically.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const isSelected = item.id === selectedId;
              return (
                <div
                  key={item.id}
                  onClick={() => setSelectedId(item.id)}
                  className={`bg-white border rounded-2xl p-3.5 cursor-pointer transition-all ${
                    isSelected
                      ? 'border-violet-400 ring-2 ring-violet-500/10'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center flex-shrink-0">
                      {item.kind === 'image' ? (
                        <ImageIcon size={17} className="text-blue-500" />
                      ) : item.kind === 'link' ? (
                        <Link2 size={17} className="text-sky-600" />
                      ) : (
                        <FileText size={17} className="text-slate-500" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-semibold text-slate-800 truncate">
                          {item.title ||
                            (item.kind === 'image'
                              ? `Image (${item.image_width ?? '?'}×${item.image_height ?? '?'})`
                              : (item.content_text || '').replace(/\s+/g, ' ').slice(0, 80))}
                        </p>
                        {item.pinned && (
                          <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px] font-bold">
                            Pinned
                          </span>
                        )}
                        {item.saved && !item.pinned && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">
                            Saved
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-2">
                        <span>{formatRelativeTime(item.updated_at)}</span>
                        {item.kind !== 'image' && <span>· {item.char_count} chars</span>}
                        {item.tags && <span className="text-violet-600">· #{item.tags}</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => void copyItem(item)}
                        title="Copy"
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void togglePin(item)}
                        title={item.pinned ? 'Unpin' : 'Pin to top'}
                        className={`p-1.5 rounded-lg hover:bg-slate-100 ${
                          item.pinned ? 'text-violet-600' : 'text-slate-400'
                        }`}
                      >
                        <Pin size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleSave(item)}
                        title={item.saved ? 'Unsave' : 'Save permanently'}
                        className={`p-1.5 rounded-lg hover:bg-slate-100 ${
                          item.saved ? 'text-emerald-600' : 'text-slate-400'
                        }`}
                      >
                        <Bookmark size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeItem(item)}
                        title="Delete"
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right Preview / Editor Pane */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sticky top-4">
          {!selected ? (
            <p className="text-xs text-slate-400 text-center py-12">
              Select a clipboard entry to preview, edit, or save.
            </p>
          ) : editingId === selected.id ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Edit Item</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void saveEdit(selected)}
                    className="px-2.5 py-1 rounded-lg bg-violet-600 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Check size={13} /> Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1"
                  >
                    <X size={13} /> Cancel
                  </button>
                </div>
              </div>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="Custom title / snippet name…"
                className="w-full h-9 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
              />
              <input
                type="text"
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                placeholder="Tags (comma-separated)…"
                className="w-full h-9 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
              />
              {selected.kind !== 'image' && (
                <textarea
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  rows={8}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono"
                />
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {selected.title || selected.kind.toUpperCase()}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {formatRelativeTime(selected.updated_at)}
                    {selected.tags ? ` · Tags: ${selected.tags}` : ''}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => startEdit(selected)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1"
                  >
                    <Edit3 size={13} /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyItem(selected)}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Copy size={13} /> Copy
                  </button>
                </div>
              </div>

              {selected.kind === 'image' && selected.image_b64 ? (
                <div className="space-y-3">
                  <img
                    src={selected.image_b64}
                    alt="Copied clipboard preview"
                    className="w-full max-h-72 object-contain rounded-xl border border-slate-200 bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void window.recall?.clipboard?.saveImage(selected.image_b64!, selected.title || undefined)
                    }
                    className="w-full py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700"
                  >
                    Save image to file…
                  </button>
                </div>
              ) : (
                <pre className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 whitespace-pre-wrap break-words max-h-80 overflow-y-auto font-mono leading-relaxed">
                  {selected.content_text}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Clipboard;
