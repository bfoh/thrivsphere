import { NOTICE_PERIOD } from "@/lib/allocation";
import { brand } from "@/data/site";

/** What closing an account would mean for this person, today. */
export type Closing = {
  /** Sessions still to come. */
  booked: number;
  /** Of those, the ones too close to be given back. */
  late: number;
  /** Paid sessions they would lose, counting any that cancelling gives back. */
  prepaid: number;
  /** They have a review on the public website. */
  review: boolean;
};

export const CLOSE_TITLE = "Delete your account";
export const CLOSE_AGREE = "I understand that my sign-in will be deleted and I can't undo this.";
export const CLOSE_DONE = "Your account is closed and your sign-in is being deleted. We won't email you or send you notifications again.";
export const CLOSED = "This account is closed. Please contact us if that seems wrong.";

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Read before anyone agrees, on the website and in the app alike. */
export function closingWords(c: Closing): { warnings: string[]; facts: { heading: string; text: string }[] } {
  const warnings: string[] = [];
  if (c.booked > 0)
    warnings.push(
      `You have ${n(c.booked, "booked session")}. ${c.booked === 1 ? "It" : "They"} will be cancelled.` +
        (c.late > 0 ? ` ${c.late === c.booked ? (c.late === 1 ? "It is" : "They are") : `${c.late} of them ${c.late === 1 ? "is" : "are"}`} less than ${NOTICE_PERIOD} away, so ${c.late === 1 ? "it counts" : "they count"} as used.` : "")
    );
  if (c.prepaid > 0)
    warnings.push(`You have ${n(c.prepaid, "prepaid session")} left. You won't be able to use ${c.prepaid === 1 ? "it" : "them"} after this. If you'd like to ask for a refund, please message us before you delete your account.`);
  if (c.review) warnings.push("You have a review on our website. If you'd like it taken down, do that under Appointments first, because you won't be able to afterwards.");
  return {
    warnings,
    facts: [
      { heading: "What goes", text: "Your sign-in is deleted for good. You won't be able to open this account, its messages or its documents again." },
      { heading: "What stops", text: "We stop all emails and notifications to you straight away." },
      { heading: "What we keep", text: `Your care record, for as long as our Records Retention Policy says. After that it is securely deleted. To ask about it, or to ask for a copy, email ${brand.email}.` },
    ],
  };
}
