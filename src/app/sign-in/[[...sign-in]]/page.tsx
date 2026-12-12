import type { Metadata } from "next";
import { SignIn } from "@clerk/nextjs";
import { AuthShell } from "@/components/AuthShell";
import { meetingToReturnTo } from "@/lib/meet/return-to";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ redirect_url?: string | string[] }> }) {
  const meeting = meetingToReturnTo((await searchParams).redirect_url);
  return (
    <AuthShell
      title="Sign in to ThriveSphere"
      intro="Your sessions, appointments and messages live here. Nothing personal is ever sent by ordinary email."
    >
      <SignIn forceRedirectUrl={meeting ?? "/portal"} signUpUrl="/sign-up" />
    </AuthShell>
  );
}
