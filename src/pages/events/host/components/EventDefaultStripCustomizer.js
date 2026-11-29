/* strip defaults customizer */
import { useEffect, useMemo, useRef, useState } from 'react';
import { STRIP_LAYOUTS, fitStripPreviewSize } from '../../../../data/stripLayouts';
import { layoutsAllowedForGuest } from '../../../../utils/eventLayoutCapacity';
import { renderStripToCanvas } from '../../../../utils/stripCompositor';

const SLIDE_MS = 3200;
const PREVIEW_DEBOUNCE_MS = 200;
const PREVIEW_RENDER = {
  scale: 0.4,
  mimeType: 'image/png',
};
const PREVIEW_FRAME = {
  maxWidth: 220,
  maxHeight: 360,
  minShortSide: 88,
  hardMaxWidth: 280,
  hardMaxHeight: 400,
};

let whitePlaceholderSrc = null;

function getWhitePlaceholderSrc() {
  if (whitePlaceholderSrc) return whitePlaceholderSrc;
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 8, 8);
  }
  whitePlaceholderSrc = canvas.toDataURL('image/png');
  return whitePlaceholderSrc;
}

function previewPhotos(photoCount) {
  const src = getWhitePlaceholderSrc();
  return Array.from({ length: Math.max(1, photoCount) }, (_, index) => ({
    id: `preview-${index}`,
    src,
    filter: 'none',
    frame: null,
  }));
}

function cleanTitle(value) {
  return String(value || '').trim().slice(0, 140);
}

function readImageDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.readAsDataURL(file);
  });
}

function isPresetTitleColor(value) {
  const color = String(value || '').toLowerCase();
  return color === '#ffffff' || color === '#000000';
}

function isImageBackground(value) {
  return typeof value === 'string'
    && (value.startsWith('data:image') || value.startsWith('/'));
}

async function renderPreviewLayout(layout, title, look) {
  try {
    const src = await renderStripToCanvas({
      layoutId: layout.id,
      photos: previewPhotos(layout.photoCount),
      customBg: look?.customBg || '#000000',
      customBorder: look?.customBorder || '#000000',
      showDate: false,
      brandText: title || 'Event strip',
      brandColor: look?.brandColor || '#ffffff',
      brandSize: look?.brandSize || 'md',
      ...PREVIEW_RENDER,
    });
    return [layout.id, src || null];
  } catch {
    return [layout.id, null];
  }
}

const TITLE_SIZE_OPTIONS = [
  { id: 'sm', label: 'S' },
  { id: 'md', label: 'M' },
  { id: 'lg', label: 'L' },
  { id: 'xl', label: 'XL' },
];

function EventDefaultStripCustomizer({
  title,
  look,
  allowedLayouts,
  onTitleChange,
  onLookChange,
}) {
  const [draftTitle, setDraftTitle] = useState(title || '');
  const [previewMap, setPreviewMap] = useState({});
  const [loadingPreviews, setLoadingPreviews] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [swatchColor, setSwatchColor] = useState(look?.brandColor || '#ffffff');
  const [bgFileName, setBgFileName] = useState('');
  const colorRafRef = useRef(null);
  const draftColorRef = useRef(look?.brandColor || '#ffffff');
  const hasImageBg = isImageBackground(look?.customBg);

  useEffect(() => {
    setDraftTitle(title || '');
  }, [title]);

  useEffect(() => {
    if (!hasImageBg) setBgFileName('');
  }, [hasImageBg]);

  useEffect(() => {
    const next = look?.brandColor || '#ffffff';
    setSwatchColor(next);
    draftColorRef.current = next;
  }, [look?.brandColor]);

  useEffect(() => () => {
    if (colorRafRef.current) cancelAnimationFrame(colorRafRef.current);
  }, []);

  const allowedLayoutIds = useMemo(
    () => new Set(layoutsAllowedForGuest(allowedLayouts).map((layout) => layout.id)),
    [allowedLayouts]
  );

  const shownLayouts = useMemo(
    () => STRIP_LAYOUTS.filter((layout) => allowedLayoutIds.has(layout.id)),
    [allowedLayoutIds]
  );

  useEffect(() => {
    setSlideIndex(0);
  }, [shownLayouts.length]);

  useEffect(() => {
    if (slideIndex >= shownLayouts.length) {
      setSlideIndex(0);
    }
  }, [slideIndex, shownLayouts.length]);

  useEffect(() => {
    let cancelled = false;
    const priorityIndex = slideIndex;
    const timer = window.setTimeout(async () => {
      setLoadingPreviews(true);
      setPreviewMap({});
      const layouts = shownLayouts.slice();
      if (!layouts.length) {
        if (!cancelled) setLoadingPreviews(false);
        return;
      }

      const active = layouts[Math.min(priorityIndex, layouts.length - 1)] || layouts[0];
      const rest = layouts.filter((layout) => layout.id !== active.id);

      const activeEntry = await renderPreviewLayout(active, title, look);
      if (cancelled) return;
      setPreviewMap({ [activeEntry[0]]: activeEntry[1] });
      setLoadingPreviews(false);

      for (const layout of rest) {
        if (cancelled) return;
        const entry = await renderPreviewLayout(layout, title, look);
        if (cancelled) return;
        setPreviewMap((prev) => ({ ...prev, [entry[0]]: entry[1] }));
      }
    }, PREVIEW_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look?.customBg, look?.customBorder, look?.brandColor, look?.brandSize, title, shownLayouts]);

  useEffect(() => {
    if (loadingPreviews || paused || shownLayouts.length <= 1) return undefined;
    const timer = window.setInterval(() => {
      setSlideIndex((current) => (current + 1) % shownLayouts.length);
    }, SLIDE_MS);
    return () => window.clearInterval(timer);
  }, [loadingPreviews, paused, shownLayouts.length]);

  const activeLayout = shownLayouts[slideIndex] || shownLayouts[0] || null;
  const activeSrc = activeLayout ? previewMap[activeLayout.id] : null;
  const activePreviewSize = activeLayout
    ? fitStripPreviewSize(activeLayout.id, PREVIEW_FRAME)
    : null;
  const activePreviewFrame = activePreviewSize
    ? {
        width: `${activePreviewSize.width}px`,
        height: `${activePreviewSize.height}px`,
        aspectRatio: activePreviewSize.aspectRatio,
      }
    : undefined;
  const previewPanelStyle = activePreviewSize
    ? { width: `${Math.max(176, activePreviewSize.width + 28)}px` }
    : undefined;
  const brandColor = look?.brandColor || '#ffffff';
  const brandSize = look?.brandSize || 'md';

  const goPrev = () => {
    if (!shownLayouts.length) return;
    setSlideIndex((current) => (current - 1 + shownLayouts.length) % shownLayouts.length);
  };

  const goNext = () => {
    if (!shownLayouts.length) return;
    setSlideIndex((current) => (current + 1) % shownLayouts.length);
  };

  const commitBrandColor = (hex) => {
    draftColorRef.current = hex;
    setSwatchColor(hex);
    onLookChange({ brandColor: hex });
  };

  const handleCustomColorInput = (hex) => {
    draftColorRef.current = hex;
    setSwatchColor(hex);
    if (colorRafRef.current) return;
    colorRafRef.current = requestAnimationFrame(() => {
      colorRafRef.current = null;
      onLookChange({ brandColor: draftColorRef.current });
    });
  };

  return (
    <fieldset className="event-details-span event-strip-defaults">
      <legend>Strip look defaults</legend>
      <p className="event-strip-defaults-note">
        This style becomes the default for all guest strips in this event.
      </p>

      <div className="event-strip-defaults-layout">
        <div className="event-strip-defaults-controls">
          <label className="event-strip-title-field">
            Strip title
            <div className="event-strip-title-input">
              <input
                value={draftTitle}
                onChange={(event) => setDraftTitle(cleanTitle(event.target.value))}
                placeholder="Event strip"
                maxLength={140}
              />
              <button
                type="button"
                className="event-strip-title-apply"
                onClick={() => onTitleChange(cleanTitle(draftTitle) || 'Event strip')}
              >
                Apply
              </button>
            </div>
          </label>
          <div className="event-strip-title-colors" role="listbox" aria-label="Title color">
            {[
              { id: 'white', label: 'White', value: '#ffffff' },
              { id: 'black', label: 'Black', value: '#000000' },
            ].map((preset) => {
              const active = brandColor.toLowerCase() === preset.value;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  aria-label={preset.label}
                  title={preset.label}
                  className={`event-strip-title-swatch${active ? ' is-on' : ''}`}
                  onClick={() => commitBrandColor(preset.value)}
                >
                  <span
                    className="event-strip-title-swatch-fill"
                    style={{ background: preset.value }}
                  />
                  <span className="event-strip-title-swatch-label">{preset.label}</span>
                </button>
              );
            })}
            <label
              className={`event-strip-title-swatch event-strip-title-swatch--custom${
                !isPresetTitleColor(brandColor) ? ' is-on' : ''
              }`}
              title="Pick any title color"
            >
              <span
                className="event-strip-title-swatch-fill"
                style={{
                  background: !isPresetTitleColor(swatchColor)
                    ? swatchColor
                    : 'conic-gradient(from 210deg, #ff6b6b, #ffd93d, #6bcb77, #4d96ff, #b48cff, #ff6b6b)',
                }}
              >
                <span className="event-strip-title-custom-plus" aria-hidden="true">+</span>
              </span>
              <span className="event-strip-title-swatch-label">Custom</span>
              <input
                type="color"
                value={swatchColor}
                onChange={(event) => handleCustomColorInput(event.target.value)}
                aria-label="Custom title color"
              />
            </label>
          </div>
          <div className="event-strip-title-size" role="radiogroup" aria-label="Title size">
            <span className="event-strip-title-size-label">Title size</span>
            <div className="event-strip-title-size-options">
              {TITLE_SIZE_OPTIONS.map((option) => {
                const active = brandSize === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`event-strip-title-size-btn${active ? ' is-on' : ''}`}
                    onClick={() => onLookChange({ brandSize: option.id })}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="event-strip-title-hint">
            Current preview title: <strong>{title || 'Event strip'}</strong>
          </p>

          <div className="event-strip-defaults-panel">
            <h4>Background</h4>
            <div className="event-strip-bg-controls">
              {hasImageBg ? (
                <div className="event-strip-bg-selected">
                  <img
                    className="event-strip-bg-thumb"
                    src={look.customBg}
                    alt="Selected strip background"
                  />
                  <div className="event-strip-bg-selected-copy">
                    <p className="event-strip-bg-selected-name">
                      {bgFileName || 'Background photo set'}
                    </p>
                    <p className="event-strip-bg-help">This image is used as the default strip background.</p>
                    <div className="event-strip-bg-selected-actions">
                      <label className="event-strip-bg-replace">
                        Replace
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={async (event) => {
                            const file = event.target.files?.[0];
                            if (!file) return;
                            try {
                              const dataUrl = await readImageDataUrl(file);
                              if (!dataUrl) return;
                              setBgFileName(file.name || 'Background photo');
                              onLookChange({
                                customBg: dataUrl,
                                customBorder: '#000000',
                              });
                            } catch {
                              // keep existing value on failure
                            } finally {
                              event.target.value = '';
                            }
                          }}
                          aria-label="Replace background photo"
                        />
                      </label>
                      <button
                        type="button"
                        className="event-strip-bg-remove"
                        onClick={() => {
                          setBgFileName('');
                          onLookChange({
                            customBg: '#000000',
                            customBorder: '#000000',
                          });
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <label className="event-strip-bg-row">
                    <span>Background photo</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={async (event) => {
                        const file = event.target.files?.[0];
                        if (!file) return;
                        try {
                          const dataUrl = await readImageDataUrl(file);
                          if (!dataUrl) return;
                          setBgFileName(file.name || 'Background photo');
                          onLookChange({
                            customBg: dataUrl,
                            customBorder: '#000000',
                          });
                        } catch {
                          // keep existing value on failure
                        } finally {
                          event.target.value = '';
                        }
                      }}
                      aria-label="Upload background photo"
                    />
                  </label>
                  <p className="event-strip-bg-help">Upload one image to use as the default strip background.</p>
                </>
              )}
            </div>
          </div>
        </div>

        <aside
          className="event-strip-defaults-preview"
          style={previewPanelStyle}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          <h4>Strip preview</h4>
          {!activeLayout ? (
            <p className="event-strip-preview-loading">No layouts to preview.</p>
          ) : loadingPreviews && !activeSrc ? (
            <p className="event-strip-preview-loading">Rendering strip preview…</p>
          ) : (
            <div className="event-strip-slideshow">
              <div className="event-strip-slide">
                <div
                  className="event-strip-preview-media"
                  style={activePreviewFrame}
                >
                  {activeSrc ? (
                    <img
                      key={activeLayout.id}
                      src={activeSrc}
                      alt={`${activeLayout.name} strip preview`}
                    />
                  ) : (
                    <div className="event-strip-preview-missing">Preview unavailable</div>
                  )}
                </div>
                <div className="event-strip-slide-copy">
                  <p className="event-strip-preview-name">{activeLayout.name}</p>
                  <p className="event-strip-preview-meta">{title || 'Event strip'}</p>
                  <p className="event-strip-slide-count">
                    {slideIndex + 1} / {shownLayouts.length}
                  </p>
                </div>
              </div>

              <div className="event-strip-slide-controls">
                <button type="button" className="event-strip-slide-nav" onClick={goPrev} aria-label="Previous layout">
                  Prev
                </button>
                <div className="event-strip-slide-dots" role="tablist" aria-label="Preview slides">
                  {shownLayouts.map((layout, index) => (
                    <button
                      key={layout.id}
                      type="button"
                      role="tab"
                      aria-selected={index === slideIndex}
                      aria-label={`Show ${layout.name}`}
                      className={`event-strip-slide-dot${index === slideIndex ? ' is-on' : ''}`}
                      onClick={() => setSlideIndex(index)}
                    />
                  ))}
                </div>
                <button type="button" className="event-strip-slide-nav" onClick={goNext} aria-label="Next layout">
                  Next
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </fieldset>
  );
}

export default EventDefaultStripCustomizer;
