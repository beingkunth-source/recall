import { useState } from 'react';
import { Globe, ExternalLink, Copy, Search as SearchIcon } from 'lucide-react';
import { api } from '@/services/api';
import { useToast } from '@/components/Toast';

interface WebHit {
  file_id: string;
  filename: string;
  content_snippet: string;
  local_path: string;
  updated_at?: string | null;
}

function WebSearch() {
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<WebHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchedQuery, setSearchedQuery] = useState('');

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setLoading(true);
    setError(null);
    setSearchedQuery(q);
    try {
      const res = await api.quickSearch(`web ${q}`, 12);
      setHits(res.results || []);
      if (res.smart_payload?.error) {
        setError(res.smart_payload.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Web search failed');
      setHits([]);
    } finally {
      setLoading(false);
    }
  };

  const openUrl = (url: string) => {
    if (window.recall?.shell?.openExternal) {
      void window.recall.shell.openExternal(url);
    } else {
      window.open(url, '_blank');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto page-enter">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">Web Search</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Search the web directly inside Recall, inspect domains, copy URLs, or open in your browser
        </p>
      </div>

      <form onSubmit={(e) => void runSearch(e)} className="flex gap-2">
        <div className="relative flex-1">
          <SearchIcon size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the web (e.g. weather in Seattle, Rust documentation)…"
            className="w-full h-11 pl-10 pr-4 bg-white border border-slate-200 rounded-xl text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="px-5 h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50"
        >
          {loading ? 'Searching…' : 'Search Web'}
        </button>
      </form>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-700">
          {error}
        </div>
      )}

      {!searchedQuery && !loading && (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
          <Globe size={28} className="mx-auto text-sky-500 mb-3" />
          <p className="text-sm font-semibold text-slate-800">Ready to search the web</p>
          <p className="text-xs text-slate-500 mt-1">
            Tip: In Quick Search (Ctrl+Space), type <code>web your query</code> or press Tab to switch to Web mode.
          </p>
        </div>
      )}

      {searchedQuery && !loading && hits.length === 0 && !error && (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
          No web results found for “{searchedQuery}”.
        </div>
      )}

      {hits.length > 0 && (
        <div className="space-y-2.5">
          {hits.map((h) => (
            <div
              key={h.file_id}
              className="bg-white border border-slate-200 hover:border-slate-300 rounded-2xl p-4 flex items-start justify-between gap-4 transition-colors"
            >
              <div
                className="flex-1 min-w-0 cursor-pointer"
                onClick={() => openUrl(h.local_path)}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[10.5px] font-semibold text-sky-700">
                    {h.updated_at || h.local_path}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-slate-900 hover:text-sky-700">
                  {h.filename}
                </h3>
                <p className="text-xs text-slate-600 mt-1 line-clamp-2">{h.content_snippet}</p>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(h.local_path);
                    toast('URL copied', 'success');
                  }}
                  title="Copy URL"
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600"
                >
                  <Copy size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => openUrl(h.local_path)}
                  title="Open in browser"
                  className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white"
                >
                  <ExternalLink size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default WebSearch;
