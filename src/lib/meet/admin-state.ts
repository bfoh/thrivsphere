/** Form results on the Meetings page. */
export type MeetFormState = { status: "idle" | "ok" | "error"; message: string; path?: string };
export const initialMeetFormState: MeetFormState = { status: "idle", message: "" };

/** One test of the video services. `ok` is null when there was nothing to test. */
export type Check = { name: string; ok: boolean | null; detail: string; ms?: number };
