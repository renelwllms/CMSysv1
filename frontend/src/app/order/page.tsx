'use client';

import { useEffect, useRef, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { id as idStrings } from '@/locales/id';
import { en as enStrings } from '@/locales/en';
import api from '@/lib/axios';
import { brandAsset, methods, paymentChat, paymentError, type CheckoutConfig, type Method } from '@/lib/checkout';
import { menuService } from '@/services/menu.service';
import { ModalDialog } from '@/components/ModalDialog';
import { tenantHeaders } from '@/lib/tenant';
import { ordersService, CreateOrderData } from '@/services/orders.service';
import { MenuItem, MenuCategory, Order } from '@/types';
import { formatCurrency } from '@/lib/currency';

interface CartItem {
  lineId: string;
  modifiers: string[];
  menuItem: MenuItem;
  quantity: number;
  notes: string;
  sizeLabel?: string;
  unitPrice: number;
}

function PublicOrderPageContent() {
  const searchParams = useSearchParams();
  const tableId = searchParams.get('table');
  const [language, setLanguageState] = useState<'id' | 'en'>('id');
  const t = language === 'id' ? idStrings : enStrings;
  const copy = (id: string, en: string) => language === 'id' ? id : en;
  const setLanguage = (value: 'id' | 'en') => {
    setLanguageState(value);
    sessionStorage.setItem('brewpoint-guest-language', value);
  };
  const [config, setConfig] = useState<CheckoutConfig | null>(null);
  const [configFailed, setConfigFailed] = useState(false);
  const [method, setMethod] = useState<Method>('CASH');
  const [consent, setConsent] = useState(false);
  const [warning, setWarning] = useState(false);
  const [detailModifiers, setDetailModifiers] = useState<string[]>([]);
  const submission = useRef({ signature: '', id: '' });
  const inFlight = useRef(false);


  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [filteredItems, setFilteredItems] = useState<MenuItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [cart, setCart] = useState<CartItem[]>([]);
  const cakeCart = cart.some(line => line.menuItem.category === MenuCategory.CAKES);
  const qrCheckout = config?.enabled && !cakeCart;
  const offerMessages = qrCheckout && config.messagingEnabled;
  const [previousLink, setPreviousLink] = useState('');
  const [showCart, setShowCart] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [orderSuccess, setOrderSuccess] = useState<Order | null>(null);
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
    if (sessionStorage.getItem('brewpoint-guest-language') === 'en') setLanguageState('en');
    setPreviousLink(sessionStorage.getItem(`brewpoint-last-order:${tableId}`) || '');
    let active = true;
    setConfig(null);
    setConfigFailed(false);
    api.get<CheckoutConfig>('/checkout/config', { params: { table: tableId } })
      .then(({ data }) => {
        if (!active) return;
        setConfig(data);
        if (data.methods[0]) setMethod(data.methods[0]);
      }, error => {
        if (!active) return;
        if (error?.response?.status === 404) setConfig({ enabled: false, tableNumber: null, methods: ['CASH'],
          taxRate: 0, serviceChargeRate: 0, kitchenSound: true, cashierSound: true });
        else setConfigFailed(true);
      });
    return () => { active = false; };
  }, [tableId]);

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
    setDetailModifiers([]);
    setDetailSize(menuItem.sizes?.[0]?.label ?? null);
  };

  const addToCart = (menuItem: MenuItem, sizeLabel?: string, modifiers: string[] = []) => {
    const lineId = JSON.stringify([menuItem.id, sizeLabel, modifiers]);
    const sizePrice = menuItem.sizes?.find(size => size.label === sizeLabel)?.price;
    const extras = menuItem.modifiers?.filter(option => modifiers.includes(option.label)) ?? [];
    const unitPrice = Number(sizePrice ?? menuItem.price ?? 0) + extras.reduce((sum, option) => sum + Number(option.price), 0);
    setCart(prev => {
      const existing = prev.find(item => item.lineId === lineId);
      if (existing) return prev.map(item => item.lineId === lineId
        ? { ...item, quantity: Math.min(item.quantity + 1, 99) } : item);
      return [{ lineId, modifiers, menuItem, quantity: 1, notes: '', sizeLabel, unitPrice }, ...prev];
    });
    setDetailItem(null);
  };

  const updateQuantity = (lineId: string, quantity: number) => setCart(prev =>
    quantity <= 0 ? prev.filter(item => item.lineId !== lineId) :
      prev.map(item => item.lineId === lineId ? { ...item, quantity: Math.min(quantity, 99) } : item));

  const updateNotes = (lineId: string, notes: string) => setCart(prev =>
    prev.map(item => item.lineId === lineId ? { ...item, notes } : item));

  const cents = cart.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0);
  const tax = qrCheckout ? Math.round(cents * (config?.taxRate ?? 0) / 100) : 0;
  const service = qrCheckout ? Math.round(cents * (config?.serviceChargeRate ?? 0) / 100) : 0;
  const total = (cents + tax + service) / 100;
  const money = (amount: number) => formatCurrency(amount, currency);
  const name = (item: MenuItem) => language === 'id' ? item.nameId || item.name : item.name;
  const description = (item: MenuItem) => language === 'id' ? item.descriptionId || item.description : item.description;

  const verifyCheckout = () => {
    if (!config) return copy('Pengaturan pembayaran belum tersedia. Muat ulang halaman.', 'Checkout settings are unavailable. Reload the page.');
    if (!customerName.trim()) return copy('Masukkan nama Anda.', 'Enter your name.');
    if (!cart.length) return copy('Tambahkan produk sebelum memesan.', 'Add an item before placing your order.');
    if (!qrCheckout && !customerPhone.trim()) return copy('Masukkan nomor WhatsApp untuk pesanan ini.', 'Enter a WhatsApp number for this order.');
    if (cakeCart && cart.some(item => item.menuItem.category !== MenuCategory.CAKES) && config.enabled) {
      return copy('Pesan kue dan produk lainnya secara terpisah.', 'Order cakes and other items separately.');
    }
    if (qrCheckout && !config.tableNumber) return copy('Pindai kode QR meja yang aktif.', 'Scan the QR code on an active table.');
    if (qrCheckout && !config.methods.includes(method)) return copy('Pilih metode pembayaran yang tersedia.', 'Select an available payment method.');
    return '';
  };

  const handleProceedToSummary = async () => {
    const error = verifyCheckout();
    setCheckoutError(error);
    if (error || inFlight.current) return;
    if (qrCheckout) {
      inFlight.current = true;
      setSubmitting(true);
      try {
        const { data } = await api.post<{ total: string }>('/checkout/quote', { paymentMethod: method,
          items: cart.map(item => ({ menuItemId: item.menuItem.id, quantity: item.quantity, sizeLabel: item.sizeLabel, modifiers: item.modifiers })),
        });
        if (Number(data.total) !== total) {
          setCheckoutError(copy('Harga berubah. Muat ulang menu dan tinjau kembali pesanan Anda.', 'Prices changed. Reload the menu and review your order.'));
          return;
        }
      } catch {
        setCheckoutError(copy('Total belum dapat diperiksa. Periksa stok dan coba lagi.', 'Could not verify the total. Check stock and try again.'));
        return;
      } finally {
        inFlight.current = false;
        setSubmitting(false);
      }
    }
    setShowCart(false);
    setShowSummary(true);
  };

  const handleSubmitOrder = async (acknowledged = false) => {
    if (inFlight.current) return;
    const error = verifyCheckout();
    setCheckoutError(error);
    if (error) return;
    if (offerMessages && (!customerPhone.trim() || !consent) && !acknowledged) { setWarning(true); return; }
    setWarning(false);
    inFlight.current = true;
    setSubmitting(true);
    try {
      const orderData: CreateOrderData = {
        customerName: customerName.trim(), customerPhone: customerPhone.trim(),
        language: language === 'en' ? 'ENGLISH' : 'INDONESIAN',
        tableId: tableId || undefined, notes: orderNotes.trim() || undefined,
        items: cart.map(item => ({
          menuItemId: item.menuItem.id, quantity: item.quantity,
          notes: item.notes.trim() || undefined, sizeLabel: item.sizeLabel,
        })),
      };
      if (qrCheckout) {
        const body = { ...orderData, consent: Boolean(offerMessages && customerPhone.trim() && consent), paymentMethod: method,
          expectedTotal: total, items: orderData.items.map((item, index) => ({ ...item, modifiers: cart[index].modifiers })) };
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(body)));
        const signature = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
        const key = 'brewpoint-order-attempt:' + signature;
        if (submission.current.signature !== signature) {
          submission.current = { signature, id: sessionStorage.getItem(key) || crypto.randomUUID() };
          sessionStorage.setItem(key, submission.current.id);
        }
        const { data } = await api.post<{ id: string; token: string }>('/checkout/orders', { ...body, submissionId: submission.current.id });
        const link = `/order/confirmation#${data.id}.${data.token}`;
        sessionStorage.setItem(`brewpoint-last-order:${tableId}`, link);
        sessionStorage.removeItem(key);
        submission.current = { signature: '', id: '' };
        setCart([]);
        window.location.assign(link);
        return;
      }
      const order = await ordersService.create(orderData);
      setOrderSuccess(order);
      setShowSummary(false);
      setCart([]);
    } catch (error) {
      const code = paymentError(error, '');
      const messages: Record<string, string> = {
        TOTAL_CHANGED: copy('Harga berubah. Muat ulang menu dan tinjau kembali pesanan Anda.', 'Prices changed. Reload the menu and review your order.'),
        INVALID_WHATSAPP: copy('Periksa format nomor WhatsApp Anda.', 'Check the format of your WhatsApp number.'),
        INSUFFICIENT_STOCK: copy('Stok berubah. Tinjau kembali jumlah produk Anda.', 'Stock changed. Review your item quantities.'),
        TABLE_UNAVAILABLE: copy('Meja ini tidak tersedia.', 'This table is unavailable.'),
      };
      setCheckoutError(messages[code] || copy('Pesanan belum terkonfirmasi. Coba kembali.', 'We could not confirm the order. Try again.'));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const handleStatusLookup = async () => {
    setStatusError(null);
    setStatusOrder(null);
    if (!statusOrderNumber.trim() || !statusPhone.trim()) {
      setStatusError(copy('Masukkan nomor pesanan dan nomor telepon saat memesan.', 'Please enter both order number and phone number used for the order.'));
      return;
    }
    try {
      setStatusLoading(true);
      const order = await ordersService.lookupStatus(statusOrderNumber.trim(), statusPhone.trim());
      setStatusOrder(order);
    } catch (error: any) {
      const message = error?.response?.data?.message || 'No order found for this table/phone.';
      setStatusError(copy('Pesanan tidak ditemukan. Periksa nomor pesanan dan nomor telepon.', message));
    } finally {
      setStatusLoading(false);
    }
  };

  const handleClearTable = async () => {
    if (!statusOrderNumber.trim() || !statusPhone.trim()) {
      setStatusError(copy('Masukkan nomor pesanan dan nomor telepon terlebih dahulu.', 'Please enter order number and phone number first.'));
      return;
    }
    try {
      setStatusLoading(true);
      const order = await ordersService.clearTable(statusOrderNumber.trim(), statusPhone.trim());
      setStatusOrder(order);
    } catch (error: any) {
      const message = error?.response?.data?.message || 'Unable to clear this table right now.';
      setStatusError(copy('Meja belum bisa dikosongkan. Coba lagi.', message));
    } finally {
      setStatusLoading(false);
    }
  };

  const categories = [
    { value: 'ALL', label: copy('Semua Menu', 'All Items') },
    { value: MenuCategory.DRINKS, label: copy('Minuman', 'Drinks') },
    { value: MenuCategory.MAIN_FOODS, label: copy('Makanan', 'Main Foods') },
    { value: MenuCategory.SNACKS, label: copy('Camilan', 'Snacks') },
    { value: MenuCategory.CABINET_FOOD, label: copy('Etalase', 'Cabinet Food') },
    { value: MenuCategory.CAKES, label: copy('Kue', 'Cakes') },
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
    const chat = paymentChat(config?.businessWhatsApp, orderSuccess.orderNumber, language);
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        <div className="bg-white rounded-lg shadow-lg p-8 max-w-md w-full text-center">
              <button type="button" className="brew-rail-link min-h-11 px-3" lang={language === 'id' ? 'en' : 'id'}
                onClick={() => setLanguage(language === 'id' ? 'en' : 'id')}>
                {language === 'id' ? 'English' : 'Bahasa Indonesia'}
              </button>
          <div className="mb-6">
            <svg className="mx-auto h-16 w-16 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-gray-900 mb-2">{t.order.orderSuccess}</h2>
          <p className="text-gray-600 mb-4">{t.order.orderNumber}:</p>
          <div className="break-words text-2xl font-bold text-brand mb-4">{orderSuccess.orderNumber}</div>
          <div className="mb-6 space-y-2 rounded-lg bg-gray-50 p-4 text-left">
            <p className="font-bold">{copy('Total pesanan', 'Order total')} · {money(Number(orderSuccess.totalAmount))}</p>
            <p>{orderSuccess.isCakeOrder
              ? copy('Hubungi kasir untuk pembayaran uang muka.', 'Ask the cashier about your deposit.')
              : copy('Tunjukkan nomor pesanan ini di kasir untuk membayar tunai. Untuk QRIS atau transfer bank, minta petunjuk pembayaran kepada kasir.',
                'For cash, show this order number and pay at the counter. For QRIS or bank transfer, ask the cashier for payment instructions.')}</p>
            {chat && <a href={chat} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-semibold underline">
              {copy('Hubungi kasir lewat WhatsApp', 'Ask the cashier on WhatsApp')}
            </a>}
          </div>
          <button
            onClick={() => {
              setOrderSuccess(null);
              setCustomerName('');
              setCustomerPhone('');
              setOrderNotes('');
              setConsent(false);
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
    <div className="brew-guest pb-16" lang={language}>
      {/* Header */}
      <div className="brew-guest-chrome sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              {config?.logoUrl && <img src={brandAsset(config.logoUrl)} alt="" className="mb-2 max-h-14 max-w-44 object-contain" />}
              <p className="text-xs font-bold text-[var(--accent-strong)]">{config?.enabled ? config.businessName : 'BrewPoint'}</p>
              <h1 className="brew-heading">{t.order.browseMenu}</h1>
              {tableId && <p className="text-sm text-gray-600">{copy('Meja', 'Table')} {config?.tableNumber ?? ''}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link className="brew-rail-link flex min-h-11 items-center px-2" href={language === 'id' ? '/privacy' : '/privacy?lang=en'}>
                {language === 'id' ? 'Privasi' : 'Privacy'}
              </Link>
              <button type="button" className="brew-rail-link min-h-11 px-3" lang={language === 'id' ? 'en' : 'id'}
                onClick={() => setLanguage(language === 'id' ? 'en' : 'id')}>
                {language === 'id' ? 'English' : 'Bahasa Indonesia'}
              </button>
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

      {configFailed && <p role="alert" className="mx-auto max-w-7xl px-4 py-3">{copy('Pengaturan pembayaran belum tersedia. Muat ulang halaman.', 'Checkout settings are unavailable. Reload the page.')}</p>}
      {previousLink && <div className="mx-auto max-w-7xl px-4 py-3"><Link href={previousLink} className="brew-rail-link">{copy('Lacak pesanan terakhir', 'Track your last order')}</Link></div>}
      {/* Legacy preorder lookup */}
      <div className="max-w-7xl mx-auto px-4 pt-6">
        <details className="brew-panel px-4 py-2 md:px-5">
          <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-bold">{language === 'id' ? 'Lacak pesanan' : 'Track an order'}</summary>
          <div className="flex flex-col pb-3 md:flex-row md:items-end md:space-x-4 space-y-3 md:space-y-0">
            <div className="flex-1">
              <label htmlFor="tracking-number" className="block text-sm font-medium text-gray-700 mb-1">{copy('Nomor Pesanan', 'Order Number')}</label>
              <input
                type="text"
                id="tracking-number"
                value={statusOrderNumber}
                onChange={(e) => setStatusOrderNumber(e.target.value)}
                placeholder={copy('Contoh', 'Example') + ' ORD-20250101-001'}
                className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:ring-2 focus:ring-brand focus:border-transparent"
              />
            </div>
            <div className="flex-1">
              <label htmlFor="tracking-phone" className="block text-sm font-medium text-gray-700 mb-1">{copy('Nomor Telepon', 'Phone Number')}</label>
              <input
                type="tel"
                id="tracking-phone"
                value={statusPhone}
                onChange={(e) => setStatusPhone(e.target.value)}
                placeholder={copy('Nomor saat memesan', 'Phone used for the order')}
                className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:ring-2 focus:ring-brand focus:border-transparent"
              />
            </div>
            <div>
              <button
                onClick={handleStatusLookup}
                disabled={statusLoading}
                className="px-6 py-2 bg-brand text-white rounded-lg hover:bg-brand-strong font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {statusLoading ? copy('Memeriksa…', 'Checking...') : copy('Periksa Status', 'Check Status')}
              </button>
            </div>
          </div>
          {statusError && <p className="mt-3 text-sm text-red-600">{statusError}</p>}
          {statusOrder && (
            <div className="mt-4 p-4 border rounded-lg bg-gray-50">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-sm text-gray-500">{copy('Pesanan', 'Order')} #{statusOrder.orderNumber}</p>
                  <p className="text-lg font-semibold text-gray-900">Status: {statusOrder.status}</p>
                  {statusOrder.table && (
                    <p className="text-sm text-gray-600">{copy('Meja', 'Table')} {statusOrder.table.tableNumber}</p>
                  )}
                </div>
                <div className="mt-3 md:mt-0 text-right">
                  <p className="text-sm text-gray-600">{copy('Dipesan', 'Placed')} · {new Date(statusOrder.createdAt).toLocaleString(language)}</p>
                  <p className="text-sm text-gray-600">
                    {copy('Jumlah produk', 'Items')} · {statusOrder.orderItems.reduce((sum, i) => sum + i.quantity, 0)}
                  </p>
                  <p className="text-sm text-gray-900 font-semibold">
                    Total: {formatCurrency(Number(statusOrder.totalAmount), currency)}
                  </p>
                </div>
              </div>
              <div className="mt-3 space-y-1 text-sm text-gray-700">
                <p className="font-medium">{copy('Produk', 'Items')}</p>
                {statusOrder.orderItems.map((item) => (
                  <div key={item.id} className="flex justify-between">
                    <span>
                      {item.menuItem ? name(item.menuItem) : copy('Produk', 'Item')}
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
                    {statusLoading ? copy('Memproses…', 'Clearing...') : copy('Kosongkan Meja', 'Clear Table for Next Guest')}
                  </button>
                  <p className="mt-1 text-xs text-gray-500">
                    This detaches the completed order from the table so it can be used by the next guest.
                  </p>
                </div>
              )}
              {statusOrder.tableCleared && (
                <p className="mt-2 text-sm text-green-600">
                  {copy('Meja dikosongkan pada', 'Table cleared at')} {statusOrder.tableClearedAt ? new Date(statusOrder.tableClearedAt).toLocaleString(language) : copy('baru saja', 'just now')}.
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
            <p className="text-gray-500">{copy('Tidak ada produk dalam kategori ini', 'No items available in this category')}</p>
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
                    <button type="button" onClick={event => { event.currentTarget.focus(); openDetail(item); }} className="min-h-11 break-words text-left hover:underline">{name(item)}</button>
                  </h2>
                  {description(item) && <p className="line-clamp-2 text-xs text-[var(--muted)]">{description(item)}</p>}
                  <div className="mt-auto grid gap-2 pt-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between">
                    <span className="break-words text-sm font-bold tabular-nums text-[var(--accent-strong)]">{formatCurrency(Number(item.price ?? item.sizes?.[0]?.price ?? 0), currency)}</span>
                    <button
                      type="button"
                      aria-label={language === 'id' ? `Tambah ${name(item)}` : `Add ${name(item)}`}
                      onClick={event => {
                        event.currentTarget.focus();
                        if (item.sizes?.length || (config?.enabled && item.modifiers?.length)) openDetail(item);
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
                  <p className="mt-4 text-gray-500">{copy('Keranjang kosong', 'Your cart is empty')}</p>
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
                      <span>{copy('Tambah Produk', 'Add More Items / Continue Shopping')}</span>
                    </button>
                  </div>

                  {/* Upsell */}
                  {menuItems.length > 0 && (
                    <div className="mb-6">
                      <h3 className="font-semibold text-gray-900 mb-3">{copy('Rekomendasi untuk Anda', 'Recommended for you')}</h3>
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
                                    alt={name(item)}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex items-center justify-center h-full text-gray-400 text-sm">
                                    No image
                                  </div>
                                )}
                              </div>
                              <div className="font-semibold text-gray-900 line-clamp-2">{name(item)}</div>
                              <div className="text-xs text-gray-500 mb-2 capitalize">{item.category.toLowerCase().replace(/_/g, ' ')}</div>
                              <div className="text-sm text-gray-700 mb-2 font-medium">
                                {formatCurrency(
                                  Number(item.price ?? item.sizes?.[0]?.price ?? 0),
                                  currency
                                )}
                              </div>
                              <button
                                onClick={() => {
                                  if ((item.sizes?.length || (config?.enabled && item.modifiers?.length))) {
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
                      <div key={item.lineId} className="bg-gray-50 rounded-lg p-3">
                        <div className="flex justify-between items-start mb-2">
                          <div className="flex-1">
                            <h4 className="font-semibold text-gray-900">{name(item.menuItem)}</h4>
                            {item.modifiers.length > 0 && <p className="text-sm">{item.modifiers.join(', ')}</p>}
                            {item.sizeLabel && (
                              <p className="text-xs text-gray-500">{copy('Ukuran', 'Size:')} {item.sizeLabel}</p>
                            )}
                            <p className="text-sm text-gray-600">
                              {formatCurrency(Number(item.unitPrice), currency)}
                            </p>
                          </div>
                          <button
                            onClick={() => updateQuantity(item.lineId, 0)}
                            aria-label={copy('Hapus produk', 'Remove item')} className="flex min-h-11 min-w-11 items-center justify-center text-red-700"
                          >
                            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        </div>
                        <div className="flex items-center space-x-3 mb-2">
                          <button
                            onClick={() => updateQuantity(item.lineId, item.quantity - 1)}
                            aria-label={copy('Kurangi jumlah', 'Decrease quantity')} className="w-11 h-11 rounded-full bg-gray-200 hover:bg-gray-300 flex items-center justify-center"
                          >
                            -
                          </button>
                          <span className="font-semibold">{item.quantity}</span>
                          <button
                            onClick={() => updateQuantity(item.lineId, item.quantity + 1)}
                            aria-label={copy('Tambah jumlah', 'Increase quantity')} className="w-11 h-11 rounded-full bg-brand hover:bg-brand-strong text-white flex items-center justify-center"
                          >
                            +
                          </button>
                          <span className="flex-1 text-right font-semibold text-brand">
                            {formatCurrency(Number(item.unitPrice) * item.quantity, currency)}
                          </span>
                        </div>
                        <input
                          type="text"
                          placeholder={copy('Catatan khusus (opsional)', 'Special instructions (optional)')} aria-label={copy('Catatan khusus', 'Special instructions')} maxLength={250}
                          value={item.notes}
                          onChange={(e) => updateNotes(item.lineId, e.target.value)}
                          className="w-full text-sm px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand"
                        />
                      </div>
                    ))}
                  </div>

                  {/* Customer Info */}
                  <div className="space-y-3 mb-6">
                    <h3 className="font-semibold text-gray-900">{copy('Informasi Anda', 'Your Information')}</h3>
                    <input
                      type="text"
                      aria-label={copy('Nama Anda', 'Your name')} maxLength={120}
                      autoComplete="name"
                      placeholder={copy('Nama Anda *', 'Your Name *')}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand"
                      required
                    />
                    {qrCheckout && <p className="text-sm">{offerMessages
                      ? copy('Nomor ponsel opsional. Pilih untuk menerima kabar pesanan lewat WhatsApp.',
                        'Your mobile number is optional. You can opt in to order updates on WhatsApp.')
                      : copy('Petunjuk pembayaran akan muncul di halaman konfirmasi. Notifikasi WhatsApp otomatis tidak tersedia.',
                        'Payment instructions will appear on the confirmation page. Automatic WhatsApp updates are unavailable.')}</p>}
                    <input
                      type="tel"
                      aria-label={copy('Nomor WhatsApp', 'WhatsApp number')} maxLength={35}
                      autoComplete="tel"
                      placeholder={qrCheckout ? copy('Nomor WhatsApp (opsional)', 'WhatsApp number (optional)') : copy('Nomor WhatsApp *', 'WhatsApp number *')}
                      value={customerPhone}
                      onChange={(e) => { setCustomerPhone(e.target.value); setConsent(false); }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand"
                      required={!qrCheckout}
                    />
                    {offerMessages && customerPhone.trim() && <label className="flex min-h-11 items-start gap-3 rounded-lg border p-3 text-sm">
                      <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
                      <span>{copy('Saya setuju menerima konfirmasi pesanan, struk digital, dan notifikasi pesanan siap melalui WhatsApp.',
                        'I agree to receive order updates, a pickup alert and a digital receipt via WhatsApp.')}</span>
                    </label>}
                    {qrCheckout && <fieldset className="space-y-2">
                      <legend className="font-semibold">{copy('Metode Pembayaran', 'Payment Method')}</legend>
                      {config?.methods.map(option => <label key={option} className="flex min-h-11 items-center gap-3 rounded-lg border px-3">
                        <input type="radio" name="payment-method" checked={method === option} onChange={() => setMethod(option)} />
                        {methods[option][language]}
                      </label>)}
                    </fieldset>}
                    <textarea
                      placeholder={copy('Catatan pesanan (opsional)', 'Order notes (optional)')} aria-label={copy('Catatan pesanan', 'Order notes')} maxLength={400}
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      rows={3}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand"
                    />
                  </div>

                  {checkoutError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{checkoutError}</p>}

                  {/* Total */}
                  <div className="border-t pt-4 mb-4">
                    {qrCheckout && <p className="mb-2 text-sm">{copy('Subtotal', 'Subtotal')} {money(cents / 100)} · {copy('Pajak', 'Tax')} {money(tax / 100)} · {copy('Layanan', 'Service')} {money(service / 100)}</p>}
                    <div className="flex justify-between items-center text-lg font-bold">
                      <span>Total</span>
                      <span className="text-brand">
                        {money(total)}
                      </span>
                    </div>
                  </div>

                  {/* Review Order Button */}
                  <button
                    onClick={() => void handleProceedToSummary()}
                    disabled={cart.length === 0 || submitting}
                    className="w-full py-4 bg-brand text-white rounded-lg hover:bg-brand-strong font-bold text-lg disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {copy('Tinjau Pesanan', 'Review Order')}
                  </button>
                </>
              )}
          </div>
        </ModalDialog>
      )}

      {/* Order Summary Modal */}
      {showSummary && !warning && (
        <ModalDialog title={copy('Ringkasan Pesanan', 'Order Summary')} onDismiss={() => setShowSummary(false)} dismissDisabled={submitting}>
              {checkoutError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{checkoutError}</p>}
              {/* Customer Info */}
              <div className="mb-6 bg-gray-50 rounded-lg p-4">
                <h3 className="font-semibold text-gray-900 mb-3">{copy('Informasi Pelanggan', 'Customer Information')}</h3>
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-gray-600">{copy('Nama', 'Name:')}</span>
                    <span className="font-medium">{customerName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600">WhatsApp</span>
                    <span className="font-medium">{customerPhone || copy('Tidak diisi', 'Not provided')}</span>
                  </div>
                  {tableId && (
                    <div className="flex justify-between">
                      <span className="text-gray-600">{copy('Meja', 'Table:')}</span>
                      <span className="font-medium">{config?.tableNumber}</span>
                    </div>
                  )}
                  {orderNotes && (
                    <div>
                      <div className="text-gray-600 mb-1">{copy('Catatan', 'Notes')}</div>
                      <div className="font-medium">{orderNotes}</div>
                    </div>
                  )}
                </div>
              </div>

              {!cakeCart && <div className="mb-4 space-y-1">
                <p className="font-semibold">{copy('Pembayaran', 'Payment')} · {methods[qrCheckout ? method : 'CASH'][language]}</p>
                <p>{!qrCheckout || method === 'CASH'
                  ? copy('Setelah memesan, tunjukkan nomor pesanan dan bayar di kasir.', 'After submitting, show your order number and pay at the counter.')
                  : copy('Lihat petunjuk pembayaran di halaman konfirmasi.', 'Follow the payment instructions on the confirmation page.')}</p>
              </div>}
              {/* Order Items */}
              <div className="mb-6">
                <h3 className="font-semibold text-gray-900 mb-3">{copy('Produk Pesanan', 'Order Items')}</h3>
                <div className="space-y-3">
                  {cart.map((item) => (
                    <div key={item.lineId} className="flex justify-between items-start p-3 bg-gray-50 rounded-lg">
                      <div className="flex-1">
                        <div className="font-medium text-gray-900">{name(item.menuItem)}</div>
                        <div className="text-sm text-gray-600">
                          {item.sizeLabel && <span className="mr-2">{copy('Ukuran', 'Size:')} {item.sizeLabel}</span>}
                          {copy('Jumlah', 'Qty:')} {item.quantity} × {formatCurrency(Number(item.unitPrice), currency)}
                        </div>
                        {item.notes && (
                          <div className="text-xs text-gray-500 mt-1">{copy('Catatan', 'Note:')} {item.notes}</div>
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
                  <span>{copy('Total Pembayaran', 'Total Amount')}</span>
                  <span className="text-brand">
                    {money(total)}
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
                  {copy('Ubah Pesanan', 'Edit Order')}
                </button>
                <button
                  onClick={() => void handleSubmitOrder()}
                  disabled={submitting}
                  className="px-6 py-3 bg-brand text-white rounded-lg hover:bg-brand-strong font-bold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submitting ? copy('Mengirim…', 'Submitting…') : copy('Kirim Pesanan', 'Submit Order')}
                </button>
              </div>
        </ModalDialog>
      )}

      {warning && <ModalDialog title={customerPhone.trim()
        ? copy('Lanjutkan Tanpa Notifikasi WhatsApp?', 'Continue Without WhatsApp Notifications?')
        : copy('Lanjutkan Tanpa WhatsApp?', 'Continue Without WhatsApp?')}
        onDismiss={() => setWarning(false)}>
        <div className="space-y-4">
          {config?.logoUrl && <img src={brandAsset(config.logoUrl)} alt={config.businessName || ''} className="max-h-16 max-w-48 object-contain" />}
          <p>{customerPhone.trim() ? copy('Anda belum menyetujui notifikasi WhatsApp.', 'You have not agreed to WhatsApp notifications.')
            : copy('Anda belum memasukkan nomor WhatsApp.', 'You have not entered a WhatsApp number.')}</p>
          <p>{copy(customerPhone.trim() ? 'Tanpa persetujuan, Anda tidak akan menerima konfirmasi pesanan melalui WhatsApp, notifikasi pembayaran, atau struk pembayaran digital.' : 'Jika melanjutkan tanpa nomor WhatsApp, Anda tidak akan menerima konfirmasi pesanan melalui WhatsApp, notifikasi pembayaran, atau struk pembayaran digital.',
            'If you continue without WhatsApp, you will not receive an order confirmation via WhatsApp, payment notifications, or a digital payment receipt.')}</p>
          <p>{copy('Anda tetap dapat melakukan pemesanan. Mohon simpan nomor pesanan Anda untuk melakukan pembayaran dan mengambil pesanan.',
            'You can still place your order. Please save your order number to pay and collect your order.')}</p>
          <div className="flex flex-wrap gap-3">
            <button className="brew-button" onClick={() => { setWarning(false); setShowSummary(false); setShowCart(true); }}>
              {customerPhone.trim() ? copy('Tinjau Persetujuan', 'Review Consent') : copy('Masukkan Nomor WhatsApp', 'Enter WhatsApp Number')}
            </button>
            <button className="brew-button brew-button--secondary" onClick={() => void handleSubmitOrder(true)}>
              {copy('Lanjutkan Tanpa WhatsApp', 'Continue Without WhatsApp')}
            </button>
          </div>
        </div>
      </ModalDialog>}

      {/* Item Detail Modal */}
      {detailItem && (
        <ModalDialog title={name(detailItem)} onDismiss={() => setDetailItem(null)}>
          {detailItem.imageUrl && (
            <img
              src={`${process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:4000'}${detailItem.imageUrl}`}
              alt=""
              className="mb-4 max-h-56 w-full rounded-lg object-cover"
            />
          )}

              {description(detailItem) && (
                <p className="text-sm text-gray-700 mb-4">{description(detailItem)}</p>
              )}

              {detailItem.sizes && detailItem.sizes.length > 0 ? (
                <div className="mb-4">
                  <p className="text-sm font-medium text-gray-800 mb-2">{copy('Pilih Ukuran', 'Choose a size')}</p>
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

              {config?.enabled && Boolean(detailItem.modifiers?.length) && <fieldset className="mb-4 space-y-2">
                <legend>{copy('Tambahan', 'Modifiers')}</legend>
                {detailItem.modifiers?.map(option => <label key={option.label} className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" checked={detailModifiers.includes(option.label)} onChange={event => {
                    setDetailModifiers(current => event.target.checked ? [...current, option.label].sort() : current.filter(value => value !== option.label));
                  }} /> {option.label} · {money(option.price)}
                </label>)}
              </fieldset>}
              <div className="flex justify-end space-x-3">
                <button
                  onClick={() => setDetailItem(null)}
                  className="px-4 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"
                >
                  {copy('Batal', 'Cancel')}
                </button>
                <button
                  onClick={() => {
                    addToCart(detailItem, detailSize || undefined, detailModifiers);
                  }}
                  disabled={Boolean(detailItem.sizes?.length && !detailSize)}
                  className="brew-button"
                >
                  {copy('Tambah ke Keranjang', 'Add to Cart')}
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
          <p className="mt-4 text-gray-600">Memuat menu…</p>
        </div>
      </div>
    }>
      <PublicOrderPageContent />
    </Suspense>
  );
}
