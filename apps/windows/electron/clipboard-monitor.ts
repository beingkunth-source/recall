import { clipboard, net } from 'electron';
import crypto from 'node:crypto';
import { resolveBackendBaseUrl } from './backend-process';
import { loadSettings } from './settings-store';

let timer: NodeJS.Timeout | null = null;
let lastHash = '';
let skipNextFlag = false;
let internalIgnoreHash = '';

function hashStr(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function setSkipNextClipboardCapture(): void {
  skipNextFlag = true;
}

export function markInternalClipboardWrite(textOrDataUrl: string): void {
  internalIgnoreHash = hashStr(textOrDataUrl);
}

async function postClipboardItem(payload: Record<string, unknown>): Promise<void> {
  const baseUrl = await resolveBackendBaseUrl();
  return new Promise((resolve) => {
    try {
      const req = net.request({ method: 'POST', url: `${baseUrl}/clipboard` });
      req.setHeader('Content-Type', 'application/json');
      req.on('response', (res) => {
        res.on('data', () => {});
        res.on('end', () => resolve());
        res.on('error', () => resolve());
      });
      req.on('error', () => resolve());
      req.write(JSON.stringify(payload));
      req.end();
    } catch {
      resolve();
    }
  });
}

async function pollClipboardOnce(): Promise<void> {
  const settings = loadSettings();
  if (!settings.clipboardEnabled || settings.clipboardPaused) return;

  try {
    const text = clipboard.readText();
    if (text && text.trim()) {
      const h = hashStr('text:' + text);
      if (h === lastHash) return;
      lastHash = h;
      if (internalIgnoreHash && hashStr(text) === internalIgnoreHash) {
        internalIgnoreHash = '';
        return;
      }
      if (skipNextFlag) {
        skipNextFlag = false;
        return;
      }
      if (Buffer.byteLength(text, 'utf8') <= 1024 * 1024) {
        await postClipboardItem({ content_text: text });
      }
      return;
    }

    if (settings.clipboardCaptureImages) {
      const img = clipboard.readImage();
      if (img && !img.isEmpty()) {
        const size = img.getSize();
        const dataUrl = img.toDataURL();
        const h = hashStr('img:' + dataUrl);
        if (h === lastHash) return;
        lastHash = h;
        if (internalIgnoreHash && hashStr(dataUrl) === internalIgnoreHash) {
          internalIgnoreHash = '';
          return;
        }
        if (skipNextFlag) {
          skipNextFlag = false;
          return;
        }
        if (dataUrl.length <= 5_500_000) {
          await postClipboardItem({
            kind: 'image',
            image_b64: dataUrl,
            image_width: size.width,
            image_height: size.height,
          });
        }
      }
    }
  } catch {
    /* ignore transient clipboard lock on Windows */
  }
}

export function startClipboardMonitor(): void {
  if (timer) return;
  // Seed initial hash so pre-existing clipboard isn't spuriously re-recorded unless copied anew
  try {
    const initialText = clipboard.readText();
    if (initialText && initialText.trim()) {
      lastHash = hashStr('text:' + initialText);
    } else {
      const img = clipboard.readImage();
      if (img && !img.isEmpty()) {
        lastHash = hashStr('img:' + img.toDataURL());
      }
    }
  } catch {
    /* ignore */
  }

  timer = setInterval(() => {
    void pollClipboardOnce();
  }, 850);
}

export function stopClipboardMonitor(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
