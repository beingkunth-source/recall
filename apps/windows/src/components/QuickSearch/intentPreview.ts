export type SmartIntent =
  | 'WEB'
  | 'NEWS'
  | 'DATE'
  | 'YOUTUBE'
  | 'WEATHER'
  | 'CALCULATOR'
  | 'NOTES'
  | 'APPS'
  | 'SETTINGS'
  | 'CLIPBOARD'
  | 'AI'
  | 'FILES';

const MONTHS_RE =
  '(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)';
const WEEKDAYS_RE =
  '(?:mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday)';

export function previewIntent(rawQuery: string): { intent: SmartIntent; query: string } {
  const q = rawQuery.trim();
  if (!q) return { intent: 'FILES', query: '' };

  const mWeb = q.match(/^(?:web|google)(?:\s+(.*))?$/i);
  if (mWeb) return { intent: 'WEB', query: (mWeb[1] || '').trim() };

  const mNews = q.match(/^news(?:\s+(?:about|on|for)?\s*(.*))?$/i);
  if (mNews) return { intent: 'NEWS', query: (mNews[1] || '').trim() };

  const mYt = q.match(/^(?:yt|youtube)(?:\s+(.*))?$/i);
  if (mYt) return { intent: 'YOUTUBE', query: (mYt[1] || '').trim() };

  const mWeather = q.match(/^weather(?:\s+(?:in|at|for)?\s*(.*))?$/i);
  if (mWeather) return { intent: 'WEATHER', query: (mWeather[1] || '').trim() };

  const mSettings = q.match(/^settings\s*:\s*(.*)$/i);
  if (mSettings) return { intent: 'SETTINGS', query: (mSettings[1] || '').trim() };

  const mClip = q.match(/^(?:clip|clipboard)(?:\s*:|\s)(.*)$/i);
  if (mClip || /^(?:clip|clipboard)$/i.test(q)) {
    return { intent: 'CLIPBOARD', query: (mClip?.[1] || '').trim() };
  }

  const mAi = q.match(/^(?:ai|ask|chat)\s*:\s*(.+)$/i);
  if (mAi) return { intent: 'AI', query: mAi[1].trim() };

  const mApps = q.match(/^(?:apps?|open|launch|start)(?:\b|:)\s*(.*)$/i);
  if (mApps) return { intent: 'APPS', query: (mApps[1] || '').trim() };

  const mNotes = q.match(/^notes?(?:\s+(.*))?$/i);
  if (mNotes) return { intent: 'NOTES', query: (mNotes[1] || '').trim() };

  const mCalc = q.match(/^(?:calc(?:ulate)?|eval(?:uate)?|=)\s*(.+)$/i);
  if (mCalc) return { intent: 'CALCULATOR', query: mCalc[1].trim() };

  if (
    /^(?:today|today's date|todays date|tomorrow|tmrw|yesterday)$/i.test(q) ||
    new RegExp(`^(?:(?:next|this|last|coming)\\s+)?${WEEKDAYS_RE}$`, 'i').test(q) ||
    new RegExp(`^\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTHS_RE}(?:,?\\s+\\d{4})?$`, 'i').test(q) ||
    new RegExp(`^${MONTHS_RE}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?$`, 'i').test(q) ||
    /^\d{4}-\d{1,2}-\d{1,2}$/.test(q) ||
    /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(q)
  ) {
    return { intent: 'DATE', query: q };
  }

  if (
    /^(?:what(?:'s|\s+is)\s+(?:the\s+)?)?(?:weather|temperature|forecast)(?:\s+(?:in|at|for)\s+.+)?\??$/i.test(
      q
    )
  ) {
    return { intent: 'WEATHER', query: q };
  }

  if (/^(?:(?:latest|today'?s|breaking|top|current)\s+)?(?:.+\s+)?news(?:\s+(?:headlines|today|updates?))?$/i.test(q)) {
    return { intent: 'NEWS', query: q };
  }

  if (
    (/^[0-9\s+\-*/().^%×÷]+$/.test(q) && /[+\-*/^%×÷]/.test(q)) ||
    /^\d+(?:\.\d+)?\s*%\s*(?:of|\*)\s*\d+(?:\.\d+)?$/i.test(q)
  ) {
    return { intent: 'CALCULATOR', query: q };
  }

  return { intent: 'FILES', query: q };
}
