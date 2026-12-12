import type { ReactNode } from 'react';
import Sidebar from '@/components/Sidebar';

interface MainLayoutProps {
  children: ReactNode;
}

function MainLayout({ children }: MainLayoutProps) {
  return (
    <div className="material-shell flex h-screen w-screen overflow-hidden bg-background text-slate-900">
      <Sidebar />
      <main className="flex-1 min-w-0 overflow-y-auto bg-background">
        <div className="p-6 md:p-8 min-h-full w-full">{children}</div>
      </main>
    </div>
  );
}

export default MainLayout;
