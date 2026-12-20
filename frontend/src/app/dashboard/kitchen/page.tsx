'use client';

import { useAuth } from '@/contexts/AuthContext';
import { ShiftNavigation } from '@/components/ShiftNavigation';
import Link from 'next/link';
import { isAxiosError } from 'axios';
import { useKitchenStation } from '@/hooks/useKitchenStation';
import { kitchenStations, type KitchenOrder } from '@/services/kitchen-stations.service';
import { useSocket } from '@/contexts/SocketContext';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { OrderQueueFeedback } from '@/components/OrderQueueFeedback';
import { useOrderQueue } from '@/hooks/useOrderQueue';
import { ordersService } from '@/services/orders.service';
import { OrderStatus } from '@/types';
import api from '@/lib/axios';
import { brandAsset, type CheckoutConfig } from '@/lib/checkout';
import { useCheckoutSound } from '@/hooks/useCheckoutSound';

interface KitchenStats {
  ordersCompletedToday: number;
  ordersCompletedThisMonth: number;
  ordersCompletedLastMonth: number;
  avgCookingTime: number;
  avgWaitingTime: number;
}

async function fetchKitchenStats(station: boolean): Promise<KitchenStats | null> {
  try {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
    const response = await fetch(`${apiUrl}${station ? '/kitchen-stations/stats' : '/orders/kitchen/stats'}`, {
      credentials: 'include',
    });
    if (response.ok) return await response.json();
  } catch (error) {
    console.error('Failed to load stats:', error);
  }
  return null;
}

export default function KitchenDisplayPage() {
  const { user, isLoading, logout } = useAuth();
  const staffSocket = useSocket();
  const device = useKitchenStation(!isLoading && !user);
  const stationMode = !user && Boolean(device.station);
  const isConnected = stationMode ? device.connected : staffSocket.isConnected;
  const [pairingCode, setPairingCode] = useState('');
  const [pairingError, setPairingError] = useState('');
  const [pairing, setPairing] = useState(false);
  const router = useRouter();
  const { orders, updatedAt, hasError, isRefreshing, refresh: loadOrders } =
    useOrderQueue<KitchenOrder>(
      Boolean(user) || stationMode,
      stationMode ? kitchenStations.queue : ordersService.getKitchenOrders,
      undefined,
      stationMode ? device : undefined,
    );
  const [stats, setStats] = useState<KitchenStats | null>(null);
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [pendingOrders, setPendingOrders] = useState<string[]>([]);
  const [updateError, setUpdateError] = useState('');
  const [logoUrl, setLogoUrl] = useState<string>();
  const [soundAllowed, setSoundAllowed] = useState(false);
  const sound = useCheckoutSound();
  const seen = useRef<Set<string>>(null);
  useEffect(() => {
    void api.get<CheckoutConfig>('/checkout/config').then(({ data }) => { setSoundAllowed(data.kitchenSound); setLogoUrl(data.logoUrl); }, () => {});
  }, []);
  useEffect(() => {
    const received = new Set(orders.map(order => order.id));
    if (soundAllowed && seen.current && orders.some(order => !seen.current?.has(order.id))) sound.play();
    seen.current = received;
  }, [orders, soundAllowed, sound.play]);


  const pair = async (event: React.FormEvent) => {
    event.preventDefault();
    setPairing(true);
    setPairingError('');
    try {
      await kitchenStations.pair(pairingCode);
      setPairingCode('');
      await device.check();
    } catch (error) {
      const message = isAxiosError(error) ? error.response?.data?.message : undefined;
      setPairingError(typeof message === 'string' ? message : 'Could not pair this display.');
    } finally {
      setPairing(false);
    }
  };

  // Update current time every second for live timers
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!user && !stationMode) return;
    let active = true;
    void fetchKitchenStats(stationMode).then(data => {
      if (active && data) setStats(data);
    });
    return () => { active = false; };
  }, [user, stationMode]);

  const handleUpdateStatus = async (order: KitchenOrder, status: OrderStatus) => {
    if (pendingOrders.includes(order.id)) return;
    setPendingOrders(ids => [...ids, order.id]);
    setUpdateError('');
    try {
      await (stationMode ? kitchenStations : ordersService).updateStatus(order.id, status);
      await loadOrders();
      // Reload stats when order is completed
      if (status === OrderStatus.COMPLETED) {
        const data = await fetchKitchenStats(stationMode);
        if (data) setStats(data);
      }
    } catch {
      setUpdateError(`Could not update ${order.orderNumber}. Check the connection and try again.`);
    } finally {
      setPendingOrders(ids => ids.filter(id => id !== order.id));
    }
  };

  const formatMinutes = (minutes: number) => {
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${hours}h ${mins}m`;
  };

  const waitingOrders = orders.filter(order => order.status === OrderStatus.WAITING || order.status === OrderStatus.PAID);
  const cookingOrders = orders.filter(order => order.status === OrderStatus.COOKING);
  const lanes = [
    { title: 'Queued', orders: waitingOrders, next: OrderStatus.COOKING, action: 'Start preparing' },
    { title: 'Preparing', orders: cookingOrders, next: OrderStatus.READY, action: 'Mark ready' },
    { title: 'Ready', orders: orders.filter(order => order.status === OrderStatus.READY), next: OrderStatus.COMPLETED, action: 'Mark completed' },
  ];

  if (isLoading || (!user && device.station === undefined && !device.connectionError)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-900">
        <div className="text-center">
          <div aria-hidden="true" className="motion-safe:animate-spin rounded-full h-16 w-16 border-b-4 border-white mx-auto"></div>
          <p role="status" className="mt-4 text-white text-xl">Loading kitchen orders...</p>
        </div>
      </div>
    );
  }

  if (!user && !stationMode) {
    return (
      <main className="brew-station flex min-h-screen items-center justify-center p-4">
        <form onSubmit={pair} className="brew-panel w-full max-w-md space-y-4 p-6">
          <h1 className="brew-heading">Pair this Kitchen Display</h1>
          <p className="text-sm">Ask an administrator for a pairing code from Kitchen settings.</p>
          {device.connectionError && <p role="status">Can’t reach BrewPoint. Reconnecting…</p>}
          {pairingError && <p role="alert" className="text-red-800">{pairingError}</p>}
          <label className="block text-sm font-medium">Pairing code
            <input className="pos-field mt-1 w-full" value={pairingCode} onChange={event => setPairingCode(event.target.value)}
              autoCapitalize="characters" autoComplete="off" maxLength={12} required />
          </label>
          <button className="brew-button w-full" disabled={pairing} type="submit">Pair display</button>
          <Link className="brew-rail-link" href="/login">Staff sign-in</Link>
        </form>
      </main>
    );
  }

  return (
    <div className="brew-station">
      {/* Top Bar */}
      <header className="brew-station-chrome px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 items-center gap-2">
            {user && user.role !== 'KITCHEN' && (
              <button
                onClick={() => router.push('/dashboard')}
                aria-label="Back to Dashboard"
                className="grid size-11 shrink-0 place-items-center rounded-lg text-gray-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
              >
                <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                </svg>
              </button>
            )}
            {logoUrl && <img src={brandAsset(logoUrl)} alt="" className="size-9 object-contain" />}
            <h1 className="brew-station-title">Kitchen Display</h1>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-baseline gap-2">
              <div className="text-sm text-slate-200">Active Orders</div>
              <div className="text-2xl font-bold tabular-nums">{updatedAt ? orders.length : '—'}</div>
            </div>
            <div className="flex items-center space-x-2">
              <div className={`w-3 h-3 rounded-full ${isConnected ? 'bg-green-500' : 'bg-red-500'}`}></div>
              <span className="text-sm text-slate-200">
                {isConnected ? 'Live updates' : stationMode ? 'Checking for updates' : 'Disconnected'}
              </span>
            </div>
            {!hasError && (
              <button
                onClick={() => void loadOrders()}
                disabled={isRefreshing}
                className="min-h-11 rounded-lg brew-station-action px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
              >
                {isRefreshing ? 'Refreshing…' : 'Refresh Now'}
              </button>
            )}
            {user?.role === 'KITCHEN' && <Link href="/account-security" className="text-sm underline">Account security</Link>}
            {user?.role === 'KITCHEN' && (
              <button
                onClick={logout}
                className="min-h-11 rounded-lg bg-red-700 px-3 text-sm font-medium hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                Logout
              </button>
            )}
          </div>
        </div>
      </header>

      {user && <ShiftNavigation role={user.role} dark />}
      {stationMode && device.station && new Date(device.station.expiresAt).getTime() - Date.now() < 7 * 86_400_000 && (
        <p role="status" className="p-4">This display pairing expires within a week. Ask an administrator for a new code.</p>
      )}

      {(!updatedAt || hasError) && (
        <div className="p-6">
          {soundAllowed && <button className="brew-button brew-button--secondary mb-3" disabled={sound.listening} onClick={sound.enable}>
          {sound.listening ? 'Alerts on' : 'Enable sound alerts'}
        </button>}
        <OrderQueueFeedback label="kitchen orders" updatedAt={updatedAt} hasError={hasError} isRefreshing={isRefreshing} onRetry={() => void loadOrders()} />
        </div>
      )}

      <main className="brew-content">
        {updateError && <p role="alert" className="mb-4 rounded-lg bg-red-100 p-4 text-sm font-semibold text-red-950">{updateError}</p>}
        {updatedAt && (orders.length === 0 ? (
          !hasError && (
            <section className="brew-kitchen-lane py-12 text-center">
              <h2 className="brew-heading">No active orders</h2>
              <p className="mt-2 text-sm text-slate-200">New kitchen orders will appear here.</p>
            </section>
          )
        ) : (
          <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
            {lanes.map(lane => (
              <section key={lane.title} className="brew-kitchen-lane">
                <h2 className="mb-3 flex items-center justify-between gap-2 text-lg font-bold">
                  {lane.title}
                  <span className="rounded-full bg-[#2d493a] px-2.5 py-1 text-sm tabular-nums text-white">{lane.orders.length}</span>
                </h2>
                {lane.orders.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#536d61] p-4 text-sm text-slate-200">No tickets in this queue.</p>
                ) : (
                  <ul className="grid gap-3">
                    {lane.orders.map(order => {
                      const elapsed = Math.max(0, Math.floor((currentTime.getTime() - new Date(order.kitchenEnteredAt || order.createdAt).getTime()) / 1000));
                      const minutes = Math.floor(elapsed / 60);
                      const timer = `${minutes}:${String(elapsed % 60).padStart(2, '0')}`;
                      const aging = minutes >= 30 ? 'brew-ticket--urgent' : minutes >= 15 ? 'brew-ticket--aging' : '';
                      return (
                        <li key={order.id} className={`brew-ticket ${aging}`}>
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h3 className="break-all text-lg font-bold tracking-tight">{order.orderNumber}</h3>
                            <span className="text-sm font-semibold">{order.source === 'QR' || order.qrOrder ? 'QR' : 'Cashier'}</span>
                            <span className="rounded-md bg-[#e5eee7] px-2 py-1 text-xs font-bold tabular-nums">
                              {minutes >= 30 ? 'Over 30 min' : minutes >= 15 ? 'Over 15 min' : 'Elapsed'} · {timer}
                            </span>
                          </div>
                          <p className="mt-1 break-words text-sm text-[#41594c]">
                            {order.table ? `Table ${order.table.tableNumber}` : 'Takeaway'}
                            {order.customerName && ` · ${order.customerName}`}
                          </p>
                          {['Food', 'Drinks'].map(group => {
                            const items = order.orderItems.filter(item => (item.menuItem?.category === 'DRINKS') === (group === 'Drinks'));
                            return items.length > 0 && <section key={group} className="my-3 border-y border-[#dce4de]">
                              <h4 className="mt-1 text-xs font-bold uppercase">{group}</h4>
                              <ul className="divide-y divide-[#dce4de]">{items.map(item => (
                              <li key={item.id} className="flex items-start gap-2 py-2">
                                <span className="min-w-8 font-bold tabular-nums text-brand">×{item.quantity}</span>
                                <div className="min-w-0 break-words">
                                  <p className="font-bold">{item.menuItem?.name || 'Item'}</p>
                                  {item.sizeLabel && <p className="text-xs text-[#41594c]">Size: {item.sizeLabel}</p>}
                                  {Boolean(item.modifiers?.length) && <p className="text-xs text-[#41594c]">{item.modifiers?.join(' · ')}</p>}
                                  {item.notes && <p className="text-sm font-semibold text-[#873526]">Note: {item.notes}</p>}
                                </div>
                              </li>
                            ))}</ul></section>;
                          })}
                          {order.notes && <p className="mb-3 break-words rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950"><strong>Order note</strong> {order.notes}</p>}
                          <button
                            type="button"
                            onClick={() => void handleUpdateStatus(order, lane.next)}
                            disabled={pendingOrders.includes(order.id)}
                            className="brew-button min-h-12 w-full"
                          >
                            {pendingOrders.includes(order.id) ? 'Updating…' : lane.action}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}
          </div>
        ))}
      </main>

      {/* Statistics Section */}
      {updatedAt && stats && (
        <details className="border-t border-slate-700 bg-slate-800 px-4 pb-4 text-white sm:px-6">
          <summary className="min-h-11 cursor-pointer rounded py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-white">Kitchen statistics</summary>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            {/* Orders Completed Today */}
            <div className="bg-gray-700 rounded-lg p-4">
              <div className="text-xs text-gray-400 uppercase mb-1">Today</div>
              <div className="text-2xl font-bold text-white">{stats.ordersCompletedToday}</div>
              <div className="text-xs text-gray-400">Orders Completed</div>
            </div>

            {/* Orders Completed This Month */}
            <div className="bg-gray-700 rounded-lg p-4">
              <div className="text-xs text-gray-400 uppercase mb-1">This Month</div>
              <div className="text-2xl font-bold text-white">{stats.ordersCompletedThisMonth}</div>
              <div className="text-xs text-gray-400">Orders Completed</div>
            </div>

            {/* Orders Completed Last Month */}
            <div className="bg-gray-700 rounded-lg p-4">
              <div className="text-xs text-gray-400 uppercase mb-1">Last Month</div>
              <div className="text-2xl font-bold text-white">{stats.ordersCompletedLastMonth}</div>
              <div className="text-xs text-gray-400">Orders Completed</div>
            </div>

            {/* Average Cooking Time */}
            <div className="bg-green-900 bg-opacity-50 rounded-lg p-4">
              <div className="text-xs text-brand-mint uppercase mb-1">Avg Cooking Time</div>
              <div className="text-2xl font-bold text-white">{formatMinutes(stats.avgCookingTime)}</div>
              <div className="text-xs text-brand-mint">From Start to Done</div>
            </div>

            {/* Average Waiting Time */}
            <div className="bg-yellow-900 bg-opacity-50 rounded-lg p-4">
              <div className="text-xs text-yellow-400 uppercase mb-1">Avg Waiting Time</div>
              <div className="text-2xl font-bold text-white">{formatMinutes(stats.avgWaitingTime)}</div>
              <div className="text-xs text-yellow-400">Before Cooking</div>
            </div>
          </div>
        </details>
      )}

    </div>
  );
}
