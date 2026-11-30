const storageKey = 'catspirits-tracking-lines';
const listeners = new Set<() => void>();
let enabled = true;
try {
  if (typeof window !== 'undefined') enabled = window.localStorage.getItem(storageKey) !== 'off';
} catch { /* Storage can be unavailable in private browsing. */ }

export const trackingLinesEnabled = (): boolean => enabled;

export function setTrackingLinesEnabled(value: boolean): void {
  if (enabled === value) return;
  enabled = value;
  try { window.localStorage.setItem(storageKey, value ? 'on' : 'off'); } catch { /* Use the session preference. */ }
  for (const listener of listeners) listener();
}

export function onTrackingLinesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
