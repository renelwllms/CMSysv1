import type { MetadataRoute } from 'next';
import { appIconPath } from '@/lib/app-icons';
import { tenantHeaders } from '@/lib/tenant';

export const dynamic = 'force-dynamic';

async function getSettings() {
  try {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
    const response = await fetch(`${apiUrl}/settings`, {
      method: 'GET',
      cache: 'no-store',
      headers: tenantHeaders(),
    });

    if (response.ok) {
      return await response.json();
    }
  } catch (error) {
    console.error('Failed to fetch settings for manifest:', error);
  }
  return null;
}

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const settings = await getSettings();
  const themeColor = settings?.themeColor || '#18221e';
  const icons: NonNullable<MetadataRoute.Manifest['icons']> = [
    { src: appIconPath('192', settings?.appIconUrl), sizes: '192x192', type: 'image/png' },
    { src: appIconPath('512', settings?.appIconUrl), sizes: '512x512', type: 'image/png' },
    { src: appIconPath('maskable', settings?.appIconUrl), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ];

  return {
    name: settings?.businessName || 'BrewPoint Cafe Management',
    short_name: 'BrewPoint',
    description: 'Complete cafe management solution with QR ordering',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: themeColor,
    theme_color: themeColor,
    icons,
  };
}
