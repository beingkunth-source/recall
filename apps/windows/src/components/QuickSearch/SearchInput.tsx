import { forwardRef } from 'react';
import { X } from 'lucide-react';
import type { SmartIntent } from './intentPreview';

interface Props {
  mode: 'search' | 'web' | 'clipboard' | 'ai';
  expanded: boolean;
  toggleModes: () => void;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  hasMatch?: boolean;
  intent?: SmartIntent;
}

const INTENT_STYLES: Record<SmartIntent, { label: string; className: string }> = {
  WEB: { label: 'WEB', className: 'intent-web' },
  NEWS: { label: 'NEWS', className: 'intent-news' },
  DATE: { label: 'DATE', className: 'intent-date' },
  YOUTUBE: { label: 'YOUTUBE', className: 'intent-youtube' },
  WEATHER: { label: 'WEATHER', className: 'intent-weather' },
  CALCULATOR: { label: 'CALCULATOR', className: 'intent-calc' },
  NOTES: { label: 'NOTES', className: 'intent-notes' },
  APPS: { label: 'APPS', className: 'intent-apps' },
  SETTINGS: { label: 'SETTINGS', className: 'intent-date' },
  CLIPBOARD: { label: 'CLIPBOARD', className: 'intent-news' },
  AI: { label: 'AI', className: 'intent-news' },
  FILES: { label: 'FILES', className: 'intent-files' },
};

const SearchInput = forwardRef<HTMLInputElement, Props>(function SearchInput(
  { mode, expanded, toggleModes, value, onChange, onKeyDown, hasMatch, intent = 'FILES' },
  ref
) {
  const badge = INTENT_STYLES[intent] ?? INTENT_STYLES.FILES;
  const showIntent = Boolean(value.trim());

  return (
    <div className="spotlight-input-row">
      <button type="button" className="mode-logo" onClick={toggleModes}
        title="Switch mode (Tab)" aria-label="Switch search mode" aria-expanded={expanded}>
        <img src="./recall-logo.png" alt="" width={28} height={28} draggable={false} />
      </button>
      <div className="spotlight-input-wrapper">
        <input
          ref={ref}
          className="spotlight-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={{ search: 'Search anything', ai: 'Ask AI', web: 'Search the web', clipboard: 'Search clipboard' }[mode]}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoFocus
        />
        {value.trim() && hasMatch && intent === 'FILES' && (
          <span className="spotlight-inline-badge">— Open</span>
        )}
      </div>
      {showIntent && (
        <span className={`spotlight-intent-pill ${badge.className}`} title={`Detected intent: ${badge.label}`}>
          {badge.label}
        </span>
      )}
      {value && (
        <button
          type="button"
          className="spotlight-clear-btn"
          aria-label="Clear search"
          onClick={() => onChange('')}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
});

export default SearchInput;

