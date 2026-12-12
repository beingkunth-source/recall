import AnswerText from '../components/AnswerText';
import { useRef, useState } from 'react';
import {
  Sparkles,
  Send,
  Copy,
  Trash2,
  FolderSearch,
  Globe,
  ImagePlus,
  X,
  ExternalLink,
  FileText,
} from 'lucide-react';
import { api, type AIChatResponse } from '@/services/api';
import { openLocalPath } from '@/components/FileCard';
import { useToast } from '@/components/Toast';

interface ChatMsg {
  role: 'user' | 'assistant';
  content: string;
  image_b64?: string;
  meta?: {
    provider?: string;
    model?: string;
    local_sources?: AIChatResponse['local_sources'];
    web_sources?: AIChatResponse['web_sources'];
    error?: string | null;
  };
}

function AIChat() {
  const { toast } = useToast();
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [responseLength, setResponseLength] = useState<'brief' | 'medium' | 'full'>('medium');
  const [useLocalSearch, setUseLocalSearch] = useState(false);
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const attachFile = (file?: File) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setAttachedImage(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const item = Array.from(e.clipboardData.items).find((i) => i.type.startsWith('image/'));
    if (item) {
      const f = item.getAsFile();
      if (f) attachFile(f);
    }
  };

  const sendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    if ((!text && !attachedImage) || busy) return;

    const userMsg: ChatMsg = {
      role: 'user',
      content: text || 'Analyze this attached image.',
      image_b64: attachedImage || undefined,
    };
    const nextMsgs = [...messages, userMsg];
    setMessages(nextMsgs);
    setInput('');
    setAttachedImage(null);
    setBusy(true);

    try {
      const res = await api.aiChat({
        messages: nextMsgs.map((m) => ({
          role: m.role,
          content: m.content,
          image_b64: m.image_b64,
        })),
        response_length: responseLength,
        use_local_search: useLocalSearch,
        use_web_search: useWebSearch,
      });

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.error ? `Error: ${res.error}` : res.answer,
          meta: {
            provider: res.provider,
            model: res.model,
            local_sources: res.local_sources,
            web_sources: res.web_sources,
            error: res.error,
          },
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Error: ${err instanceof Error ? err.message : 'Request failed'}`,
          meta: { error: 'Request failed' },
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] max-w-4xl mx-auto page-enter">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Sparkles size={22} className="text-violet-600" />
            <span>AI Chat</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Ask questions with your configured Ollama, Gemini, or OpenAI model + optional Local/Web context
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setUseLocalSearch((v) => !v)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 ${
              useLocalSearch
                ? 'bg-violet-50 border-violet-300 text-violet-700'
                : 'bg-white border-slate-200 text-slate-600'
            }`}
          >
            <FolderSearch size={14} />
            <span>Share local file excerpts with model</span>
          </button>
          <button
            type="button"
            onClick={() => setUseWebSearch((v) => !v)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 ${
              useWebSearch
                ? 'bg-sky-50 border-sky-300 text-sky-700'
                : 'bg-white border-slate-200 text-slate-600'
            }`}
          >
            <Globe size={14} />
            <span>Web Search</span>
          </button>
          <div className="flex rounded-xl border border-slate-200 bg-white overflow-hidden">
            {(['brief', 'medium', 'full'] as const).map((len) => (
              <button
                key={len}
                type="button"
                onClick={() => setResponseLength(len)}
                className={`px-2.5 py-1.5 text-[11px] font-semibold capitalize ${
                  responseLength === len ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {len}
              </button>
            ))}
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-rose-600"
              title="Clear conversation"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Message Stream */}
      <div className="flex-1 overflow-y-auto py-5 space-y-4">
        {messages.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2 mt-6">
            <Sparkles size={28} className="mx-auto text-violet-500" />
            <p className="text-sm font-semibold text-slate-800">Start a conversation</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Ask about your indexed documents, summarize notes, attach screenshots with Ctrl+V, or toggle Web Search for live answers.
            </p>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              className={`rounded-2xl p-4 border ${
                m.role === 'user'
                  ? 'bg-slate-900 text-white border-slate-900 ml-12'
                  : 'bg-white text-slate-800 border-slate-200 mr-6'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider opacity-70">
                  {m.role === 'user'
                    ? 'You'
                    : `AI · ${m.meta?.provider || 'assistant'} (${m.meta?.model || ''})`}
                </span>
                {m.role === 'assistant' && !m.meta?.error && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(m.content);
                      toast('Answer copied', 'success');
                    }}
                    className="text-xs text-slate-400 hover:text-slate-700 flex items-center gap-1"
                  >
                    <Copy size={12} /> Copy
                  </button>
                )}
              </div>

              {m.image_b64 && (
                <img
                  src={m.image_b64}
                  alt="Attached"
                  className="max-h-48 rounded-xl mb-2 border border-white/20"
                />
              )}

              <div className="text-sm leading-relaxed">
                {m.role === 'assistant' ? <AnswerText>{m.content}</AnswerText> : <div className="whitespace-pre-wrap">{m.content}</div>}
              </div>

              {((m.meta?.local_sources && m.meta.local_sources.length > 0) ||
                (m.meta?.web_sources && m.meta.web_sources.length > 0)) && (
                <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap gap-1.5">
                  {(m.meta?.local_sources || []).map((ls, i) => (
                    <button
                      key={`l-${i}`}
                      type="button"
                      onClick={() => void openLocalPath(ls.local_path)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700"
                    >
                      <FileText size={11} />
                      {ls.filename}
                    </button>
                  ))}
                  {(m.meta?.web_sources || []).map((ws, i) => (
                    <button
                      key={`w-${i}`}
                      type="button"
                      onClick={() => {
                        if (window.recall?.shell?.openExternal) {
                          void window.recall.shell.openExternal(ws.url);
                        } else {
                          window.open(ws.url, '_blank');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[11px] font-medium text-sky-700"
                    >
                      <ExternalLink size={11} />
                      {ws.domain || ws.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
        {busy && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 text-xs text-slate-500 animate-pulse mr-6">
            Thinking…
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => void sendMessage(e)}
        onPaste={handlePaste}
        className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2"
      >
        {attachedImage && (
          <div className="relative inline-block">
            <img
              src={attachedImage}
              alt="Preview"
              className="h-16 rounded-xl border border-slate-200"
            />
            <button
              type="button"
              onClick={() => setAttachedImage(null)}
              className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center"
            >
              <X size={12} />
            </button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            title="Attach image (or paste with Ctrl+V)"
            className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600"
          >
            <ImagePlus size={18} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => attachFile(e.target.files?.[0])}
          />
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask AI anything… (paste screenshot with Ctrl+V)"
            className="flex-1 h-10 px-3 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 focus:outline-none focus:border-violet-400 focus:bg-white"
          />
          <button
            type="submit"
            disabled={busy || (!input.trim() && !attachedImage)}
            className="h-10 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <Send size={14} />
            <span>Send</span>
          </button>
        </div>
      </form>
    </div>
  );
}

export default AIChat;
