import { createHash } from 'node:crypto';

export const appIconVariants = {
  '192': { size: 192, scale: 0.84, file: 'icon-192.png' },
  '512': { size: 512, scale: 0.84, file: 'icon-512.png' },
  maskable: { size: 512, scale: 0.55, file: 'maskable-512.png' },
} as const;

export function appIconRevision(configuredPath: string) {
  return createHash('sha256').update(configuredPath).digest('hex').slice(0, 16);
}

export function appIconPath(variant: keyof typeof appIconVariants, configuredPath?: string) {
  return configuredPath
    ? `/app-icon/${variant}?v=${appIconRevision(configuredPath)}`
    : `/icons/${appIconVariants[variant].file}?v=2`;
}
