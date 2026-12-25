/**
 * Whether the person signed in now proved who they are by signing in, on this
 * phone, since the app was opened. Anyone Clerk merely remembers has not, however
 * late it remembers them, and is asked for a face, fingerprint or code.
 */
const proof = { given: false };
export const proved = () => proof.given;
export const setProved = (given: boolean) => void (proof.given = given);

/** Finish signing in, having just been given the right password or code. */
export async function finish(signIn: () => Promise<{ error: unknown }>): Promise<{ error: unknown }> {
  setProved(true);
  try {
    const answer = await signIn();
    if (answer.error) setProved(false);
    return answer;
  } catch (err) {
    setProved(false);
    throw err;
  }
}
