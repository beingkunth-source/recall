import { contextBridge, ipcRenderer } from 'electron';

export interface PickedFile {
  path: string;
  filename: string;
  file_size: number;
  mime_type: string;
  file_type: 'image' | 'pdf' | 'document' | 'note';
  content?: string;
  file_url?: string;
}

contextBridge.exposeInMainWorld('recall', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome,
  },
  api: {
    request: (endpoint: string, method: string, body?: string, timeoutMs?: number) =>
      ipcRenderer.invoke('api:request', endpoint, method, body, timeoutMs),
    getBaseUrl: (): Promise<string> => ipcRenderer.invoke('api:getBaseUrl'),
    getHealth: (): Promise<unknown> => ipcRenderer.invoke('api:getHealth'),
    getFiles: (params?: Record<string, string>): Promise<unknown> =>
      ipcRenderer.invoke('api:getFiles', params),
    createFile: (data: unknown): Promise<unknown> =>
      ipcRenderer.invoke('api:createFile', data),
    search: (query: string, params?: Record<string, string>): Promise<unknown> =>
      ipcRenderer.invoke('api:search', query, params),
    getStats: (): Promise<unknown> => ipcRenderer.invoke('api:getStats'),
  },
  dialog: {
    openFiles: (): Promise<PickedFile[]> => ipcRenderer.invoke('dialog:openFiles'),
    openDirectory: (): Promise<string | null> =>
      ipcRenderer.invoke('dialog:openDirectory'),
  },
  notes: {
    save: (payload: { title: string; content: string }): Promise<PickedFile> =>
      ipcRenderer.invoke('notes:save', payload),
  },
  shell: {
    showItemInFolder: (filePath: string): Promise<boolean> =>
      ipcRenderer.invoke('shell:showItemInFolder', filePath),
    openPath: (filePath: string): Promise<string> =>
      ipcRenderer.invoke('shell:openPath', filePath),
    openExternal: (url: string): Promise<void> =>
      ipcRenderer.invoke('shell:openExternal', url),
  },
  fs: {
    getFileInfo: (filePath: string): Promise<PickedFile | null> =>
      ipcRenderer.invoke('fs:getFileInfo', filePath),
  },
  quickSearch: {
    showcase: () => ipcRenderer.invoke('quick-search:showcase'),
    summarize: (term: string, passage: string, useApi = false): Promise<string | null> =>
      ipcRenderer.invoke('quick-search:summarize', term, passage, useApi),
    query: (q: string): Promise<unknown> => ipcRenderer.invoke('quick-search:query', q),
    open: (filePath: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('quick-search:open', filePath),
    hide: (): Promise<boolean> => ipcRenderer.invoke('quick-search:hide'),
    show: (): Promise<boolean> => ipcRenderer.invoke('quick-search:show'),
    toggle: (): Promise<boolean> => ipcRenderer.invoke('quick-search:toggle'),
    resize: (width?: number, height?: number): Promise<boolean> =>
      ipcRenderer.invoke('quick-search:resize', width, height),
    getShortcut: (): Promise<unknown> => ipcRenderer.invoke('quick-search:get-shortcut'),
    setShortcut: (accelerator: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('quick-search:set-shortcut', accelerator),
    onFocus: (cb: () => void): (() => void) => {
      const listener = () => cb();
      ipcRenderer.on('quick-search:focus', listener);
      return () => ipcRenderer.removeListener('quick-search:focus', listener);
    },
    onClear: (cb: () => void): (() => void) => {
      const listener = () => cb();
      ipcRenderer.on('quick-search:clear', listener);
      return () => ipcRenderer.removeListener('quick-search:clear', listener);
    },
  },
  settings: {
    get: (): Promise<unknown> => ipcRenderer.invoke('settings:get'),
    update: (partial: unknown): Promise<unknown> =>
      ipcRenderer.invoke('settings:update', partial),
  },
  events: {
    list: (date?: string): Promise<unknown> => ipcRenderer.invoke('events:list', date),
    create: (payload: {
      title: string;
      event_date: string;
      event_time?: string;
      notes?: string;
    }): Promise<unknown> => ipcRenderer.invoke('events:create', payload),
    delete: (id: string): Promise<unknown> => ipcRenderer.invoke('events:delete', id),
  },
  clipboard: {
    writeText: (text: string): Promise<boolean> => ipcRenderer.invoke('clipboard:write-text', text),
    writeImage: (dataUrl: string): Promise<boolean> => ipcRenderer.invoke('clipboard:write-image', dataUrl),
    skipNext: (): Promise<boolean> => ipcRenderer.invoke('clipboard:skip-next'),
    saveImage: (dataUrl: string, suggestedName?: string): Promise<{ ok: boolean; path?: string; error?: string }> =>
      ipcRenderer.invoke('clipboard:save-image', dataUrl, suggestedName),
  },
  app: {
    showMain: (): Promise<boolean> => ipcRenderer.invoke('app:show-main'),
    openSettings: (): Promise<boolean> => ipcRenderer.invoke('app:open-settings'),
    onNavigate: (cb: (path: string) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, route: string) => cb(route);
      ipcRenderer.on('app:navigate', listener);
      return () => ipcRenderer.removeListener('app:navigate', listener);
    },
  },
});
