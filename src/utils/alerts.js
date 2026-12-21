// [MEMBER 2] Multi-Sensory Alerts (Vibration + Offline Voice Synthesis)

export function triggerAlert(dangerLevel, message) {
  if (typeof navigator !== 'undefined' && navigator.vibrate) {
    if (dangerLevel === 'TRAP') {
      navigator.vibrate([800, 200, 800, 200, 1200]);
    } else if (dangerLevel === 'WARNING') {
      navigator.vibrate([300, 150, 300]);
    }
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window && message) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message);
    window.speechSynthesis.speak(utterance);
  }
}
