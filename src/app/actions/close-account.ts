"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { BookingState } from "@/lib/booking-state";
import { closeAccount } from "@/lib/close-account";
import { CLOSED, CLOSE_DONE } from "@/lib/close-account-words";
import { rateLimited } from "@/lib/rate-limit";
import { getCurrentActor } from "@/lib/session";

/** A client deleting their own account, from the website or the phone app. */
export async function closeOwnAccount(_prev: BookingState, formData: FormData): Promise<BookingState> {
  const actor = await getCurrentActor();
  if (!actor) return { status: "error", message: "Please sign in again." };
  if (actor.status !== "active") return { status: "error", message: CLOSED };
  // A colleague's account may hold other people's records, so a founder removes it.
  if (actor.role !== "client") return { status: "error", message: "Staff accounts are removed by a founder, under Staff." };
  if (formData.get("agree") !== "on") return { status: "error", message: "Please tick the box to show you understand." };
  if (rateLimited(`close:${actor.userId}`, 5, 60_000)) return { status: "error", message: "Too many tries. Please wait a moment." };

  if (!(await closeAccount(actor.userId))) return { status: "error", message: CLOSED };
  revalidatePath("/admin/appointments");
  if (formData.get("from") === "website") redirect("/account-closed");
  return { status: "ok", message: CLOSE_DONE };
}
