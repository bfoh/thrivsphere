import { useSignUp } from "@clerk/expo";
import * as React from "react";
import { clerkWords } from "@/lib/clerk-words";
import { STAND_IN } from "@/lib/config";
import { finish as prove } from "@/lib/proof";
import { Button, Field, Notice, Page, TextButton, Words } from "@/ui/kit";
import { Social } from "@/ui/Social";

export default function SignUp() {
  if (__DEV__ && STAND_IN) return <Page back><Words>Go back and choose a made-up person.</Words></Page>;
  return <Form />;
}

function Form() {
  const { signUp } = useSignUp();
  const [sent, setSent] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);

  const attempt = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (err) {
      setProblem(clerkWords(err));
    } finally {
      setBusy(false);
    }
  };
  const must = async (answer: Promise<{ error: unknown }>) => {
    const { error } = await answer;
    if (error) throw error;
  };
  const start = () =>
    attempt(async () => {
      await must(signUp.password({ emailAddress: email.trim(), password }));
      await must(signUp.verifications.sendEmailCode());
      setSent(true);
    });
  const finish = () =>
    attempt(async () => {
      await must(signUp.verifications.verifyEmailCode({ code: code.trim() }));
      if (signUp.status !== "complete") throw new Error("unfinished");
      await must(prove(() => signUp.finalize()));
    });

  if (sent)
    return (
      <Page back>
        <Words kind="title">Check your email</Words>
        <Words>We've sent a six-digit code to {email.trim()}.</Words>
        <Field label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} autoFocus onSubmitEditing={() => void finish()} />
        {problem && <Notice>{problem}</Notice>}
        <Button label="Create my account" busy={busy} disabled={code.trim().length < 6} onPress={() => void finish()} />
        <TextButton label="Send a new code" disabled={busy} onPress={() => void attempt(() => must(signUp.verifications.sendEmailCode()))} />
        <TextButton label="Change my email address" disabled={busy} onPress={() => setSent(false)} />
      </Page>
    );

  return (
    <Page back>
      <Words kind="title">Create an account</Words>
      <Words>Next you'll confirm you're 18 or over and read how we keep things confidential.</Words>
      <Social joining />
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="username" returnKeyType="next" />
      <Field label="Password, at least 8 characters" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword" onSubmitEditing={() => void start()} />
      {problem && <Notice>{problem}</Notice>}
      <Button label="Continue" busy={busy} disabled={!email.trim() || password.length < 8} onPress={() => void start()} />
    </Page>
  );
}
