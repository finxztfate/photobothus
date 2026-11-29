import {
  computeStripDimensions,
  getDarkPlacements,
  getPhotoPlacements,
} from '../data/filterTemplates';
import {
  STRIP_CUT_GAP,
  STRIP_PADDING,
  STRIP_PRINT_DPI,
  getLayoutById,
  getStripPrintSize,
  shouldPrintTwinStrips,
  stripPlacementOptions,
} from '../data/stripLayouts';
import { drawRetroFrame, ensureRetroFrameFonts } from './retroFrames';

/** Size 4x6 3/4 Poses get rounded photo cells (10% of the short side). */
const PHOTO_CELL_RADIUS_RATIO = 0.1;
const ROUNDED_PHOTO_LAYOUT_IDS = new Set([6, 7]); // 4x6-3poses, 4x6-4poses

function layoutUsesRoundedPhotos(layoutId) {
  const layout = getLayoutById(layoutId);
  return ROUNDED_PHOTO_LAYOUT_IDS.has(Number(layout?.id));
}

function clipRoundedPhotoCell(ctx, x, y, w, h, ratio = PHOTO_CELL_RADIUS_RATIO) {
  const radius = Math.min(w, h) * ratio;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    const r = Math.min(radius, w / 2, h / 2);
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  ctx.clip();
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function drawImageCover(ctx, image, x, y, width, height, zoom = 1) {
  if (!image?.width || !image?.height) return;

  const imageAspect = image.width / image.height;
  const frameAspect = width / height;

  let sx;
  let sy;
  let sw;
  let sh;

  if (imageAspect > frameAspect) {
    sh = image.height;
    sw = sh * frameAspect;
    sx = (image.width - sw) / 2;
    sy = 0;
  } else {
    sw = image.width;
    sh = sw / frameAspect;
    sx = 0;
    sy = (image.height - sh) / 2;
  }

  const drawWidth = width * zoom;
  const drawHeight = height * zoom;
  const drawX = x - (drawWidth - width) / 2;
  const drawY = y - (drawHeight - height) / 2;

  ctx.drawImage(image, sx, sy, sw, sh, drawX, drawY, drawWidth, drawHeight);
}

function fillBackground(ctx, customBg, stripWidth, stripHeight) {
  if (typeof customBg === 'string' && (customBg.startsWith('/') || customBg.startsWith('data:image'))) {
    return loadImage(customBg).then((bgImage) => {
      // Solid base so translucent photo backgrounds don't show through as empty canvas.
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, stripWidth, stripHeight);
      if (bgImage) {
        ctx.save();
        ctx.globalAlpha = 0.8;
        drawImageCover(ctx, bgImage, 0, 0, stripWidth, stripHeight);
        ctx.restore();
      }
    });
  }

  const bgGradient = (() => {
    const match = String(customBg).match(/linear-gradient\(\s*(\d+)deg,\s*([^)]+)\)/);
    if (match) {
      const angle = parseInt(match[1], 10);
      const parts = match[2].split(',').map((c) => c.trim()).filter(Boolean);
      const color1 = parts[0] || '#ffffff';
      const color2 = parts[parts.length - 1] || '#ffffff';
      const x1 = stripWidth / 2 - Math.cos((angle * Math.PI) / 180) * stripWidth;
      const y1 = stripHeight / 2 - Math.sin((angle * Math.PI) / 180) * stripHeight;
      const x2 = stripWidth / 2 + Math.cos((angle * Math.PI) / 180) * stripWidth;
      const y2 = stripHeight / 2 + Math.sin((angle * Math.PI) / 180) * stripHeight;
      const grad = ctx.createLinearGradient(x1, y1, x2, y2);
      grad.addColorStop(0, color1);
      grad.addColorStop(1, color2);
      return grad;
    }
    return customBg;
  })();

  ctx.fillStyle = bgGradient;
  ctx.fillRect(0, 0, stripWidth, stripHeight);
  return Promise.resolve();
}

function getBottomDarkRect(darkRects) {
  if (!darkRects.length) return null;
  return darkRects.reduce((bottom, rect) => (
    rect.y + rect.h > bottom.y + bottom.h ? rect : bottom
  ));
}

async function ensureFontLoaded(fontFamily, size = 12) {
  if (!fontFamily || !document.fonts?.load) return;
  try {
    await document.fonts.load(`${size}px ${fontFamily}`);
  } catch {
    // Fall back to system fonts if a web font fails to load.
  }
}

const BRAND_TEXT = 'PHOTOBOOTH.US';
const BRAND_FONT = '"Krona One", "Fredoka", sans-serif';

function hexLuminance(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const n = parseInt(match[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function isLightBackground(customBg) {
  if (typeof customBg !== 'string') return false;
  // Image backgrounds (uploaded art / paths): assume dark treatment (light text + shadow).
  if (customBg.startsWith('/') || customBg.startsWith('data:image')) return false;
  const hexes = customBg.match(/#[0-9a-f]{6}/gi) || [];
  const values = hexes.map(hexLuminance).filter((v) => v !== null);
  if (!values.length) return false;
  return values.reduce((sum, v) => sum + v, 0) / values.length > 0.6;
}

const BRAND_SIZE_SCALE = {
  sm: 0.8,
  md: 1,
  lg: 1.45,
  xl: 1.9,
};

export function normalizeBrandSize(value) {
  const key = String(value || 'md').toLowerCase();
  return BRAND_SIZE_SCALE[key] ? key : 'md';
}

function wrapBrandLines(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (!words.length) return [String(text || '')];

  const lines = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const trial = `${current} ${words[i]}`;
    if (ctx.measureText(trial).width <= maxWidth) {
      current = trial;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

async function drawBrand(
  ctx,
  darkRect,
  customBg,
  stripHeight,
  brandText = BRAND_TEXT,
  brandColor = null,
  paddingBottom = STRIP_PADDING.bottom,
  brandSize = 'md',
) {
  if (!darkRect) return;
  const text = String(brandText || '').trim() || BRAND_TEXT;
  const sizeKey = normalizeBrandSize(brandSize);
  const sizeScale = BRAND_SIZE_SCALE[sizeKey] || 1;
  const maxWidth = darkRect.w * 0.88;
  const maxBlockHeight = darkRect.h * 0.85;
  let fontSize = Math.min(darkRect.w * 0.055, darkRect.h * 0.28) * sizeScale;
  await ensureFontLoaded(BRAND_FONT, fontSize);

  ctx.save();
  const lineGap = 1.2;
  let lines = [text];
  for (let step = 0; step < 28; step += 1) {
    ctx.font = `${fontSize}px ${BRAND_FONT}`;
    lines = wrapBrandLines(ctx, text, maxWidth);

    let widest = 0;
    lines.forEach((line) => {
      widest = Math.max(widest, ctx.measureText(line).width);
    });
    if (widest > maxWidth) {
      fontSize *= maxWidth / widest;
      continue;
    }

    const blockHeight = fontSize * lineGap * lines.length;
    if (blockHeight <= maxBlockHeight || fontSize <= 8) break;
    fontSize *= 0.92;
  }

  ctx.font = `${fontSize}px ${BRAND_FONT}`;

  const explicit = typeof brandColor === 'string' && /^#[0-9a-f]{6}$/i.test(brandColor.trim())
    ? brandColor.trim()
    : null;
  const light = isLightBackground(customBg);
  const fill = explicit || (light ? '#16120C' : '#ffffff');
  ctx.fillStyle = fill;
  const fillLum = hexLuminance(fill);
  if (fillLum === null ? !light : fillLum > 0.55) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = fontSize * 0.3;
  }
  const gap = Math.max(4, fontSize * 0.25);
  const rectBottom = darkRect.y + darkRect.h;
  const touchesStripBottom = stripHeight - rectBottom <= paddingBottom + 1;
  const bottom = (touchesStripBottom ? stripHeight : rectBottom) - gap;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  lines.forEach((line, index) => {
    const fromBottom = (lines.length - 1 - index) * fontSize * lineGap;
    ctx.fillText(line, darkRect.x + gap, bottom - fromBottom);
  });
  ctx.restore();
}

export function getDateStampText(date = new Date()) {
  return `${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}.${date.getFullYear()}`;
}

/** Default normalized center (0–1) for the date stamp from a legacy placement preset. */
export function getDefaultDatePosition(layoutId, { placement = 'belowPhotos', dateSize = 12 } = {}) {
  const { padding, stripWidth, stripHeight } = computeStripDimensions(layoutId);
  const placementOptions = stripPlacementOptions(padding);

  const darkRects = getDarkPlacements(layoutId, stripWidth, stripHeight, placementOptions);
  const placements = getPhotoPlacements(layoutId, stripWidth, stripHeight, placementOptions);
  const bottomDark = getBottomDarkRect(darkRects);

  let x = stripWidth / 2;
  let y = stripHeight - padding.bottom / 2;

  const preset = placement === 'bottom' || placement === 'footerBar' ? 'footerBar' : 'belowPhotos';

  if (preset === 'footerBar' && bottomDark) {
    x = bottomDark.x + bottomDark.w / 2;
    y = bottomDark.y + bottomDark.h / 2;
  } else if (preset === 'belowPhotos' && placements.length > 0) {
    const lastPhoto = placements[placements.length - 1];
    y = lastPhoto.y + lastPhoto.h + dateSize;
  }

  return {
    x: x / stripWidth,
    y: y / stripHeight,
  };
}

function resolveDateCoordinates({
  layoutId,
  stripWidth,
  stripHeight,
  datePlacement,
  datePosition,
  dateX,
  dateY,
  dateSize,
}) {
  if (typeof dateX === 'number' && typeof dateY === 'number') {
    return {
      x: dateX * stripWidth,
      y: dateY * stripHeight,
    };
  }

  const { padding } = computeStripDimensions(layoutId);
  const placementOptions = stripPlacementOptions(padding);
  const darkRects = getDarkPlacements(layoutId, stripWidth, stripHeight, placementOptions);
  const placements = getPhotoPlacements(layoutId, stripWidth, stripHeight, placementOptions);
  const bottomDark = getBottomDarkRect(darkRects);

  const preset = (() => {
    const raw = datePlacement ?? datePosition ?? 'belowPhotos';
    if (raw === 'under' || raw === 'belowPhotos') return 'belowPhotos';
    if (raw === 'bottom' || raw === 'footerBar') return 'footerBar';
    return 'belowPhotos';
  })();

  let x = stripWidth / 2;
  let y = stripHeight - padding.bottom / 2;

  if (preset === 'footerBar' && bottomDark) {
    x = bottomDark.x + bottomDark.w / 2;
    y = bottomDark.y + bottomDark.h / 2;
  } else if (preset === 'belowPhotos' && placements.length > 0) {
    const lastPhoto = placements[placements.length - 1];
    y = lastPhoto.y + lastPhoto.h + dateSize;
  }

  return { x, y };
}

export async function renderStripToCanvas({
  layoutId,
  photos = [],
  customBg = '#000000',
  customBorder = '#000000',
  showDate = false,
  dateSize = 12,
  dateColor = '#E8A33D',
  datePlacement,
  dateFont = '"Special Elite", cursive',
  datePosition,
  dateX,
  dateY,
  omitBackground = false,
  brandText = BRAND_TEXT,
  brandColor = null,
  brandSize = 'md',
  scale = 1,
  mimeType = 'image/png',
  quality = 0.92,
}) {
  const dims = computeStripDimensions(layoutId);
  const rawScale = Number(scale);
  const s = Number.isFinite(rawScale) && rawScale > 0 && rawScale < 1 ? rawScale : 1;
  const stripWidth = Math.max(1, Math.round(dims.stripWidth * s));
  const stripHeight = Math.max(1, Math.round(dims.stripHeight * s));
  const padding = {
    top: dims.padding.top * s,
    bottom: dims.padding.bottom * s,
    side: dims.padding.side * s,
  };
  const scaledDateSize = dateSize * s;

  const canvas = document.createElement('canvas');
  canvas.width = stripWidth;
  canvas.height = stripHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported');

  if (omitBackground) {
    ctx.clearRect(0, 0, stripWidth, stripHeight);
  } else {
    await fillBackground(ctx, customBg, stripWidth, stripHeight);
  }

  const placementOptions = stripPlacementOptions(padding);

  const loaded = await Promise.all(
    photos.map(async (photo) => ({ photo, img: await loadImage(photo.src) }))
  );
  const drawable = loaded.filter(({ img }) => img);
  if (!drawable.length) throw new Error('No images loaded');
  if (drawable.some(({ photo }) => photo.frame)) await ensureRetroFrameFonts();

  const placements = getPhotoPlacements(layoutId, stripWidth, stripHeight, placementOptions);
  const roundPhotos = layoutUsesRoundedPhotos(layoutId);
  drawable.forEach(({ photo, img }, idx) => {
    const slot = placements[idx];
    if (!slot) return;
    const { x, y, w, h } = slot;
    ctx.save();
    if (roundPhotos) clipRoundedPhotoCell(ctx, x, y, w, h);
    drawImageCover(ctx, img, x, y, w, h);
    if (photo.frame) drawRetroFrame(ctx, photo.frame, slot, { index: idx });
    ctx.restore();
    const imageBg = typeof customBg === 'string'
      && (customBg.startsWith('/') || customBg.startsWith('data:image'));
    // Photo backgrounds already define the mat — skip cell strokes (esp. white) that read as corner fringing.
    if (!imageBg && customBorder && customBorder !== '#000000' && customBorder !== customBg) {
      ctx.strokeStyle = customBorder;
      ctx.lineWidth = Math.max(1, 2 * s);
      if (roundPhotos) {
        ctx.beginPath();
        const radius = Math.min(w, h) * PHOTO_CELL_RADIUS_RATIO;
        if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, radius);
        else {
          const r = Math.min(radius, w / 2, h / 2);
          ctx.moveTo(x + r, y);
          ctx.arcTo(x + w, y, x + w, y + h, r);
          ctx.arcTo(x + w, y + h, x, y + h, r);
          ctx.arcTo(x, y + h, x, y, r);
          ctx.arcTo(x, y, x + w, y, r);
          ctx.closePath();
        }
        ctx.stroke();
      } else {
        ctx.strokeRect(x, y, w, h);
      }
    }
  });

  const darkRects = getDarkPlacements(layoutId, stripWidth, stripHeight, placementOptions);
  const brandRect = darkRects.reduce(
    (largest, rect) => (!largest || rect.w * rect.h > largest.w * largest.h ? rect : largest),
    null
  );
  await drawBrand(
    ctx,
    brandRect,
    customBg,
    stripHeight,
    brandText,
    brandColor,
    padding.bottom,
    brandSize,
  );

  if (showDate) {
    await ensureFontLoaded(dateFont, scaledDateSize);

    const dateText = getDateStampText();
    ctx.font = `${scaledDateSize}px ${dateFont}`;
    ctx.fillStyle = dateColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const { x: dateXpx, y: dateYpx } = resolveDateCoordinates({
      layoutId,
      stripWidth,
      stripHeight,
      datePlacement,
      datePosition,
      dateX,
      dateY,
      dateSize: scaledDateSize,
    });

    ctx.fillText(dateText, dateXpx, dateYpx);
  }

  if (mimeType === 'image/jpeg') {
    return canvas.toDataURL('image/jpeg', typeof quality === 'number' ? quality : 0.72);
  }
  return canvas.toDataURL('image/png');
}

/** Two identical strips on one sheet with a cut gutter between them. */
export async function composeTwinStripSheet(stripDataUrl, { gap = STRIP_CUT_GAP } = {}) {
  const img = await loadImage(stripDataUrl);
  if (!img?.width) return stripDataUrl;
  const canvas = document.createElement('canvas');
  canvas.width = img.width * 2 + gap;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return stripDataUrl;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  ctx.drawImage(img, img.width + gap, 0);
  return canvas.toDataURL('image/png');
}

export async function sheetForPrint(layoutId, stripDataUrl) {
  if (!stripDataUrl || !shouldPrintTwinStrips(layoutId)) return stripDataUrl;
  return composeTwinStripSheet(stripDataUrl);
}

/** Print the cut sheet (twin copies when the layout is a tall strip) at 300 DPI. */
export async function printPhotoboothStrip(stripDataUrl, layoutId) {
  if (!stripDataUrl) return;

  const sheetUrl = await sheetForPrint(layoutId, stripDataUrl);
  const sheetImage = await loadImage(sheetUrl);
  const fallback = getStripPrintSize(layoutId);
  const widthIn = sheetImage?.width ? sheetImage.width / STRIP_PRINT_DPI : fallback.widthIn;
  const heightIn = sheetImage?.height ? sheetImage.height / STRIP_PRINT_DPI : fallback.heightIn;
  const iframe = document.createElement('iframe');
  iframe.title = 'Print photo strip';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => iframe.remove(), 500);
  };

  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    cleanup();
    return;
  }

  doc.open();
  doc.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Photo strip</title>
  <style>
    @page { size: ${widthIn}in ${heightIn}in; margin: 0; }
    html, body { margin: 0; padding: 0; background: #ffffff; }
    img {
      display: block;
      width: ${widthIn}in;
      height: ${heightIn}in;
      max-width: none;
    }
  </style>
</head>
<body></body>
</html>`);
  doc.close();

  const img = doc.createElement('img');
  img.alt = 'Photobooth strip';
  img.onload = () => {
    win.addEventListener('afterprint', cleanup, { once: true });
    win.focus();
    win.print();
  };
  img.onerror = cleanup;
  img.src = sheetUrl;
  doc.body.appendChild(img);
}
