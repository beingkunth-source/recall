import { net } from 'electron';

const recent = new Map<string, { expires: number; rss: string }>();

// Use Chromium's connection pool and OS proxy settings. Never send local searches.
export async function webFeed(query: string, signal: AbortSignal) {
  const key = query.toLowerCase();
  const cached = recent.get(key);
  if (cached && cached.expires > Date.now()) return cached.rss;

  const params = new URLSearchParams({ q: query, format: 'rss', mkt: 'en-IN', setlang: 'en' });
  const response = await net.fetch('https://www.bing.com/search?' + params, {
    signal, credentials: 'omit', redirect: 'error', cache: 'no-store',
    headers: { 'Accept-Language': 'en-IN,en;q=0.9' },
  });
  if (!response.ok || !response.body) throw Error('Web search is unavailable.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let rss = '';
  let bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 512000 || signal.aborted) {
      void reader.cancel();
      throw Error('Invalid web search response.');
    }
    rss += decoder.decode(value, { stream: true });
  }
  rss += decoder.decode();
  if (/<!DOCTYPE/i.test(rss) || !/<rss\b/i.test(rss)) throw Error('Invalid web search response.');
  if (/<item>/i.test(rss)) {
    if (recent.size >= 40) recent.delete(recent.keys().next().value!);
    recent.set(key, { expires: Date.now() + 180000, rss });
  }
  return rss;
}
