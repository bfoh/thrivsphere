/** Form results on the Meetings page. */
export type MeetFormState = { status: "idle" | "ok" | "error"; message: string; path?: string };
export const initialMeetFormState: MeetFormState = { status: "idle", message: "" };
