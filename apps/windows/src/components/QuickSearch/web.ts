import type { QuickHit } from './SearchResultItem';

function chinese(text: string) {
  return /\p{Script=Han}/u.test(text) && !/[\u3040-\u30ff]/.test(text);
}

export function parseWebFeed(rss: string): QuickHit[] {
  const doc = new DOMParser().parseFromString(rss, 'application/xml');
  if (doc.querySelector('parsererror')) throw Error('Invalid web search response.');
  const hits: QuickHit[] = [];
  for (const item of Array.from(doc.querySelectorAll('channel > item'))) {
    const field = (name: string) => item.querySelector(name)?.textContent?.trim() || '';
    const title = field('title');
    const text = field('description').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    if (!title || chinese(title) || chinese(text)) continue;
    let url: URL;
    try { url = new URL(field('link')); } catch { continue; }
    if (!['https:', 'http:'].includes(url.protocol)) continue;
    hits.push({
      file_id: 'web-' + hits.length, filename: title, file_type: 'web', content_type: 'web',
      content_snippet: text || url.hostname, local_path: url.href,
      updated_at: url.hostname.replace(/^www\./, ''),
    });
    if (hits.length === 8) break;
  }
  return hits;
}
