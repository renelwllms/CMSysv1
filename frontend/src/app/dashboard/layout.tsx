'use client';

import { usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { UserRole } from '@/types';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();

  if (!user || user.role === UserRole.KITCHEN || pathname === '/dashboard/kitchen') {
    return children;
  }

  return <WorkspaceShell user={user} onLogout={logout}>{children}</WorkspaceShell>;
}
