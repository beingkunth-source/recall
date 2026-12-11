import { app, clipboard, dialog, ipcMain, nativeImage, shell, net } from 'electron';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launchWindowsAppUri } from '../app-launcher';
import { markInternalClipboardWrite, setSkipNextClipboardCapture } from '../clipboard-monitor';
import { hideQuickSearch, showQuickSearch, toggleQuickSearch } from './window';
import {
  getActiveShortcut,
  reregisterQuickSearchShortcut,
} from './shortcut';
import { loadSettings, saveSettings, type RecallAppSettings } from '../settings-store';
import { resolveBackendBaseUrl } from '../backend-process';

function isSafeLocalPath(filePath: unknown): filePath is string {
  return (
    typeof filePath === 'string' &&
    filePath.length > 0 &&
    filePath.length < 2048 &&
    !filePath.startsWith('note://') &&
    path.isAbsolute(filePath)
  );
}

async function backendRequest(method: string, endpoint: string, body?: unknown): Promise<unknown> {
  const baseUrl = await resolveBackendBaseUrl();
  return new Promise((resolve, reject) => {
    const request = net.request({ method, url: `${baseUrl}${endpoint}` });
    request.setHeader('Accept', 'application/json');
    if (body !== undefined) {
      request.setHeader('Content-Type', 'application/json');
    }
    let data = '';
    const timer = setTimeout(() => {
      try {
        request.abort();
      } catch {
        /* ignore */
      }
      reject(new Error('Search request timed out'));
    }, 10000);
    request.on('response', (response) => {
      response.on('data', (chunk) => {
        data += chunk.toString();
      });
      response.on('end', () => {
        clearTimeout(timer);
        if (response.statusCode === 204 || !data.trim()) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(data);
          if (response.statusCode && response.statusCode >= 400) {
            reject(new Error(parsed.detail || `HTTP ${response.statusCode}`));
          } else {
            resolve(parsed);
          }
        } catch (err) {
          reject(err);
        }
      });
      response.on('error', (err: Error) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    request.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    if (body !== undefined) {
      request.write(JSON.stringify(body));
    }
    request.end();
  });
}

let registered = false;

export function registerQuickSearchIpc(options: {
  showMain: () => void;
  openSettings: () => void;
}): void {
  if (registered) return;
  registered = true;

  ipcMain.handle('quick-search:query', async (_event, rawQuery: unknown) => {
    if (typeof rawQuery !== 'string') {
      throw new Error('Invalid query');
    }
    const q = rawQuery.trim().slice(0, 200);
    if (!q) {
      return { results: [], total: 0, query: '', took_ms: 0 };
    }
    const params = new URLSearchParams({ q, limit: '10' });
    return backendRequest('GET', `/search/quick?${params.toString()}`);
  });

  ipcMain.handle('events:list', async (_event, isoDate?: unknown) => {
    const query =
      typeof isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)
        ? `?date=${encodeURIComponent(isoDate)}`
        : '';
    return backendRequest('GET', `/events${query}`);
  });

  ipcMain.handle('events:create', async (_event, payload: unknown) => {
    return backendRequest('POST', '/events', payload);
  });

  ipcMain.handle('events:delete', async (_event, id: unknown) => {
    if (typeof id !== 'string' || !id) {
      throw new Error('Invalid event ID');
    }
    return backendRequest('DELETE', `/events/${encodeURIComponent(id)}`);
  });

  ipcMain.handle('clipboard:write-text', async (_event, text: unknown) => {
    if (typeof text !== 'string') return false;
    markInternalClipboardWrite(text);
    clipboard.writeText(text);
    return true;
  });

  ipcMain.handle('clipboard:write-image', async (_event, dataUrl: unknown) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return false;
    const img = nativeImage.createFromDataURL(dataUrl);
    if (img.isEmpty()) return false;
    markInternalClipboardWrite(dataUrl);
    clipboard.writeImage(img);
    return true;
  });

  ipcMain.handle('clipboard:skip-next', async () => {
    setSkipNextClipboardCapture();
    return true;
  });

  ipcMain.handle('clipboard:save-image', async (_event, dataUrl: unknown, suggestedName?: unknown) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return { ok: false, error: 'Invalid image data' };
    }
    const img = nativeImage.createFromDataURL(dataUrl);
    if (img.isEmpty()) return { ok: false, error: 'Empty image' };
    const defaultName = typeof suggestedName === 'string' && suggestedName.trim()
      ? suggestedName.trim()
      : `clipboard-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    const result = await dialog.showSaveDialog({
      title: 'Save Clipboard Image',
      defaultPath: defaultName,
      filters: [{ name: 'PNG Image', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(result.filePath, img.toPNG());
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle('quick-search:open', async (_event, filePath: unknown) => {
    if (typeof filePath === 'string' && filePath.startsWith('app://')) {
      const res = await launchWindowsAppUri(filePath);
      if (res.ok) hideQuickSearch();
      return res;
    }
    if (
      typeof filePath === 'string' &&
      (filePath.startsWith('https://') || filePath.startsWith('http://') || filePath.startsWith('ms-settings:'))
    ) {
      await shell.openExternal(filePath);
      hideQuickSearch();
      return { ok: true };
    }
    if (!isSafeLocalPath(filePath)) {
      return { ok: false, error: 'Invalid or unsupported path' };
    }
    if (!fs.existsSync(filePath)) {
      return { ok: false, error: 'File not found on disk' };
    }
    const err = await shell.openPath(filePath);
    if (err) {
      return { ok: false, error: err };
    }
    hideQuickSearch();
    return { ok: true };
  });

  ipcMain.handle('quick-search:hide', async () => {
    hideQuickSearch();
    return true;
  });

  ipcMain.handle('quick-search:show', async () => {
    showQuickSearch();
    return true;
  });

  ipcMain.handle('quick-search:toggle', async () => {
    toggleQuickSearch();
    return true;
  });

  ipcMain.handle('quick-search:get-shortcut', async () => {
    return {
      accelerator: getActiveShortcut(),
      settings: loadSettings(),
    };
  });

  ipcMain.handle(
    'quick-search:set-shortcut',
    async (_event, accelerator: unknown) => {
      if (typeof accelerator !== 'string' || !accelerator.trim()) {
        return { ok: false, error: 'Invalid accelerator' };
      }
      const result = reregisterQuickSearchShortcut(accelerator.trim());
      return result;
    }
  );

  ipcMain.handle('settings:get', async () => loadSettings());

  ipcMain.handle(
    'settings:update',
    async (_event, partial: unknown) => {
      if (!partial || typeof partial !== 'object') {
        throw new Error('Invalid settings payload');
      }
      const incoming = partial as Partial<RecallAppSettings>;
      const validProviders = ['local', 'ollama', 'openai', 'gemini'] as const;
      const next = saveSettings({
        launchAtLogin:
          typeof incoming.launchAtLogin === 'boolean'
            ? incoming.launchAtLogin
            : undefined,
        quickSearchShortcut:
          typeof incoming.quickSearchShortcut === 'string'
            ? incoming.quickSearchShortcut
            : undefined,
        alternateShortcut:
          typeof incoming.alternateShortcut === 'string'
            ? incoming.alternateShortcut
            : undefined,
        aiProvider:
          typeof incoming.aiProvider === 'string' &&
          (validProviders as readonly string[]).includes(incoming.aiProvider)
            ? incoming.aiProvider
            : undefined,
        ollamaEndpoint:
          typeof incoming.ollamaEndpoint === 'string'
            ? incoming.ollamaEndpoint
            : undefined,
        ollamaModel:
          typeof incoming.ollamaModel === 'string'
            ? incoming.ollamaModel
            : undefined,
        apiKey:
          typeof incoming.apiKey === 'string'
            ? incoming.apiKey
            : undefined,
        apiModel:
          typeof incoming.apiModel === 'string'
            ? incoming.apiModel
            : undefined,
        clipboardEnabled:
          typeof incoming.clipboardEnabled === 'boolean'
            ? incoming.clipboardEnabled
            : undefined,
        clipboardCaptureImages:
          typeof incoming.clipboardCaptureImages === 'boolean'
            ? incoming.clipboardCaptureImages
            : undefined,
        clipboardPaused:
          typeof incoming.clipboardPaused === 'boolean'
            ? incoming.clipboardPaused
            : undefined,
        mcpEnabled:
          typeof incoming.mcpEnabled === 'boolean'
            ? incoming.mcpEnabled
            : undefined,
        mcpPort:
          typeof incoming.mcpPort === 'number' && incoming.mcpPort >= 1024 && incoming.mcpPort <= 65535
            ? incoming.mcpPort
            : undefined,
        mcpAuth:
          typeof incoming.mcpAuth === 'boolean'
            ? incoming.mcpAuth
            : undefined,
        mcpToken:
          typeof incoming.mcpToken === 'string'
            ? incoming.mcpToken
            : undefined,
      });

      if (
        typeof incoming.mcpEnabled === 'boolean' ||
        typeof incoming.mcpPort === 'number' ||
        typeof incoming.mcpAuth === 'boolean' ||
        typeof incoming.mcpToken === 'string'
      ) {
        void backendRequest('POST', '/ai/mcp/reload').catch(() => {});
      }

      if (typeof incoming.launchAtLogin === 'boolean') {
        try {
          appSetLoginItem(incoming.launchAtLogin);
        } catch {
          // ignore platform limitations
        }
      }

      if (typeof incoming.quickSearchShortcut === 'string') {
        reregisterQuickSearchShortcut(incoming.quickSearchShortcut);
      }

      return next;
    }
  );

  ipcMain.handle('app:show-main', async () => {
    options.showMain();
    return true;
  });

  ipcMain.handle('app:open-settings', async () => {
    options.openSettings();
    return true;
  });
}

function appSetLoginItem(enabled: boolean): void {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      openAsHidden: true,
      path: process.execPath,
      args: ['--hidden'],
    });
  } catch {
    // ignore
  }

  // Ensure Windows HKCU Run entry is explicitly synchronized for packaged Recall.exe
  if (process.platform === 'win32' && app.isPackaged) {
    const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    try {
      if (enabled) {
        spawnSync(
          'reg',
          ['add', runKey, '/v', 'Recall', '/t', 'REG_SZ', '/d', `"${process.execPath}" --hidden`, '/f'],
          { windowsHide: true, stdio: 'ignore' }
        );
      } else {
        spawnSync('reg', ['delete', runKey, '/v', 'Recall', '/f'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      }
    } catch {
      // ignore registry errors
    }
  }
}

export function applyLaunchAtLoginFromSettings(): void {
  const settings = loadSettings();
  try {
    appSetLoginItem(Boolean(settings.launchAtLogin));
  } catch {
    // ignore
  }
}
