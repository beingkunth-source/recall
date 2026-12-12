import { useEffect, useState } from 'react';
import { api } from '@/services/api';
import type { QuickHit } from './SearchResultItem';

export interface CardInfo {
  kind: string;
  title: string;
  lines: string[];
  reminder?: { date: string; title: string };
}

function Thumbnail({ id }: { id: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      api.getFilePreview(id).then(data => {
        if (active && data.image_data_url) setSrc(data.image_data_url);
      }).catch(() => {});
    }, 240);
    return () => { active = false; clearTimeout(timer); };
  }, [id]);
  return src ? <img alt="" src={src} width={80} className="rounded-lg object-cover max-h-16" /> : null;
}

export default function LocalCard({ info, hits, index, select, open, search }: {
  info: CardInfo; hits: QuickHit[]; index: number; select: (i: number) => void;
  open: (hit: QuickHit) => void; search: () => void;
}) {
  const [status, setStatus] = useState('');
  const reminder = info.reminder;
  const addReminder = async () => {
    if (!reminder || !window.recall?.events) return;
    setStatus('Saving…');
    try {
      await window.recall.events.create({ title: reminder.title, event_date: reminder.date });
      setStatus('Added to calendar');
    } catch { setStatus('Retry'); }
  };
  return <section className="spotlight-smart-card recall-local">
    <header><strong>{info.title}</strong>
      {info.kind === 'drafts' && hits.length > 1 &&
        <button className="smart-action-btn" onClick={search}>Compare drafts</button>}
      {reminder && <button className="smart-action-btn" disabled={!!status && status !== 'Retry'} onClick={addReminder}>
        {status || 'Add to calendar'}</button>}
    </header>
    {info.lines.map((line, i) => <p key={i} className={line.startsWith('+') ? 'text-emerald-700' : line.startsWith('-') ? 'text-rose-700' : ''}>{line}</p>)}
    {!hits.length && <p>No matching indexed files.</p>}
    <div className={info.kind === 'drafts' ? 'grid grid-cols-2 gap-1' : ''}>
      {hits.map((h, i) => <div key={h.file_id + i} className="flex items-center gap-1">
        <button type="button" className={'local-row ' + (i === index ? 'selected' : '')}
          onMouseEnter={() => select(i)} onClick={() => open(h)} title={h.local_path}>
          {(info.kind === 'screenshot' || info.kind === 'day') && h.file_type === 'image' && <Thumbnail id={h.file_id} />}
          <span><b>{h.filename}</b><small>{h.content_snippet}</small></span>
        </button>
        {['receipt','screenshot','sheet'].includes(info.kind) && <button className="info-banner-link"
          onClick={() => void navigator.clipboard.writeText(h.content_snippet)}>Copy</button>}
      </div>)}
    </div>
  </section>;
}
