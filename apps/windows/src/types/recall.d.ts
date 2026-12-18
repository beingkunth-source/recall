export {};

interface RecallPickedFile {
  path: string;
  filename: string;
  file_size: number;
  mime_type: string;
  file_type: 'image' | 'pdf' | 'document' | 'note';
  content?: string;
  file_url?: string;
}

interface RecallAppSettings {
  launchAtLogin: boolean;
  quickSearchShortcut: string;
  alternateShortcut: string;
  aiProvider: 'local' | 'ollama' | 'openai' | 'gemini';
  ollamaEndpoint: string;
  ollamaModel: string;
  apiKey: string;
  apiModel: string;
  clipboardEnabled?: boolean;
  clipboardCaptureImages?: boolean;
  clipboardPaused?: boolean;
  mcpEnabled?: boolean;
  mcpPort?: number;
  mcpAuth?: boolean;
  mcpToken?: string;
}

declare global {
  interface Window {
    recall?: {
      platform: string;
      versions: {
        electron: string;
        node: string;
        chrome: string;
      };
      api: {
        request?: (endpoint: string, method: string, body?: string, timeoutMs?: number) => Promise<{ status: number; text: string }>;
        getBaseUrl?: () => Promise<string>;
        getHealth: () => Promise<unknown>;
        getFiles: (params?: Record<string, string>) => Promise<unknown>;
        createFile: (data: unknown) => Promise<unknown>;
        search: (query: string, params?: Record<string, string>) => Promise<unknown>;
        getStats: () => Promise<unknown>;
      };
      dialog: {
        openFiles: () => Promise<RecallPickedFile[]>;
        openDirectory: () => Promise<string | null>;
      };
      notes: {
        save: (payload: { title: string; content: string }) => Promise<RecallPickedFile>;
      };
      shell: {
        showItemInFolder: (filePath: string) => Promise<boolean>;
        openPath: (filePath: string) => Promise<string>;
        openExternal: (url: string) => Promise<void>;
      };
      fs: {
        getFileInfo: (filePath: string) => Promise<RecallPickedFile | null>;
      };
      quickSearch: {
        showcase: () => Promise<Array<{ name: string; answer: string; files: string[]; aliases: string[] }>>;
        summarize: (term: string, passage: string, useApi?: boolean) => Promise<string | null>;
        query: (q: string) => Promise<unknown>;
        open: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
        hide: () => Promise<boolean>;
        show: () => Promise<boolean>;
        toggle: () => Promise<boolean>;
        resize?: (width?: number, height?: number) => Promise<boolean>;
        getShortcut: () => Promise<unknown>;
        setShortcut: (accelerator: string) => Promise<{ ok: boolean; error?: string }>;
        onFocus: (cb: () => void) => () => void;
        onClear: (cb: () => void) => () => void;
      };
      settings: {
        get: () => Promise<RecallAppSettings>;
        update: (partial: Partial<RecallAppSettings>) => Promise<RecallAppSettings>;
      };
      events?: {
        list: (date?: string) => Promise<Array<{
          id: string;
          title: string;
          event_date: string;
          event_time?: string | null;
          notes?: string | null;
        }>>;
        create: (payload: {
          title: string;
          event_date: string;
          event_time?: string;
          notes?: string;
        }) => Promise<{
          id: string;
          title: string;
          event_date: string;
          event_time?: string | null;
          notes?: string | null;
        }>;
        delete: (id: string) => Promise<unknown>;
      };
      clipboard?: {
        writeText: (text: string) => Promise<boolean>;
        writeImage: (dataUrl: string) => Promise<boolean>;
        skipNext: () => Promise<boolean>;
        saveImage: (dataUrl: string, suggestedName?: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
      };
      app: {
        showMain: () => Promise<boolean>;
        openSettings: () => Promise<boolean>;
        onNavigate: (cb: (path: string) => void) => () => void;
      };
    };
  }
}
