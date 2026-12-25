import { useSignIn } from "@clerk/expo";
import * as React from "react";
import { clerkWords } from "@/lib/clerk-words";
import { STAND_IN } from "@/lib/config";
import { finish } from "@/lib/proof";
import { Button, Field, Notice, Page, TextButton, Words } from "@/ui/kit";

/** What the emailed code is for. "device": a phone Clerk hasn't seen before. */
type For = "sign-in" | "device" | "reset";
type Step = { at: "password" } | { at: "code"; why: For } | { at: "new-password" };

export default function SignIn() {
  // Clerk isn't running against the pretend website.
  if (STAND_IN) return <Page back><Words>Go back and choose a made-up person.</Words></Page>;
  return <Form />;
}

function Form() {
  const { signIn } = useSignIn();
  const [step, setStep] = React.useState<Step>({ at: "password" });
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [resent, setResent] = React.useState(false);

  type Answer = { error: unknown };
  /** Do one thing with Clerk at a time, and show its refusal. */
  const attempt = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setResent(false);
    try {
      await work();
    } catch (err) {
      setProblem(clerkWords(err));
    } finally {
      setBusy(false);
    }
  };
  const must = async (answer: Promise<Answer>) => {
    const { error } = await answer;
    if (error) throw error;
  };
  /** Signed in, or on to whatever Clerk still asks for. */
  const carryOn = async () => {
    if (signIn.status === "complete") return must(finish(() => signIn.finalize()));
    if (signIn.status === "needs_client_trust" || signIn.status === "needs_second_factor") {
      if (!signIn.supportedSecondFactors.some((f) => f.strategy === "email_code")) throw { code: "other", message: "This account needs a step the app doesn't have yet. Please sign in on thrivsphere.org." };
      await must(signIn.mfa.sendEmailCode());
      setCode("");
      return setStep({ at: "code", why: "device" });
    }
    if (signIn.status === "needs_new_password") return setStep({ at: "new-password" });
    throw new Error("unfinished");
  };

  const address = email.trim();
  const send = (why: For) =>
    must(
      why === "device" ? signIn.mfa.sendEmailCode() : why === "sign-in" ? signIn.emailCode.sendCode({ emailAddress: address }) : signIn.create({ identifier: address }).then((r) => (r.error ? r : signIn.resetPasswordEmailCode.sendCode()))
    );
  const ask = (why: For) =>
    attempt(async () => {
      if (!address) throw { code: "form_param_format_invalid" };
      await send(why);
      setCode("");
      setStep({ at: "code", why });
    });
  const withPassword = () =>
    attempt(async () => {
      await must(signIn.password({ identifier: address, password }));
      await carryOn();
    });
  const withCode = (why: For) =>
    attempt(async () => {
      const given = { code: code.trim() };
      await must(why === "device" ? signIn.mfa.verifyEmailCode(given) : why === "sign-in" ? signIn.emailCode.verifyCode(given) : signIn.resetPasswordEmailCode.verifyCode(given));
      await carryOn();
    });
  const newPassword = () =>
    attempt(async () => {
      await must(signIn.resetPasswordEmailCode.submitPassword({ password, signOutOfOtherSessions: true }));
      await carryOn();
    });
  const over = () =>
    attempt(async () => {
      await signIn.reset();
      setPassword("");
      setCode("");
      setStep({ at: "password" });
    });

  if (step.at === "code")
    return (
      <Page back>
        <Words kind="title">Check your email</Words>
        <Words>We've sent a six-digit code to {address}.{step.why === "device" ? " We ask for it the first time you sign in on a phone." : ""}</Words>
        <Field label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} autoFocus onSubmitEditing={() => void withCode(step.why)} />
        {problem && <Notice>{problem}</Notice>}
        {resent && <Notice tone="calm">We've sent you a new code.</Notice>}
        <Button label="Continue" busy={busy} disabled={code.trim().length < 6} onPress={() => void withCode(step.why)} />
        <TextButton label="Send a new code" disabled={busy} onPress={() => void attempt(async () => { await send(step.why); setResent(true); })} />
        <TextButton label="Start again" disabled={busy} onPress={() => void over()} />
      </Page>
    );

  if (step.at === "new-password")
    return (
      <Page back>
        <Words kind="title">Choose a new password</Words>
        <Words>You'll be signed out everywhere else.</Words>
        <Field label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" autoCapitalize="none" autoFocus onSubmitEditing={() => void newPassword()} />
        {problem && <Notice>{problem}</Notice>}
        <Button label="Save and sign in" busy={busy} disabled={password.length < 8} onPress={() => void newPassword()} />
      </Page>
    );

  return (
    <Page back>
      <Words kind="title">Sign in</Words>
      <Words>Use the same email and password as on thrivsphere.org.</Words>
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="username" returnKeyType="next" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={() => void withPassword()} />
      {problem && <Notice>{problem}</Notice>}
      <Button label="Sign in" busy={busy} disabled={!address || !password} onPress={() => void withPassword()} />
      <Button label="Email me a code instead" tone="plain" disabled={busy || !address} onPress={() => void ask("sign-in")} />
      <Words kind="small">If you joined with Google, use an emailed code.</Words>
      <TextButton label="I've forgotten my password" disabled={busy} onPress={() => void ask("reset")} />
    </Page>
  );
}
