import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export interface RecallAppSettings {
  launchAtLogin: boolean;
  quickSearchShortcut: string;
  alternateShortcut: string;
  aiProvider: 'local' | 'ollama' | 'openai' | 'gemini';
  ollamaEndpoint: string;
  ollamaModel: string;
  apiKey: string;
  apiModel: string;
  clipboardEnabled: boolean;
  clipboardCaptureImages: boolean;
  clipboardPaused: boolean;
  mcpEnabled: boolean;
  mcpPort: number;
  mcpAuth: boolean;
  mcpToken: string;
}

const DEFAULTS: RecallAppSettings = {
  launchAtLogin: true,
  quickSearchShortcut: 'Control+Space',
  alternateShortcut: 'Control+Shift+Space',
  aiProvider: 'ollama',
  ollamaEndpoint: 'http://127.0.0.1:11434',
  ollamaModel: 'llama3.2',
  apiKey: '',
  apiModel: '',
  clipboardEnabled: true,
  clipboardCaptureImages: true,
  clipboardPaused: false,
  mcpEnabled: false,
  mcpPort: 8790,
  mcpAuth: true,
  mcpToken: '',
};

function settingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

export function loadSettings(): RecallAppSettings {
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<RecallAppSettings>;
    const merged = { ...DEFAULTS, ...parsed };
    if (!merged.mcpToken) {
      merged.mcpToken = crypto.randomBytes(24).toString('base64url');
    }
    return merged;
  } catch {
    return {
      ...DEFAULTS,
      mcpToken: crypto.randomBytes(24).toString('base64url'),
    };
  }
}

export function saveSettings(partial: Partial<RecallAppSettings>): RecallAppSettings {
  const updates = Object.fromEntries(Object.entries(partial).filter(([, value]) => value !== undefined));
  const next = { ...loadSettings(), ...updates };
  if (!next.mcpToken) {
    next.mcpToken = crypto.randomBytes(24).toString('base64url');
  }
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}
