import type { Metadata } from "next";
import { PolicyPage } from "@/components/PolicyPage";
import { policyMetadata } from "@/lib/seo";

export const metadata: Metadata = policyMetadata("review-policy");

export default function Page() {
  return <PolicyPage slug="review-policy" />;
}
