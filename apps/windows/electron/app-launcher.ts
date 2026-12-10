import { spawn } from 'node:child_process';
import { shell } from 'electron';

/**
 * Launch a Windows installed/system application represented by `app://<AppID>`
 * or `app://sys:<executable>`.
 */
export async function launchWindowsAppUri(uri: string): Promise<{ ok: boolean; error?: string }> {
  if (!uri.startsWith('app://')) {
    return { ok: false, error: 'Not an app URI' };
  }
  const target = uri.slice('app://'.length).trim();
  if (!target) {
    return { ok: false, error: 'Empty app identifier' };
  }

  try {
    if (target.startsWith('sys:')) {
      const exe = target.slice('sys:'.length).trim();
      if (!exe || /[&|;><`$\n\r]/.test(exe)) {
        return { ok: false, error: 'Invalid system command' };
      }
      if (exe.endsWith('.msc')) {
        const child = spawn('mmc.exe', [exe], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        return { ok: true };
      }
      const child = spawn(exe, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
      return { ok: true };
    }

    if (target.includes(':') && !target.includes('!')) {
      await shell.openExternal(target);
      return { ok: true };
    }

    const child = spawn('explorer.exe', [`shell:AppsFolder\\${target}`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to launch application',
    };
  }
}
