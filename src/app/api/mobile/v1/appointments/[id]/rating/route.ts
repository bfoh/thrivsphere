import { submitRating, withdrawReview } from "@/app/actions/ratings";
import { kindLabel } from "@/lib/allocation";
import { appClient, idFrom, mobileRoute, notFound, sent, submit, type WithId } from "@/lib/mobile/api";
import { getPortalRating } from "@/lib/queries/portal-rating";
import { RATING_LIMITS, clientStatusLine, ratingThanks } from "@/lib/rating-rules";
import { formatAppointment } from "@/lib/slot-groups";

/** A session and the client's rating of it, as on its rate page. */
export const GET = mobileRoute<WithId>(async (_, context) => {
  const { clientId } = await appClient();
  const found = await getPortalRating(clientId, await idFrom(context, "session"));
  if (!found) throw notFound("session");
  const { appt, rating, window, editable, names } = found;
  return {
    what: kindLabel(appt.kind),
    when: formatAppointment(appt.startsAt),
    editable,
    closed: rating || window.ok ? null : window.reason,
    names,
    maxLength: RATING_LIMITS.comment,
    rating: rating && {
      stars: rating.stars,
      comment: rating.comment,
      status: rating.status,
      nameStyle: rating.nameStyle,
      line: clientStatusLine(rating.status, rating.declineReason) + (rating.status === "published" && rating.publicName ? ` Shown as “${rating.publicName}”.` : ""),
      // The help that goes with a worrying comment stays with it.
      help: rating.needsAttention ? ratingThanks(false, true) : null,
    },
  };
});

export const POST = mobileRoute<WithId>(async (request, context) => {
  await appClient();
  const appointmentId = await idFrom(context, "session");
  const { withdraw, ...values } = await sent(request);
  return submit(withdraw === true ? withdrawReview : submitRating, { ...values, appointmentId });
});
