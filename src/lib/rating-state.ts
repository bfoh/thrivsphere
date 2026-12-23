import type { RatingErrors } from "./rating-rules";

/** The rating form, and the team's vetting buttons. Kept out of the "use server" module. */
export type RatingFormState = {
  status: "idle" | "ok" | "error";
  message: string;
  errors?: RatingErrors;
};

export const initialRatingState: RatingFormState = { status: "idle", message: "" };
