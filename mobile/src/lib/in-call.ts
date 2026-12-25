/** Counts the calls on screen, so nothing covers or interrupts one. */
const calls = { now: 0 };
const waiting = new Set<() => void>();
export const inCall = () => calls.now > 0;
export function callStarted() {
  calls.now++;
  return () => {
    calls.now--;
    if (!inCall()) waiting.forEach((go) => go());
  };
}
/** Told each time the last call on screen ends. */
export function onCallEnd(go: () => void) {
  waiting.add(go);
  return () => void waiting.delete(go);
}
