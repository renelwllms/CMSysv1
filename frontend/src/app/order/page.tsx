'use client';

import { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLanguage } from '@/contexts/LanguageContext';
import { menuService } from '@/services/menu.service';
import { ModalDialog } from '@/components/ModalDialog';
import { tenantHeaders } from '@/lib/tenant';
import { ordersService, CreateOrderData } from '@/services/orders.service';
import { MenuItem, MenuCategory, Order } from '@/types';
import { formatCurrency } from '@/lib/currency';

interface CartItem {
  menuItem: MenuItem;
  quantity: number;
  notes: string;
  addedAt: number;
  sizeLabel?: string;
  unitPrice: number;
}

function PublicOrderPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tableId = searchParams.get('table');
  const { language, setLanguage, t } = useLanguage();

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [filteredItems, setFilteredItems] = useState<MenuItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [showCart, setShowCart] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [orderSuccess, setOrderSuccess] = useState(false);
  const [orderNumber, setOrderNumber] = useState('');
  const [enableCabinetFoods, setEnableCabinetFoods] = useState(true);
  const [currency, setCurrency] = useState<string>('IDR');
  const [showSummary, setShowSummary] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [upsellItemIds, setUpsellItemIds] = useState<string[]>([]);
  const [statusOrderNumber, setStatusOrderNumber] = useState(() => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `ORD-${yyyy}${mm}${dd}-`;
  });
  const [statusPhone, setStatusPhone] = useState('');
  const [statusOrder, setStatusOrder] = useState<Order | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<MenuItem | null>(null);
  const [detailSize, setDetailSize] = useState<string | null>(null);

  useEffect(() => {
    loadSettings();
    loadMenu();
  }, []);

  useEffect(() => {
    filterItems();
  }, [menuItems, selectedCategory, enableCabinetFoods]);

  const loadSettings = async () => {
    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
      const response = await fetch(`${apiUrl}/settings`, {
        method: 'GET',
        headers: tenantHeaders(),
      });
      if (response.ok) {
        const data = await response.json();
        setEnableCabinetFoods(data.enableCabinetFoods ?? true);
        setCurrency(data.currency || 'IDR');
        setUpsellItemIds(data.upsellItemIds || []);
      }
    } catch (error) {
      console.error('Failed to load settings:', error);
    }
  };

  const loadMenu = async () => {
    try {
      setLoading(true);
      const items = await menuService.getAll(undefined, true); // Only available items
      setMenuItems(items);
    } catch (error) {
      console.error('Failed to load menu:', error);
    } finally {
      setLoading(false);
    }
  };

  const filterItems = () => {
    // Cabinet food categories that should be filtered based on settings
    const cabinetCategories = ['CABINET_FOOD', 'CAKES', 'DRINKS', 'GIFTS'];

    let items = menuItems;

    // Filter out cabinet food categories if disabled
    if (!enableCabinetFoods) {
      items = items.filter(item => !cabinetCategories.includes(item.category));
    }

    // Apply category filter
    if (selectedCategory === 'ALL') {
      setFilteredItems(items);
    } else {
      setFilteredItems(items.filter(item => item.category === selectedCategory));
    }
  };

  const openDetail = (menuItem: MenuItem) => {
    setDetailItem(menuItem);
    setDetailSize(menuItem.sizes && menuItem.sizes.length > 0 ? menuItem.sizes[0].label : null);
  };

  const addToCart = (menuItem: MenuItem, sizeLabel?: string) => {
    const resolvePrice = () => {
      if (sizeLabel && menuItem.sizes) {
        const sized = menuItem.sizes.find(s => s.label === sizeLabel)?.price;
        if (sized !== undefined && sized !== null) return Number(sized);
      }
      const base = menuItem.price ?? menuItem.sizes?.[0]?.price ?? 0;
      return Number(base);
    };
    const unitPrice = resolvePrice();

    setCart(prev => {
      const existingItem = prev.find(item =>
        item.menuItem.id === menuItem.id && item.sizeLabel === sizeLabel,
      );
      if (existingItem) {
        const updated = prev.map(item =>
          item.menuItem.id === menuItem.id && item.sizeLabel === sizeLabel
            ? { ...item, quantity: item.quantity + 1, addedAt: Date.now(), unitPrice }
            : item
        );
        return updated.sort((a, b) => b.addedAt - a.addedAt);
      }
      return [{ menuItem, quantity: 1, notes: '', addedAt: Date.now(), sizeLabel, unitPrice }, ...prev];
    });
    setDetailItem(null);
  };

  const updateQuantity = (menuItemId: string, quantity: number, sizeLabel?: string) => {
    setCart(prev => {
      if (quantity <= 0) {
        return prev.filter(item => !(item.menuItem.id === menuItemId && item.sizeLabel === sizeLabel));
      }
      const updated = prev.map(item =>
        item.menuItem.id === menuItemId && item.sizeLabel === sizeLabel
          ? { ...item, quantity, addedAt: Date.now() }
          : item
      );
      return updated.sort((a, b) => b.addedAt - a.addedAt);
    });
  };

  const updateNotes = (menuItemId: string, notes: string, sizeLabel?: string) => {
    setCart(prev =>
      prev.map(item =>
        item.menuItem.id === menuItemId && item.sizeLabel === sizeLabel
          ? { ...item, notes }
          : item
      ),
    );
  };

  const getTotalAmount = () => {
    return cart.reduce((total, item) => total + (item.unitPrice * item.quantity), 0);
  };

  const handleProceedToSummary = () => {
    setCheckoutError('');
    if (!customerName.trim() || !customerPhone.trim()) {
      setCheckoutError('Enter your name and phone number to continue.');
      return;
    }

    if (cart.length === 0) {
      setCheckoutError('Add an item before placing your order.');
      return;
    }

    setShowCart(false);
    setShowSummary(true);
  };

  const handleSubmitOrder = async () => {
    if (submitting) return;
    setCheckoutError('');
    if (!customerName.trim() || !customerPhone.trim()) {
      setCheckoutError('Enter your name and phone number to continue.');
      return;
    }

    if (cart.length === 0) {
      setCheckoutError('Add an item before placing your order.');
      return;
    }

    try {
      setSubmitting(true);
      // Convert frontend language format ('en'/'id') to backend format ('ENGLISH'/'INDONESIAN')
      const backendLanguage = language === 'en' ? 'ENGLISH' : 'INDONESIAN';

      const orderData: CreateOrderData = {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        language: backendLanguage,
        tableId: tableId || undefined,
        notes: orderNotes.trim() || undefined,
        items: cart.map(item => ({
          menuItemId: item.menuItem.id,
          quantity: item.quantity,
          notes: item.notes.trim() || undefined,
          sizeLabel: item.sizeLabel,
        })),
      };

      const order = await ordersService.create(orderData);
      setOrderNumber(order.orderNumber);
      setShowSummary(false);
      setOrderSuccess(true);
      setCart([]);
    } catch (error) {
      console.error('Failed to create order:', error);
      setCheckoutError('Could not place your order. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusLookup = async () => {
    setStatusError(null);
    setStatusOrder(null);
    if (!statusOrderNumber.trim() || !statusPhone.trim()) {
      setStatusError('Please enter both order number and phone number used for the order.');
      return;
    }
    try {
      setStatusLoading(true);
      const order = await ordersService.lookupStatus(statusOrderNumber.trim(), statusPhone.trim());
      setStatusOrder(order);
    } catch (error: any) {
      const message = error?.response?.data?.message || 'No order found for this table/phone.';
      setStatusError(message);
    } finally {
      setStatusLoading(false);
    }
  };

  const handleClearTable = async () => {
    if (!statusOrderNumber.trim() || !statusPhone.trim()) {
      setStatusError('Please enter order number and phone number first.');
      return;
    }
    try {
      setStatusLoading(true);
      const order = await ordersService.clearTable(statusOrderNumber.trim(), statusPhone.trim());
      setStatusOrder(order);
    } catch (error: any) {
      const message = error?.response?.data?.message || 'Unable to clear this table right now.';
      setStatusError(message);
    } finally {
      setStatusLoading(false);
    }
  };

  const categories = [
    { value: 'ALL', label: 'All Items' },
    { value: MenuCategory.DRINKS, label: 'Drinks' },
    { value: MenuCategory.MAIN_FOODS, label: 'Main Foods' },
    { value: MenuCategory.SNACKS, label: 'Snacks' },
    { value: MenuCategory.CABINET_FOOD, label: 'Cabinet Food' },
    { value: MenuCategory.CAKES, label: 'Cakes' },
  ];

  const cartCount = cart.reduce((total, item) => total + item.quantity, 0);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="motion-safe:animate-spin rounded-full h-12 w-12 border-b-2 border-brand mx-auto"></div>
          <p className="mt-4 text-gray-600">{t.common.loading}</p>
        </div>
      </div>
    );
  }

  if (orderSuccess) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        <div className="bg-white rounded-lg shadow-lg p-8 max-w-md w-full text-center">
          <div className="mb-6">
            <svg className="mx-auto h-16 w-16 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-gray-900 mb-2">{t.order.orderSuccess}</h2>
          <p className="text-gray-600 mb-4">{t.order.orderNumber}:</p>
          <div className="text-4xl font-bold text-brand mb-6">{orderNumber}</div>
          <p className="text-sm text-gray-500 mb-6">
            {t.order.trackOrder}
          </p>
          <button
            onClick={() => {
              setOrderSuccess(false);
              setCustomerName('');
              setCustomerPhone('');
              setOrderNotes('');
              setOrderNumber('');
            }}
            className="w-full px-6 py-3 bg-brand text-white rounded-lg hover:bg-brand-strong font-medium"
          >
            {t.order.placeAnother}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="brew-guest pb-16">
      {/* Header */}
      <div className="brew-guest-chrome sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-[var(--accent-strong)]">BrewPoint</p>
              <h1 className="brew-heading">{t.order.browseMenu}</h1>
              {tableId && <p className="text-sm text-gray-600">Table Order</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* Language Switcher */}
              <div className="flex items-center space-x-1 bg-gray-100 rounded-lg p-1">
                <button
                  aria-pressed={language === 'en'}
                  onClick={() => setLanguage('en')}
                  className={`min-h-11 rounded px-2.5 text-sm font-medium transition-colors ${
                    language === 'en'
                      ? 'bg-white text-gray-900 shadow-sm'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  EN
                </button>
                <button
                  aria-pressed={language === 'id'}
                  onClick={() => setLanguage('id')}
                  className={`min-h-11 rounded px-2.5 text-sm font-medium transition-colors ${
                    language === 'id'
                      ? 'bg-white text-gray-900 shadow-sm'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  ID
                </button>
              </div>
              <button
                type="button"
                onClick={event => { event.currentTarget.focus(); setCheckoutError(''); setShowCart(true); }}
                className="brew-button"
              >
                {t.order.cart} ({cartCount})
              </button>
            </div>
          </div>
        </div>
      </div>
      <p role="status" className="sr-only">{t.order.cart}: {cartCount}</p>

      {/* Order Status Lookup */}
      <div className="max-w-7xl mx-auto px-4 pt-6">
        <details className="brew-panel px-4 py-2 md:px-5">
          <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-bold">{language === 'id' ? 'Lacak pesanan' : 'Track an order'}</summary>
          <div className="flex flex-col pb-3 md:flex-row md:items-end md:space-x-4 space-y-3 md:space-y-0">
            <div className="flex-1">
              <label htmlFor="tracking-number" className="block text-sm font-medium text-gray-700 mb-1">Order Number</label>
              <input
                type="text"
                id="tracking-number"
                value={statusOrderNumber}
                onChange={(e) => setStatusOrderNumber(e.target.value)}
                placeholder="e.g. ORD-20250101-001"
                className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:ring-2 focus:ring-brand focus:border-transparent"
              />
            </div>
            <div className="flex-1">
              <label htmlFor="tracking-phone" className="block text-sm font-medium text-gray-700 mb-1">Phone Number</label>
              <input
                type="tel"
                id="tracking-phone"
                value={statusPhone}
                onChange={(e) => setStatusPhone(e.target.value)}
                placeholder="Phone used for the order"
                className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:ring-2 focus:ring-brand focus:border-transparent"
              />
            </div>
            <div>
              <button
                onClick={handleStatusLookup}
                disabled={statusLoading}
                className="px-6 py-2 bg-brand text-white rounded-lg hover:bg-brand-strong font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {statusLoading ? 'Checking...' : 'Check Status'}
              </button>
            </div>
          </div>
          {statusError && <p className="mt-3 text-sm text-red-600">{statusError}</p>}
          {statusOrder && (
            <div className="mt-4 p-4 border rounded-lg bg-gray-50">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-sm text-gray-500">Order #{statusOrder.orderNumber}</p>
                  <p className="text-lg font-semibold text-gray-900">Status: {statusOrder.status}</p>
                  {statusOrder.table && (
                    <p className="text-sm text-gray-600">Table {statusOrder.table.tableNumber}</p>
                  )}
                </div>
                <div className="mt-3 md:mt-0 text-right">
                  <p className="text-sm text-gray-600">Placed: {new Date(statusOrder.createdAt).toLocaleString()}</p>
                  <p className="text-sm text-gray-600">
                    Items: {statusOrder.orderItems.reduce((sum, i) => sum + i.quantity, 0)}
                  </p>
                  <p className="text-sm text-gray-900 font-semibold">
                    Total: {formatCurrency(Number(statusOrder.totalAmount), currency)}
                  </p>
                </div>
              </div>
              <div className="mt-3 space-y-1 text-sm text-gray-700">
                <p className="font-medium">Items</p>
                {statusOrder.orderItems.map((item) => (
                  <div key={item.id} className="flex justify-between">
                    <span>
                      {item.menuItem?.name || 'Item'}
                      {item.sizeLabel ? ` (${item.sizeLabel})` : ''}
                    </span>
                    <span>x{item.quantity}</span>
                  </div>
                ))}
              </div>
              {statusOrder.status === 'COMPLETED' && !statusOrder.tableCleared && (
                <div className="mt-4">
                  <button
                    onClick={handleClearTable}
                    disabled={statusLoading}
                    className="px-4 py-2 bg-status-warning text-status-warning-ink rounded-lg hover:brightness-95 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {statusLoading ? 'Clearing...' : 'Clear Table for Next Guest'}
                  </button>
                  <p className="mt-1 text-xs text-gray-500">
                    This detaches the completed order from the table so it can be used by the next guest.
                  </p>
                </div>
              )}
              {statusOrder.tableCleared && (
                <p className="mt-2 text-sm text-green-600">
                  Table cleared at {statusOrder.tableClearedAt ? new Date(statusOrder.tableClearedAt).toLocaleString() : 'just now'}.
                </p>
              )}
            </div>
          )}
        </details>
      </div>

      {/* Category Tabs */}
      <div className="border-b border-[var(--line)]">
        <div className="max-w-7xl mx-auto px-4 py-3">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {categories.map((cat) => (
              <button
                key={cat.value}
                aria-pressed={selectedCategory === cat.value}
                onClick={() => setSelectedCategory(cat.value)}
                className={`min-h-11 shrink-0 rounded-full px-4 py-2 font-semibold whitespace-nowrap ${
                  selectedCategory === cat.value
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-gray-100 text-gray-700'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Menu Items */}
      <div className="max-w-7xl mx-auto px-4 py-6">
        {filteredItems.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-gray-500">No items available in this category</p>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {filteredItems.map(item => (
              <li key={item.id} className="brew-menu-card flex min-w-0 flex-col">
                {item.imageUrl && (
                  <img
                    src={`${process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:4000'}${item.imageUrl}`}
                    alt=""
                    loading="lazy"
                    className="aspect-[4/3] w-full object-cover"
                  />
                )}
                <div className="flex flex-1 flex-col gap-1.5 p-3 sm:p-4">
                  <p className="text-xs font-semibold text-[var(--muted)]">{categories.find(category => category.value === item.category)?.label || item.category.replace(/_/g, ' ')}</p>
                  <h2 className="font-bold leading-tight">
                    <button type="button" onClick={event => { event.currentTarget.focus(); openDetail(item); }} className="min-h-11 break-words text-left hover:underline">{item.name}</button>
                  </h2>
                  {item.description && <p className="line-clamp-2 text-xs text-[var(--muted)]">{item.description}</p>}
                  <div className="mt-auto grid gap-2 pt-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between">
                    <span className="break-words text-sm font-bold tabular-nums text-[var(--accent-strong)]">{formatCurrency(Number(item.price ?? item.sizes?.[0]?.price ?? 0), currency)}</span>
                    <button
                      type="button"
                      aria-label={language === 'id' ? `Tambah ${item.name}` : `Add ${item.name}`}
                      onClick={event => {
                        event.currentTarget.focus();
                        if (item.sizes?.length) openDetail(item);
                        else addToCart(item);
                      }}
                      className="brew-button"
                    >
                      {language === 'id' ? 'Tambah' : 'Add'}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Cart Sidebar */}
      {showCart && (
        <ModalDialog title={t.order.cart} onDismiss={() => setShowCart(false)}>
          <div className="space-y-3">
              {cart.length === 0 ? (
                <div className="text-center py-12">
                  <svg className="mx-auto h-12 w-12 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                  </svg>
                  <p className="mt-4 text-gray-500">Your cart is empty</p>
                  <button
                    onClick={() => setShowCart(false)}
                    className="mt-4 px-6 py-2 bg-brand text-white rounded-lg hover:bg-brand-strong font-medium"
                  >
                    Browse Menu
                  </button>
                </div>
              ) : (
                <>
                  {/* Continue Shopping Button */}
                  <div className="sticky top-4 z-10">
                    <button
                      onClick={() => setShowCart(false)}
                      className="w-full mb-4 px-4 py-3 border border-brand text-brand-strong rounded-lg bg-brand-tint hover:bg-brand-soft transition-colors font-semibold flex items-center justify-center space-x-2"
                    >
                      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                      </svg>
                      <span>Add More Items / Continue Shopping</span>
                    </button>
                  </div>

                  {/* Upsell */}
                  {menuItems.length > 0 && (
                    <div className="mb-6">
                      <h3 className="font-semibold text-gray-900 mb-3">Recommended for you</h3>
                      <div className="flex space-x-3 overflow-x-auto pb-2">
                        {menuItems
                          .filter(item =>
                            (item.category === MenuCategory.CABINET_FOOD || item.category === MenuCategory.DRINKS || upsellItemIds.includes(item.id)) &&
                            !cart.some(cartItem => cartItem.menuItem.id === item.id && (!item.sizes || item.sizes.length === 0)),
                          )
                          .slice(0, 12)
                          .map(item => (
                            <div key={item.id} className="min-w-[200px] bg-white border rounded-lg shadow-sm p-3 flex flex-col">
                              <div className="h-28 w-full rounded-md overflow-hidden bg-gray-100 mb-2">
                                {item.imageUrl ? (
                                  <img
                                    src={`${process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:4000'}${item.imageUrl}`}
                                    alt={item.name}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex items-center justify-center h-full text-gray-400 text-sm">
                                    No image
                                  </div>
                                )}
                              </div>
                              <div className="font-semibold text-gray-900 line-clamp-2">{item.name}</div>
                              <div className="text-xs text-gray-500 mb-2 capitalize">{item.category.toLowerCase().replace(/_/g, ' ')}</div>
                              <div className="text-sm text-gray-700 mb-2 font-medium">
                                {formatCurrency(
                                  Number(item.price ?? item.sizes?.[0]?.price ?? 0),
                                  currency
                                )}
                              </div>
                              <button
                                onClick={() => {
                                  if (item.sizes && item.sizes.length > 0) {
                                    openDetail(item);
                                    return;
                                  }
                                  addToCart(item);
                                }}
                                className="mt-auto px-3 py-2 bg-brand text-white rounded-md hover:bg-brand-strong text-sm font-medium"
                              >
                                Add
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* Cart Items */}
                  <div className="space-y-4 mb-6">
                    {cart.map((item) => (
                      <div key={`${item.menuItem.id}-${item.sizeLabel || 'base'}`} className="bg-gray-50 rounded-lg p-3">
                        <div className="flex justify-between items-start mb-2">
                          <div className="flex-1">
                            <h4 className="font-semibold text-gray-900">{item.menuItem.name}</h4>
                            {item.sizeLabel && (
                              <p className="text-xs text-gray-500">Size: {item.sizeLabel}</p>
                            )}
                            <p className="text-sm text-gray-600">
                              {formatCurrency(Number(item.unitPrice), currency)}
                            </p>
                          </div>
                          <button
                            onClick={() => updateQuantity(item.menuItem.id, 0, item.sizeLabel)}
                            className="text-red-500 hover:text-red-700"
                          >
                            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                        <div className="flex items-center space-x-3 mb-2">
                          <button
                            onClick={() => updateQuantity(item.menuItem.id, item.quantity - 1, item.sizeLabel)}
                            className="w-8 h-8 rounded-full bg-gray-200 hover:bg-gray-300 flex items-center justify-center"
                          >
                            -
                          </button>
                          <span className="font-semibold">{item.quantity}</span>
                          <button
                            onClick={() => updateQuantity(item.menuItem.id, item.quantity + 1, item.sizeLabel)}
                            className="w-8 h-8 rounded-full bg-brand hover:bg-brand-strong text-white flex items-center justify-center"
                          >
                            +
                          </button>
                          <span className="flex-1 text-right font-semibold text-brand">
                            {formatCurrency(Number(item.unitPrice) * item.quantity, currency)}
                          </span>
                        </div>
                        <input
                          type="text"
                          placeholder="Special notes (optional)"
                          value={item.notes}
                          onChange={(e) => updateNotes(item.menuItem.id, e.target.value, item.sizeLabel)}
                          className="w-full text-sm px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand"
                        />
                      </div>
                    ))}
                  </div>

                  {/* Customer Info */}
                  <div className="space-y-3 mb-6">
                    <h3 className="font-semibold text-gray-900">Your Information</h3>
                    <input
                      type="text"
                      aria-label="Your name"
                      autoComplete="name"
                      placeholder="Your Name *"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand"
                      required
                    />
                    <input
                      type="tel"
                      aria-label="Phone number for your order"
                      autoComplete="tel"
                      placeholder="Phone Number *"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand"
                      required
                    />
                    <textarea
                      placeholder="Special notes for your order (optional)"
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      rows={3}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand"
                    />
                  </div>

                  {checkoutError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{checkoutError}</p>}

                  {/* Total */}
                  <div className="border-t pt-4 mb-4">
                    <div className="flex justify-between items-center text-lg font-bold">
                      <span>Total</span>
                      <span className="text-brand">
                        {formatCurrency(getTotalAmount(), currency)}
                      </span>
                    </div>
                  </div>

                  {/* Review Order Button */}
                  <button
                    onClick={handleProceedToSummary}
                    disabled={cart.length === 0}
                    className="w-full py-4 bg-brand text-white rounded-lg hover:bg-brand-strong font-bold text-lg disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Review Order
                  </button>
                </>
              )}
          </div>
        </ModalDialog>
      )}

      {/* Order Summary Modal */}
      {showSummary && (
        <ModalDialog title="Order Summary" onDismiss={() => setShowSummary(false)} dismissDisabled={submitting}>
              {checkoutError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{checkoutError}</p>}
              {/* Customer Info */}
              <div className="mb-6 bg-gray-50 rounded-lg p-4">
                <h3 className="font-semibold text-gray-900 mb-3">Customer Information</h3>
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-gray-600">Name:</span>
                    <span className="font-medium">{customerName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">Phone:</span>
                    <span className="font-medium">{customerPhone}</span>
                  </div>
                  {tableId && (
                    <div className="flex justify-between">
                      <span className="text-gray-600">Table:</span>
                      <span className="font-medium">Table Order</span>
                    </div>
                  )}
                  {orderNotes && (
                    <div>
                      <div className="text-gray-600 mb-1">Notes:</div>
                      <div className="font-medium">{orderNotes}</div>
                    </div>
                  )}
                </div>
              </div>

              {/* Order Items */}
              <div className="mb-6">
                <h3 className="font-semibold text-gray-900 mb-3">Order Items</h3>
                <div className="space-y-3">
                  {cart.map((item) => (
                    <div key={`${item.menuItem.id}-${item.sizeLabel || 'base'}`} className="flex justify-between items-start p-3 bg-gray-50 rounded-lg">
                      <div className="flex-1">
                        <div className="font-medium text-gray-900">{item.menuItem.name}</div>
                        <div className="text-sm text-gray-600">
                          {item.sizeLabel && <span className="mr-2">Size: {item.sizeLabel}</span>}
                          Qty: {item.quantity} × {formatCurrency(Number(item.unitPrice), currency)}
                        </div>
                        {item.notes && (
                          <div className="text-xs text-gray-500 mt-1">Note: {item.notes}</div>
                        )}
                      </div>
                      <div className="font-semibold text-brand">
                        {formatCurrency(Number(item.unitPrice) * item.quantity, currency)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Total */}
              <div className="border-t pt-4 mb-6">
                <div className="flex justify-between items-center text-xl font-bold">
                  <span>Total Amount</span>
                  <span className="text-brand">
                    {formatCurrency(getTotalAmount(), currency)}
                  </span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-2 gap-4">
                <button
                  onClick={() => {
                    setCheckoutError('');
                    setShowSummary(false);
                    setShowCart(true);
                  }}
                  disabled={submitting}
                  className="px-6 py-3 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 font-medium"
                >
                  Edit Order
                </button>
                <button
                  onClick={() => void handleSubmitOrder()}
                  disabled={submitting}
                  className="px-6 py-3 bg-brand text-white rounded-lg hover:bg-brand-strong font-bold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submitting ? 'Submitting...' : 'Submit Order'}
                </button>
              </div>
        </ModalDialog>
      )}

      {/* Item Detail Modal */}
      {detailItem && (
        <ModalDialog title={detailItem.name} onDismiss={() => setDetailItem(null)}>
          {detailItem.imageUrl && (
            <img
              src={`${process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:4000'}${detailItem.imageUrl}`}
              alt=""
              className="mb-4 max-h-56 w-full rounded-lg object-cover"
            />
          )}

              {detailItem.description && (
                <p className="text-sm text-gray-700 mb-4">{detailItem.description}</p>
              )}

              {detailItem.sizes && detailItem.sizes.length > 0 ? (
                <div className="mb-4">
                  <p className="text-sm font-medium text-gray-800 mb-2">Choose a size</p>
                  <div className="space-y-2">
                    {detailItem.sizes.map((size) => (
                      <label key={size.label} className="flex items-center justify-between border rounded-lg px-3 py-2 cursor-pointer hover:border-brand">
                        <div className="flex items-center">
                          <input
                            type="radio"
                            name="size"
                            className="mr-3"
                            checked={detailSize === size.label}
                            onChange={() => setDetailSize(size.label)}
                          />
                          <span className="font-medium text-gray-900">{size.label}</span>
                        </div>
                        <span className="text-sm text-gray-700">{formatCurrency(Number(size.price), currency)}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-gray-700 mb-4">
                  Price: <span className="font-semibold text-gray-900">{formatCurrency(Number(detailItem.price), currency)}</span>
                </p>
              )}

              <div className="flex justify-end space-x-3">
                <button
                  onClick={() => setDetailItem(null)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    addToCart(detailItem, detailSize || undefined);
                  }}
                  disabled={Boolean(detailItem.sizes?.length && !detailSize)}
                  className="brew-button"
                >
                  Add to Cart
                </button>
              </div>
        </ModalDialog>
      )}
    </div>
  );
}

export default function PublicOrderPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-tint to-white">
        <div className="text-center">
          <div className="motion-safe:animate-spin rounded-full h-12 w-12 border-b-2 border-brand mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading menu...</p>
        </div>
      </div>
    }>
      <PublicOrderPageContent />
    </Suspense>
  );
}
