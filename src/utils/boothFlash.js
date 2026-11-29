/** Hold white long enough to light the subject before the shutter. */
export const FRONT_FLASH_HOLD_MS = 180;
/** Fade after capture so the flash doesn’t pop off mid-frame. */
export const FRONT_FLASH_FADE_MS = 200;

export function delay(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/** True when the active camera is (or is assumed to be) the selfie / user camera. */
export function isFrontFacingMode(facingMode) {
  if (facingMode === 'environment') return false;
  if (facingMode === 'user') return true;
  // Default stream uses facingMode: user when no device is picked yet.
  return facingMode == null || facingMode === '';
}

/**
 * Run a front-screen flash around `capture`.
 * Returns whatever `capture` returns.
 */
export async function withFrontScreenFlash({
  enabled,
  facingMode,
  setFlash,
  capture,
}) {
  const useScreen = enabled && isFrontFacingMode(facingMode);
  if (!useScreen) {
    if (enabled) {
      setFlash('burst');
      window.setTimeout(() => setFlash(null), 160);
    }
    return capture();
  }

  setFlash('hold');
  await delay(FRONT_FLASH_HOLD_MS);
  try {
    return await capture();
  } finally {
    setFlash('fade');
    await delay(FRONT_FLASH_FADE_MS);
    setFlash(null);
  }
}
