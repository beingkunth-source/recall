import type { ReactNode } from 'react';
import Sidebar from '@/components/Sidebar';

interface MainLayoutProps {
  children: ReactNode;
}

function MainLayout({ children }: MainLayoutProps) {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#f6f7fb] text-slate-900">
      <Sidebar />
      <main className="flex-1 overflow-y-auto bg-[#f6f7fb]">
        <div className="p-8 min-h-full">{children}</div>
      </main>
    </div>
  );
}

export default MainLayout;
