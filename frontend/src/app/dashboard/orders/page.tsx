'use client';

import { useAuth } from '@/contexts/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, Suspense } from 'react';
import { isAxiosError } from 'axios';
import { ordersService, type OrderPaymentMethod } from '@/services/orders.service';
import { CashSummary, OrderPaymentControl } from '@/components/OrderPaymentControl';
import { ModalDialog } from '@/components/ModalDialog';
import { OrderQueueFeedback } from '@/components/OrderQueueFeedback';
import { useOrderQueue } from '@/hooks/useOrderQueue';
import { Order, OrderStatus, PaymentStatus } from '@/types';
import { formatCurrency } from '@/lib/currency';
import { tenantHeaders } from '@/lib/tenant';

const fetchOrders = (signal: AbortSignal) => ordersService.getAll(undefined, undefined, signal);

function canRecordPayment(order: Order) {
  return !order.checkoutMethod && order.paymentStatus !== PaymentStatus.PAID &&
    ![OrderStatus.CANCELLED, OrderStatus.REJECTED, OrderStatus.PENDING_APPROVAL].includes(order.status);
}

function canEditOrder(order: Order) {
  return !order.checkoutMethod && ![OrderStatus.COMPLETED, OrderStatus.CANCELLED, OrderStatus.REJECTED, OrderStatus.COOKING].includes(order.status) &&
    ![PaymentStatus.PAID, PaymentStatus.PARTIAL].includes(order.paymentStatus);
}

const rowAction = 'inline-flex min-h-11 items-center rounded-lg px-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

const emptyFilters = { status: 'ALL', paymentStatus: 'ALL', search: '' };

function readFilters(key: string): typeof emptyFilters {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    return {
      status: Object.values(OrderStatus).includes(saved?.status) ? saved.status : 'ALL',
      paymentStatus: Object.values(PaymentStatus).includes(saved?.paymentStatus) ? saved.paymentStatus : 'ALL',
      search: typeof saved?.search === 'string' ? saved.search : '',
    };
  } catch {
    return emptyFilters;
  }
}

function OrdersManagementPageContent() {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [filters, setFilters] = useState(emptyFilters);
  const { status: selectedStatus, paymentStatus: selectedPaymentStatus, search: searchTerm } = filters;
  const filterKey = user ? `brewpoint:order-filters:${user.id}` : null;
  const customerPhone = searchParams.get('customer');
  const paymentFilter = searchParams.get('payment');
  const pendingPayments = paymentFilter === PaymentStatus.PENDING;
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [dialogFallbackFocus, setDialogFallbackFocus] = useState<HTMLElement | null>(null);
  const [currency, setCurrency] = useState<string>('IDR');
  const [recordingPayment, setRecordingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<{ orderId: string; message: string } | null>(null);
  const syncSelectedOrder = useCallback((orders: Order[]) => {
    setSelectedOrder(current => current ? orders.find(order => order.id === current.id) ?? current : null);
  }, []);
  const { orders, updatedAt, hasError, isRefreshing, refresh: loadOrders } =
    useOrderQueue(Boolean(user && user.role !== 'KITCHEN'), fetchOrders, syncSelectedOrder);

  useEffect(() => {
    if (!isLoading && !user) {
      router.push('/login');
    }
    // Redirect kitchen users to kitchen display only
    if (!isLoading && user && user.role === 'KITCHEN') {
      router.push('/dashboard/kitchen');
    }
  }, [user, isLoading, router]);

  useEffect(() => {
    loadSettings();
  }, []);

  useEffect(() => {
    if (customerPhone) {
      setFilters({ ...emptyFilters, search: customerPhone });
    } else if (pendingPayments) {
      setFilters({ ...emptyFilters, paymentStatus: PaymentStatus.PENDING });
    } else if (filterKey) {
      setFilters(readFilters(filterKey));
    }
  }, [customerPhone, filterKey, pendingPayments]);

  const updateFilters = (change: Partial<typeof emptyFilters>) => {
    const next = { ...filters, ...change };
    setFilters(next);
    if (!filterKey || customerPhone || pendingPayments) return;
    try {
      sessionStorage.setItem(filterKey, JSON.stringify(next));
    } catch {
      // Filters remain available on the current screen if browser storage is unavailable.
    }
  };

  const loadSettings = async () => {
    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
      const response = await fetch(`${apiUrl}/settings`, { headers: tenantHeaders() });
      if (response.ok) {
        const data = await response.json();
        setCurrency(data.currency || 'IDR');
      }
    } catch (error) {
      console.error('Failed to load settings:', error);
    }
  };

  const filteredOrders = useMemo(() => {
    let filtered = orders;

    if (selectedStatus !== 'ALL') {
      filtered = filtered.filter(order => order.status === selectedStatus);
    }

    if (selectedPaymentStatus !== 'ALL') {
      filtered = filtered.filter(order => order.paymentStatus === selectedPaymentStatus);
    }

    if (searchTerm) {
      filtered = filtered.filter(order =>
        order.orderNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
        order.customerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        order.customerPhone?.includes(searchTerm)
      );
    }

    return [...filtered].sort((a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [orders, selectedStatus, selectedPaymentStatus, searchTerm]);

  const handleUpdateStatus = async (orderId: string, status: OrderStatus) => {
    try {
      await ordersService.updateStatus(orderId, status);
      await loadOrders();
      if (selectedOrder?.id === orderId) {
        const updated = await ordersService.getById(orderId);
        setSelectedOrder(current => current?.id === orderId ? updated : current);
      }
    } catch (error) {
      console.error('Failed to update status:', error);
    }
  };

  const handleMarkAsPaid = async (orderId: string, paymentMethod: OrderPaymentMethod, cashTendered?: number) => {
    setRecordingPayment(true);
    setPaymentError(null);
    try {
      await ordersService.markAsPaid(orderId, paymentMethod, cashTendered);
      await loadOrders();
      if (selectedOrder?.id === orderId) {
        const updated = await ordersService.getById(orderId);
        setSelectedOrder(current => current?.id === orderId ? updated : current);
      }
    } catch (error) {
      const message = isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : null;
      setPaymentError({ orderId, message: message || 'Failed to record payment' });
    } finally {
      setRecordingPayment(false);
    }
  };

  const handleApproveOrder = async (orderId: string) => {
    try {
      await ordersService.approve(orderId);
      await loadOrders();
      if (selectedOrder?.id === orderId) {
        const updated = await ordersService.getById(orderId);
        setSelectedOrder(current => current?.id === orderId ? updated : current);
      }
    } catch (error) {
      console.error('Failed to approve order:', error);
      alert('Failed to approve order');
    }
  };

  const handleRejectOrder = async (orderId: string) => {
    if (!confirm('Are you sure you want to reject this order? This action cannot be undone.')) {
      return;
    }
    try {
      await ordersService.reject(orderId);
      await loadOrders();
      setSelectedOrder(current => current?.id === orderId ? null : current);
    } catch (error) {
      console.error('Failed to reject order:', error);
      alert('Failed to reject order');
    }
  };

  const openDetails = (order: Order, trigger: HTMLButtonElement) => {
    trigger.focus();
    setDialogFallbackFocus(trigger.parentElement?.querySelector('button') ?? null);
    setPaymentError(null);
    setSelectedOrder(order);
  };

  const closeDetails = () => {
    setSelectedOrder(null);
    setDialogFallbackFocus(null);
  };

  const renderOrderActions = (order: Order) => (
    <div className="flex flex-wrap items-center gap-x-1 text-sm">
      <button type="button" onClick={event => openDetails(order, event.currentTarget)} className={`${rowAction} text-brand-strong hover:bg-brand-tint`}>
        View
      </button>
      {canRecordPayment(order) && (
        <button type="button" onClick={event => openDetails(order, event.currentTarget)} className={`${rowAction} text-brand-strong hover:bg-brand-tint`}>
          Record Payment
        </button>
      )}
      {order.status === OrderStatus.PENDING_APPROVAL && (
        <>
          <button type="button" onClick={() => handleApproveOrder(order.id)} className={`${rowAction} text-brand-strong hover:bg-brand-tint`}>Approve</button>
          <button type="button" disabled={order.paymentStatus === PaymentStatus.PAID} onClick={() => handleRejectOrder(order.id)} className={`${rowAction} text-red-700 hover:bg-red-50`}>Reject</button>
        </>
      )}
      {canEditOrder(order) && (
        <button type="button" onClick={() => router.push(`/dashboard/orders/edit/${order.id}`)} className={`${rowAction} text-brand-strong hover:bg-brand-tint`}>Edit</button>
      )}
    </div>
  );

  const getStatusColor = (status: OrderStatus) => {
    const colors = {
      [OrderStatus.AWAITING_PAYMENT]: 'bg-status-warning text-status-warning-ink',
      [OrderStatus.EXPIRED]: 'bg-red-100 text-red-800',
      [OrderStatus.READY]: 'bg-brand-soft text-brand-strong',
      [OrderStatus.PENDING]: 'bg-gray-100 text-gray-800',
      [OrderStatus.PAID]: 'bg-brand-soft text-brand-strong',
      [OrderStatus.PENDING_APPROVAL]: 'bg-status-warning text-status-warning-ink',
      [OrderStatus.APPROVED]: 'bg-brand-soft text-brand-strong',
      [OrderStatus.REJECTED]: 'bg-red-100 text-red-800',
      [OrderStatus.WAITING]: 'bg-status-warning text-status-warning-ink',
      [OrderStatus.COOKING]: 'bg-brand-tint text-brand-strong',
      [OrderStatus.COMPLETED]: 'bg-brand-soft text-brand-strong',
      [OrderStatus.CANCELLED]: 'bg-red-100 text-red-800',
    };
    return colors[status] || 'bg-gray-100 text-gray-800';
  };

  const getPaymentStatusColor = (status: PaymentStatus) => {
    const colors = {
      [PaymentStatus.PENDING]: 'bg-gray-100 text-gray-800',
      [PaymentStatus.PARTIAL]: 'bg-status-warning text-status-warning-ink',
      [PaymentStatus.PAID]: 'bg-brand-soft text-brand-strong',
      [PaymentStatus.FAILED]: 'bg-red-100 text-red-800',
    };
    return colors[status] || 'bg-gray-100 text-gray-800';
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="text-center">
          <div aria-hidden="true" className="motion-safe:animate-spin rounded-full h-12 w-12 border-b-2 border-brand mx-auto"></div>
          <p role="status" className="mt-4 text-gray-600">Loading orders...</p>
        </div>
      </div>
    );
  }

  if (!user || user.role === 'KITCHEN') {
    return null;
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Top Navigation */}
      <nav className="brew-page-header">
        <div className="px-4 sm:px-6 lg:px-8">
          <div className="flex min-h-16 items-center justify-between gap-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <button
                onClick={() => router.push('/dashboard')}
                aria-label="Back to Dashboard"
                className="grid size-11 shrink-0 place-items-center rounded-lg text-gray-600 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-brand"
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                </svg>
              </button>
              <h1 className="text-xl font-bold text-gray-900">Orders</h1>
            </div>
            <div className="flex items-center space-x-3">
              <span className="hidden text-sm text-gray-600 sm:inline">{user.fullName}</span>
            </div>
          </div>
        </div>
      </nav>

      <main className="brew-content">
        {/* Create Order Button */}
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <button
            onClick={() => router.push('/dashboard/orders/new')}
            className="px-6 py-3 bg-brand text-white rounded-lg hover:bg-brand-strong transition-colors font-medium flex items-center space-x-2"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>Create New Order</span>
          </button>
          {updatedAt && !hasError && (
            <button
              type="button"
              onClick={() => void loadOrders()}
              disabled={isRefreshing}
              className="min-h-11 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-800 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60"
            >
              {isRefreshing ? 'Refreshing…' : 'Refresh orders'}
            </button>
          )}
        </div>

        {(!updatedAt || hasError) && (
          <div className="mb-6">
            <OrderQueueFeedback label="orders" updatedAt={updatedAt} hasError={hasError} isRefreshing={isRefreshing} onRetry={() => void loadOrders()} />
          </div>
        )}

        {/* Filters */}
        {updatedAt && <div className="mb-6 space-y-4">
          {/* Status and Payment Filters */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="order-status-filter" className="block text-sm font-medium text-gray-700 mb-2">Order Status</label>
              <select
                id="order-status-filter"
                value={selectedStatus}
                onChange={(e) => updateFilters({ status: e.target.value })}
                className="min-h-11 w-full rounded-lg border border-gray-300 px-2 py-2 text-sm focus:ring-2 focus:ring-brand sm:px-4"
              >
                <option value="ALL">All Status</option>
                <option value={OrderStatus.PENDING}>Pending</option>
                <option value={OrderStatus.PAID}>Paid</option>
                <option value={OrderStatus.PENDING_APPROVAL}>Pending Approval</option>
                <option value={OrderStatus.APPROVED}>Approved</option>
                <option value={OrderStatus.REJECTED}>Rejected</option>
                <option value={OrderStatus.WAITING}>Waiting</option>
                <option value={OrderStatus.COOKING}>Cooking</option>
                <option value={OrderStatus.COMPLETED}>Completed</option>
                <option value={OrderStatus.CANCELLED}>Cancelled</option>
              </select>
            </div>
            <div>
              <label htmlFor="payment-status-filter" className="block text-sm font-medium text-gray-700 mb-2">Payment Status</label>
              <select
                id="payment-status-filter"
                value={selectedPaymentStatus}
                onChange={(e) => updateFilters({ paymentStatus: e.target.value })}
                className="min-h-11 w-full rounded-lg border border-gray-300 px-2 py-2 text-sm focus:ring-2 focus:ring-brand sm:px-4"
              >
                <option value="ALL">All Payment Status</option>
                <option value={PaymentStatus.PENDING}>Pending</option>
                <option value={PaymentStatus.PARTIAL}>Partial</option>
                <option value={PaymentStatus.PAID}>Paid</option>
                <option value={PaymentStatus.FAILED}>Failed</option>
              </select>
            </div>
          </div>

          {/* Search Bar */}
          <div className="relative">
            <input
              type="search"
              aria-label="Search orders by number, customer, or phone"
              placeholder="Search orders"
              value={searchTerm}
              onChange={(e) => updateFilters({ search: e.target.value })}
              className="w-full px-4 py-3 pl-12 rounded-lg border border-gray-300 focus:ring-2 focus:ring-brand focus:border-transparent"
            />
            <svg
              className="absolute left-4 top-3.5 h-5 w-5 text-gray-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
        </div>}

        {/* Orders List */}
        {updatedAt && (filteredOrders.length === 0 ? (
          !hasError && <div className="text-center py-12 bg-white rounded-lg">
            <svg
              className="mx-auto h-12 w-12 text-gray-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <h3 className="mt-2 text-sm font-medium text-gray-900">{orders.length ? 'No matching orders' : 'No orders yet'}</h3>
            <p className="mt-1 text-sm text-gray-500">{orders.length ? 'Try a different search or filter.' : 'New orders will appear here.'}</p>
          </div>
        ) : (
          <>
            <ul aria-label="Orders" className="space-y-3 lg:hidden">
              {filteredOrders.map(order => (
                <li key={order.id} className="rounded-lg border border-gray-200 bg-white p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h2 className="break-all font-semibold text-gray-900">{order.orderNumber} · {order.source === 'QR' ? 'QR' : 'Cashier'}</h2>
                    <p className="font-semibold tabular-nums text-gray-900">{formatCurrency(order.totalAmount, currency)}</p>
                  </div>
                  <p className="mt-1 break-words text-sm text-gray-700">
                    {order.customerName}{order.table && ` · Table ${order.table.tableNumber}`}
                  </p>
                  <dl className="my-2 flex flex-wrap gap-x-3 gap-y-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <dt className="text-gray-600">Order</dt>
                      <dd className={`rounded-full px-2 py-1 font-semibold ${getStatusColor(order.status)}`}>{order.status.replace(/_/g, ' ')}</dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <dt className="text-gray-600">Payment</dt>
                      <dd className={`rounded-full px-2 py-1 font-semibold ${getPaymentStatusColor(order.paymentStatus)}`}>{order.paymentStatus}</dd>
                    </div>
                  </dl>
                  {renderOrderActions(order)}
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto rounded-lg bg-white shadow-sm lg:block">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Order
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Customer
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Items
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Total
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Status
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Payment
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {filteredOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm font-medium text-gray-900">{order.orderNumber} · {order.source === 'QR' ? 'QR' : 'Cashier'}</div>
                        <div className="text-xs text-gray-500">
                          {new Date(order.createdAt).toLocaleString()}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm text-gray-900">{order.customerName}</div>
                        <div className="text-xs text-gray-500">{order.customerPhone}</div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                        {order.orderItems.length} items
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm font-semibold text-gray-900">
                          {formatCurrency(order.totalAmount, currency)}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2 py-1 inline-flex text-xs leading-5 font-semibold rounded-full ${getStatusColor(order.status)}`}>
                          {order.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2 py-1 inline-flex text-xs leading-5 font-semibold rounded-full ${getPaymentStatusColor(order.paymentStatus)}`}>
                          {order.paymentStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {renderOrderActions(order)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ))}
        {/* Stats Cards */}
        {updatedAt && <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="bg-white p-6 rounded-lg shadow-sm">
            <div className="text-sm text-gray-600">Total Orders</div>
            <div className="text-3xl font-bold text-gray-900 mt-2">{orders.length}</div>
          </div>
          <div className="bg-white p-6 rounded-lg shadow-sm">
            <div className="text-sm text-gray-600">Pending Payment</div>
            <div className="text-3xl font-bold text-yellow-600 mt-2">
              {orders.filter(o => o.paymentStatus === PaymentStatus.PENDING).length}
            </div>
          </div>
          <div className="bg-white p-6 rounded-lg shadow-sm">
            <div className="text-sm text-gray-600">Active Orders</div>
            <div className="text-3xl font-bold text-orange-600 mt-2">
              {orders.filter(o => [OrderStatus.WAITING, OrderStatus.COOKING].includes(o.status)).length}
            </div>
          </div>
          <div className="bg-white p-6 rounded-lg shadow-sm">
            <div className="text-sm text-gray-600">Completed Today</div>
            <div className="text-3xl font-bold text-green-600 mt-2">
              {orders.filter(o => o.status === OrderStatus.COMPLETED &&
                new Date(o.createdAt).toDateString() === new Date().toDateString()).length}
            </div>
          </div>
        </div>}

      </main>

      {/* Order Details Modal */}
      {selectedOrder && (
        <ModalDialog title="Order Details" onDismiss={closeDetails} fallbackFocus={dialogFallbackFocus}>
          {/* Order Info */}
          <div className="space-y-4 mb-6">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="text-sm text-gray-600">Order Number</div>
                <div className="font-semibold">{selectedOrder.orderNumber} · {selectedOrder.source === 'QR' ? 'QR' : 'Cashier'}</div>
              </div>
              <div>
                <div className="text-sm text-gray-600">Date</div>
                <div className="font-semibold">
                  {new Date(selectedOrder.createdAt).toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-sm text-gray-600">Customer Name</div>
                <div className="font-semibold">{selectedOrder.customerName}</div>
              </div>
              <div>
                <div className="text-sm text-gray-600">Phone</div>
                <div className="font-semibold">{selectedOrder.customerPhone}</div>
              </div>
            </div>

            {selectedOrder.table && (
              <div>
                <div className="text-sm text-gray-600">Table</div>
                <div className="font-semibold">Table {selectedOrder.table.tableNumber}</div>
              </div>
            )}

            {selectedOrder.notes && (
              <div>
                <div className="text-sm text-gray-600">Notes</div>
                <div className="font-semibold">{selectedOrder.notes}</div>
              </div>
            )}
          </div>

          {/* Order Items */}
          <div className="mb-6">
            <h4 className="font-semibold mb-3">Order Items</h4>
            <div className="space-y-2">
              {selectedOrder.orderItems.map((item) => (
                <div key={item.id} className="flex justify-between items-center p-3 bg-gray-50 rounded">
                  <div>
                    <div className="font-medium">{item.menuItem?.name || 'Unknown Item'}</div>
                    {item.sizeLabel && (
                      <div className="text-xs text-gray-600">Size: {item.sizeLabel}</div>
                    )}
                    <div className="text-sm text-gray-600">Qty: {item.quantity} × {formatCurrency(item.unitPrice, currency)}</div>
                    {item.notes && <div className="text-xs text-gray-500 mt-1">{item.notes}</div>}
                  </div>
                  <div className="font-semibold">{formatCurrency(item.subtotal, currency)}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Total */}
          <div className="border-t pt-4 mb-6">
            <div className="flex justify-between items-center text-lg font-bold">
              <span>Total Amount</span>
              <span className="text-brand">{formatCurrency(selectedOrder.totalAmount, currency)}</span>
            </div>
          </div>

          {/* Status Update */}
          <div className="space-y-4">
            {selectedOrder.status === OrderStatus.PENDING_APPROVAL && (
              <div className="grid grid-cols-2 gap-4 mb-4">
                <button
                  onClick={() => handleApproveOrder(selectedOrder.id)}
                  className="px-4 py-3 bg-brand text-white rounded-lg hover:bg-brand-strong transition-colors font-medium"
                >
                  Approve Order
                </button>
                <button
                  disabled={selectedOrder.paymentStatus === PaymentStatus.PAID} onClick={() => handleRejectOrder(selectedOrder.id)}
                  className="px-4 py-3 bg-status-danger text-white rounded-lg hover:brightness-95 transition-colors font-medium"
                >
                  Reject Order
                </button>
              </div>
            )}

            {selectedOrder.checkoutMethod ? (
              <button type="button" className="brew-button" onClick={() => router.push('/dashboard/payments?order=' + encodeURIComponent(selectedOrder.orderNumber))}>
                Open in QR Payments
              </button>
            ) : <div>
              <label htmlFor="order-details-status" className="block text-sm font-medium text-gray-700 mb-2">Update Order Status</label>
              <select
                id="order-details-status"
                value={selectedOrder.status}
                onChange={(e) => handleUpdateStatus(selectedOrder.id, e.target.value as OrderStatus)}
                className="min-h-11 w-full rounded-lg border border-gray-300 px-2 py-2 text-sm focus:ring-2 focus:ring-brand sm:px-4"
              >
                <option value={OrderStatus.PENDING}>Pending</option>
                <option value={OrderStatus.PAID}>Paid</option>
                <option value={OrderStatus.PENDING_APPROVAL}>Pending Approval</option>
                <option value={OrderStatus.APPROVED}>Approved</option>
                <option value={OrderStatus.REJECTED}>Rejected</option>
                <option value={OrderStatus.WAITING}>Waiting</option>
                <option value={OrderStatus.COOKING}>Cooking</option>
                <option value={OrderStatus.COMPLETED}>Completed</option>
                <option value={OrderStatus.CANCELLED}>Cancelled</option>
              </select>
            </div>}

            <CashSummary order={selectedOrder} currency={currency} />
            {canRecordPayment(selectedOrder) && (
              <OrderPaymentControl
                key={selectedOrder.id}
                order={selectedOrder}
                currency={currency}
                onPay={(method, tender) => handleMarkAsPaid(selectedOrder.id, method, tender)}
                disabled={recordingPayment}
                buttonClassName="min-h-11 w-full rounded-lg bg-[var(--accent)] px-4 py-3 font-semibold text-white hover:bg-[var(--accent-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-60"
              >
                {recordingPayment ? 'Recording payment…' : 'Mark as Paid'}
              </OrderPaymentControl>
            )}
            {paymentError?.orderId === selectedOrder.id && <p role="alert" className="text-sm text-red-700">{paymentError.message}</p>}
          </div>
        </ModalDialog>
      )}
    </div>
  );
}

export default function OrdersManagementPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="text-center">
          <div aria-hidden="true" className="motion-safe:animate-spin rounded-full h-12 w-12 border-b-2 border-brand mx-auto"></div>
          <p role="status" className="mt-4 text-gray-600">Loading orders...</p>
        </div>
      </div>
    }>
      <OrdersManagementPageContent />
    </Suspense>
  );
}
