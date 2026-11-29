const MAX_EDGE = 1280;
const JPEG_QUALITY = 0.72;
const MAX_DATA_URL_CHARS = 650_000;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not read background image'));
    image.src = src;
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.readAsDataURL(file);
  });
}

/** Resize + JPEG-compress a host background so create-event JSON stays under the API limit. */
export async function compressStripBackground(file) {
  if (!file) throw new Error('Choose a background photo');
  const raw = await readFileAsDataUrl(file);
  if (!raw) throw new Error('Could not read image');

  const image = await loadImage(raw);
  const longest = Math.max(image.width || 0, image.height || 0) || 1;
  const scale = longest > MAX_EDGE ? MAX_EDGE / longest : 1;
  const width = Math.max(1, Math.round((image.width || 1) * scale));
  const height = Math.max(1, Math.round((image.height || 1) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process background image');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);

  let dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  if (dataUrl.length > MAX_DATA_URL_CHARS) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.55);
  }
  if (dataUrl.length > MAX_DATA_URL_CHARS) {
    throw new Error('Background photo is still too large. Try a smaller image or a solid color.');
  }
  return dataUrl;
}
