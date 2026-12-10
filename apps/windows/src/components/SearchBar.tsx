import { useState, useCallback, useEffect } from 'react';
import { Search, X, ArrowRight } from 'lucide-react';
import { useDebounce } from '@/hooks/useDebounce';

interface SearchBarProps {
  placeholder?: string;
  onSearch: (query: string) => void;
  className?: string;
}

function SearchBar({
  placeholder = 'Search your files...',
  onSearch,
  className = '',
}: SearchBarProps) {
  const [value, setValue] = useState('');
  const debouncedValue = useDebounce(value, 300);

  useEffect(() => {
    onSearch(debouncedValue);
  }, [debouncedValue, onSearch]);

  const handleClear = useCallback(() => {
    setValue('');
  }, []);

  return (
    <div className={`relative group ${className}`}>
      <div className="relative flex items-center w-full h-13 py-2.5 bg-white border border-slate-200 rounded-2xl px-2 pl-4 shadow-sm group-focus-within:border-violet-400 group-focus-within:ring-4 group-focus-within:ring-violet-500/10 transition-all duration-200 ease-out">
        <Search
          size={19}
          className="text-slate-400 group-focus-within:text-violet-600 transition-colors duration-200 pointer-events-none mr-3 flex-shrink-0"
        />
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-transparent border-none outline-none text-[15px] font-medium text-slate-800 placeholder:text-slate-400"
        />
        {value ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear search"
            className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-violet-50 text-slate-500 hover:text-violet-700 flex items-center justify-center transition-colors duration-150 flex-shrink-0"
          >
            <X size={15} />
          </button>
        ) : (
          <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center flex-shrink-0">
            <ArrowRight size={15} />
          </div>
        )}
      </div>
    </div>
  );
}

export default SearchBar;
