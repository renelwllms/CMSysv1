'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode } from 'react';
import { type User, UserRole } from '@/types';
import { shiftDestinations } from './ShiftNavigation';

const stockroomLinks = [
  { href: '/dashboard/whatsapp', label: 'WhatsApp inbox', roles: [UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF] },
  { href: '/dashboard/menu', label: 'Menu', roles: [UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF] },
  { href: '/dashboard/tables', label: 'Tables', roles: [UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF] },
  { href: '/dashboard/staff', label: 'Staff & rosters', roles: [UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF] },
  { href: '/dashboard/customers', label: 'Customers', roles: [UserRole.ADMIN] },
  { href: '/dashboard/analytics', label: 'Analytics', roles: [UserRole.ADMIN] },
  { href: '/dashboard/settings', label: 'Settings', roles: [UserRole.ADMIN, UserRole.MANAGER] },
];

export function WorkspaceShell({ user, onLogout, children }: { user: User; onLogout: () => void; children: ReactNode }) {
  const pathname = usePathname();
  const management = stockroomLinks.filter(link => link.roles.includes(user.role));

  function isCurrent(href: string) {
    return pathname === href || (href !== '/dashboard' && pathname.startsWith(href + '/'));
  }

  function navigationLinks(links: ReadonlyArray<{ href: string; label: string }>, closeOnClick = false) {
    return links.map(({ href, label }) => (
      <Link
        key={href}
        href={href}
        aria-current={isCurrent(href) ? 'page' : undefined}
        className="brew-rail-link"
        onClick={closeOnClick ? event => { event.currentTarget.closest('details')?.removeAttribute('open'); } : undefined}
      >
        {label}
      </Link>
    ));
  }

  return (
    <div className="brew-workspace">
      <a href="#workspace-content" className="brew-skip">Skip to content</a>
      <aside className="brew-sidebar">
        <Link href="/dashboard" className="brew-wordmark"><span className="brew-mark" aria-hidden="true">B</span>BrewPoint</Link>
        <nav aria-label="Shift workspaces" className="brew-rail-nav">
          {navigationLinks(shiftDestinations)}
        </nav>
        <nav aria-label="Management" className="brew-rail-nav">
          <p className="brew-rail-label">Management</p>
          {navigationLinks(management)}
        </nav>
        <div className="brew-sidebar-account">
          <p>{user.fullName}</p>
          <Link className="brew-rail-link" href="/account-security">Account security</Link>
          <button type="button" className="brew-rail-link" onClick={onLogout}>Logout</button>
        </div>
      </aside>

      <div className="brew-workspace-content" id="workspace-content" tabIndex={-1}>
        <div className="brew-mobile-chrome">
          <div className="brew-mobile-heading">
            <Link href="/dashboard" className="brew-wordmark"><span className="brew-mark" aria-hidden="true">B</span>BrewPoint</Link>
            <details className="brew-mobile-management" onKeyDown={event => {
              if (event.key !== 'Escape' || !event.currentTarget.open) return;
              event.preventDefault();
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }}>
              <summary className="brew-rail-link">Management</summary>
              <nav aria-label="Management">
                {navigationLinks(management, true)}
                <button type="button" className="brew-rail-link" onClick={onLogout}>Logout</button>
              </nav>
            </details>
          </div>
          <nav aria-label="Shift workspaces" className="brew-mobile-workspaces">
            {navigationLinks(shiftDestinations)}
          </nav>
        </div>
        {children}
      </div>
    </div>
  );
}
