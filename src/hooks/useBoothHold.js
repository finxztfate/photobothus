import { useCallback, useEffect, useRef, useState } from 'react';

const HOLD_MARGIN = 12;
const ORIENT_THROTTLE_MS = 80;

/** Finder + capture crop: portrait tall, landscape wide (matches booth cover crop). */
export function captureAspectForHold(hold) {
  return hold === 'landscape' ? 4 / 3 : 3 / 4;
}

function screenHoldFromType(type) {
  return String(type || '').startsWith('landscape') ? 'landscape' : 'portrait';
}

function readScreenHold() {
  if (typeof window === 'undefined') return 'portrait';
  const type = window.screen?.orientation?.type;
  if (type) return screenHoldFromType(type);
  // Legacy fallback
  if (typeof window.orientation === 'number') {
    return Math.abs(window.orientation) === 90 ? 'landscape' : 'portrait';
  }
  return window.matchMedia('(orientation: landscape)').matches ? 'landscape' : 'portrait';
}

function holdFromTilt(beta, gamma, previous) {
  const b = Math.abs(Number(beta) || 0);
  const g = Math.abs(Number(gamma) || 0);
  if (g > b + HOLD_MARGIN) return 'landscape';
  if (b > g + HOLD_MARGIN) return 'portrait';
  return previous || 'portrait';
}

/**
 * Combines Screen Orientation + DeviceOrientation for mobile booth hold.
 * Prefer physical tilt when permission allows (works with rotation lock).
 */
export default function useBoothHold({ enabled = true } = {}) {
  const [screenHold, setScreenHold] = useState(readScreenHold);
  const [deviceHold, setDeviceHold] = useState(null);
  const [motionPermission, setMotionPermission] = useState('unknown');
  const lastMotionAt = useRef(0);
  const deviceHoldRef = useRef(null);

  useEffect(() => {
    deviceHoldRef.current = deviceHold;
  }, [deviceHold]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;

    const syncScreen = () => setScreenHold(readScreenHold());
    syncScreen();

    const orientation = window.screen?.orientation;
    if (orientation?.addEventListener) {
      orientation.addEventListener('change', syncScreen);
    }
    window.addEventListener('orientationchange', syncScreen);
    const media = window.matchMedia('(orientation: landscape)');
    const onMedia = () => syncScreen();
    media.addEventListener?.('change', onMedia);

    return () => {
      orientation?.removeEventListener?.('change', syncScreen);
      window.removeEventListener('orientationchange', syncScreen);
      media.removeEventListener?.('change', onMedia);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;
    if (motionPermission === 'denied') return undefined;

    const needsPermission =
      typeof DeviceOrientationEvent !== 'undefined'
      && typeof DeviceOrientationEvent.requestPermission === 'function';

    // iOS: wait until requestMotionPermission() runs from a user gesture.
    if (needsPermission && motionPermission !== 'granted') return undefined;

    const onOrient = (event) => {
      const now = Date.now();
      if (now - lastMotionAt.current < ORIENT_THROTTLE_MS) return;
      lastMotionAt.current = now;
      const next = holdFromTilt(event.beta, event.gamma, deviceHoldRef.current);
      setDeviceHold((prev) => (prev === next ? prev : next));
    };

    window.addEventListener('deviceorientation', onOrient, { passive: true });
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [enabled, motionPermission]);

  const requestMotionPermission = useCallback(async () => {
    if (typeof window === 'undefined') return 'unsupported';
    if (typeof DeviceOrientationEvent === 'undefined') {
      setMotionPermission('unsupported');
      return 'unsupported';
    }
    if (typeof DeviceOrientationEvent.requestPermission !== 'function') {
      setMotionPermission('granted');
      return 'granted';
    }
    try {
      const state = await DeviceOrientationEvent.requestPermission();
      const next = state === 'granted' ? 'granted' : 'denied';
      setMotionPermission(next);
      return next;
    } catch {
      setMotionPermission('denied');
      return 'denied';
    }
  }, []);

  const hold = deviceHold || screenHold;
  const rotationLockedLandscape = deviceHold === 'landscape' && screenHold === 'portrait';

  return {
    hold,
    screenHold,
    deviceHold,
    motionPermission,
    rotationLockedLandscape,
    requestMotionPermission,
  };
}
