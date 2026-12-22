/**
 * [MEMBER 2] Ranger Alerting (Haptics + Offline Voice)
 *
 * Zero-visibility / high-noise field alerts.
 * - Vibration: navigator.vibrate() patterns (when supported)
 * - Voice: window.speechSynthesis (offline-capable voices when available)
 */

function canVibrate() {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return false;
  }
  // Chromium blocks navigator.vibrate() before any user gesture and logs a
  // console error. Skip the doomed call until the ranger has interacted.
  const activation = navigator.userActivation;
  if (activation && !activation.hasBeenActive) return false;
  return true;
}

function canSpeak() {
  return (
    typeof window !== 'undefined' &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

function normalizeBearing(bearing) {
  const b = Number(bearing);
  if (!Number.isFinite(b)) return 0;
  return ((Math.round(b) % 360) + 360) % 360;
}

function normalizeDistanceMeters(distanceMeters) {
  const d = Number(distanceMeters);
  if (!Number.isFinite(d) || d < 0) return 0;
  return Math.round(d);
}

function formatDistance(distanceMeters) {
  const d = normalizeDistanceMeters(distanceMeters);
  if (d >= 1000) {
    const km = d / 1000;
    return `${km % 1 === 0 ? km.toFixed(0) : km.toFixed(1)} kilometers`;
  }
  return `${d} meters`;
}

function normalizeAlertLevel(alertLevel) {
  if (alertLevel === 'TRAP' || alertLevel === 'WARNING' || alertLevel === 'UNKNOWN') {
    return alertLevel;
  }
  if (alertLevel === 'SAFE') return 'SAFE';
  return 'UNKNOWN';
}

function buildMessage(alertLevel, nextBearing, distanceMeters) {
  const level = normalizeAlertLevel(alertLevel);
  const bearing = normalizeBearing(nextBearing);
  const distanceText = formatDistance(distanceMeters);

  if (level === 'TRAP') {
    return `Danger. Steep ravine trap ahead. Turn to bearing ${bearing} degrees, ${distanceText} to safe exit.`;
  }

  if (level === 'WARNING') {
    return `Warning. Fire or embers nearby. Proceed to bearing ${bearing} degrees, ${distanceText} to safer ground.`;
  }

  if (level === 'UNKNOWN') {
    return `Route safety unverified. Do not proceed on this bearing without confirming a safe escape route. Bearing ${bearing} degrees, ${distanceText} to nearest designated exit.`;
  }

  return `Route clear. Continue to bearing ${bearing} degrees, ${distanceText} to safe exit.`;
}

function vibrationPatternForLevel(alertLevel) {
  const level = normalizeAlertLevel(alertLevel);
  if (level === 'TRAP') {
    // Urgent pulse
    return [800, 200, 800, 200, 1200];
  }
  if (level === 'WARNING' || level === 'UNKNOWN') {
    return [300, 150, 300];
  }
  // SAFE: short confirmation pulse (non-intrusive)
  return [120];
}

function speak(text, { rate = 1, pitch = 1, volume = 1 } = {}) {
  if (!canSpeak()) return { spoken: false, reason: 'speech_synthesis_unavailable' };

  const synth = window.speechSynthesis;
  // Cancel overlapping utterances first.
  try {
    synth.cancel();
  } catch {
    // Ignore; some browsers may throw if not ready.
  }

  const utterance = new window.SpeechSynthesisUtterance(text);
  utterance.rate = rate;
  utterance.pitch = pitch;
  utterance.volume = volume;
  utterance.lang = 'en-IN';

  // Prefer a local/offline voice when available (best-effort).
  try {
    const voices = synth.getVoices?.() ?? [];
    const preferred =
      voices.find((v) => /en[-_]?IN/i.test(v.lang) && v.localService) ||
      voices.find((v) => /^en/i.test(v.lang) && v.localService) ||
      voices.find((v) => /en[-_]?IN/i.test(v.lang)) ||
      voices.find((v) => /^en/i.test(v.lang));
    if (preferred) utterance.voice = preferred;
  } catch {
    // Ignore voice selection errors; browser default is fine.
  }

  synth.speak(utterance);
  return { spoken: true };
}

/**
 * Trigger haptic + voice guidance for a ranger.
 *
 * @param {'SAFE'|'WARNING'|'TRAP'} alertLevel
 * @param {number} nextBearing
 * @param {number} distanceMeters
 * @param {{ speak?: boolean, vibrate?: boolean }} [options]
 * @returns {{ alertLevel: string, message: string, vibrated: boolean, spoken: boolean }}
 */
export function triggerRangerAlert(alertLevel, nextBearing, distanceMeters, options = {}) {
  const level = normalizeAlertLevel(alertLevel);
  const message = buildMessage(level, nextBearing, distanceMeters);

  const shouldVibrate = options.vibrate !== false;
  const shouldSpeak = options.speak !== false;

  let vibrated = false;
  if (shouldVibrate && canVibrate()) {
    try {
      vibrated = Boolean(navigator.vibrate(vibrationPatternForLevel(level)));
    } catch {
      vibrated = false;
    }
  }

  let spoken = false;
  if (shouldSpeak) {
    const res = speak(message, {
      rate: level === 'TRAP' ? 1.05 : 1.0,
      pitch: 1.0,
      volume: 1.0,
    });
    spoken = Boolean(res?.spoken);
  }

  return {
    alertLevel: level,
    message,
    vibrated,
    spoken,
  };
}

export const _alertsInternals = {
  buildMessage,
  vibrationPatternForLevel,
  normalizeBearing,
  normalizeDistanceMeters,
  normalizeAlertLevel,
};
