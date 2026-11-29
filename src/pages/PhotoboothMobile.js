import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Camera from '../components/Camera';
import LayoutPreview from '../components/LayoutPreview';
import { getAvailableCameras, getFilterFrame } from '../data/photoboothData';
import { getLayoutById, getLayoutPhotoCount, isPublicLayout, resolveLayoutId } from '../data/filterTemplates';
import useBoothHold, { captureAspectForHold } from '../hooks/useBoothHold';
import { enterMobileFullscreen } from '../utils/mobileFullscreen';
import { withFrontScreenFlash } from '../utils/boothFlash';
import './events/guest/EventPhotobooth.css';

const LIVE_FILTERS = ['normal', 'bwfilm', 'vintage', 'seventies'];
const TIMER_CYCLE = [3, 5, 0];

function nextTimer(seconds) {
  const index = TIMER_CYCLE.indexOf(seconds);
  return TIMER_CYCLE[(index < 0 ? 0 : index + 1) % TIMER_CYCLE.length];
}

function timerLabel(seconds) {
  return seconds <= 0 ? 'Instant' : `${seconds}s`;
}

function liveFilterLabel(id) {
  if (id === 'bwfilm') return 'B&W';
  if (id === 'seventies') return 'Warm';
  if (id === 'normal') return 'Original';
  if (id === 'vintage') return 'Vintage';
  return id;
}

function PhotoboothMobile() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedLayout = resolveLayoutId(searchParams.get('layout') || 1);
  const layout = isPublicLayout(requestedLayout) ? requestedLayout : 1;
  const layoutMeta = getLayoutById(layout);
  const slotCount = getLayoutPhotoCount(layout);

  const cameraRef = useRef(null);
  const countdownRef = useRef(null);
  const capturingRef = useRef(false);

  const [scene, setScene] = useState('capture');
  const [capturedPhotos, setCapturedPhotos] = useState([]);
  const [retakeIndex, setRetakeIndex] = useState(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const [timerSeconds, setTimerSeconds] = useState(3);
  const [flash, setFlash] = useState(null);
  const [flashEnabled, setFlashEnabled] = useState(true);
  const [facingMode, setFacingMode] = useState(null);
  const [selectedFilter, setSelectedFilter] = useState('normal');
  const [cameraError, setCameraError] = useState('');
  const [availableCameras, setAvailableCameras] = useState([]);
  const [selectedCamera, setSelectedCamera] = useState(null);
  const [mirrored, setMirrored] = useState(true);
  const [finderAspect, setFinderAspect] = useState(null);
  const {
    hold,
    toggleHold,
    requestMotionPermission,
  } = useBoothHold({ enabled: scene === 'capture' });
  const captureAspect = captureAspectForHold(hold);
  const frameLabel = hold === 'landscape' ? 'Wide' : 'Tall';

  useEffect(() => {
    getAvailableCameras().then(setAvailableCameras);
  }, []);

  useEffect(() => () => {
    if (countdownRef.current) window.clearInterval(countdownRef.current);
  }, []);

  const shotNumber = retakeIndex != null
    ? retakeIndex + 1
    : Math.min(capturedPhotos.length + 1, slotCount);
  const canCapture = retakeIndex != null || capturedPhotos.length < slotCount;

  const goEditor = useCallback((photos) => {
    navigate('/editor', { state: { photos, layout } });
  }, [layout, navigate]);

  const takeShot = useCallback(async () => {
    if (!cameraRef.current || capturingRef.current) return;
    capturingRef.current = true;
    setIsCapturing(true);
    try {
      const dataUrl = await withFrontScreenFlash({
        enabled: flashEnabled,
        facingMode,
        setFlash,
        capture: () => cameraRef.current.captureBooth({
          mirrored,
          settleMs: 40,
          aspect: captureAspect,
          fit: 'cover',
        }),
      });
      if (!dataUrl) {
        setCameraError('Camera not ready. Try again.');
        return;
      }
      const photo = {
        id: Date.now() + Math.random(),
        src: dataUrl,
        filter: 'none',
        frame: getFilterFrame(selectedFilter),
      };
      setCapturedPhotos((prev) => {
        let next;
        if (retakeIndex != null && retakeIndex >= 0 && retakeIndex < prev.length) {
          next = [...prev];
          next[retakeIndex] = photo;
        } else {
          next = [...prev, photo].slice(0, slotCount);
        }
        if (retakeIndex == null && next.length >= slotCount) {
          setScene('review');
        }
        return next;
      });
      setRetakeIndex(null);
    } finally {
      capturingRef.current = false;
      setIsCapturing(false);
    }
  }, [captureAspect, facingMode, flashEnabled, mirrored, retakeIndex, selectedFilter, slotCount]);

  const startCountdown = useCallback(async () => {
    enterMobileFullscreen();
    await requestMotionPermission();
    if (capturingRef.current || countdown != null) return;
    if (timerSeconds <= 0) {
      takeShot();
      return;
    }
    let remaining = timerSeconds;
    setCountdown(remaining);
    countdownRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        window.clearInterval(countdownRef.current);
        countdownRef.current = null;
        setCountdown(null);
        takeShot();
        return;
      }
      setCountdown(remaining);
    }, 1000);
  }, [countdown, requestMotionPermission, takeShot, timerSeconds]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.code !== 'Space' && event.key !== ' ') return;
      if (event.repeat) return;
      if (scene !== 'capture' || isCapturing || countdown != null || !canCapture) {
        return;
      }
      const target = event.target;
      if (target instanceof Element && target.closest('button, a, input, textarea, select, [contenteditable="true"]')) {
        return;
      }
      event.preventDefault();
      startCountdown();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scene, isCapturing, countdown, canCapture, startCountdown]);

  const switchCamera = () => {
    if (availableCameras.length < 2) return;
    const currentIndex = availableCameras.findIndex((c) => c.id === selectedCamera);
    const nextIndex = currentIndex < 0 ? 1 % availableCameras.length : (currentIndex + 1) % availableCameras.length;
    setSelectedCamera(availableCameras[nextIndex].id);
  };

  const onBoothInteract = (event) => {
    if (event.target instanceof Element && event.target.closest('.event-booth-back')) return;
    enterMobileFullscreen();
    requestMotionPermission();
  };

  return (
    <div
      className={`event-mobile-booth public-mobile-booth${hold === 'landscape' ? ' is-hold-landscape' : ''}`}
      onPointerDown={onBoothInteract}
    >
      {flash && (
        <div
          className={`event-booth-screen-flash is-${flash}`}
          aria-hidden="true"
        />
      )}
      <div className="event-mobile-phone">
        {scene === 'review' ? (
          <div className="event-booth-review">
            <div className="event-booth-topbar">
              <button type="button" className="event-booth-back" onClick={() => navigate('/layouts')}>
                Back
              </button>
              <p className="event-booth-progress">Review</p>
              <span className="event-booth-top-spacer" />
            </div>
            <p className="event-booth-review-hint">Tap a shot to retake just that frame.</p>
            <div className={`event-booth-review-grid ${slotCount <= 2 ? 'is-few' : ''}`}>
              {capturedPhotos.map((photo, index) => (
                <button
                  key={photo.id}
                  type="button"
                  className="event-booth-review-shot"
                  onClick={() => {
                    setRetakeIndex(index);
                    setScene('capture');
                  }}
                >
                  <img src={photo.src} alt={`Shot ${index + 1}`} />
                  <span>Retake {index + 1}</span>
                </button>
              ))}
            </div>
            <div className="event-booth-review-actions">
              <button type="button" className="event-booth-secondary" onClick={() => setScene('capture')}>
                Back to camera
              </button>
              <button
                type="button"
                className="event-booth-primary"
                disabled={capturedPhotos.length < slotCount}
                onClick={() => goEditor(capturedPhotos)}
              >
                Customize &amp; download
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="event-booth-topbar">
              <button type="button" className="event-booth-back" onClick={() => navigate('/layouts')}>
                Layouts
              </button>
              <p className="event-booth-progress">
                {shotNumber} / {slotCount}
              </p>
              <div className="event-booth-top-actions">
                <button
                  type="button"
                  className="event-booth-icon-btn is-active"
                  onClick={toggleHold}
                  aria-label={`Frame ${frameLabel}. Tap to switch tall or wide crop.`}
                  title="Switch tall / wide crop"
                >
                  {frameLabel}
                </button>
                <button
                  type="button"
                  className={`event-booth-icon-btn${flashEnabled ? ' is-active' : ''}`}
                  onClick={() => setFlashEnabled((on) => !on)}
                  aria-pressed={flashEnabled}
                  aria-label={flashEnabled ? 'Flash on' : 'Flash off'}
                >
                  Flash
                </button>
                {availableCameras.length > 1 && (
                  <button type="button" className="event-booth-icon-btn" onClick={switchCamera}>
                    Flip
                  </button>
                )}
                <button
                  type="button"
                  className="event-booth-icon-btn is-active"
                  onClick={() => setTimerSeconds(nextTimer)}
                  aria-label={`Timer ${timerLabel(timerSeconds)}. Cycle instant, 3 seconds, 5 seconds.`}
                >
                  {timerLabel(timerSeconds)}
                </button>
              </div>
            </div>

            <p className="event-booth-hold-hint" role="status">
              Frame {frameLabel} — tap Frame to switch. Flip is front/back camera.
            </p>

            <div className="event-booth-stage">
              <div
                className={`event-booth-viewfinder${hold === 'landscape' ? ' is-wide' : ' is-tall'}`}
                style={{ '--finder-aspect': String(captureAspect) }}
              >
                <Camera
                  ref={cameraRef}
                  selectedFilter={selectedFilter}
                  mirrored={mirrored}
                  orientation={hold === 'landscape' ? 'landscape' : 'portrait'}
                  objectFit="cover"
                  deviceId={selectedCamera}
                  onError={setCameraError}
                  onFacingModeChange={setFacingMode}
                  onVideoDimensionsChange={({ aspect }) => {
                    if (aspect > 0) setFinderAspect(aspect);
                  }}
                  showFullscreenButton={false}
                  sharp
                />
                {countdown != null && (
                  <div className="event-booth-countdown" aria-live="assertive">{countdown}</div>
                )}
                {capturedPhotos.length > 0 && (
                  <LayoutPreview
                    layout={layout}
                    photos={capturedPhotos}
                    className="event-booth-strip-preview"
                    onPhotoClick={setRetakeIndex}
                    activePhotoIndex={retakeIndex ?? capturedPhotos.length}
                    emptyLabel
                  />
                )}
              </div>
            </div>

            {cameraError && <p className="event-booth-error">{cameraError}</p>}
            {layoutMeta?.name && (
              <p className="event-booth-layout-name">{layoutMeta.name}</p>
            )}

            <div className="event-booth-dock">
              <div className="event-booth-filters" role="tablist" aria-label="Live filters">
                {LIVE_FILTERS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={selectedFilter === id}
                    className={`event-booth-filter ${selectedFilter === id ? 'is-active' : ''}`}
                    onClick={() => setSelectedFilter(id)}
                  >
                    {liveFilterLabel(id)}
                  </button>
                ))}
              </div>
              <div className="event-booth-shutter-row">
                <button
                  type="button"
                  className="event-booth-dock-side"
                  disabled={capturedPhotos.length === 0}
                  onClick={() => setScene('review')}
                >
                  Review shots
                </button>
                <button
                  type="button"
                  className="event-booth-shutter"
                  disabled={isCapturing || countdown != null || !canCapture}
                  onClick={startCountdown}
                  aria-label="Take photo"
                />
                <button
                  type="button"
                  className={`event-booth-dock-side${mirrored ? ' is-active' : ''}`}
                  onClick={() => setMirrored((on) => !on)}
                  aria-pressed={mirrored}
                >
                  Mirror
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default PhotoboothMobile;
