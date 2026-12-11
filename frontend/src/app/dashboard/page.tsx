'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useSocket } from '@/contexts/SocketContext';
import { formatCurrency } from '@/lib/currency';
import { tenantHeaders } from '@/lib/tenant';

const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
const ordersEvents = ['order:created', 'order:statusChanged', 'order:paymentUpdated', 'order:deleted'];

interface OrderStats {
  todayOrders: number;
  todayRevenue: number;
  pendingOrders: number;
  activeOrders: number;
}

interface BusinessDetails {
  businessName?: string;
  currency?: string;
  logoUrl?: string;
}

async function readDashboardData<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, { credentials: 'include', headers: tenantHeaders(), signal });
  if (!response.ok) throw new Error(`Could not load ${path}`);
  return response.json();
}

export default function DashboardPage() {
  const { user, isLoading } = useAuth();
  const { socket, isConnected } = useSocket();
  const router = useRouter();
  const [business, setBusiness] = useState<BusinessDetails>({});
  const [stats, setStats] = useState<OrderStats | null>(null);
  const [menuCount, setMenuCount] = useState<number | null>(null);
  const [statsError, setStatsError] = useState(false);
  const canUseDashboard = Boolean(user && user.role !== 'KITCHEN');

  useEffect(() => {
    if (isLoading) return;
    if (!user) router.push('/login');
    else if (user.role === 'KITCHEN') router.push('/dashboard/kitchen');
  }, [user, isLoading, router]);

  useEffect(() => {
    if (!canUseDashboard) return;
    const controller = new AbortController();
    void readDashboardData<BusinessDetails>('/settings', controller.signal)
      .then(data => { if (!controller.signal.aborted) setBusiness(data); })
      .catch(() => {});
    void readDashboardData<unknown[]>('/menu', controller.signal)
      .then(items => { if (!controller.signal.aborted) setMenuCount(items.length); })
      .catch(() => {});
    return () => controller.abort();
  }, [canUseDashboard]);

  useEffect(() => {
    if (!canUseDashboard) return;
    let currentRequest: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout>;
    const refreshStats = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        currentRequest?.abort();
        const request = new AbortController();
        currentRequest = request;
        void readDashboardData<OrderStats>('/orders/stats', request.signal)
          .then(data => {
            if (request.signal.aborted) return;
            setStats(data);
            setStatsError(false);
          })
          .catch(() => { if (!request.signal.aborted) setStatsError(true); });
      }, 100);
    };

    refreshStats();
    if (isConnected) for (const event of ordersEvents) socket?.on(event, refreshStats);
    return () => {
      clearTimeout(timer);
      currentRequest?.abort();
      for (const event of ordersEvents) socket?.off(event, refreshStats);
    };
  }, [canUseDashboard, socket, isConnected]);

  if (isLoading) return <p role="status" className="brew-content">Loading dashboard…</p>;
  if (!user || !canUseDashboard) return null;

  const name = business.businessName || 'BrewPoint';
  const currency = business.currency || 'IDR';
  const mediaBase = apiUrl.replace(/\/api\/?$/, '');
  const metrics = [
    { label: 'Orders today', value: stats?.todayOrders },
    { label: 'Active in kitchen', value: stats?.activeOrders },
    { label: 'Awaiting payment', value: stats?.pendingOrders },
    user.role === 'ADMIN'
      ? { label: 'Paid sales today', value: stats ? formatCurrency(stats.todayRevenue, currency) : null }
      : { label: 'Menu items', value: menuCount },
  ];

  return (
    <main className="brew-content space-y-7">
      <section className="brew-dashboard-hero flex flex-col justify-center">
        <div className="max-w-[29rem] space-y-3">
          <div className="flex items-center gap-2.5">
            {business.logoUrl && <img src={`${mediaBase}${business.logoUrl}`} alt="" className="size-8 rounded-md bg-white object-contain" />}
            <p className="text-sm font-semibold text-[#d3e9db]">{name}</p>
          </div>
          <h1 className="brew-display">Shift overview</h1>
          <p className="text-sm text-[#d3e9db]">Signed in as {user.fullName}</p>
          <div className="flex flex-wrap gap-2 pt-2">
            <Link href="/pos" className="brew-button">Open POS <span aria-hidden="true">↗</span></Link>
            <Link href="/dashboard/orders" className="brew-button brew-button--quiet">View orders</Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="shift-metrics" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="shift-metrics" className="brew-heading">At a glance</h2>
          <span role="status" className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--muted)]">
            <span aria-hidden="true" className={`size-2 rounded-full ${isConnected ? 'bg-emerald-700' : 'bg-amber-600'}`} />
            {isConnected ? 'Live updates' : 'Live updates disconnected'}
          </span>
        </div>
        {statsError && (
          <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            Could not refresh shift figures. Open Orders to check the queue.
          </p>
        )}
        <dl className="brew-metrics">
          {metrics.map(({ label, value }) => (
            <div key={label} className="brew-panel brew-metric">
              <dt>{label}</dt>
              <dd>{value ?? '—'}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="shift-shortcuts" className="space-y-3">
        <h2 id="shift-shortcuts" className="brew-heading">Shift tasks</h2>
        <div className="brew-dashboard-actions sm:grid-cols-2">
          <Link className="brew-dashboard-link" href="/dashboard/kitchen">
            <span>Kitchen display<small>See what’s waiting and what’s cooking</small></span><span aria-hidden="true">→</span>
          </Link>
          <Link className="brew-dashboard-link" href="/dashboard/orders?payment=PENDING">
            <span>Collect payments<small>Find orders awaiting payment</small></span><span aria-hidden="true">→</span>
          </Link>
          <Link className="brew-dashboard-link" href="/dashboard/menu">
            <span>Menu and stock<small>{menuCount === null ? 'Manage items and availability' : `${menuCount} menu items`}</small></span><span aria-hidden="true">→</span>
          </Link>
          <Link className="brew-dashboard-link" href="/dashboard/tables">
            <span>Tables and QR codes<small>Find tables and download QR codes</small></span><span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>
    </main>
  );
}
