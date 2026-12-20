import sharp from 'sharp';

// Branding uploads are local files. Never fetch arbitrary settings URLs.
export async function brandingLogo(url?: string | null) {
  if (!url || !/^\/uploads\/settings\/[^/\\\x00]+\.(png|jpe?g|webp|gif)$/i.test(url)) return;
  return sharp('.' + url, { limitInputPixels: 16000000 }).rotate()
    .resize(256, 128, { fit: 'inside' }).flatten({ background: 'white' }).png().toBuffer().catch(() => undefined);
}

export async function printerLogo(url?: string | null) {
  const logo = await brandingLogo(url);
  if (!logo) return;
  const pixels = await sharp(logo).resize(256, 128, { fit: 'contain', background: 'white' })
    .greyscale().threshold(170).raw().toBuffer();
  const bits = Buffer.alloc(32 * 128);
  pixels.forEach((pixel, i) => { if (!pixel) bits[i >> 3] |= 128 >> (i % 8); });
  return bits.toString('base64');
}
