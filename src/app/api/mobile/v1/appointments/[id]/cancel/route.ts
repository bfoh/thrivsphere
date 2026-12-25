import { cancelOwnAppointment } from "@/app/actions/appointments";
import { appClient, idFrom, mobileRoute, submit, type WithId } from "@/lib/mobile/api";

export const POST = mobileRoute<WithId>(async (_, context) => {
  await appClient();
  return submit(cancelOwnAppointment, { appointmentId: await idFrom(context, "appointment") });
});
