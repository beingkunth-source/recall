import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Clock,
  CloudSun,
  ExternalLink,
  Plus,
  Sparkles,
  Trash2,
  Youtube,
  Calculator,
  Copy,
  Check,
  Clipboard as ClipboardIcon,
  Pin,
  Eye,
  FolderOpen,
  Globe,
  Search as SearchIcon,
  Send,
} from 'lucide-react';
import SearchInput from './SearchInput';
import SearchResults from './SearchResults';
import type { QuickHit } from './SearchResultItem';
import { previewIntent, type SmartIntent } from './intentPreview';
import { api, type ClipboardRecord, type FilePreviewData } from '@/services/api';
import './QuickSearch.css';

type ToolMode = 'search' | 'clipboard' | 'ai' | 'web';

const TOOL_MODES: { id: ToolMode; label: string }[] = [
  { id: 'search', label: 'Search' },
  { id: 'clipboard', label: 'Clipboard' },
  { id: 'ai', label: 'AI' },
  { id: 'web', label: 'Web' },
];

interface CalendarEventItem {
  id: string;
  title: string;
  event_date: string;
  event_time?: string | null;
  notes?: string | null;
}

interface NewsSummary {
  overview?: string;
  highlights?: string[];
  model?: string;
}

interface WeatherInfo {
  location: string;
  condition: string;
  temperature_c: number | null;
  temperature_f: number | null;
  feels_like_c: number | null;
  humidity: number | null;
  wind_kmh: number | null;
  high_c: number | null;
  low_c: number | null;
  forecast_url: string;
}

interface SmartPayload {
  query?: string;
  provider?: string;
  browser_url?: string;
  error?: string | null;
  topic?: string;
  summary?: NewsSummary | null;
  summary_status?: 'ready' | 'no_api_key' | 'error';
  summary_note?: string | null;
  iso_date?: string;
  full_date?: string;
  short_date?: string;
  weekday?: string;
  month?: string;
  year?: number;
  week_number?: number;
  relative?: string;
  timezone?: string;
  events?: CalendarEventItem[];
  weather?: WeatherInfo | null;
  youtube_url?: string;
  url?: string;
  expression?: string;
  display?: string;
  file_type?: string | null;
}

interface QuickSearchResponse {
  results?: QuickHit[];
  total?: number;
  query?: string;
  took_ms?: number;
  intent?: SmartIntent;
  intent_query?: string;
  smart_payload?: SmartPayload | null;
}

const CLIP_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'pinned', label: 'Pinned' },
  { id: 'saved', label: 'Saved' },
  { id: 'text', label: 'Text' },
  { id: 'image', label: 'Images' },
  { id: 'link', label: 'Links' },
] as const;

function QuickSearch() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [toolMode, setToolMode] = useState<ToolMode>('search');
  const [query, setQuery] = useState('');
  const [rawHits, setRawHits] = useState<QuickHit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intent, setIntent] = useState<SmartIntent>('FILES');
  const [intentQuery, setIntentQuery] = useState('');
  const [smartPayload, setSmartPayload] = useState<SmartPayload | null>(null);
  const [copiedCalc, setCopiedCalc] = useState(false);

  // Split-Pane Preview Drawer
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewData, setPreviewData] = useState<FilePreviewData | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  // VectorDash Clipboard Mode state
  const [clipFilter, setClipFilter] = useState<string>('all');
  const [clipItems, setClipItems] = useState<ClipboardRecord[]>([]);
  const [clipIndex, setClipIndex] = useState(0);

  // VectorDash AI Mode state
  const [aiLocal, setAiLocal] = useState(true);
  const [aiWeb, setAiWeb] = useState(false);
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiMeta, setAiMeta] = useState<{ provider?: string; model?: string; error?: string | null } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  // Calendar event creation form state (only used in DATE intent)
  const [eventFormOpen, setEventFormOpen] = useState(false);
  const [eventTitle, setEventTitle] = useState('');
  const [eventTime, setEventTime] = useState('');
  const [eventBusy, setEventBusy] = useState(false);
  const [eventErr, setEventErr] = useState<string | null>(null);

  const requestId = useRef(0);
  const lastFetchedQuery = useRef('');
  const abortRef = useRef<AbortController | null>(null);

  const instantPreview = useMemo(() => previewIntent(query), [query]);

  const focusInput = useCallback(() => {
    window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
  }, []);

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    const root = document.getElementById('root');
    if (root) root.style.background = 'transparent';
    focusInput();

    const offFocus = window.recall?.quickSearch?.onFocus?.(() => {
      focusInput();
    });
    const offClear = window.recall?.quickSearch?.onClear?.(() => {
      setQuery('');
      setRawHits([]);
      setError(null);
      setActiveIndex(0);
      setIntent('FILES');
      setIntentQuery('');
      setSmartPayload(null);
      setPreviewOpen(false);
      setPreviewData(null);
      setEventFormOpen(false);
      setEventTitle('');
      setEventTime('');
      setEventErr(null);
      setAiAnswer('');
      setAiMeta(null);
      setToolMode('search');
      lastFetchedQuery.current = '';
    });

    return () => {
      offFocus?.();
      offClear?.();
    };
  }, [focusInput]);

  const executeQuery = useCallback(
    async (q: string, forceRefresh = false, modeOverride?: ToolMode) => {
      const mode = modeOverride ?? toolMode;
      const effectiveQuery =
        mode === 'web' && q && !/^(?:web|google)\s+/i.test(q) ? `web ${q}` : q;
      if (!effectiveQuery) return;
      if (!forceRefresh && lastFetchedQuery.current === `${mode}:${effectiveQuery}`) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const id = ++requestId.current;
      setLoading(true);
      setError(null);

      try {
        let data: QuickSearchResponse = {};
        if (!window.recall?.quickSearch?.query) {
          const base =
            (await window.recall?.api?.getBaseUrl?.()) || 'http://127.0.0.1:8000';
          const res = await fetch(
            `${base}/search/quick?${new URLSearchParams({ q: effectiveQuery, limit: '10' })}`,
            { signal: controller.signal }
          );
          if (!res.ok) throw new Error(`Search failed (${res.status})`);
          data = (await res.json()) as QuickSearchResponse;
        } else {
          data = (await window.recall.quickSearch.query(effectiveQuery)) as QuickSearchResponse;
        }

        if (id !== requestId.current || controller.signal.aborted) return;

        lastFetchedQuery.current = `${mode}:${effectiveQuery}`;
        setRawHits((data.results || []) as QuickHit[]);
        setIntent(data.intent || previewIntent(effectiveQuery).intent);
        setIntentQuery(data.intent_query ?? previewIntent(effectiveQuery).query);
        setSmartPayload(data.smart_payload ?? null);
        setActiveIndex(0);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (id !== requestId.current) return;
        setError(err instanceof Error ? err.message : 'Search error');
        setRawHits([]);
        setSmartPayload(null);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [toolMode]
  );

  // Load Clipboard mode items whenever toolMode === 'clipboard'
  const loadClipboardMode = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listClipboard(clipFilter, query.trim(), 50);
      setClipItems(res.items);
      setClipIndex(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load clipboard');
    } finally {
      setLoading(false);
    }
  }, [clipFilter, query]);

  useEffect(() => {
    if (toolMode === 'clipboard') {
      const t = window.setTimeout(() => void loadClipboardMode(), 60);
      return () => window.clearTimeout(t);
    }
    if (toolMode === 'ai') {
      setLoading(false);
      setIntent('AI');
      return;
    }

    const q = query.trim();
    if (!q) {
      abortRef.current?.abort();
      requestId.current += 1;
      lastFetchedQuery.current = '';
      setRawHits([]);
      setError(null);
      setLoading(false);
      setIntent(toolMode === 'web' ? 'WEB' : 'FILES');
      setIntentQuery('');
      setSmartPayload(null);
      setEventFormOpen(false);
      setPreviewData(null);
      return;
    }

    if (toolMode === 'web') {
      setIntent('WEB');
      setIntentQuery(q);
      const t = window.setTimeout(() => void executeQuery(q, false, 'web'), 220);
      return () => window.clearTimeout(t);
    }

    setIntent(instantPreview.intent);
    setIntentQuery(instantPreview.query);
    setEventFormOpen(false);
    setEventErr(null);

    const isExternal =
      instantPreview.intent === 'WEB' ||
      instantPreview.intent === 'NEWS' ||
      instantPreview.intent === 'WEATHER';
    const debounceMs = isExternal ? 220 : 65;

    const timer = window.setTimeout(() => {
      void executeQuery(q, false, 'search');
    }, debounceMs);

    return () => window.clearTimeout(timer);
  }, [toolMode, query, instantPreview.intent, instantPreview.query, executeQuery, loadClipboardMode]);

  const filteredHits = rawHits;

  // Fetch file preview when Preview drawer is open and selection changes
  useEffect(() => {
    if (!previewOpen || toolMode !== 'search') return;
    const hit = filteredHits[activeIndex];
    if (
      !hit ||
      !hit.file_id ||
      hit.file_type === 'app' ||
      hit.file_type === 'settings' ||
      hit.file_type === 'web' ||
      hit.file_type === 'news' ||
      hit.file_type === 'clipboard' ||
      hit.local_path.startsWith('http') ||
      hit.local_path.startsWith('app://') ||
      hit.local_path.startsWith('ms-settings:')
    ) {
      setPreviewData(null);
      return;
    }
    let cancelled = false;
    setPreviewBusy(true);
    void api
      .getFilePreview(hit.file_id)
      .then((d) => {
        if (!cancelled) setPreviewData(d);
      })
      .catch(() => {
        if (!cancelled) setPreviewData(null);
      })
      .finally(() => {
        if (!cancelled) setPreviewBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewOpen, activeIndex, filteredHits, toolMode]);

  const openExternalUrl = useCallback(async (url: string) => {
    if (window.recall?.shell?.openExternal) {
      await window.recall.shell.openExternal(url);
    } else {
      window.open(url, '_blank');
    }
    await window.recall?.quickSearch?.hide?.();
  }, []);

  const copyClipboardItem = useCallback(async (ci: ClipboardRecord) => {
    if (ci.kind === 'image' && ci.image_b64) {
      await window.recall?.clipboard?.writeImage?.(ci.image_b64);
    } else if (ci.content_text) {
      if (window.recall?.clipboard?.writeText) {
        await window.recall.clipboard.writeText(ci.content_text);
      } else {
        await navigator.clipboard.writeText(ci.content_text);
      }
    }
    await window.recall?.quickSearch?.hide?.();
  }, []);

  const openHit = useCallback(
    async (hit: QuickHit) => {
      try {
        if (
          hit.file_type === 'youtube' ||
          hit.file_type === 'web' ||
          hit.file_type === 'news' ||
          hit.file_type === 'weather' ||
          hit.file_type === 'google' ||
          hit.file_type === 'settings' ||
          hit.local_path.startsWith('http') ||
          hit.local_path.startsWith('ms-settings:')
        ) {
          await openExternalUrl(hit.local_path);
          return;
        }

        if (hit.file_type === 'clipboard') {
          const text = hit.content_snippet || hit.filename;
          if (window.recall?.clipboard?.writeText) {
            await window.recall.clipboard.writeText(text);
          } else {
            await navigator.clipboard.writeText(text);
          }
          await window.recall?.quickSearch?.hide?.();
          return;
        }

        if (hit.file_type === 'calc') {
          const copyText = hit.local_path.replace(/^calc:\/\//, '');
          await navigator.clipboard.writeText(copyText);
          setCopiedCalc(true);
          window.setTimeout(() => setCopiedCalc(false), 1200);
          return;
        }

        if (hit.file_type === 'date') {
          setEventFormOpen(true);
          return;
        }

        if (window.recall?.quickSearch?.open) {
          await window.recall.quickSearch.open(hit.local_path);
        } else {
          const base =
            (await window.recall?.api?.getBaseUrl?.()) || 'http://127.0.0.1:8000';
          window.open(
            `${base}/files/${encodeURIComponent(hit.file_id)}/content`,
            '_blank'
          );
        }
      } catch {
        /* ignore open errors */
      }
    },
    [openExternalUrl]
  );

  const runQuickAi = async () => {
    const prompt = query.trim();
    if (!prompt || aiBusy) return;
    setAiBusy(true);
    setAiMeta(null);
    try {
      const res = await api.aiChat({
        messages: [{ role: 'user', content: prompt }],
        response_length: 'brief',
        use_local_search: aiLocal,
        use_web_search: aiWeb,
      });
      setAiAnswer(res.error ? `Error: ${res.error}` : res.answer);
      setAiMeta({ provider: res.provider, model: res.model, error: res.error });
    } catch (err) {
      setAiAnswer(`Error: ${err instanceof Error ? err.message : 'AI request failed'}`);
    } finally {
      setAiBusy(false);
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const iso = smartPayload?.iso_date;
    const title = eventTitle.trim();
    if (!iso || !title || eventBusy) return;

    setEventBusy(true);
    setEventErr(null);
    try {
      if (window.recall?.events?.create) {
        await window.recall.events.create({
          title,
          event_date: iso,
          event_time: eventTime.trim() || undefined,
        });
      } else {
        const base =
          (await window.recall?.api?.getBaseUrl?.()) || 'http://127.0.0.1:8000';
        const res = await fetch(`${base}/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title,
            event_date: iso,
            event_time: eventTime.trim() || undefined,
          }),
        });
        if (!res.ok) throw new Error('Could not save event');
      }
      setEventTitle('');
      setEventTime('');
      setEventFormOpen(false);
      await executeQuery(query.trim(), true);
    } catch (err) {
      setEventErr(err instanceof Error ? err.message : 'Failed to save event');
    } finally {
      setEventBusy(false);
    }
  };

  const handleDeleteEvent = async (eventId: string) => {
    try {
      if (window.recall?.events?.delete) {
        await window.recall.events.delete(eventId);
      } else {
        const base =
          (await window.recall?.api?.getBaseUrl?.()) || 'http://127.0.0.1:8000';
        await fetch(`${base}/events/${encodeURIComponent(eventId)}`, {
          method: 'DELETE',
        });
      }
      await executeQuery(query.trim(), true);
    } catch {
      /* ignore */
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (eventFormOpen) {
        setEventFormOpen(false);
        return;
      }
      if (previewOpen) {
        setPreviewOpen(false);
        return;
      }
      void window.recall?.quickSearch?.hide?.();
      return;
    }

    // Tab / Shift+Tab cycles VectorDash tool modes (Search -> Clipboard -> AI -> Web)
    if (e.key === 'Tab' && !e.ctrlKey) {
      e.preventDefault();
      const idx = TOOL_MODES.findIndex((m) => m.id === toolMode);
      const nextIdx = (idx + (e.shiftKey ? TOOL_MODES.length - 1 : 1)) % TOOL_MODES.length;
      setToolMode(TOOL_MODES[nextIdx].id);
      return;
    }

    // Ctrl+Tab cycles category filters in Clipboard mode
    if (e.key === 'Tab' && e.ctrlKey) {
      e.preventDefault();
      if (toolMode === 'clipboard') {
        const i = CLIP_FILTERS.findIndex((f) => f.id === clipFilter);
        setClipFilter(CLIP_FILTERS[(i + 1) % CLIP_FILTERS.length].id);
      }
      return;
    }

    // Ctrl+C copies current result path / answer / clipboard entry when input has no text selection
    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      const selStart = inputRef.current?.selectionStart ?? 0;
      const selEnd = inputRef.current?.selectionEnd ?? 0;
      if (selStart === selEnd) {
        if (toolMode === 'ai' && aiAnswer) {
          e.preventDefault();
          void navigator.clipboard.writeText(aiAnswer);
          return;
        }
        if (toolMode === 'clipboard' && clipItems[clipIndex]?.content_text) {
          e.preventDefault();
          void copyClipboardItem(clipItems[clipIndex]);
          return;
        }
        if (filteredHits[activeIndex]?.local_path) {
          e.preventDefault();
          const val = filteredHits[activeIndex].local_path.replace(/^calc:\/\//, '');
          void navigator.clipboard.writeText(val);
          return;
        }
      }
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (toolMode === 'clipboard') {
        setClipIndex((i) => Math.min(i + 1, Math.max(clipItems.length - 1, 0)));
      } else {
        setActiveIndex((i) => Math.min(i + 1, Math.max(filteredHits.length - 1, 0)));
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (toolMode === 'clipboard') {
        setClipIndex((i) => Math.max(i - 1, 0));
      } else {
        setActiveIndex((i) => Math.max(i - 1, 0));
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (toolMode === 'ai') {
        void runQuickAi();
        return;
      }
      if (toolMode === 'clipboard') {
        const ci = clipItems[clipIndex];
        if (ci) void copyClipboardItem(ci);
        return;
      }
      if (toolMode === 'search' && instantPreview.intent === 'YOUTUBE') {
        const ytUrl =
          smartPayload?.youtube_url ||
          smartPayload?.url ||
          (instantPreview.query
            ? `https://www.youtube.com/results?search_query=${encodeURIComponent(instantPreview.query)}`
            : 'https://www.youtube.com');
        void openExternalUrl(ytUrl);
        return;
      }
      const hit = filteredHits[activeIndex];
      if (hit) {
        void openHit(hit);
      } else if (query.trim()) {
        void executeQuery(query.trim(), true);
      }
    }
  };

  const displayIntent: SmartIntent =
    toolMode === 'clipboard'
      ? 'CLIPBOARD'
      : toolMode === 'ai'
        ? 'AI'
        : toolMode === 'web'
          ? 'WEB'
          : query.trim()
            ? intent
            : 'FILES';

  const highlightTerm = intentQuery || query.trim();

  return (
    <div className="spotlight-root">
      <div className={`spotlight-card${previewOpen ? ' with-preview' : ''}`}>
        {/* Top Search Bar */}
        <SearchInput
          ref={inputRef}
          value={query}
          onChange={setQuery}
          onKeyDown={onKeyDown}
          hasMatch={filteredHits.length > 0}
          intent={displayIntent}
        />

        {/* VectorDash Mode Cycler + Category/Filter Pills */}
        <div className="spotlight-pills-row">
          <div className="spotlight-mode-group">
            {TOOL_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`spotlight-mode-btn${toolMode === m.id ? ' active' : ''}`}
                onClick={() => {
                  setToolMode(m.id);
                  focusInput();
                }}
              >
                {m.id === 'search' && <SearchIcon size={11} />}
                {m.id === 'clipboard' && <ClipboardIcon size={11} />}
                {m.id === 'ai' && <Sparkles size={11} />}
                {m.id === 'web' && <Globe size={11} />}
                <span>{m.label}</span>
              </button>
            ))}
          </div>

          {toolMode === 'search' && filteredHits.length > 0 && (
            <div className="spotlight-subpills">
              <button
                type="button"
                className={`spotlight-pill preview-toggle${previewOpen ? ' active' : ''}`}
                onClick={() => setPreviewOpen((v) => !v)}
                title="Toggle split-pane preview"
              >
                <Eye size={11} />
              </button>
            </div>
          )}

          {toolMode === 'clipboard' && (
            <div className="spotlight-subpills">
              {CLIP_FILTERS.map((cf) => (
                <button
                  key={cf.id}
                  type="button"
                  className={`spotlight-pill${clipFilter === cf.id ? ' active' : ''}`}
                  onClick={() => setClipFilter(cf.id)}
                >
                  {cf.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Divider */}
        <div className={`spotlight-divider${loading || aiBusy ? ' loading' : ''}`} />

        {/* CLIPBOARD MODE */}
        {toolMode === 'clipboard' && (
          <div className="spotlight-body">
            {clipItems.length === 0 && !loading && (
              <div className="spotlight-msg">No clipboard items found.</div>
            )}
            <div className="spotlight-results">
              {clipItems.map((ci, idx) => (
                <div
                  key={ci.id}
                  className={`spotlight-row${idx === clipIndex ? ' active' : ''}`}
                  onClick={() => void copyClipboardItem(ci)}
                  onMouseEnter={() => setClipIndex(idx)}
                >
                  <div className="spotlight-icon-box news">
                    <ClipboardIcon size={17} className="text-violet-600" />
                  </div>
                  <div className="spotlight-row-meta">
                    <div className="spotlight-row-title-line">
                      <span className="spotlight-row-title">
                        {ci.title ||
                          (ci.kind === 'image'
                            ? `Image (${ci.image_width ?? '?'}×${ci.image_height ?? '?'})`
                            : (ci.content_text || '').replace(/\s+/g, ' ').slice(0, 90))}
                      </span>
                      {ci.pinned && <span className="spotlight-domain-tag">Pinned</span>}
                      <button
                        type="button"
                        className="clip-pin-btn"
                        title={ci.pinned ? 'Unpin' : 'Pin'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void api.updateClipboard(ci.id, { pinned: !ci.pinned }).then(() => void loadClipboardMode());
                        }}
                      >
                        <Pin size={12} className={ci.pinned ? 'text-violet-600' : 'text-slate-400'} />
                      </button>
                    </div>
                    <div className="spotlight-row-subtitle">
                      {ci.kind.toUpperCase()} · {ci.kind === 'image' ? 'Press Enter to copy image' : `${ci.char_count} chars · Press Enter to copy`}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* AI MODE */}
        {toolMode === 'ai' && (
          <div className="spotlight-body">
            <div className="ai-quick-controls">
              <label className="ai-quick-toggle">
                <input
                  type="checkbox"
                  checked={aiLocal}
                  onChange={(e) => setAiLocal(e.target.checked)}
                />
                <span>Use Local Files</span>
              </label>
              <label className="ai-quick-toggle">
                <input
                  type="checkbox"
                  checked={aiWeb}
                  onChange={(e) => setAiWeb(e.target.checked)}
                />
                <span>Use Web Search</span>
              </label>
              <button
                type="button"
                disabled={aiBusy || !query.trim()}
                onClick={() => void runQuickAi()}
                className="smart-action-btn"
                style={{ marginLeft: 'auto' }}
              >
                <Send size={12} />
                <span>{aiBusy ? 'Thinking…' : 'Ask AI'}</span>
              </button>
            </div>

            {!aiAnswer && !aiBusy && (
              <div className="spotlight-initial">
                <p className="spotlight-hint-title">Ask Recall AI</p>
                <p className="spotlight-hint-sub">Type your question above and press Enter</p>
              </div>
            )}

            {aiAnswer && (
              <div className="spotlight-news-briefing">
                <div className="news-briefing-head">
                  <Sparkles size={13} className="text-violet-600" />
                  <span>
                    {aiMeta?.provider || 'AI'} {aiMeta?.model ? `· ${aiMeta.model}` : ''}
                  </span>
                  <button
                    type="button"
                    className="info-banner-link"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => void navigator.clipboard.writeText(aiAnswer)}
                  >
                    Copy
                  </button>
                </div>
                <p className="news-briefing-overview" style={{ whiteSpace: 'pre-wrap' }}>
                  {aiAnswer}
                </p>
              </div>
            )}
          </div>
        )}

        {/* SEARCH / WEB MODES */}
        {(toolMode === 'search' || toolMode === 'web') && (
          <div className={`spotlight-split${previewOpen ? ' open' : ''}`}>
            <div className="spotlight-body">
              {error && <div className="spotlight-msg error">{error}</div>}

              {!query.trim() && (
                <div className="spotlight-initial">
                  <p className="spotlight-hint-title">
                    {toolMode === 'web' ? 'Web Search' : 'Search anything'}
                  </p>
                </div>
              )}

              {query.trim() && loading && filteredHits.length === 0 && (
                <div className="spotlight-msg">
                  {displayIntent === 'WEB'
                    ? `Searching web for “${intentQuery || query.trim()}”…`
                    : displayIntent === 'NEWS'
                      ? `Fetching news${intentQuery ? ` on “${intentQuery}”` : ''}…`
                      : displayIntent === 'WEATHER'
                        ? `Checking weather${intentQuery ? ` for ${intentQuery}` : ''}…`
                        : 'Searching…'}
                </div>
              )}

              {/* DATE & Calendar Event Dynamic Card */}
              {query.trim() && displayIntent === 'DATE' && smartPayload?.full_date && (
                <div className="spotlight-smart-card date-card">
                  <div className="smart-card-top">
                    <div className="smart-card-icon date">
                      <Calendar size={20} />
                    </div>
                    <div className="smart-card-heading">
                      <div className="smart-card-badges">
                        <span className="smart-badge primary">{smartPayload.relative}</span>
                        <span className="smart-badge">Week {smartPayload.week_number}</span>
                        {smartPayload.timezone && (
                          <span className="smart-badge">{smartPayload.timezone}</span>
                        )}
                      </div>
                      <h3 className="smart-date-title">{smartPayload.full_date}</h3>
                      <p className="smart-date-sub">
                        {smartPayload.month} {smartPayload.year} · {smartPayload.iso_date}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="smart-action-btn"
                      onClick={() => setEventFormOpen((v) => !v)}
                    >
                      <Plus size={14} />
                      <span>New Event</span>
                    </button>
                  </div>

                  {eventFormOpen && (
                    <form onSubmit={handleCreateEvent} className="smart-event-form">
                      <input
                        type="text"
                        value={eventTitle}
                        onChange={(e) => setEventTitle(e.target.value)}
                        placeholder={`Event title on ${smartPayload.short_date}…`}
                        className="smart-event-input"
                        autoFocus
                      />
                      <input
                        type="text"
                        value={eventTime}
                        onChange={(e) => setEventTime(e.target.value)}
                        placeholder="Time (optional)"
                        className="smart-event-time"
                      />
                      <button
                        type="submit"
                        disabled={eventBusy || !eventTitle.trim()}
                        className="smart-event-save"
                      >
                        {eventBusy ? 'Saving…' : 'Save'}
                      </button>
                    </form>
                  )}
                  {eventErr && <p className="smart-error-inline">{eventErr}</p>}

                  <div className="smart-events-list">
                    {(smartPayload.events || []).length === 0 ? (
                      <p className="smart-events-empty">
                        No local calendar events on {smartPayload.short_date}.
                      </p>
                    ) : (
                      (smartPayload.events || []).map((ev) => (
                        <div key={ev.id} className="smart-event-row">
                          <Clock size={13} className="text-indigo-500 flex-shrink-0" />
                          <span className="smart-event-title">{ev.title}</span>
                          {ev.event_time && (
                            <span className="smart-event-timetag">{ev.event_time}</span>
                          )}
                          <button
                            type="button"
                            className="smart-event-del"
                            aria-label="Delete event"
                            onClick={() => void handleDeleteEvent(ev.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* CALCULATOR Dynamic Card */}
              {query.trim() && displayIntent === 'CALCULATOR' && smartPayload?.display && (
                <button
                  type="button"
                  className="spotlight-smart-card calc-card"
                  onClick={() => {
                    void navigator.clipboard.writeText(smartPayload.display || '');
                    setCopiedCalc(true);
                    window.setTimeout(() => setCopiedCalc(false), 1200);
                  }}
                >
                  <div className="smart-card-icon calc">
                    <Calculator size={20} />
                  </div>
                  <div className="smart-card-heading">
                    <p className="smart-calc-expr">{smartPayload.expression}</p>
                    <p className="smart-calc-res">= {smartPayload.display}</p>
                  </div>
                  <span className="smart-copy-chip">
                    {copiedCalc ? <Check size={13} /> : <Copy size={13} />}
                    {copiedCalc ? 'Copied' : 'Copy'}
                  </span>
                </button>
              )}

              {/* WEATHER Dynamic Card */}
              {query.trim() && displayIntent === 'WEATHER' && smartPayload?.weather && (
                <button
                  type="button"
                  className="spotlight-smart-card weather-card"
                  onClick={() =>
                    void openExternalUrl(
                      smartPayload.weather?.forecast_url || 'https://open-meteo.com'
                    )
                  }
                >
                  <div className="smart-card-icon weather">
                    <CloudSun size={22} />
                  </div>
                  <div className="smart-card-heading">
                    <h3 className="smart-weather-loc">{smartPayload.weather.location}</h3>
                    <p className="smart-weather-cond">
                      {smartPayload.weather.condition} · Feels like{' '}
                      {smartPayload.weather.feels_like_c}°C · Humidity{' '}
                      {smartPayload.weather.humidity}% · Wind {smartPayload.weather.wind_kmh} km/h
                    </p>
                  </div>
                  <div className="smart-weather-temp">
                    <span>{smartPayload.weather.temperature_c}°C</span>
                    <small>
                      H {smartPayload.weather.high_c}° / L {smartPayload.weather.low_c}°
                    </small>
                  </div>
                </button>
              )}

              {query.trim() && displayIntent === 'WEATHER' && smartPayload?.error && (
                <div className="spotlight-msg error">{smartPayload.error}</div>
              )}

              {/* NEWS Gemini Summary + Notice */}
              {query.trim() && displayIntent === 'NEWS' && smartPayload?.summary && (
                <div className="spotlight-news-briefing">
                  <div className="news-briefing-head">
                    <Sparkles size={14} className="text-violet-600" />
                    <span>Gemini Briefing · {smartPayload.topic || 'Headlines'}</span>
                    {smartPayload.summary.model && (
                      <span className="news-model-tag">{smartPayload.summary.model}</span>
                    )}
                  </div>
                  {smartPayload.summary.overview && (
                    <p className="news-briefing-overview">{smartPayload.summary.overview}</p>
                  )}
                  {smartPayload.summary.highlights &&
                    smartPayload.summary.highlights.length > 0 && (
                      <ul className="news-briefing-bullets">
                        {smartPayload.summary.highlights.map((b, i) => (
                          <li key={i}>{b}</li>
                        ))}
                      </ul>
                    )}
                </div>
              )}

              {query.trim() &&
                displayIntent === 'NEWS' &&
                !smartPayload?.summary &&
                smartPayload?.summary_note && (
                  <div className="spotlight-info-banner">
                    <span>{smartPayload.summary_note}</span>
                    <button
                      type="button"
                      className="info-banner-link"
                      onClick={() => void window.recall?.app?.openSettings?.()}
                    >
                      Open Settings
                    </button>
                  </div>
                )}

              {query.trim() &&
                (displayIntent === 'WEB' || displayIntent === 'NEWS') &&
                smartPayload?.error && (
                  <div className="spotlight-msg error">
                    {smartPayload.error}
                    {smartPayload.browser_url && (
                      <button
                        type="button"
                        className="err-browser-btn"
                        onClick={() => void openExternalUrl(smartPayload.browser_url!)}
                      >
                        Open in browser <ExternalLink size={12} />
                      </button>
                    )}
                  </div>
                )}

              {/* YOUTUBE Action Card */}
              {query.trim() && displayIntent === 'YOUTUBE' && filteredHits.length > 0 && (
                <button
                  type="button"
                  className="spotlight-smart-card youtube-card"
                  onClick={() => void openHit(filteredHits[0])}
                >
                  <div className="smart-card-icon youtube">
                    <Youtube size={22} />
                  </div>
                  <div className="smart-card-heading">
                    <h3 className="smart-yt-title">{filteredHits[0].filename}</h3>
                    <p className="smart-yt-url">{filteredHits[0].local_path}</p>
                  </div>
                  <span className="smart-open-chip">
                    Enter <ExternalLink size={12} />
                  </span>
                </button>
              )}

              {/* List Results */}
              {query.trim() &&
                displayIntent !== 'DATE' &&
                displayIntent !== 'CALCULATOR' &&
                displayIntent !== 'WEATHER' &&
                displayIntent !== 'YOUTUBE' &&
                !loading &&
                filteredHits.length === 0 &&
                !error &&
                !smartPayload?.error && (
                  <div className="spotlight-msg">
                    {displayIntent === 'WEB' && !intentQuery
                      ? 'Type a search query (e.g. web fastapi docs)'
                      : `No ${displayIntent === 'NOTES' ? 'notes' : 'results'} found for “${highlightTerm}”`}
                  </div>
                )}

              {displayIntent !== 'DATE' &&
                displayIntent !== 'CALCULATOR' &&
                displayIntent !== 'WEATHER' &&
                displayIntent !== 'YOUTUBE' &&
                filteredHits.length > 0 && (
                  <SearchResults
                    hits={filteredHits}
                    query={highlightTerm}
                    activeIndex={activeIndex}
                    onSelect={(hit) => void openHit(hit)}
                    onHover={setActiveIndex}
                  />
                )}
            </div>

            {/* Inline Split-Pane Preview Drawer */}
            {previewOpen && (
              <div className="spotlight-preview-pane">
                {previewBusy && <p className="preview-muted">Loading preview…</p>}
                {!previewBusy && !previewData && (
                  <p className="preview-muted">Select an indexed file or image to preview.</p>
                )}
                {!previewBusy && previewData && (
                  <div className="preview-content">
                    <p className="preview-name">{previewData.filename}</p>
                    <p className="preview-path" title={previewData.local_path}>
                      {previewData.local_path}
                    </p>
                    {previewData.image_data_url && (
                      <img
                        src={previewData.image_data_url}
                        alt={previewData.filename}
                        className="preview-img"
                      />
                    )}
                    {previewData.text && (
                      <pre className="preview-text">{previewData.text.slice(0, 1500)}</pre>
                    )}
                    <div className="preview-actions">
                      <button
                        type="button"
                        className="smart-action-btn"
                        onClick={() => void window.recall?.quickSearch?.open?.(previewData.local_path)}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className="info-banner-link"
                        onClick={() => void window.recall?.shell?.showItemInFolder?.(previewData.local_path)}
                      >
                        <FolderOpen size={11} /> Folder
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default QuickSearch;
