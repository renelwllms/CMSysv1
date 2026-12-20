'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { isAxiosError } from 'axios';
import { ModalDialog } from '@/components/ModalDialog';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { ShiftNavigation } from '@/components/ShiftNavigation';
import { useSocket } from '@/contexts/SocketContext';
import { CashSummary, OrderPaymentControl } from '@/components/OrderPaymentControl';
import type { OrderPaymentMethod } from '@/services/orders.service';
import { menuService } from '@/services/menu.service';
import { ordersService } from '@/services/orders.service';
import { tablesService } from '@/services/tables.service';
import {
  MenuCategory,
  MenuItem,
  Order,
  OrderStatus,
  PaymentStatus,
  Table,
  UserRole,
} from '@/types';
import { formatCurrency } from '@/lib/currency';
import { brandAsset } from '@/lib/checkout';
import { tenantHeaders } from '@/lib/tenant';
import { hasDrinkOptions, isEspressoTile, ProductOptions } from './ProductOptions';
import { useWhatsAppAlert, WhatsAppPopup, WhatsAppSoundSettings } from './WhatsAppPopup';
import { PendingPayments } from './PendingPayments';
import './pos.css';

type CategoryFilter = MenuCategory | 'ALL';
type LookupMode = 'PHONE' | 'ORDER';
type Theme = 'light' | 'dark';
const themeKey = 'brewpoint-pos-theme';
const maxTilesPerPage = 20;

interface CartItem {
  lineId: number;
  menuItem: MenuItem;
  quantity: number;
  notes: string;
  sizeLabel?: string;
  unitPrice: number;
}

interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

const statusTone = (status: OrderStatus | PaymentStatus) => {
  switch (status) {
    case OrderStatus.PENDING_APPROVAL:
    case PaymentStatus.PARTIAL:
      return 'warning';
    case OrderStatus.REJECTED:
    case PaymentStatus.FAILED:
      return 'error';
    case OrderStatus.PAID:
    case OrderStatus.APPROVED:
    case OrderStatus.COMPLETED:
      return 'success';
    default:
      return 'neutral';
  }
};

const categoryLabel = (category: string) => {
  const map: Record<string, string> = {
    ALL: 'All',
    DRINKS: 'Drinks',
    MAIN_FOODS: 'Mains',
    SNACKS: 'Snacks',
    CABINET_FOOD: 'Cabinet',
    CAKES: 'Cakes',
    GIFTS: 'Gifts',
  };
  return map[category] || category.replace(/_/g, ' ');
};

function errorMessage(error: unknown, fallback: string) {
  const message = isAxiosError<{ message?: string | string[] }>(error) ? error.response?.data?.message : undefined;
  return (Array.isArray(message) ? message.join(' ') : message) || fallback;
}

const getStatusLabel = (status?: string) =>
  status ? status.replace(/_/g, ' ') : '';

export default function PosPage() {
  const { user, isLoading, logout } = useAuth();
  const { isConnected } = useSocket();
  const whatsappAlert = useWhatsAppAlert(user?.role === UserRole.KITCHEN ? undefined : user?.id);
  const router = useRouter();
  const [logoUrl, setLogoUrl] = useState<string>();
  const [businessName, setBusinessName] = useState('BrewPoint');
  const [currency, setCurrency] = useState('IDR');
  const [orderApprovalMode, setOrderApprovalMode] = useState<'DIRECT' | 'REQUIRES_APPROVAL' | string>('DIRECT');
  const [taxRate, setTaxRate] = useState(0);
  const [enableCabinetFoods, setEnableCabinetFoods] = useState(true);

  const [menuCategories, setMenuCategories] = useState<string[]>(['ALL']);
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('ALL');
  const [menuSearch, setMenuSearch] = useState('');
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [popularItems, setPopularItems] = useState<string[] | null>(null);
  const [tilesPerPage, setTilesPerPage] = useState(1);
  const [menuPage, setMenuPage] = useState(0);
  const [optionItem, setOptionItem] = useState<MenuItem | null>(null);
  const gridArea = useRef<HTMLDivElement>(null);
  const productGrid = useRef<HTMLDivElement>(null);
  const [menuLoading, setMenuLoading] = useState(true);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>('light');
  const station = useRef<HTMLDivElement>(null);
  const catalog = useRef<HTMLElement>(null);
  const checkoutHeading = useRef<HTMLHeadingElement>(null);
  const focusView = useRef<'menu' | 'checkout' | null>(null);

  const [tables, setTables] = useState<Table[]>([]);
  const tableSelect = useRef<HTMLSelectElement>(null);
  const [serviceOpen, setServiceOpen] = useState(false);

  const [cart, setCart] = useState<CartItem[]>([]);
  const nextLineId = useRef(0);
  const [orderNote, setOrderNote] = useState('');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [phoneError, setPhoneError] = useState(false);
  const phoneInput = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteTarget, setNoteTarget] = useState<number | null>(null);

  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [lookupMode, setLookupMode] = useState<LookupMode>('PHONE');
  const [lookupValue, setLookupValue] = useState('');
  const [lookupResults, setLookupResults] = useState<Order[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [orderAction, setOrderAction] = useState<string | null>(null);

  const [toast, setToast] = useState<Toast | null>(null);
  const cartCount = cart.reduce((count, item) => count + item.quantity, 0);

  useEffect(() => {
    try {
      if (localStorage.getItem(themeKey) === 'dark') setTheme('dark');
    } catch {
      // The register still works when storage is blocked.
    }
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const fitFocusedField = () => {
      const root = station.current;
      if (!root) return;
      const field = document.activeElement;
      const editing = field instanceof HTMLElement && root.contains(field) &&
        field.matches('input, textarea');
      // A screen keyboard reduces the visual viewport without changing the layout viewport.
      const keyboardOpen = editing && viewport.scale === 1 && window.innerHeight - viewport.height > 100;
      if (!keyboardOpen) {
        root.style.removeProperty('--pos-keyboard-height');
        return;
      }
      root.style.setProperty('--pos-keyboard-height', `${viewport.height}px`);
      const bounds = field.getBoundingClientRect();
      if (bounds.bottom > viewport.offsetTop + viewport.height - 8 || bounds.top < viewport.offsetTop) {
        field.scrollIntoView({ block: 'nearest' });
      }
    };

    viewport.addEventListener('resize', fitFocusedField);
    document.addEventListener('focusin', fitFocusedField);
    return () => {
      viewport.removeEventListener('resize', fitFocusedField);
      document.removeEventListener('focusin', fitFocusedField);
    };
  }, []);

  const changeTheme = (next: Theme) => {
    setTheme(next);
    try {
      localStorage.setItem(themeKey, next);
    } catch {
      // The selected theme applies to this visit.
    }
  };

  useLayoutEffect(() => {
    if (!focusView.current) return;
    const destination = focusView.current === 'checkout' ? checkoutHeading : catalog;
    focusView.current = null;
    destination.current?.focus();
  });

  const showView = (view: 'menu' | 'checkout') => {
    const showCheckout = view === 'checkout';
    if (showCheckout === checkoutOpen && !station.current?.querySelector('dialog[open]')) {
      const destination = showCheckout ? checkoutHeading : catalog;
      if (destination.current?.getClientRects().length) {
        destination.current.focus();
        return;
      }
    }
    focusView.current = view;
    setCheckoutOpen(showCheckout);
  };

  const customerPanelTotal = useMemo(() => {
    const subtotal = cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    const taxAmount = taxRate > 0 ? (subtotal * taxRate) / 100 : 0;
    return {
      subtotal,
      taxAmount,
      total: subtotal + taxAmount,
    };
  }, [cart, taxRate]);
  useEffect(() => {
    if (!isLoading) {
      if (!user) {
        router.push('/login');
      } else if (user.role === UserRole.KITCHEN) {
        router.push('/dashboard/kitchen');
      } else if (![UserRole.ADMIN, UserRole.MANAGER, UserRole.STAFF].includes(user.role)) {
        router.push('/dashboard');
      }
    }
  }, [user, isLoading, router]);

  useLayoutEffect(() => {
    const area = gridArea.current;
    const grid = productGrid.current;
    if (!area || !grid) return;

    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const style = getComputedStyle(grid);
      const columns = style.gridTemplateColumns.split(' ').length;
      const rowHeight = parseFloat(style.gridAutoRows);
      const gap = parseFloat(style.rowGap);
      const rows = Math.max(1, Math.floor((height + gap) / (rowHeight + gap)));
      setTilesPerPage(Math.min(maxTilesPerPage, rows * columns));
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [isLoading, user]);

  useEffect(() => {
    if (!user) return;
    const request = new AbortController();
    void ordersService.getPosPopularItems(request.signal)
      .then(items => { if (!request.signal.aborted) setPopularItems(items); })
      .catch(() => { if (!request.signal.aborted) setPopularItems([]); });
    return () => request.abort();
  }, [user]);

  const rankedMenu = useMemo(() => {
    if (selectedCategory !== 'ALL' || menuSearch.trim() || !popularItems?.length) return menuItems;
    const ranks = new Map(popularItems.map((id, rank) => [id, rank]));
    return [...menuItems].sort((a, b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size));
  }, [menuItems, popularItems, selectedCategory, menuSearch]);
  const pageCount = Math.max(1, Math.ceil(rankedMenu.length / tilesPerPage));
  const currentPage = Math.min(menuPage, pageCount - 1);
  const visibleProducts = rankedMenu.slice(currentPage * tilesPerPage, (currentPage + 1) * tilesPerPage);
  const loadingProducts = menuLoading || popularItems === null;

  const nextToastId = useRef(0);
  const pushToast = useCallback((message: string, type: Toast['type'] = 'info') => {
    const id = nextToastId.current++;
    setToast({ id, message, type });
    setTimeout(() => {
      setToast(current => current?.id === id ? null : current);
    }, 3200);
  }, []);

  useEffect(() => {
    if (!user) return;

    const loadSettings = async () => {
      try {
        const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
        const response = await fetch(`${apiUrl}/settings`, { headers: tenantHeaders() });
        if (response.ok) {
          const data = await response.json();
          setLogoUrl(data.logoUrl);
          setBusinessName(data.businessName || 'BrewPoint');
          setCurrency(data.currency || 'IDR');
          setOrderApprovalMode(data.orderApprovalMode || 'DIRECT');
          setEnableCabinetFoods(data.enableCabinetFoods ?? true);
          setTaxRate(Number(data.taxRate) || 0);
        }
      } catch {
        pushToast('Could not load settings', 'error');
      }
    };

    void loadSettings();
    void menuService.getCategories()
      .then(categories => setMenuCategories(['ALL', ...categories]))
      .catch(() => pushToast('Failed to load categories', 'error'));
    void tablesService.getAll()
      .then(data => setTables(data.filter(table => table.isActive !== false)))
      .catch(error => console.warn('Tables not available', error));
  }, [user, pushToast]);

  useEffect(() => {
    if (!user) return;
    let currentRequest = true;
    const handle = setTimeout(async () => {
      setMenuLoading(true);
      try {
        const categoryFilter = selectedCategory === 'ALL' ? undefined : selectedCategory;
        const items = await menuService.getItems(categoryFilter, menuSearch.trim() || undefined, true);
        if (!currentRequest) return;
        setMenuItems(enableCabinetFoods
          ? items
          : items.filter(item => !['CABINET_FOOD', 'CAKES', 'GIFTS', 'DRINKS'].includes(item.category)));
      } catch {
        if (currentRequest) pushToast('Failed to load menu items', 'error');
      } finally {
        if (currentRequest) setMenuLoading(false);
      }
    }, menuSearch.trim() ? 200 : 0);

    return () => {
      currentRequest = false;
      clearTimeout(handle);
    };
  }, [user, selectedCategory, menuSearch, enableCabinetFoods, pushToast]);

  const resolveMenuPrice = (menuItem: MenuItem, sizeLabel?: string) => {
    if (sizeLabel && menuItem.sizes) {
      const sized = menuItem.sizes.find((s) => s.label === sizeLabel)?.price;
      if (sized !== undefined && sized !== null) {
        return Number(sized);
      }
    }
    const base = menuItem.price ?? menuItem.sizes?.[0]?.price ?? 0;
    return Number(base);
  };

  const addToCart = (menuItem: MenuItem, sizeLabel?: string, notes = '') => {
    const unitPrice = resolveMenuPrice(menuItem, sizeLabel);
    const lineId = nextLineId.current++;

    setCart(prev => {
      const existing = prev.find(item =>
        item.menuItem.id === menuItem.id && item.sizeLabel === sizeLabel && item.notes === notes,
      );
      if (existing) {
        return [
          { ...existing, quantity: existing.quantity + 1, unitPrice },
          ...prev.filter(item => item.lineId !== existing.lineId),
        ];
      }
      return [{ lineId, menuItem, quantity: 1, notes, sizeLabel, unitPrice }, ...prev];
    });
  };

  const updateQuantity = (lineId: number, quantity: number) => {
    setCart(prev => quantity <= 0
      ? prev.filter(item => item.lineId !== lineId)
      : prev.map(item => item.lineId === lineId ? { ...item, quantity } : item));
  };

  const openNoteModal = (item: CartItem) => {
    setNoteDraft(item.notes);
    setNoteTarget(item.lineId);
    setShowNoteModal(true);
  };

  const closeNoteModal = () => {
    setShowNoteModal(false);
    setNoteTarget(null);
    setNoteDraft('');
  };

  const saveNoteModal = () => {
    const notes = noteDraft.trim();
    setCart(prev => prev.map(item => item.lineId === noteTarget ? { ...item, notes } : item));
    closeNoteModal();
  };

  const clearCart = () => {
    setCart([]);
    setOrderNote('');
    setCustomerName('');
    setConsent(false);
    setCustomerPhone('');
    setPhoneError(false);
    setServiceOpen(false);
  };

  const validateCart = () => {
    if (cart.length === 0) {
      pushToast('Add at least one item to the cart', 'error');
      return false;
    }
    if (customerPhone.trim() && !/^(?=(?:\D*\d){7,15}\D*$)\+?[0-9 ().-]+$/.test(customerPhone.trim())) {
      setPhoneError(true);
      phoneInput.current?.focus();
      return false;
    }
    return true;
  };

  const handleCreateOrder = async (serviceMode: 'DINE_IN' | 'TAKEAWAY') => {
    if (submitting || !serviceOpen) return;

    const tableId = serviceMode === 'DINE_IN' ? tableSelect.current?.value || undefined : undefined;
    setServiceOpen(false);

    setSubmitting(true);
    try {
      const payload = {
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined, consent: Boolean(customerPhone.trim() && consent),
        language: 'ENGLISH' as const,
        tableId,
        notes:
          serviceMode === 'TAKEAWAY'
            ? `[TAKEAWAY] ${orderNote || ''}`.trim()
            : orderNote || undefined,
        items: cart.map((item) => ({
          menuItemId: item.menuItem.id,
          quantity: item.quantity,
          notes: item.notes || undefined,
          sizeLabel: item.sizeLabel,
        })),
      };

      const order = await ordersService.createWalkIn(payload);
      setActiveOrder(order);
      showView('checkout');
      clearCart();
      pushToast(`Order ${order.orderNumber} created`, 'success');
    } catch (error) {
      pushToast(errorMessage(error, 'Failed to create order'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookupSearch = async () => {
    if (!lookupValue.trim()) {
      setLookupError('Enter a phone number or order number');
      return;
    }
    setLookupLoading(true);
    setLookupError('');
    try {
      const results = await ordersService.search(
        lookupMode === 'PHONE'
          ? { phone: lookupValue.trim() }
          : { orderNumber: lookupValue.trim() },
      );
      setLookupResults(results);
      if (results.length === 0) {
        setLookupError(
          lookupMode === 'PHONE'
            ? 'No orders found for that phone number'
            : 'Order not found',
        );
      }
    } catch (error) {
      setLookupError(errorMessage(error, 'Lookup failed'));
    } finally {
      setLookupLoading(false);
    }
  };

  const handleSelectOrder = async (order: Order) => {
    try {
      const hydrated = await ordersService.getById(order.id);
      setActiveOrder(hydrated);
      setLookupOpen(false);
      showView('checkout');
      setCustomerName(hydrated.customerName);
      setConsent(false);
      setCustomerPhone(hydrated.customerPhone ?? '');
      setPhoneError(false);
      setOrderNote(hydrated.notes || '');
      setCart([]);
      pushToast('Order loaded', 'success');
    } catch {
      setLookupError('Failed to load order');
    }
  };

  const handleApproveOrder = async () => {
    if (!activeOrder) return;
    setOrderAction('approve');
    try {
      const updated = await ordersService.approve(activeOrder.id);
      setActiveOrder(updated);
      setLookupResults((prev) =>
        prev.map((order) => (order.id === updated.id ? updated : order)),
      );
      pushToast('Order approved', 'success');
    } catch (error) {
      pushToast(errorMessage(error, 'Failed to approve order'), 'error');
    } finally {
      setOrderAction(null);
    }
  };

  const handleSendToKitchen = async () => {
    if (!activeOrder) return;
    setOrderAction('send');
    try {
      const updated = await ordersService.updateStatus(activeOrder.id, OrderStatus.WAITING);
      setActiveOrder(updated);
      setLookupResults((prev) =>
        prev.map((order) => (order.id === updated.id ? updated : order)),
      );
      pushToast('Sent to kitchen', 'success');
    } catch (error) {
      pushToast(errorMessage(error, 'Failed to send to kitchen'), 'error');
    } finally {
      setOrderAction(null);
    }
  };

  const handleCompleteOrder = async () => {
    if (!activeOrder) return;
    setOrderAction('complete');
    try {
      const updated = await ordersService.updateStatus(activeOrder.id, OrderStatus.COMPLETED);
      setActiveOrder(updated);
      setLookupResults((prev) =>
        prev.map((order) => (order.id === updated.id ? updated : order)),
      );
      pushToast('Order marked completed', 'success');
    } catch (error) {
      pushToast(errorMessage(error, 'Failed to complete order'), 'error');
    } finally {
      setOrderAction(null);
    }
  };

  const handleMarkPaid = async (paymentMethod: OrderPaymentMethod, cashTendered?: number) => {
    if (!activeOrder) return;
    setOrderAction('paid');
    try {
      const updated = await ordersService.markAsPaid(activeOrder.id, paymentMethod, cashTendered);
      setActiveOrder(updated);
      setLookupResults((prev) =>
        prev.map((order) => (order.id === updated.id ? updated : order)),
      );
      checkoutHeading.current?.focus();
      pushToast('Payment recorded', 'success');
    } catch (error) {
      pushToast(errorMessage(error, 'Failed to mark as paid'), 'error');
    } finally {
      setOrderAction(null);
    }
  };

  const canApprove = activeOrder?.status === OrderStatus.PENDING_APPROVAL;
  const canSendToKitchen =
    activeOrder &&
    activeOrder.paymentStatus === PaymentStatus.PAID && !activeOrder.checkoutMethod && [OrderStatus.APPROVED, OrderStatus.PAID, OrderStatus.PENDING].includes(activeOrder.status);
  const canComplete =
    activeOrder && !activeOrder.checkoutMethod && [OrderStatus.WAITING, OrderStatus.COOKING, OrderStatus.READY].includes(activeOrder.status);
  const canMarkPaid =
    activeOrder && !activeOrder.checkoutMethod &&
    activeOrder.paymentStatus !== PaymentStatus.PAID &&
    ![OrderStatus.CANCELLED, OrderStatus.REJECTED, OrderStatus.PENDING_APPROVAL].includes(activeOrder.status);

  const total = formatCurrency(activeOrder?.totalAmount ?? customerPanelTotal.total, currency);
  const shownCount = activeOrder
    ? activeOrder.orderItems.reduce((count, item) => count + item.quantity, 0)
    : cartCount;
  const countLabel = `${shownCount} ${shownCount === 1 ? 'item' : 'items'}`;

  if (isLoading || !user) {
    return (
      <div className="brew-pos pos-loading" data-theme={theme}>
        <p className="pos-progress" role="status">Loading POS…</p>
      </div>
    );
  }

  return (
    <div className="brew-pos" data-theme={theme} data-view={checkoutOpen ? 'checkout' : 'menu'} ref={station}>
      <header className="pos-toolbar">
        <div className="pos-brand">
          {logoUrl ? <img src={brandAsset(logoUrl)} alt="" className="size-9 object-contain" /> : <span className="pos-mark" aria-hidden="true">B</span>}
          <div className="min-w-0">
            <p className="pos-muted text-xs">{businessName}</p>
            <h1>Point of sale</h1>
          </div>
        </div>
        <button type="button" className="pos-button sr-only focus:not-sr-only" onClick={() => showView('checkout')}>
          Go to {activeOrder ? 'order' : 'cart'}
        </button>
        <div className="pos-toolbar-actions">
          <button type="button" className="pos-button" onClick={() => setPendingOpen(true)} disabled={submitting || orderAction !== null}>
            Pending Payments
          </button>
          <button type="button" className="pos-button" onClick={() => setLookupOpen(true)} disabled={submitting || orderAction !== null}>
            Find Order
          </button>
          <button type="button" className="pos-button" aria-label="Register menu" onClick={() => setRegisterOpen(true)}>
            Register
          </button>
        </div>
        {toast && (
          <p key={toast.id} role={toast.type === 'error' ? 'alert' : 'status'} className="pos-notice" data-tone={toast.type === 'info' ? 'neutral' : toast.type}>
            {toast.message}
          </p>
        )}
      </header>

      <WhatsAppPopup visible={whatsappAlert.visible} dismiss={whatsappAlert.dismiss} />

      <p role="status" className="sr-only">
        {!activeOrder && `${countLabel} in cart. Total ${total}.`}
      </p>

      <main className="pos-workspace">
        <section ref={catalog} tabIndex={-1} aria-label="Catalog" className="pos-catalog">
          <div className="pos-catalog-controls">
            <div className="pos-catalog-tools">
              <div className="pos-search">
                <svg aria-hidden="true" className="size-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeWidth={2} d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 1010.5 3a7.5 7.5 0 006.15 13.65z" />
                </svg>
                <input
                  type="search"
                  aria-label="Search menu items"
                  value={menuSearch}
                  onChange={e => {
                    setMenuPage(0);
                    setMenuLoading(true);
                    setMenuSearch(e.target.value);
                  }}
                  placeholder="Search"
                />
              </div>

              {pageCount > 1 && !loadingProducts && (
                <div className="pos-pager" role="group" aria-label="Menu pages">
                  <button type="button" className="pos-button" aria-label="Previous menu page" disabled={currentPage === 0} onClick={() => setMenuPage(currentPage - 1)}>‹</button>
                  <span className="pos-muted tabular-nums" aria-live="polite" aria-label={`Page ${currentPage + 1} of ${pageCount}`}>{currentPage + 1}/{pageCount}</span>
                  <button type="button" className="pos-button" aria-label="Next menu page" disabled={currentPage + 1 === pageCount} onClick={() => setMenuPage(currentPage + 1)}>›</button>
                </div>
              )}
            </div>

            <div role="group" aria-label="Menu categories" className="pos-categories">
              {menuCategories.map(cat => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={selectedCategory === cat}
                  onClick={() => {
                    setMenuPage(0);
                    if (selectedCategory !== cat) setMenuLoading(true);
                    setSelectedCategory(cat as CategoryFilter);
                  }}
                  className="pos-button" data-tile={cat}
                >
                  {categoryLabel(cat)}
                </button>
              ))}
            </div>
            {activeOrder && <p className="pos-muted text-sm">Close the current order to add items to a new sale.</p>}
          </div>

          <div ref={gridArea} className="pos-catalog-scroll pos-scroll">
            {loadingProducts && <p className="pos-empty pos-progress" role="status">Loading menu…</p>}
            {!loadingProducts && menuItems.length === 0 && <p className="pos-empty" role="status">No items match this filter.</p>}
            <div ref={productGrid} className="pos-products">
              {!loadingProducts && visibleProducts.map(item => {
                const sized = !!item.sizes?.length;
                const espresso = isEspressoTile(item);
                const quickOptions = !sized && hasDrinkOptions(item);
                const prices = item.sizes?.map(size => Number(size.price)) ?? [];
                if (item.price != null) prices.push(Number(item.price));
                const price = formatCurrency(prices.length ? Math.min(...prices) : 0, currency);
                const tileLabel = espresso ? 'Espresso' : categoryLabel(item.category);
                const disabled = !!activeOrder || submitting;
                return (
                  <article key={item.id} className="pos-product" data-tile={espresso ? 'ESPRESSO' : item.category}>
                    <button
                      type="button"
                      aria-label={sized ? `Choose options for ${item.name}` : `Add ${item.name}`}
                      title={item.name}
                      aria-describedby={`pos-price-${item.id}`}
                      disabled={disabled}
                      className="pos-tile-action"
                      onClick={() => sized ? setOptionItem(item) : addToCart(item)}
                    >
                      <span className="pos-tile-category">{tileLabel}</span>
                      <span className="pos-tile-name">{item.name}</span>
                      <span id={`pos-price-${item.id}`} className="pos-product-price">{sized ? 'From ' : ''}{price}</span>
                    </button>
                    {quickOptions && (
                      <button type="button" className="pos-tile-options" aria-label={`Options for ${item.name}`} disabled={disabled} onClick={() => setOptionItem(item)}>
                        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                          <path d="M4 7h7m4 0h5M4 17h3m4 0h9" />
                          <circle cx="13" cy="7" r="2" />
                          <circle cx="9" cy="17" r="2" />
                        </svg>
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          </div>

          <div className="pos-cart-bar">
            <button type="button" className="pos-button pos-primary" onClick={() => showView('checkout')}>
              <span>
                {activeOrder ? 'View order' : 'View cart'}
                <small>{countLabel}</small>
              </span>
              <strong>{total}</strong>
            </button>
          </div>
        </section>

        <section aria-labelledby="pos-checkout-heading" className="pos-checkout">
          <header className="pos-cart-header">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <h2 id="pos-checkout-heading" ref={checkoutHeading} tabIndex={-1}>
                {activeOrder ? activeOrder.orderNumber + (activeOrder.source === 'QR' ? ' · QR' : ' · Cashier') : 'Cart'}
              </h2>
              {activeOrder ? (
                <span className="pos-badge" data-tone={statusTone(activeOrder.status)}>{getStatusLabel(activeOrder.status)}</span>
              ) : (
                <span className="pos-badge">{countLabel}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" className="pos-button pos-back" onClick={() => showView('menu')}>
                Back to menu
              </button>
              {activeOrder ? (
                <button
                  type="button"
                  className="pos-button"
                  disabled={orderAction !== null}
                  onClick={() => {
                    setActiveOrder(null);
                    clearCart();
                    showView('menu');
                  }}
                >
                  Close order
                </button>
              ) : (
                <button type="button" className="pos-button pos-danger-quiet" disabled={!cart.length || submitting} onClick={() => setShowClearConfirm(true)}>
                  Clear cart
                </button>
              )}
            </div>
          </header>

          <div className="pos-cart-body pos-scroll">
            {activeOrder ? (
              <>
                <div className="pos-order-info">
                  <div>
                    <p className="pos-muted text-xs">Customer</p>
                    <p className="font-semibold">{activeOrder.customerName}</p>
                    <p className="pos-muted text-sm">{activeOrder.customerPhone}</p>
                  </div>
                  <div>
                    <p className="pos-muted text-xs">Table</p>
                    <p>{activeOrder.table ? `Table ${activeOrder.table.tableNumber}` : 'No table'}</p>
                  </div>
                  <div>
                    <p className="pos-muted text-xs">Payment</p>
                    <span className="pos-badge" data-tone={statusTone(activeOrder.paymentStatus)}>
                      {getStatusLabel(activeOrder.paymentStatus)}
                    </span>
                  </div>
                  <div>
                    <p className="pos-muted text-xs">Created</p>
                    <p>{new Date(activeOrder.createdAt).toLocaleString()}</p>
                  </div>
                  {activeOrder.notes && <p className="col-span-full break-words">Notes: {activeOrder.notes}</p>}
                </div>
                <ul className="pos-lines">
                  {activeOrder.orderItems.map(item => (
                    <li key={item.id} className="pos-line">
                      <div className="min-w-0 break-words">
                        <p className="font-bold">{item.menuItem?.name || 'Item'}</p>
                        <p className="pos-muted text-sm">{item.quantity} × {formatCurrency(item.unitPrice, currency)}{item.sizeLabel ? ` · ${item.sizeLabel}` : ''}</p>
                        {item.notes && <p className="pos-muted text-sm">Note: {item.notes}</p>}
                      </div>
                      <strong className="tabular-nums">{formatCurrency(item.subtotal, currency)}</strong>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <details className="pos-details">
                  <summary>Customer name and notes{(customerName || orderNote) && <span className="pos-muted text-xs"> · Added</span>}</summary>
                  <div className="grid gap-2 pb-2">
                    <label className="pos-label">
                      Customer name
                      <input className="pos-field" value={customerName} onChange={e => setCustomerName(e.target.value)} placeholder="Walk-in customer" disabled={submitting} />
                    </label>
                    <label className="pos-label">
                      Order notes
                      <textarea className="pos-field" value={orderNote} onChange={e => setOrderNote(e.target.value)} rows={2} disabled={submitting} />
                    </label>
                  </div>
                </details>

                {cart.length ? (
                  <ul className="pos-lines">
                    {cart.map(item => {
                      const label = [item.menuItem.name, item.sizeLabel, item.notes].filter(Boolean).join(', ');
                      return (
                        <li key={item.lineId} className="pos-line pos-cart-line">
                          <div className="min-w-0 break-words">
                            <p className="font-bold">{item.menuItem.name}</p>
                            {item.sizeLabel && <p className="pos-muted text-sm">{item.sizeLabel}</p>}
                            {item.notes && <p className="pos-muted text-sm">Note: {item.notes}</p>}
                          </div>
                          <strong>{formatCurrency(item.unitPrice * item.quantity, currency)}</strong>
                          <div className="pos-line-actions">
                            <div className="pos-stepper">
                              <button type="button" className="pos-button" aria-label={`Decrease quantity of ${label}`} disabled={submitting} onClick={() => {
                                if (item.quantity === 1) checkoutHeading.current?.focus({ preventScroll: true });
                                updateQuantity(item.lineId, item.quantity - 1);
                              }}>−</button>
                              <span>{item.quantity}</span>
                              <button type="button" className="pos-button" aria-label={`Increase quantity of ${label}`} disabled={submitting} onClick={() => updateQuantity(item.lineId, item.quantity + 1)}>+</button>
                            </div>
                            <div className="pos-line-tools">
                              <button type="button" className="pos-button pos-quiet" aria-label={`${item.notes ? 'Edit' : 'Add'} notes for ${label}`} disabled={submitting} onClick={() => openNoteModal(item)}>
                                {item.notes ? 'Edit notes' : 'Add notes'}
                              </button>
                              <button type="button" className="pos-button pos-danger-quiet" title="Remove item" aria-label={`Remove ${label}`} disabled={submitting} onClick={() => {
                                checkoutHeading.current?.focus({ preventScroll: true });
                                updateQuantity(item.lineId, 0);
                              }}>
                                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                                </svg>
                              </button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="pos-empty pos-empty-cart">
                    <svg aria-hidden="true" width="38" height="38" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
                      <path d="M6 10h20l1 18H5L6 10ZM11 13V9a5 5 0 0 1 10 0v4M13 20h6m-3-3v6" />
                    </svg>
                    <strong>Cart is empty</strong>
                    <p>Tap a menu item to start an order.</p>
                  </div>
                )}
              </>
            )}
          </div>

          <footer className="pos-cart-footer pos-scroll">
            {!activeOrder && (
              <>
                <label htmlFor="pos-customer-phone" className="pos-label">
                  Phone number (optional)
                  <input
                    ref={phoneInput}
                    id="pos-customer-phone"
                    className="pos-field"
                    type="tel"
                    autoComplete="tel"
                    disabled={submitting}
                    aria-invalid={phoneError || undefined}
                    aria-describedby={phoneError ? 'pos-phone-error' : undefined}
                    value={customerPhone}
                    onChange={e => {
                      setCustomerPhone(e.target.value); setConsent(false);
                      if (phoneError && e.target.value.trim()) setPhoneError(false);
                    }}
                  />
                </label>
                {customerPhone.trim() && <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
                  Customer agrees to a WhatsApp receipt and pickup alert
                </label>}
                {!consent && <p className="pos-muted text-sm">WhatsApp receipts require a valid mobile number and customer consent.</p>}
                {phoneError && <p id="pos-phone-error" role="alert" className="pos-error text-sm">Enter a valid phone number or leave it blank.</p>}
              </>
            )}
            {!activeOrder && taxRate > 0 && (
              <dl className="pos-breakdown">
                <dt>Subtotal</dt><dd>{formatCurrency(customerPanelTotal.subtotal, currency)}</dd>
                <dt>Tax ({taxRate}%)</dt><dd>{formatCurrency(customerPanelTotal.taxAmount, currency)}</dd>
              </dl>
            )}
            <div className="pos-total">
              <span>Total</span>
              <strong>{total}</strong>
            </div>
            {activeOrder?.paymentStatus === PaymentStatus.PAID && (
              <p className="pos-paid" data-tone="success">
                <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" />
                </svg>
                Payment recorded
              </p>
            )}
            {activeOrder && <CashSummary order={activeOrder} currency={currency} />}
            {!activeOrder && (
              <>
                {orderApprovalMode === 'REQUIRES_APPROVAL' && <p className="pos-muted text-xs">Staff approval required before kitchen</p>}
                <button type="button" className="pos-button pos-primary w-full" onClick={() => { if (validateCart()) setServiceOpen(true); }} disabled={submitting || !cart.length}>
                  {submitting ? 'Creating order…' : 'Create order'}
                </button>
              </>
            )}
            {canApprove && (
              <button type="button" className="pos-button pos-primary w-full" onClick={handleApproveOrder} disabled={orderAction !== null}>
                {orderAction === 'approve' ? 'Approving…' : 'Approve & Send'}
              </button>
            )}
            {activeOrder?.checkoutMethod && <Link className="pos-button pos-primary w-full" href={'/dashboard/payments?order=' + encodeURIComponent(activeOrder.orderNumber)}>
              Open in QR Payments
            </Link>}
            {canMarkPaid && activeOrder && (
              <OrderPaymentControl key={activeOrder.id} order={activeOrder} currency={currency} onPay={handleMarkPaid} disabled={orderAction !== null} buttonClassName="pos-button pos-primary w-full">
                {orderAction === 'paid' ? 'Recording payment…' : 'Mark Paid'}
              </OrderPaymentControl>
            )}
            {canSendToKitchen && (
              <button type="button" className={`pos-button w-full ${canMarkPaid ? '' : 'pos-primary'}`} onClick={handleSendToKitchen} disabled={orderAction !== null}>
                {orderAction === 'send' ? 'Sending…' : 'Send to Kitchen'}
              </button>
            )}
            {canComplete && (
              <button type="button" className={`pos-button w-full ${canMarkPaid ? '' : 'pos-primary'}`} onClick={handleCompleteOrder} disabled={orderAction !== null}>
                {orderAction === 'complete' ? 'Updating…' : 'Mark Completed'}
              </button>
            )}
          </footer>
        </section>
      </main>

      {registerOpen && (
        <ModalDialog title="Register menu" onDismiss={() => setRegisterOpen(false)}>
          <p className="font-semibold">{user.fullName}</p>
          <div className="pos-account-links">
            <Link href="/dashboard/whatsapp" className="pos-button">WhatsApp inbox</Link>
            <Link href="/account-security" className="pos-button">Account security</Link>
          </div>
          <p className="pos-badge mt-1" data-tone={isConnected ? 'success' : 'warning'}>{isConnected ? 'Live updates on' : 'Live updates off'}</p>
          <fieldset className="my-4">
            <legend className="mb-2 text-sm font-semibold">Register theme</legend>
            <div className="flex flex-wrap gap-2">
              {(['light', 'dark'] as const).map(option => (
                <button key={option} type="button" className="pos-button" aria-pressed={theme === option} onClick={() => changeTheme(option)}>
                  {option === 'light' ? 'Light' : 'Dark'}
                </button>
              ))}
            </div>
          </fieldset>
          {user.role !== UserRole.KITCHEN && <WhatsAppSoundSettings {...whatsappAlert} />}
          <ShiftNavigation role={user.role} />
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="pos-button" disabled={submitting || orderAction !== null} onClick={() => {
              setActiveOrder(null);
              clearCart();
              setRegisterOpen(false);
              showView('menu');
            }}>
              New order
            </button>
            <button type="button" className="pos-button" onClick={() => {
              logout();
              router.push('/login');
            }}>
              Logout
            </button>
          </div>
        </ModalDialog>
      )}

      {pendingOpen && <PendingPayments currency={currency} onDismiss={() => setPendingOpen(false)}
        onUpdated={updated => {
          setActiveOrder(current => current?.id === updated.id ? updated : current);
          setLookupResults(current => current.map(row => row.id === updated.id ? updated : row));
        }} />}
      {lookupOpen && (
        <ModalDialog title="Find order" onDismiss={() => setLookupOpen(false)}>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Look up by">
            {(['PHONE', 'ORDER'] as const).map(mode => (
              <button key={mode} type="button" className="pos-button" aria-pressed={lookupMode === mode} onClick={() => setLookupMode(mode)}>
                {mode === 'PHONE' ? 'Phone' : 'Order number'}
              </button>
            ))}
          </div>
          <form className="pos-lookup-form mt-3" onSubmit={e => {
            e.preventDefault();
            if (!lookupLoading) void handleLookupSearch();
          }}>
            <input
              type={lookupMode === 'PHONE' ? 'tel' : 'text'}
              value={lookupValue}
              onChange={e => setLookupValue(e.target.value)}
              aria-label={lookupMode === 'PHONE' ? 'Find order by phone number' : 'Find order by order number'}
              placeholder={lookupMode === 'PHONE' ? 'Phone number' : 'Order number'}
              className="pos-field"
            />
            <button type="submit" className="pos-button pos-primary" disabled={lookupLoading}>
              {lookupLoading ? 'Searching…' : 'Search'}
            </button>
          </form>
          {lookupError && <p role="alert" className="pos-error mt-2 text-sm">{lookupError}</p>}
          {lookupResults.length > 0 && (
            <ul className="pos-lines mt-3">
              {lookupResults.map(order => (
                <li key={order.id}>
                  <button type="button" className="pos-button pos-lookup-result" onClick={() => handleSelectOrder(order)}>
                    <span className="min-w-0 break-words">
                      <strong className="block">{order.orderNumber} · {order.source === 'QR' ? 'QR' : 'Cashier'}</strong>
                      <span className="pos-muted block text-xs">{order.customerName}{order.customerPhone && ` · ${order.customerPhone}`}</span>
                      <span className="pos-muted block text-xs">
                        {new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {formatCurrency(order.totalAmount, currency)}
                      </span>
                    </span>
                    <span className="pos-badge" data-tone={statusTone(order.status)}>{getStatusLabel(order.status)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </ModalDialog>
      )}

      {optionItem && (
        <ProductOptions
          item={optionItem}
          currency={currency}
          onDismiss={() => setOptionItem(null)}
          onAdd={(sizeLabel, notes) => {
            addToCart(optionItem, sizeLabel, notes);
            setOptionItem(null);
          }}
        />
      )}

      {showNoteModal && (
        <ModalDialog title="Item notes" onDismiss={closeNoteModal}>
          <label className="pos-label">
            Special requests or prep instructions
            <textarea className="pos-field" value={noteDraft} onChange={e => setNoteDraft(e.target.value)} rows={4} />
          </label>
          <div className="pos-dialog-actions">
            <button type="button" className="pos-button" onClick={closeNoteModal}>Cancel</button>
            <button type="button" className="pos-button pos-primary" onClick={saveNoteModal}>Save note</button>
          </div>
        </ModalDialog>
      )}

      {serviceOpen && (
        <ModalDialog title="Choose service type" onDismiss={() => setServiceOpen(false)}>
          {tables.length > 0 && (
            <label className="pos-label mb-4">
              Dine-in table (optional)
              <select ref={tableSelect} className="pos-field" defaultValue="">
                <option value="">No table</option>
                {tables.map(table => (
                  <option key={table.id} value={table.id}>Table {table.tableNumber}</option>
                ))}
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-3">
            <button type="button" className="pos-button pos-primary" onClick={() => handleCreateOrder('DINE_IN')}>
              Dine In
            </button>
            <button type="button" className="pos-button pos-primary" onClick={() => handleCreateOrder('TAKEAWAY')}>
              Take Away
            </button>
          </div>
        </ModalDialog>
      )}

      {showClearConfirm && (
        <ModalDialog title="Clear cart?" onDismiss={() => setShowClearConfirm(false)} fallbackFocus={checkoutHeading.current}>
          <p className="pos-muted">This removes all items and resets customer details.</p>
          <div className="pos-dialog-actions">
            <button type="button" className="pos-button" onClick={() => setShowClearConfirm(false)}>Cancel</button>
            <button type="button" className="pos-button pos-danger" onClick={() => {
              clearCart();
              setShowClearConfirm(false);
              requestAnimationFrame(() => checkoutHeading.current?.focus());
            }}>
              Clear cart
            </button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
