'use client';

import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ordersService } from '@/services/orders.service';
import { formatCurrency as formatCurrencyUtil } from '@/lib/currency';
import { tenantHeaders } from '@/lib/tenant';

interface AnalyticsTotals {
  todayRevenue: number;
  weekRevenue: number;
  monthRevenue: number;
  todayOrders: number;
  weekOrders: number;
  monthOrders: number;
  tableUsage: Array<{ tableNumber: string; count: number }>;
  busiestHours: Array<{ hour: number; count: number }>;
  avgCookingTime: number;
  totalRevenue: number;
  avgOrderValue: number;
  totalOrders: number;
}

type Analytics = AnalyticsTotals & {
  popularItems: Array<{ name: string; count: number; revenue: number }>;
};

const periods = {
  today: { label: 'Today', revenue: 'todayRevenue', orders: 'todayOrders' },
  week: { label: 'Last 7 days', revenue: 'weekRevenue', orders: 'weekOrders' },
  month: { label: 'Month to date', revenue: 'monthRevenue', orders: 'monthOrders' },
} as const;
type Period = keyof typeof periods;

async function fetchAnalytics(): Promise<Analytics> {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  const [response, orders] = await Promise.all([
    fetch(`${apiUrl}/orders/analytics`, { credentials: 'include' }),
    ordersService.getAll(),
  ]);
  if (!response.ok) throw new Error('Failed to load analytics');
  const totals: AnalyticsTotals = await response.json();
  const items = new Map<string, Analytics['popularItems'][number]>();
  for (const order of orders.filter(order => order.paymentStatus === 'PAID')) {
    for (const item of order.orderItems) {
      const key = item.menuItem?.id || item.menuItemId;
      const entry = items.get(key) ?? { name: item.menuItem?.name || 'Unknown', count: 0, revenue: 0 };
      entry.count += item.quantity;
      entry.revenue += Number(item.subtotal);
      items.set(key, entry);
    }
  }
  const popularItems = [...items.values()].sort((a, b) => b.count - a.count).slice(0, 5);
  return { ...totals, popularItems };
}

function csvCell(value: string | number) {
  if (typeof value === 'number') return String(value);
  const safe = /^[\t\r\n]|^\s*[=+\-@]/.test(value) ? "'" + value : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadReport(analytics: Analytics, period: Period, currency: string) {
  const scope = periods[period];
  const revenue = analytics[scope.revenue];
  const orderCount = analytics[scope.orders];
  const allTime = 'All time';
  const rows = [
    ['Scope', 'Metric', 'Detail', 'Value', 'Unit'],
    [scope.label, 'Paid revenue', '', revenue, currency],
    [scope.label, 'Paid orders', '', orderCount, 'orders'],
    [scope.label, 'Average paid order value', '', orderCount ? revenue / orderCount : 0, currency],
    [allTime, 'Paid revenue', '', analytics.totalRevenue, currency],
    [allTime, 'Paid orders', '', analytics.totalOrders, 'orders'],
    [allTime, 'Average paid order value', '', analytics.avgOrderValue, currency],
    [allTime, 'Average cooking time for paid orders', '', analytics.avgCookingTime, 'minutes'],
    ...analytics.popularItems.flatMap(item => [
      [allTime, 'Top item quantity', item.name, item.count, 'items'],
      [allTime, 'Top item sales', item.name, item.revenue, currency],
    ]),
    ...analytics.tableUsage.map(table => [allTime, 'Table usage', table.tableNumber, table.count, 'orders']),
    ...analytics.busiestHours.map(hour => [allTime, 'Busiest hour (business time)', `${String(hour.hour).padStart(2, '0')}:00`, hour.count, 'orders']),
  ];
  const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `brewpoint-report-${period}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AnalyticsPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<Period>('today');
  const [currency, setCurrency] = useState('IDR');
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.push('/login');
  }, [user, isLoading, router]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
    void fetch(`${apiUrl}/settings`, { headers: tenantHeaders() })
      .then(async response => {
        if (response.ok && active) {
          const settings = await response.json();
          if (active) setCurrency(settings.currency || 'IDR');
        }
      })
      .catch(error => console.error('Failed to load settings:', error));
    void fetchAnalytics()
      .then(data => { if (active) setAnalytics(data); })
      .catch(() => { if (active) setLoadError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user]);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      setAnalytics(await fetchAnalytics());
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (amount: number) => formatCurrencyUtil(amount, currency);

  if (isLoading || (loading && !analytics && !loadError)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="text-center">
          <div aria-hidden="true" className="motion-safe:animate-spin rounded-full h-12 w-12 border-b-2 border-brand mx-auto"></div>
          <p role="status" className="mt-4 text-gray-600">Loading analytics...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  if (!analytics) {
    return (
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <h1 className="mb-4 text-xl font-bold text-gray-900">Analytics &amp; Reports</h1>
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">Could not load analytics.</p>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button type="button" disabled={loading} onClick={() => void loadAnalytics()} className="min-h-11 rounded-lg bg-brand px-4 text-sm font-semibold text-white disabled:opacity-60">
            {loading ? 'Retrying…' : 'Retry'}
          </button>
          <Link href="/dashboard" className="text-sm font-medium text-brand-strong">Back to Dashboard</Link>
        </div>
      </main>
    );
  }

  const selectedPeriod = periods[period];
  const periodRevenue = analytics[selectedPeriod.revenue];
  const periodOrders = analytics[selectedPeriod.orders];

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Top Navigation */}
      <nav className="brew-page-header">
        <div className="px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16">
            <div className="flex items-center space-x-4">
              <button
                onClick={() => router.push('/dashboard')}
                className="text-gray-600 hover:text-gray-900"
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                </svg>
              </button>
              <h1 className="text-xl font-bold text-gray-900">Analytics & Reports</h1>
            </div>
            <div className="flex items-center space-x-3">
              <span className="text-sm text-gray-600">{user.fullName}</span>
              <button
                onClick={loadAnalytics}
                disabled={loading}
                className="inline-flex items-center px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand-strong transition-colors"
              >
                <svg className="h-5 w-5 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                {loading ? 'Refreshing…' : loadError ? 'Retry' : 'Refresh'}
              </button>
            </div>
          </div>
        </div>
      </nav>

      <main className="brew-content">
        {loadError && (
          <p role="alert" className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
            Could not refresh the report. Showing the last loaded figures.
          </p>
        )}

        <div className="mb-6">
          <h2 className="mb-2 text-lg font-semibold text-gray-900">Paid sales by payment date</h2>
          <div role="group" aria-label="Reporting period" className="inline-flex flex-wrap rounded-lg border border-gray-300 bg-white p-1">
            {(Object.keys(periods) as Period[]).map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={period === option}
                onClick={() => setPeriod(option)}
                className={`min-h-11 rounded-md px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand sm:px-5 ${period === option ? 'bg-brand text-white' : 'text-gray-700 hover:bg-gray-50'}`}
              >
                {periods[option].label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow-sm p-6">
            <div className="flex items-center justify-between">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-gray-600">Paid revenue</p>
                <p className="text-2xl md:text-3xl font-bold text-gray-900 mt-2 break-words">{formatCurrency(periodRevenue)}</p>
                <p className="text-xs text-gray-500 mt-1">All-time: {formatCurrency(analytics.totalRevenue)}</p>
              </div>
              <div className="bg-green-100 p-3 rounded-lg flex-shrink-0">
                <svg className="h-8 w-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow-sm p-6">
            <div className="flex items-center justify-between">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-gray-600">Paid orders</p>
                <p className="text-2xl md:text-3xl font-bold text-gray-900 mt-2 break-words">{periodOrders}</p>
                <p className="text-xs text-gray-500 mt-1">All-time: {analytics.totalOrders}</p>
              </div>
              <div className="bg-brand-soft p-3 rounded-lg flex-shrink-0">
                <svg className="h-8 w-8 text-brand-strong" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow-sm p-6">
            <div className="flex items-center justify-between">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-gray-600">Average Order Value</p>
                <p className="text-2xl md:text-3xl font-bold text-gray-900 mt-2 break-words">{formatCurrency(periodOrders ? periodRevenue / periodOrders : 0)}</p>
                <p className="text-xs text-gray-500 mt-1">All-time: {formatCurrency(analytics.avgOrderValue)}</p>
              </div>
              <div className="bg-brand-soft p-3 rounded-lg flex-shrink-0">
                <svg className="h-8 w-8 text-brand-strong" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                </svg>
              </div>
            </div>
          </div>
        </div>

        {/* Charts & Details */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Popular Items */}
          <div className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Top Selling Items</h2>
            <p className="mb-4 text-sm text-gray-600">All-time paid orders</p>
            {analytics.popularItems.length === 0 ? (
              <div className="text-center py-8 text-gray-500">
                <p>No sales data available</p>
              </div>
            ) : (
              <div className="space-y-4">
                {analytics.popularItems.map((item, index) => (
                  <div key={index} className="flex items-center justify-between">
                    <div className="flex-1">
                      <div className="flex items-center space-x-3">
                        <div className={`flex items-center justify-center w-8 h-8 rounded-full ${
                          index === 0 ? 'bg-yellow-100 text-yellow-600' :
                          index === 1 ? 'bg-gray-100 text-gray-600' :
                          index === 2 ? 'bg-orange-100 text-orange-600' :
                          'bg-gray-50 text-gray-500'
                        } font-bold text-sm`}>
                          {index + 1}
                        </div>
                        <div>
                          <p className="font-medium text-gray-900">{item.name}</p>
                          <p className="text-sm text-gray-500">{item.count} sold</p>
                        </div>
                      </div>
                      <div className="mt-2 ml-11">
                        <div className="bg-gray-200 rounded-full h-2">
                          <div
                            className="bg-brand h-2 rounded-full"
                            style={{
                              width: `${(item.count / analytics.popularItems[0].count) * 100}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                    <div className="ml-4 text-right">
                      <p className="font-bold text-gray-900">{formatCurrency(item.revenue)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Average Cooking Time & Performance */}
          <div className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Kitchen Performance</h2>
            <p className="mb-4 text-sm text-gray-600">All-time paid orders</p>
            <div className="space-y-4">
              <div className="p-4 bg-green-50 rounded-lg">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-gray-600">Average Cooking Time</p>
                    <p className="text-3xl font-bold text-green-600 mt-1">
                      {analytics.avgCookingTime < 60
                        ? `${analytics.avgCookingTime} min`
                        : `${Math.floor(analytics.avgCookingTime / 60)}h ${analytics.avgCookingTime % 60}m`
                      }
                    </p>
                  </div>
                  <svg className="h-12 w-12 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
              </div>

              <div className="flex items-start space-x-3 p-4 bg-brand-tint rounded-lg">
                <div className="flex-shrink-0">
                  <svg className="h-6 w-6 text-brand-strong" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v13m0-13V6a2 2 0 112 2h-2zm0 0V5.5A2.5 2.5 0 109.5 8H12zm-7 4h14M5 12a2 2 0 110-4h14a2 2 0 110 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />
                  </svg>
                </div>
                <div className="flex-1">
                  <p className="font-medium text-gray-900">Best Sellers</p>
                  <p className="text-sm text-gray-600 mt-1">{analytics.popularItems[0] ? `${analytics.popularItems[0].name} is your top performer` : 'No paid item sales yet'}</p>
                </div>
              </div>

              <div className="flex items-start space-x-3 p-4 bg-brand-tint rounded-lg">
                <div className="flex-shrink-0">
                  <svg className="h-6 w-6 text-brand-strong" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                  </svg>
                </div>
                <div className="flex-1">
                  <p className="font-medium text-gray-900">Order Volume</p>
                  <p className="text-sm text-gray-600 mt-1">{analytics.totalOrders} paid {analytics.totalOrders === 1 ? 'order' : 'orders'} across all time</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Table Usage & Busiest Hours */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
          {/* Table Usage */}
          <div className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Table Usage</h2>
            <p className="mb-4 text-sm text-gray-600">All-time paid orders</p>
            {analytics.tableUsage.length === 0 ? (
              <div className="text-center py-8 text-gray-500">
                <p>No table usage data available</p>
              </div>
            ) : (
              <div className="space-y-3">
                {analytics.tableUsage.slice(0, 5).map((table, index) => (
                  <div key={index} className="flex items-center justify-between">
                    <div className="flex items-center space-x-3 flex-1">
                      <div className={`flex items-center justify-center w-8 h-8 rounded-full ${
                        index < 3 ? 'bg-brand-soft text-brand-strong' :
                        'bg-gray-50 text-gray-500'
                      } font-bold text-sm`}>
                        {index + 1}
                      </div>
                      <div className="flex-1">
                        <p className="font-medium text-gray-900">Table {table.tableNumber}</p>
                        <div className="mt-1 bg-gray-200 rounded-full h-2">
                          <div
                            className="bg-brand h-2 rounded-full"
                            style={{
                              width: `${(table.count / analytics.tableUsage[0].count) * 100}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                    <div className="ml-4 text-right">
                      <p className="font-bold text-gray-900">{table.count}</p>
                      <p className="text-xs text-gray-500">orders</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Busiest Time of Day */}
          <div className="bg-white rounded-lg shadow-sm p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Busiest Time of Day</h2>
            <p className="mb-4 text-sm text-gray-600">All-time paid orders</p>
            {analytics.busiestHours.length === 0 ? (
              <div className="text-center py-8 text-gray-500">
                <p>No hourly data available</p>
              </div>
            ) : (
              <div className="space-y-3">
                {analytics.busiestHours.map((hourData, index) => {
                  const hour12 = hourData.hour === 0 ? 12 : hourData.hour > 12 ? hourData.hour - 12 : hourData.hour;
                  const ampm = hourData.hour >= 12 ? 'PM' : 'AM';
                  return (
                    <div key={index} className="flex items-center justify-between">
                      <div className="flex items-center space-x-3 flex-1">
                        <div className={`flex items-center justify-center w-12 h-12 rounded-lg ${
                          index === 0 ? 'bg-yellow-100 text-yellow-600' :
                          index === 1 ? 'bg-orange-100 text-orange-600' :
                          index === 2 ? 'bg-red-100 text-red-600' :
                          'bg-gray-50 text-gray-500'
                        } font-bold text-sm`}>
                          <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                        </div>
                        <div className="flex-1">
                          <p className="font-medium text-gray-900">{hour12}:00 {ampm}</p>
                          <div className="mt-1 bg-gray-200 rounded-full h-2">
                            <div
                              className="bg-yellow-600 h-2 rounded-full"
                              style={{
                                width: `${(hourData.count / analytics.busiestHours[0].count) * 100}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="ml-4 text-right">
                        <p className="font-bold text-gray-900">{hourData.count}</p>
                        <p className="text-xs text-gray-500">orders</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <section className="mt-8 rounded-lg bg-white p-6 shadow-sm" aria-labelledby="analytics-export-title">
          <h2 id="analytics-export-title" className="text-lg font-semibold text-gray-900">Export report</h2>
          <p className="mt-1 text-sm text-gray-600">Includes {selectedPeriod.label.toLowerCase()} and the all-time comparisons.</p>
          <button
            type="button"
            onClick={() => downloadReport(analytics, period, currency)}
            className="mt-4 min-h-11 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            Export CSV
          </button>
        </section>
      </main>
    </div>
  );
}
