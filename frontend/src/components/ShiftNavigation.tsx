'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { UserRole } from '@/types';

export const shiftDestinations = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/pos', label: 'POS' },
  { href: '/dashboard/orders', label: 'Orders' },
  { href: '/dashboard/payments', label: 'QR Payments' },
  { href: '/dashboard/kitchen', label: 'Kitchen' },
] as const;

export function ShiftNavigation({ role, dark = false }: { role: UserRole; dark?: boolean }) {
  const pathname = usePathname();
  if (![UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF].includes(role)) return null;

  return (
    <nav aria-label="Shift workspaces" className={`border-b ${dark ? 'brew-station-chrome text-slate-200' : 'border-gray-200 bg-white text-gray-700'}`}>
      <div className="mx-auto grid max-w-7xl grid-cols-5 gap-1 px-3 py-1.5 sm:flex sm:gap-2 sm:px-6 lg:px-8">
        {shiftDestinations.map(({ href, label }) => {
          const active = pathname === href || (href !== '/dashboard' && pathname?.startsWith(`${href}/`));
          const inactive = dark ? 'hover:bg-slate-800' : 'hover:bg-gray-100';
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-11 items-center justify-center rounded-lg active:brightness-90 px-1 text-center text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${dark ? 'focus-visible:outline-brand-mint' : 'focus-visible:outline-brand'} ${active ? 'bg-[var(--accent)] text-white' : inactive} sm:px-4`}
            >
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
