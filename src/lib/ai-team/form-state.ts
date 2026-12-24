/** What an AI team form or button gets back when it could not do what was asked. Kept out of the "use server" module. */
export type AiTeamFormState = { status: "idle" | "error"; message: string };
export const initialAiTeamState: AiTeamFormState = { status: "idle", message: "" };
