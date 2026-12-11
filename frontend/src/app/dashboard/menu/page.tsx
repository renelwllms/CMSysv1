'use client';

import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { menuService } from '@/services/menu.service';
import { MenuItem, MenuCategory } from '@/types';
import MenuItemForm from '@/components/MenuItemForm';
import { ActionFeedback, type ActionMessage } from '@/components/ActionFeedback';
import { ConfirmAction } from '@/components/ConfirmAction';
import { formatCurrency } from '@/lib/currency';
import { tenantHeaders } from '@/lib/tenant';

export default function MenuManagementPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [filteredItems, setFilteredItems] = useState<MenuItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<MenuItem | null>(null);
  const [pendingItem, setPendingItem] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [menuError, setMenuError] = useState(false);
  const [feedback, setFeedback] = useState<ActionMessage | null>(null);
  const [currency, setCurrency] = useState<string>('IDR');
  const [categories, setCategories] = useState<Array<{ value: string; label: string }>>([]);

  useEffect(() => {
    if (!isLoading && !user) {
      router.push('/login');
    }
  }, [user, isLoading, router]);

  useEffect(() => {
    loadSettings();
    loadMenuItems();
    loadCategories();
  }, []);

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

  useEffect(() => {
    filterItems();
  }, [menuItems, selectedCategory, searchTerm]);

  const loadMenuItems = async (showLoader = true) => {
    try {
      if (showLoader) setLoading(true);
      const items = await menuService.getAll();
      setMenuItems(items);
      setMenuError(false);
    } catch (error) {
      console.error('Failed to load menu items:', error);
      setMenuError(true);
    } finally {
      setLoading(false);
    }
  };

  const formatCategoryLabel = (value: string) =>
    value
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (char) => char.toUpperCase());

  const loadCategories = async () => {
    try {
      const data = await menuService.getCategories();
      const defaults = Object.values(MenuCategory) as string[];
      const merged = new Set<string>([...defaults, ...data]);
      const ordered = [
        ...defaults.filter((category) => merged.has(category)),
        ...Array.from(merged).filter((category) => !defaults.includes(category)).sort(),
      ];
      setCategories([{ value: 'ALL', label: 'All Items' }, ...ordered.map(value => ({
        value,
        label: formatCategoryLabel(value),
      }))]);
    } catch (error) {
      console.error('Failed to load categories:', error);
      setCategories([{ value: 'ALL', label: 'All Items' }, ...Object.values(MenuCategory).map(value => ({
        value,
        label: formatCategoryLabel(value),
      }))]);
    }
  };

  const filterItems = () => {
    let filtered = menuItems;

    if (selectedCategory !== 'ALL') {
      filtered = filtered.filter(item => item.category === selectedCategory);
    }

    if (searchTerm) {
      filtered = filtered.filter(item =>
        item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.nameId.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }

    setFilteredItems(filtered);
  };

  const handleToggleAvailability = async (item: MenuItem) => {
    if (pendingItem) return;
    setPendingItem(item.id);
    setFeedback(null);
    try {
      const updated = await menuService.toggleAvailability(item.id);
      setMenuItems(current => current.map(row => row.id === item.id ? updated : row));
      setFeedback({ type: 'success', message: `${item.name} is now ${updated.isAvailable ? 'available' : 'unavailable'}.` });
    } catch {
      setFeedback({ type: 'error', message: `Couldn't change availability for ${item.name}. Try again.` });
    } finally {
      setPendingItem(null);
    }
  };

  const handleDelete = async (item: MenuItem) => {
    if (pendingItem) return;
    setPendingItem(item.id);
    setDeleteError('');
    try {
      await menuService.delete(item.id);
      setMenuItems(current => current.filter(row => row.id !== item.id));
      setDeleteConfirm(null);
      setFeedback({ type: 'success', message: `${item.name} was removed from the menu.` });
      void loadCategories();
    } catch {
      setDeleteError(`Couldn't delete ${item.name}. Try again.`);
    } finally {
      setPendingItem(null);
    }
  };

  const getCategoryLabel = (category: MenuCategory) => {
    const cat = categories.find(c => c.value === category);
    return cat?.label || formatCategoryLabel(category);
  };

  if (isLoading || loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="motion-safe:animate-spin rounded-full h-12 w-12 border-b-2 border-brand mx-auto"></div>
          <p className="mt-4 text-gray-600">Loading menu...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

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
              <h1 className="text-xl font-bold text-gray-900">Menu Management</h1>
            </div>
            <div className="flex items-center space-x-3">
              <span className="text-sm text-gray-600">{user.fullName}</span>
              <button
                onClick={event => { event.currentTarget.focus(); setShowAddModal(true); }}
                className="inline-flex items-center px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand-strong transition-colors"
              >
                <svg className="h-5 w-5 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                Add Item
              </button>
            </div>
          </div>
        </div>
      </nav>

      <main className="brew-content">
        {/* Filters */}
        <div className="mb-6 space-y-4">
          {/* Category Tabs */}
          <div className="flex flex-wrap gap-2">
            {categories.map((cat) => (
              <button
                key={cat.value}
                type="button"
                aria-pressed={selectedCategory === cat.value}
                onClick={() => setSelectedCategory(cat.value)}
                className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                  selectedCategory === cat.value
                    ? 'bg-brand-soft text-brand-strong ring-1 ring-inset ring-brand'
                    : 'bg-white text-gray-700 hover:bg-gray-50'
                }`}
              >
                {cat.label}
                {cat.value === 'ALL' && <span className="ml-2 text-sm">({menuItems.length})</span>}
                {cat.value !== 'ALL' && (
                  <span className="ml-2 text-sm">
                    ({menuItems.filter(item => item.category === cat.value).length})
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Search Bar */}
          <div className="relative">
            <input
              type="text"
              aria-label="Search menu items"
              placeholder="Search menu items..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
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
        </div>

        {feedback && <div className="mb-4"><ActionFeedback feedback={feedback} /></div>}

        {menuError && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
            <p role="alert">{menuItems.length ? "Couldn't refresh the menu. Showing the last loaded items." : "Couldn't load the menu."}</p>
            <button type="button" onClick={() => void loadMenuItems()} className="min-h-11 rounded-lg border border-amber-800 px-4 font-semibold">Retry</button>
          </div>
        )}

        {filteredItems.length ? (
          <ul aria-label="Menu items" className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
            {filteredItems.map(item => (
              <li key={item.id} className="grid gap-2 p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  {item.imageUrl && (
                    <img
                      src={`${process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:4000'}${item.imageUrl}`}
                      alt=""
                      loading="lazy"
                      className="size-12 shrink-0 rounded-md object-cover"
                    />
                  )}
                  <div className="min-w-0">
                    <h2 className="break-words font-semibold text-gray-900">{item.name}</h2>
                    <p className="text-sm text-gray-700">{getCategoryLabel(item.category)}{item.nameId && ` · ${item.nameId}`}</p>
                    {item.description && <p className="line-clamp-1 text-sm text-gray-600">{item.description}</p>}
                  </div>
                </div>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 sm:block">
                  <p className="font-semibold tabular-nums text-gray-900">
                    {formatCurrency(item.price ?? item.sizes?.[0]?.price ?? 0, currency)}
                  </p>
                  <p className="text-sm text-gray-700">{item.stockQty == null ? 'Stock not tracked' : `Stock: ${item.stockQty}`}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => void handleToggleAvailability(item)} disabled={pendingItem !== null} aria-label={`Change availability for ${item.name}`} className={`min-h-11 rounded-lg px-3 text-sm font-semibold disabled:opacity-60 ${item.isAvailable ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}`}>
                    {pendingItem === item.id && !deleteConfirm ? 'Updating…' : item.isAvailable ? 'Available' : 'Unavailable'}
                  </button>
                  <button type="button" onClick={event => { event.currentTarget.focus(); setEditingItem(item); }} aria-label={`Edit ${item.name}`} className="min-h-11 rounded-lg bg-brand-tint px-3 text-sm font-semibold text-brand-strong hover:bg-brand-soft">Edit</button>
                  <button type="button" onClick={event => { event.currentTarget.focus(); setDeleteError(''); setDeleteConfirm(item); }} aria-label={`Delete ${item.name}`} disabled={pendingItem !== null} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">Delete</button>
                </div>
              </li>
            ))}
          </ul>
        ) : !menuError && (
          <div className="rounded-lg bg-white p-8 text-center">
            <h2 className="font-semibold text-gray-900">{menuItems.length ? 'No matching items' : 'No menu items yet'}</h2>
            <p className="mt-1 text-sm text-gray-600">{menuItems.length ? 'Try another search or category.' : 'Use Add Item to create your first menu item.'}</p>
          </div>
        )}
      </main>

      {deleteConfirm && (
        <ConfirmAction
          title="Delete menu item"
          description={`Remove “${deleteConfirm.name}” from the menu? Customers and staff will no longer be able to order it.`}
          confirmLabel="Delete item"
          pendingLabel="Deleting…"
          pending={pendingItem === deleteConfirm.id}
          error={deleteError}
          onConfirm={() => void handleDelete(deleteConfirm)}
          onCancel={() => setDeleteConfirm(null)}
        />
      )}

      {/* Add/Edit Modal */}
      {(showAddModal || editingItem) && (
        <MenuItemForm
          item={editingItem}
          onClose={() => {
            setShowAddModal(false);
            setEditingItem(null);
          }}
          onSuccess={async () => {
            setFeedback({ type: 'success', message: editingItem ? `${editingItem.name} was updated.` : 'Menu item created.' });
            await Promise.all([loadMenuItems(false), loadCategories()]);
          }}
        />
      )}
    </div>
  );
}
