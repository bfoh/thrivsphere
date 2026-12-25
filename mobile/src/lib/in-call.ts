/** Counts the calls on screen, so nothing covers or interrupts one. */
const calls = { now: 0 };
export const inCall = () => calls.now > 0;
export function callStarted() {
  calls.now++;
  return () => void calls.now--;
}
