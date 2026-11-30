import { getEventGuestKey, uploadEventSession } from './api';
import { dataUrlToFile } from './dataUrlFile';
import { renderStripToCanvas } from './stripCompositor';

function normalizeBrandColor(value) {
  const color = String(value || '').trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : '#ffffff';
}

function normalizeBrandSize(value) {
  const key = String(value || 'md').toLowerCase();
  return ['sm', 'md', 'lg', 'xl'].includes(key) ? key : 'md';
}

function normalizeDefaultLook(look) {
  if (!look || typeof look !== 'object') return null;
  return {
    customBg: look.customBg || '#000000',
    customBorder: look.customBorder || '#000000',
    showDate: !!look.showDate,
    dateSize: look.dateSize || 12,
    dateColor: look.dateColor || '#E8A33D',
    dateX: typeof look.dateX === 'number' ? look.dateX : undefined,
    dateY: typeof look.dateY === 'number' ? look.dateY : undefined,
    dateFont: look.dateFont,
    brandColor: normalizeBrandColor(look.brandColor),
    brandSize: normalizeBrandSize(look.brandSize),
  };
}

async function previewFileForLayout(layoutId, photos, fallbackFile, look, stripTitle) {
  const normalizedLook = normalizeDefaultLook(look);
  try {
    const stripDataUrl = await renderStripToCanvas({
      layoutId,
      photos,
      customBg: normalizedLook?.customBg || '#000000',
      customBorder: normalizedLook?.customBorder || '#000000',
      showDate: normalizedLook?.showDate || false,
      dateSize: normalizedLook?.dateSize || 12,
      dateColor: normalizedLook?.dateColor || '#E8A33D',
      dateX: normalizedLook?.dateX,
      dateY: normalizedLook?.dateY,
      dateFont: normalizedLook?.dateFont,
      brandText: String(stripTitle || '').trim() || 'PHOTOBOTH.US',
      brandColor: normalizedLook?.brandColor || '#ffffff',
      brandSize: normalizedLook?.brandSize || 'md',
    });
    if (stripDataUrl) {
      return dataUrlToFile(stripDataUrl, 'event-strip.png');
    }
  } catch {
    /* keep the first photo if the layout composite fails */
  }
  return fallbackFile;
}

/** Upload one guest booth run: cell photos plus a laid-out strip preview. */
export async function saveEventBoothSession({ code, layoutId, photos, defaultStripTitle, defaultStripLook }) {
  const photoFiles = await Promise.all(
    photos.map((photo, index) => dataUrlToFile(photo.src, `event-photo-${index + 1}.png`))
  );
  const stripTitle = String(defaultStripTitle || '').trim() || 'PHOTOBOTH.US';
  const previewFile = await previewFileForLayout(layoutId, photos, photoFiles[0], defaultStripLook, stripTitle);
  // Preview uses the full look locally. Don't re-upload data-URL backgrounds —
  // the server already has them on the event and copies default_strip_look_json.
  const look = lookPayloadForUpload(defaultStripLook);
  return uploadEventSession(code, {
    guestKey: getEventGuestKey(code),
    title: stripTitle,
    layoutId,
    look,
    previewFile,
    photoFiles,
  });
}

/** Drop oversized inline backgrounds from the multipart look field. */
function lookPayloadForUpload(look) {
  const normalized = normalizeDefaultLook(look);
  if (!normalized) return null;
  if (typeof normalized.customBg === 'string' && normalized.customBg.startsWith('data:')) {
    return null;
  }
  return normalized;
}
