import { useObsidianLinks } from '@/hooks/useObsidianLinks';
import { useCallback, type ReactNode } from 'react';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';

export default function MainContent({ children }: { children: ReactNode }) {
  useObsidianLinks();
  const { isNarrow, isCollapsed } = useSidebar();
  const setMain = useCallback((element: HTMLElement | null) => {
    if (element) element.inert = isNarrow && !isCollapsed;
  }, [isNarrow, isCollapsed]);
  return <main ref={setMain} className="bearings-main-content">{children}</main>;
}
