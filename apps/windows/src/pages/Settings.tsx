import { version } from '../../package.json';
import Themes from '@/components/Themes';
import { Paintbrush, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState, useEffect } from 'react';
const recallLogo = './recall-logo.png';
import {
  Settings as SettingsIcon,
  Database,
  Cpu,
  Info,
  FolderOpen,

  Keyboard,
  HardDrive,
  Plus,
  Trash2,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Bot,
  Key,
  Server,
  Clipboard as ClipboardIcon,
  Network,
  Copy,
} from 'lucide-react';
import { discoverCloudModel } from '@/services/cloudModel';
import { useApi } from '@/hooks/useApi';
import { api } from '@/services/api';
import { useToast } from '@/components/Toast';
import type { HealthResponse, StatsResponse, IndexingStatus } from '@/services/api';

interface ToggleProps {
  label: string;
  description: string;
  enabled: boolean;
  onToggle: () => void;
}

function ToggleOption({ label, description, enabled, onToggle }: ToggleProps) {
  return (
    <div className="flex items-center justify-between py-3.5">
      <div>
        <p className="text-sm font-semibold text-slate-800">{label}</p>
        <p className="text-xs text-slate-500 mt-0.5">{description}</p>
      </div>
      <button
        type="button"
        onClick={onToggle}
        role="switch"
        aria-label={label}
        aria-checked={enabled}
        className="pref-switch"
      >
        <span />
      </button>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

function Settings() {
  const { toast } = useToast();
  const [autoProcess, setAutoProcess] = useState(true);
  const [ocrEnabled, setOcrEnabled] = useState(true);
  const [tesseractPath, setTesseractPath] = useState(
    'C:\\Program Files\\Tesseract-OCR\\tesseract.exe'
  );
  const [launchAtLogin, setLaunchAtLogin] = useState(false);
  const [shortcut, setShortcut] = useState('Control+Space');
  const [activeShortcut, setActiveShortcut] = useState<string | null>(null);

  // Local AI & Ollama / API Model configuration
  const [aiProvider, setAiProvider] = useState<'local' | 'ollama' | 'openai' | 'gemini'>('ollama');
  const [ollamaEndpoint, setOllamaEndpoint] = useState('http://127.0.0.1:11434');
  const [ollamaModel, setOllamaModel] = useState('llama3.2');
  const [apiKey, setApiKey] = useState('');
  const [savingAi, setSavingAi] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiStatusMessage, setAiStatusMessage] = useState<string | null>(null);

  // VectorDash Clipboard & MCP Server configuration
  const [clipboardEnabled, setClipboardEnabled] = useState(true);
  const [clipboardCaptureImages, setClipboardCaptureImages] = useState(true);
  const [mcpEnabled, setMcpEnabled] = useState(false);
  const [mcpPort, setMcpPort] = useState(8790);
  const [mcpAuth, setMcpAuth] = useState(true);
  const [mcpToken, setMcpToken] = useState('');
  const [mcpRunning, setMcpRunning] = useState(false);
  const [mcpUrl, setMcpUrl] = useState('http://127.0.0.1:8790/mcp');

  const { data: health } = useApi<HealthResponse>(
    api.getHealth
  );

  const { data: stats } = useApi<StatsResponse>(
    api.getStats
  );

  const {
    data: indexing,
    refetch: refetchIndexing,
  } = useApi<IndexingStatus>(api.getIndexingStatus);

  useEffect(() => {
    void (async () => {
      try {
        const settings = await window.recall?.settings?.get?.();
        if (settings) {
          setLaunchAtLogin(Boolean(settings.launchAtLogin));
          setShortcut(settings.quickSearchShortcut || 'Control+Space');
          if (settings.aiProvider) setAiProvider(settings.aiProvider);
          if (settings.ollamaEndpoint) setOllamaEndpoint(settings.ollamaEndpoint);
          if (settings.ollamaModel) setOllamaModel(settings.ollamaModel);
          if (settings.apiKey) setApiKey(settings.apiKey);
          if (settings.apiModel && (settings.aiProvider === 'gemini' || settings.aiProvider === 'openai')) {
            setAiStatusMessage(`Selected model: ${settings.apiModel}`);
          }
          if (typeof settings.clipboardEnabled === 'boolean') setClipboardEnabled(settings.clipboardEnabled);
          if (typeof settings.clipboardCaptureImages === 'boolean') setClipboardCaptureImages(settings.clipboardCaptureImages);
          if (typeof settings.mcpEnabled === 'boolean') setMcpEnabled(settings.mcpEnabled);
          if (typeof settings.mcpPort === 'number') setMcpPort(settings.mcpPort);
          if (typeof settings.mcpAuth === 'boolean') setMcpAuth(settings.mcpAuth);
          if (settings.mcpToken) setMcpToken(settings.mcpToken);
        }
        try {
          const mcp = await api.getMcpStatus();
          setMcpRunning(mcp.running);
          setMcpUrl(mcp.url);
        } catch {
          /* ignore */
        }
        const info = (await window.recall?.quickSearch?.getShortcut?.()) as
          | { accelerator?: string }
          | undefined;
        if (info?.accelerator) setActiveShortcut(info.accelerator);
      } catch {
        // running outside Electron
      }
    })();
  }, []);

  // Live progress while scanning/indexing
  useEffect(() => {
    const busy =
      indexing?.status === 'scanning' ||
      indexing?.status === 'indexing' ||
      (indexing?.files_pending || 0) > 0;
    if (!busy) return;
    const id = window.setInterval(() => refetchIndexing(), 2000);
    return () => window.clearInterval(id);
  }, [indexing?.status, indexing?.files_pending, refetchIndexing]);

  const saveAiSettings = async () => {
    setSavingAi(true);
    setAiStatusMessage(null);
    try {
      let apiModel = '';
      if (aiProvider === 'gemini' || aiProvider === 'openai') {
        try {
          apiModel = await discoverCloudModel(aiProvider, apiKey);
        } catch (probeErr) {
          apiModel = aiProvider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini';
          const reason = probeErr instanceof Error ? probeErr.message : 'Model check skipped';
          setAiStatusMessage(`Saved with fallback model ${apiModel} (${reason})`);
        }
      }
      await window.recall?.settings?.update?.({
        aiProvider,
        ollamaEndpoint,
        ollamaModel,
        apiKey: apiKey.trim(),
        apiModel,
      });
      if (apiModel && !aiStatusMessage) setAiStatusMessage(`Selected model: ${apiModel}`);
      toast('AI settings saved successfully', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save AI settings', 'error');
    } finally {
      setSavingAi(false);
    }
  };

  const testAiConnection = async () => {
    setTestingAi(true);
    setAiStatusMessage(null);
    try {
      if (aiProvider === 'ollama') {
        const res = await fetch(`${ollamaEndpoint.replace(/\/$/, '')}/api/tags`);
        if (!res.ok) throw new Error(`Ollama returned status ${res.status}`);
        const data = (await res.json()) as { models?: Array<{ name: string }> };
        const modelNames = data.models?.map((m) => m.name) || [];
        const hasModel = modelNames.some((m) => m.includes(ollamaModel));
        if (hasModel) {
          setAiStatusMessage(`Connected! Found model "${ollamaModel}" in Ollama.`);
          toast('Ollama connected & model verified', 'success');
        } else {
          setAiStatusMessage(`Ollama is running, but model "${ollamaModel}" was not found. Available: ${modelNames.join(', ') || 'none'}. Run: ollama run ${ollamaModel}`);
          toast('Ollama reachable, model missing', 'info');
        }
      } else if (aiProvider === 'openai' || aiProvider === 'gemini') {
        const model = await discoverCloudModel(aiProvider, apiKey);
        setAiStatusMessage(`Selected model: ${model}`);
        toast('Model lookup succeeded', 'success');
      } else {
        setAiStatusMessage('Built-in Local Evaluator is ready (zero config needed).');
        toast('Local assistant ready', 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      setAiStatusMessage(`Error: ${msg}`);
      toast(`AI Test Failed: ${msg}`, 'error');
    } finally {
      setTestingAi(false);
    }
  };

  const addFolder = async () => {
    try {
      const folder = await window.recall?.dialog?.openDirectory?.();
      if (!folder) return;
      await api.addIndexRoot(folder);
      toast(`Indexing started for ${folder}`, 'success');
      refetchIndexing();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add folder', 'error');
    }
  };

  const addDrive = async (drivePath: string) => {
    const ok = window.confirm(
      `Index ${drivePath}?\n\nWindows/system folders are skipped automatically. Large drives can take a while.`
    );
    if (!ok) return;
    try {
      await api.addIndexRoot(drivePath);
      toast(`Indexing started for ${drivePath}`, 'success');
      refetchIndexing();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add drive', 'error');
    }
  };

  const removeRoot = async (id: string, folderPath: string) => {
    if (!window.confirm(`Stop indexing “${folderPath}”?`)) return;
    const wipe = window.confirm(
      'Also remove search records for files in this folder from the local index?'
    );
    try {
      await api.removeIndexRoot(id, wipe);
      toast('Folder removed from indexing', 'success');
      refetchIndexing();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove folder', 'error');
    }
  };

  const toggleLaunchAtLogin = async () => {
    const next = !launchAtLogin;
    setLaunchAtLogin(next);
    try {
      await window.recall?.settings?.update?.({ launchAtLogin: next });
      toast(
        next ? 'Recall will launch at login' : 'Launch at login disabled',
        'success'
      );
    } catch {
      setLaunchAtLogin(!next);
      toast('Could not update launch setting', 'error');
    }
  };

  const saveShortcut = async () => {
    if (!window.recall?.quickSearch?.setShortcut) {
      toast('Shortcut changes require the desktop app', 'error');
      return;
    }
    const result = await window.recall.quickSearch.setShortcut(shortcut.trim());
    if (result.ok) {
      setActiveShortcut(shortcut.trim());
      toast(`Quick Search bound to ${shortcut.trim()}`, 'success');
    } else {
      toast(result.error || 'Could not register shortcut', 'error');
    }
  };

  const [trail, setTrail] = useState(['Personalization']);
  const [position, setPosition] = useState(0);
  const [filter, setFilter] = useState('');
  const page = trail[position];
  useEffect(() => { document.querySelector('.preferences')?.scrollTo(0,0); }, [page]);
  const tabs = [
    { name: 'Personalization', icon: Paintbrush, color: '#ffb55a', tags: 'themes appearance colors' },
    { name: 'General', icon: SettingsIcon, color: '#7bdcff', tags: 'login startup ocr' },
    { name: 'Indexing', icon: HardDrive, color: '#48bcff', tags: 'local folders files scan' },
    { name: 'Hotkeys', icon: Keyboard, color: '#adb8c7', tags: 'quick search shortcut accelerator' },
    { name: 'AI assistant', icon: Bot, color: '#bb9aff', tags: 'api model' },
    { name: 'Clipboard', icon: ClipboardIcon, color: '#5ae0bc', tags: 'history' },
    { name: 'Agent access', icon: Network, color: '#65beff', tags: 'mcp server' },
    { name: 'Storage', icon: Database, color: '#f6ad83', tags: 'database' },
    { name: 'About', icon: Info, color: '#8dbcff', tags: 'recall version' },
  ].filter(tab => (tab.name + ' ' + tab.tags).toLowerCase().includes(filter.trim().toLowerCase()));
  function navigate(name: string) {
    setFilter('');
    if (name === page) return;
    setTrail([...trail.slice(0, position + 1), name]);
    setPosition(position + 1);
  }
  const personal = page === 'Personalization';
  return (
    <div className="pref-layout">
      <aside className="pref-rail">
        <div className="pref-history">
          <button aria-label="Back" disabled={!position} onClick={() => setPosition(position - 1)}><ChevronLeft/></button>
          <button aria-label="Forward" disabled={position === trail.length-1} onClick={() => setPosition(position + 1)}><ChevronRight/></button>
        </div>
        <input type="search" aria-label="Search settings" placeholder="Search settings" value={filter}
          onChange={e => setFilter(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && tabs.length) navigate(tabs[0].name);
          }}/>
        <nav aria-label="Settings sections">
          {tabs.map(({ name, icon: Icon, color }) => (
            <button key={name} type="button" aria-current={page === name ? 'page' : undefined}
              onClick={() => navigate(name)}>
              <Icon size={20} color={color}/>{name}
            </button>
          ))}
          {!tabs.length && <small>No matching settings</small>}
        </nav>
      </aside>
      <div className="pref-content">
        <header><h1><span>{personal ? page : 'Settings'}</span><ChevronRight size={21}/>{personal ? 'Themes' : page}</h1></header>
        {personal && <Themes/>}
      {/* General Settings */}
      <section hidden={page !== 'General'} className="pref-panel">
        <div className="flex items-center gap-2.5 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="w-8 h-8 rounded-lg bg-violet-100 flex items-center justify-center text-violet-600">
            <SettingsIcon size={16} />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">Startup and processing</h2>
        </div>
        <div className="px-6 divide-y divide-slate-100">
          <ToggleOption
            label="Launch at login"
            description="Start Recall in the background when Windows signs in"
            enabled={launchAtLogin}
            onToggle={() => void toggleLaunchAtLogin()}
          />
          <ToggleOption
            label="Auto-process new files"
            description="Automatically index and process files when they are added"
            enabled={autoProcess}
            onToggle={() => setAutoProcess((prev) => !prev)}
          />
          <ToggleOption
            label="Text recognition (OCR)"
            description="Make text in images and screenshots searchable"
            enabled={ocrEnabled}
            onToggle={() => setOcrEnabled((prev) => !prev)}
          />
        </div>
      </section>

      {/* Quick Search Shortcut */}
      <section hidden={page !== 'Hotkeys'} className="pref-panel">
        <div className="flex items-center gap-2.5 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center text-indigo-600">
            <Keyboard size={16} />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">Quick Search</h2>
        </div>
        <div className="px-6 py-5 space-y-4">
          <p className="text-xs text-slate-500">
            Active global shortcut:{' '}
            <span className="font-mono font-semibold px-2 py-0.5 rounded bg-violet-100 text-violet-800">
              {activeShortcut || 'Not registered'}
            </span>
          </p>
          <div>
            <label
              htmlFor="qs-shortcut"
              className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wide"
            >
              Keyboard shortcut
            </label>
            <div className="flex gap-2">
              <input
                id="qs-shortcut"
                type="text"
                value={shortcut}
                onChange={(e) => setShortcut(e.target.value)}
                placeholder="Control+Space"
                className="flex-1 h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:bg-white transition-all"
              />
              <button
                type="button"
                onClick={() => void saveShortcut()}
                className="liquid-btn px-4 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 text-white rounded-xl text-sm font-medium shadow-md shadow-violet-500/20 hover:shadow-lg hover:shadow-violet-500/30"
              >
                Apply
              </button>
            </div>
            <p className="text-xs text-slate-400 mt-1.5">
              Default is Control+Space. Falls back to Control+Shift+Space or Alt+Space if taken.
            </p>
          </div>
        </div>
      </section>

      {/* Local storage indexing */}
      <section hidden={page !== 'Indexing'} className="pref-panel">
        <div className="flex items-center gap-2.5 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-600">
            <HardDrive size={16} />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">Local Storage Indexing</h2>
        </div>
        <div className="px-6 py-5 space-y-5">
          <p className="text-xs text-slate-500 leading-relaxed">
            Choose folders or drives on this PC. Recall indexes them locally with zero cloud upload.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Status</p>
              <p className="font-bold text-slate-800 capitalize mt-1">
                {indexing?.paused ? 'paused' : indexing?.status || '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Indexed</p>
              <p className="font-bold text-violet-700 mt-1">
                {indexing?.files_indexed ?? '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Pending</p>
              <p className="font-bold text-amber-600 mt-1">
                {indexing?.files_pending ?? '—'}
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Failed</p>
              <p className="font-bold text-rose-600 mt-1">
                {indexing?.files_failed ?? '—'}
              </p>
            </div>
          </div>

          {indexing?.current_file && (
            <p className="text-xs text-slate-500 truncate bg-slate-50 p-2 rounded-lg border border-slate-200" title={indexing.current_file}>
              Indexing: {indexing.current_file}
            </p>
          )}

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => void addFolder()}
              className="liquid-btn inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 text-white rounded-xl text-xs font-semibold shadow-sm"
            >
              <Plus size={15} />
              Add folder
            </button>
            {indexing?.paused ? (
              <button
                type="button"
                onClick={() => void api.resumeIndexing().then(() => refetchIndexing())}
                className="liquid-btn inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-sm"
              >
                <Play size={15} />
                Resume
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void api.pauseIndexing().then(() => refetchIndexing())}
                className="liquid-btn inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-sm"
              >
                <Pause size={15} />
                Pause
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void api.startIndexing(false).then(() => {
                  toast('Scan started', 'success');
                  refetchIndexing();
                })
              }
              className="liquid-btn inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-sm"
            >
              <RefreshCw size={15} />
              Rescan
            </button>
            <button
              type="button"
              onClick={() => {
                if (!window.confirm('Rebuild the entire local index?')) return;
                void api.rebuildIndex().then(() => {
                  toast('Rebuild started', 'success');
                  refetchIndexing();
                });
              }}
              className="liquid-btn inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-700 shadow-sm"
            >
              Rebuild index
            </button>
            <button
              type="button"
              onClick={() => {
                if (!window.confirm('Clear all auto-indexed search data?')) return;
                void api.clearIndex().then(() => {
                  toast('Local index cleared', 'success');
                  refetchIndexing();
                });
              }}
              className="liquid-btn inline-flex items-center gap-1.5 px-3.5 py-2 bg-rose-50 border border-rose-200 text-rose-600 rounded-xl text-xs font-semibold hover:bg-rose-100"
            >
              Clear index
            </button>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-2.5">
              Available Drives
            </p>
            <div className="flex flex-wrap gap-2">
              {(indexing?.drives || []).map((d) => {
                const already = (indexing?.roots || []).some(
                  (r) => r.path.toLowerCase() === d.path.toLowerCase()
                );
                return (
                  <button
                    key={d.path}
                    type="button"
                    disabled={already}
                    onClick={() => void addDrive(d.path)}
                    className="liquid-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                  >
                    <HardDrive size={13} />
                    {d.label}
                    {already ? ' · added' : ''}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-2.5">
              Indexed Folders
            </p>
            {(indexing?.roots || []).length === 0 ? (
              <div className="py-3 space-y-2">
                <p className="text-xs text-slate-400">
                  No folders yet — add Documents, Downloads, or a drive to begin.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    void api.seedDefaultRoots().then((res) => {
                      toast(
                        `Added ${res.roots?.length ?? 0} default folders`,
                        'success'
                      );
                      refetchIndexing();
                    }).catch((err) =>
                      toast(
                        err instanceof Error ? err.message : 'Could not seed folders',
                        'error'
                      )
                    )
                  }
                  className="liquid-btn inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 text-white rounded-xl text-xs font-semibold shadow-sm"
                >
                  <Plus size={15} />
                  Index my folders (Documents, Desktop, Downloads…)
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
                {(indexing?.roots || []).map((root) => (
                  <li
                    key={root.id}
                    className="flex items-center gap-3 px-3.5 py-2.5"
                  >
                    <FolderOpen size={16} className="text-slate-400 flex-shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-800 truncate">
                        {root.path}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {root.files_discovered ?? 0} discovered
                        {root.last_scan_at
                          ? ` · last scan ${new Date(root.last_scan_at).toLocaleTimeString()}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void removeRoot(root.id, root.path)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 transition-colors"
                      aria-label="Remove folder"
                    >
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Processing */}
      <section hidden={page !== 'Indexing'} className="pref-panel">
        <div className="flex items-center gap-2.5 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center text-amber-600">
            <Cpu size={16} />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">Processing Engine</h2>
        </div>
        <div className="px-6 py-5 space-y-4">
          <div>
            <label
              htmlFor="tesseract-path"
              className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wide"
            >
              Tesseract OCR Executable
            </label>
            <input
              id="tesseract-path"
              type="text"
              value={tesseractPath}
              onChange={(e) => setTesseractPath(e.target.value)}
              className="w-full h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:bg-white transition-all"
            />
            <p className="text-xs text-slate-400 mt-1">
              Embedded standalone binary automatically located in bin/tesseract or standard system path.
            </p>
          </div>
        </div>
      </section>

      {/* AI Assistant Configuration */}
      <section hidden={page !== 'AI assistant'} className="pref-panel">
        <div className="flex items-center gap-2.5 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-600">
            <Bot size={16} />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">AI Assistant (Ollama & Cloud Models)</h2>
        </div>
        <div className="px-6 py-5 space-y-5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-2 uppercase tracking-wide">
              AI Provider
            </label>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
              {[
                { id: 'ollama', label: 'Ollama (Local LLM)', icon: <Server size={14} /> },
                { id: 'openai', label: 'OpenAI (API Key)', icon: <Key size={14} /> },
                { id: 'gemini', label: 'Google Gemini', icon: <Sparkles size={14} /> },
                { id: 'local', label: 'Built-in AST Engine', icon: <Cpu size={14} /> },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={savingAi || testingAi}
                  onClick={() => {
                    if (aiProvider === p.id) return;
                    setAiProvider(p.id as typeof aiProvider);
                    setApiKey('');
                    setAiStatusMessage(null);
                  }}
                  className={`liquid-btn flex items-center justify-center gap-1.5 p-2.5 rounded-xl text-xs font-medium border transition-all ${
                    aiProvider === p.id
                      ? 'bg-violet-600 text-white border-violet-600 shadow-sm shadow-violet-500/25'
                      : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  {p.icon}
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
          </div>

          {aiProvider === 'ollama' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wide">
                  Ollama Base URL
                </label>
                <input
                  type="text"
                  value={ollamaEndpoint}
                  onChange={(e) => setOllamaEndpoint(e.target.value)}
                  placeholder="http://127.0.0.1:11434"
                  className="w-full h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:bg-white transition-all"
                />
                <p className="text-[11px] text-slate-400 mt-1">Default local port is 11434</p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wide">
                  Ollama Model Tag
                </label>
                <input
                  type="text"
                  value={ollamaModel}
                  onChange={(e) => setOllamaModel(e.target.value)}
                  placeholder="llama3.2, mistral, qwen2.5, phi3, etc."
                  className="w-full h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:bg-white transition-all"
                />
                <p className="text-[11px] text-slate-400 mt-1">e.g. llama3.2, mistral, phi3</p>
              </div>
            </div>
          )}

          {(aiProvider === 'openai' || aiProvider === 'gemini') && (
            <div className="pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5 uppercase tracking-wide">
                  {aiProvider === 'openai' ? 'OpenAI API Key' : 'Gemini API Key'}
                </label>
                <input
                  type="password"
                  value={apiKey}
                  disabled={savingAi || testingAi}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setAiStatusMessage(null);
                  }}
                  placeholder={aiProvider === 'openai' ? 'sk-...' : 'AIzaSy...'}
                  className="w-full h-10 px-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-400 focus:bg-white transition-all"
                />
              </div>
            </div>
          )}

          {aiStatusMessage && (
            <div className="p-3 bg-violet-50 border border-violet-200/60 rounded-xl text-xs text-violet-800">
              {aiStatusMessage}
            </div>
          )}

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={saveAiSettings}
              disabled={savingAi || testingAi}
              className="liquid-btn px-4 py-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white rounded-xl text-xs font-semibold shadow-sm transition-all"
            >
              {savingAi ? 'Saving…' : 'Save AI Settings'}
            </button>
            <button
              type="button"
              onClick={testAiConnection}
              disabled={testingAi || savingAi}
              className="liquid-btn px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-semibold shadow-sm transition-all"
            >
              {testingAi ? 'Testing Connection…' : 'Test Connection'}
            </button>
          </div>
        </div>
      </section>

      {/* Clipboard Manager */}
      <section hidden={page !== 'Clipboard'} className="pref-panel">
        <div className="flex items-center gap-2.5 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="w-8 h-8 rounded-lg bg-violet-100 flex items-center justify-center text-violet-600">
            <ClipboardIcon size={16} />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">Clipboard Manager</h2>
        </div>
        <div className="px-6 divide-y divide-slate-100">
          <ToggleOption
            label="Enable clipboard history"
            description="Automatically record copied text and links locally"
            enabled={clipboardEnabled}
            onToggle={() => {
              const next = !clipboardEnabled;
              setClipboardEnabled(next);
              void window.recall?.settings?.update?.({ clipboardEnabled: next });
            }}
          />
          <ToggleOption
            label="Capture copied images"
            description="Store copied screenshots and images in local clipboard history"
            enabled={clipboardCaptureImages}
            onToggle={() => {
              const next = !clipboardCaptureImages;
              setClipboardCaptureImages(next);
              void window.recall?.settings?.update?.({ clipboardCaptureImages: next });
            }}
          />
        </div>
      </section>

      {/* MCP Server (VectorDash Agent Access) */}
      <section hidden={page !== 'Agent access'} className="pref-panel">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center text-indigo-600">
              <Network size={16} />
            </div>
            <h2 className="text-sm font-semibold text-slate-800">MCP Server (Agent Access)</h2>
          </div>
          <span
            className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
              mcpRunning ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
            }`}
          >
            {mcpRunning ? `Running · :${mcpPort}` : 'Stopped'}
          </span>
        </div>
        <div className="px-6 py-4 space-y-4">
          <ToggleOption
            label="Enable MCP Streamable HTTP Server"
            description="Allow trusted local AI agents to search indexed files via HTTP POST /mcp"
            enabled={mcpEnabled}
            onToggle={() => {
              const next = !mcpEnabled;
              setMcpEnabled(next);
              void window.recall?.settings?.update?.({ mcpEnabled: next }).then(async () => {
                window.setTimeout(async () => {
                  try {
                    const st = await api.reloadMcp();
                    setMcpRunning(st.running);
                    setMcpUrl(st.url);
                  } catch {
                    /* ignore */
                  }
                }, 150);
              });
            }}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1 uppercase tracking-wide">
                MCP Port
              </label>
              <input
                type="number"
                value={mcpPort}
                onChange={(e) => setMcpPort(Number(e.target.value) || 8790)}
                className="w-full h-9 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const cfg = JSON.stringify(
                    {
                      url: mcpUrl || `http://127.0.0.1:${mcpPort}/mcp`,
                      transport: 'streamable-http',
                      headers: mcpAuth ? { Authorization: `Bearer ${mcpToken}` } : {},
                    },
                    null,
                    2
                  );
                  void navigator.clipboard.writeText(cfg);
                  toast('MCP connection config copied', 'success');
                }}
                className="h-9 px-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
              >
                <Copy size={13} /> Copy MCP connection
              </button>
              <button
                type="button"
                onClick={() => {
                  void window.recall?.settings
                    ?.update?.({ mcpEnabled, mcpPort, mcpAuth })
                    .then(async () => {
                      const st = await api.reloadMcp();
                      setMcpRunning(st.running);
                      setMcpUrl(st.url);
                      toast(st.running ? `MCP running at ${st.url}` : 'MCP server stopped', 'info');
                    });
                }}
                className="h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
              >
                Apply MCP
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Storage and Database */}
      <section hidden={page !== 'Storage'} className="pref-panel">
        <div className="flex items-center gap-2.5 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="w-8 h-8 rounded-lg bg-sky-100 flex items-center justify-center text-sky-600">
            <Database size={16} />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">Storage & Database</h2>
        </div>
        <div className="px-6 py-4 space-y-3 divide-y divide-slate-100">
          <div className="flex items-center justify-between pt-1">
            <div className="flex items-center gap-2">
              <FolderOpen size={16} className="text-slate-400" />
              <span className="text-sm text-slate-700">Database Location</span>
            </div>
            <span className="text-xs text-slate-500 font-mono">database/recall.db</span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-sm text-slate-700">Total Indexed Records</span>
            <span className="text-sm font-semibold text-slate-800">{stats?.total_files ?? '—'}</span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-sm text-slate-700">Total Storage Processed</span>
            <span className="text-sm font-semibold text-slate-800">
              {stats ? formatBytes(stats.total_size) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-sm text-slate-700">Indexed (Completed)</span>
            <span className="text-sm font-semibold text-emerald-600">
              {stats?.completed ?? '—'}
            </span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-sm text-slate-700">Pending Background Processing</span>
            <span className="text-sm font-semibold text-amber-600">
              {stats?.pending ?? '—'}
            </span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-sm text-slate-700">Failed / Unreadable</span>
            <span className="text-sm font-semibold text-rose-600">
              {stats?.failed ?? '—'}
            </span>
          </div>
        </div>
      </section>

      {/* About */}
      <section hidden={page !== 'About'} className="pref-panel">
        <div className="flex items-center gap-2.5 px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="w-8 h-8 rounded-lg bg-purple-100 flex items-center justify-center text-purple-600">
            <Info size={16} />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">About Recall</h2>
        </div>
        <div className="px-6 py-4 space-y-3 divide-y divide-slate-100">
          <div className="flex items-center justify-between pt-1">
            <span className="text-sm text-slate-700">Application</span>
            <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-800">
              <img
                src={recallLogo}
                alt=""
                className="w-5 h-5 rounded-md object-cover shadow-sm"
                draggable={false}
              />
              Recall
            </span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-sm text-slate-700">Version</span>
            <span className="text-xs text-slate-500 font-mono font-medium">{version} (Desktop)</span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-sm text-slate-700">Backend Status</span>
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                health?.status === 'healthy' || health?.status === 'ok'
                  ? 'bg-emerald-100/80 text-emerald-700'
                  : 'bg-rose-100/80 text-rose-700'
              }`}
            >
              {health?.status === 'healthy' || health?.status === 'ok'
                ? 'Connected (Self-Hosted)'
                : 'Starting engine…'}
            </span>
          </div>
          <div className="flex items-center justify-between pt-3">
            <span className="text-sm text-slate-700">Description</span>
            <span className="text-xs text-slate-500">Personal Digital Search Engine</span>
          </div>
        </div>
      </section>
      </div>
    </div>
  );
}

export default Settings;
