'use client';

import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useLanguage } from '@/contexts/LanguageContext';

const navCopy = {
  en: {
    home: 'Home',
    whatIs: 'What is BrewPoint',
    features: 'Features',
    pricing: 'Pricing',
    about: 'About',
    services: 'Services',
    contact: 'Contact',
    login: 'Login',
    menu: 'Main menu',
  },
  id: {
    home: 'Beranda',
    whatIs: 'Apa itu BrewPoint',
    features: 'Fitur',
    pricing: 'Harga',
    about: 'Tentang',
    services: 'Layanan',
    contact: 'Kontak',
    login: 'Masuk',
    menu: 'Menu utama',
  },
} as const;

const navItems = [
  { href: '/', key: 'home' as const },
  { href: '/what-is-brewpoint', key: 'whatIs' as const },
  { href: '/features', key: 'features' as const },
  { href: '/pricing', key: 'pricing' as const },
  { href: '/about', key: 'about' as const },
  { href: '/services', key: 'services' as const },
  { href: '/contact', key: 'contact' as const },
];

type MarketingNavProps = {
  variant?: 'default' | 'apple';
};

export default function MarketingNav({ variant = 'apple' }: MarketingNavProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuId = useId();
  const menuButton = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const { language, setLanguage } = useLanguage();
  const isApple = variant === 'apple';

  const labels = navCopy[language] ?? navCopy.en;

  const isActive = (href: string) => {
    if (href === '/') {
      return pathname === '/';
    }
    return pathname?.startsWith(href);
  };

  const linkBase = 'text-sm font-medium';
  const linkActive = isApple ? 'text-[color:var(--accent)]' : 'text-brand';
  const linkInactive = isApple
    ? 'text-[color:var(--muted)] hover:text-[color:var(--accent)]'
    : 'text-gray-700 hover:text-brand';
  const loginButton = isApple
    ? 'inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-full text-white bg-[color:var(--accent)] hover:bg-[color:var(--accent-strong)] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[color:var(--accent)]'
    : 'inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-brand hover:bg-brand-strong focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-brand';
  const mobileActive = isApple
    ? 'text-[color:var(--accent)] bg-[color:var(--accent-soft)]'
    : 'text-brand bg-brand-tint';
  const mobileInactive = isApple
    ? 'text-[color:var(--muted)] hover:text-[color:var(--accent)] hover:bg-[color:var(--surface)]'
    : 'text-gray-700 hover:text-brand hover:bg-gray-50';
  return (
    <nav
      aria-label={labels.menu}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !mobileMenuOpen) return;
        setMobileMenuOpen(false);
        menuButton.current?.focus();
      }}
      className={isApple ? 'brew-public-nav border-b' : 'border-b border-gray-200'}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          <div className="flex items-center">
            <Link href="/" className="brew-wordmark">
              <span className="brew-mark" aria-hidden="true">B</span>BrewPoint
            </Link>
            <span className={isApple ? 'ml-2 hidden text-sm text-[color:var(--muted)] min-[360px]:inline' : 'ml-2 hidden text-sm text-gray-500 min-[360px]:inline'}>
              by Edgepoint
            </span>
          </div>

          {/* Desktop menu */}
          <div className="hidden items-center gap-4 lg:flex xl:gap-6">
            {navItems.map((item) => (
              <Link
                key={item.key}
                href={item.href}
                aria-current={isActive(item.href) ? 'page' : undefined}
                className={`${linkBase} ${isActive(item.href) ? linkActive : linkInactive}`}
              >
                {labels[item.key]}
              </Link>
            ))}
            <div className="flex items-center bg-gray-100 rounded-lg px-1">
              <button
                aria-pressed={language === 'en'}
                onClick={() => setLanguage('en')}
                className={`px-3 py-1 rounded text-xs font-semibold transition-colors ${
                  language === 'en' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                EN
              </button>
              <button
                aria-pressed={language === 'id'}
                onClick={() => setLanguage('id')}
                className={`px-3 py-1 rounded text-xs font-semibold transition-colors ${
                  language === 'id' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                ID
              </button>
            </div>
            <Link
              href="/login"
              className={loginButton}
            >
              {labels.login}
            </Link>
          </div>

          {/* Mobile menu button */}
          <div className="flex items-center gap-1 lg:hidden">
            <Link href="/login" className={`${loginButton} min-h-11 px-3`}>{labels.login}</Link>
            <button
              ref={menuButton}
              type="button"
              aria-controls={mobileMenuId}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(open => !open)}
              className={isApple
                ? 'inline-flex size-11 items-center justify-center rounded-md text-[color:var(--muted)] hover:text-[color:var(--accent)] hover:bg-[color:var(--surface)] focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[color:var(--accent)]'
                : 'inline-flex size-11 items-center justify-center rounded-md text-gray-700 hover:text-brand hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-brand'
              }
            >
              <span className="sr-only">{labels.menu}</span>
              {!mobileMenuOpen ? (
                <svg className="block h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              ) : (
                <svg className="block h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile menu */}
      <div id={mobileMenuId} hidden={!mobileMenuOpen} className={isApple ? 'lg:hidden border-t border-[color:var(--line)] bg-white' : 'lg:hidden border-t border-gray-100 bg-white'}>
          <div className="px-2 pt-3 pb-4 space-y-1 sm:px-3">
            {navItems.map((item) => (
              <Link
                key={item.key}
                href={item.href}
                aria-current={isActive(item.href) ? 'page' : undefined}
                className={`flex min-h-11 items-center rounded-md px-3 py-2 text-base font-medium ${
                  isActive(item.href) ? mobileActive : mobileInactive
                }`}
                onClick={() => setMobileMenuOpen(false)}
              >
                {labels[item.key]}
              </Link>
            ))}
            <div className="flex items-center space-x-2 px-3 py-2">
              <button
                aria-pressed={language === 'en'}
                onClick={() => setLanguage('en')}
                className={`min-h-11 rounded px-3 text-sm font-semibold transition-colors ${
                  language === 'en' ? 'bg-gray-900 text-white' : 'text-gray-700 bg-gray-100'
                }`}
              >
                EN
              </button>
              <button
                aria-pressed={language === 'id'}
                onClick={() => setLanguage('id')}
                className={`min-h-11 rounded px-3 text-sm font-semibold transition-colors ${
                  language === 'id' ? 'bg-gray-900 text-white' : 'text-gray-700 bg-gray-100'
                }`}
              >
                ID
              </button>
            </div>
          </div>
      </div>
    </nav>
  );
}
