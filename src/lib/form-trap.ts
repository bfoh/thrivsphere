/**
 * The hidden box on public forms that people never see and form-filling
 * programs often fill in.
 *
 * A phone's own autofill can fill it in too. It used to be called "company",
 * which autofill knows, and anything sent with it was dropped while the person
 * was told it had been received (found 26 December 2026). So its name now means
 * nothing to autofill, and a form caught by it is never reported as received:
 * the person is asked to send it again, and the box is emptied for them.
 */
export const TRAP_FIELD = "leave_blank";

export function trapFilled(fd: FormData): boolean {
  const v = fd.get(TRAP_FIELD);
  return typeof v === "string" && v.trim() !== "";
}

/** What to say when the box was filled in. `otherWay` is how else to reach us, where there is one. */
export function trapMessage(otherWay?: string): string {
  return `That wasn't sent. Please press the button once more.${otherWay ? ` If it still doesn't work, ${otherWay}.` : ""}`;
}
