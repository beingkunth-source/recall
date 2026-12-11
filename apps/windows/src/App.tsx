import { Route, Routes } from 'react-router-dom';
import Settings from '@/pages/Settings';
import QuickSearch from '@/components/QuickSearch/QuickSearch';

export default function App() {
  return (
    <Routes>
      <Route path="/quick-search" element={<QuickSearch />} />
      <Route
        path="*"
        element={
          <main className="h-screen overflow-y-auto bg-[#f6f7fb] p-8 text-slate-900">
            <Settings />
          </main>
        }
      />
    </Routes>
  );
}
