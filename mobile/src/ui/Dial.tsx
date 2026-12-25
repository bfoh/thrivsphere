import * as React from "react";
import { Linking } from "react-native";
import { Button, Notice } from "./kit";

/** Some helplines are written "Text SHOUT to 85258" rather than as a number. */
export const isText = (number: string) => number.startsWith("Text ");
const asked = (number: string) => (isText(number) ? number : `Call ${number}`);

/** For when a tap on a number leads nowhere: a tablet, or a phone with no SIM. */
export const cannotDial = (number: string) => `This device can't ${isText(number) ? "send texts" : "make calls"}. ${asked(number)} from a phone.`;

/** Calls or texts a number, and says so when this device can't. */
export function Dial({ number, label = asked(number), tone = "plain" }: { number: string; label?: string; tone?: React.ComponentProps<typeof Button>["tone"] }) {
  const [cannot, setCannot] = React.useState(false);
  const to = `${isText(number) ? "sms" : "tel"}:${number.replace(/[^\d+]/g, "")}`;
  return (
    <>
      <Button label={label} icon={isText(number) ? "message" : "phone"} tone={tone} onPress={() => void Linking.openURL(to).then(() => setCannot(false), () => setCannot(true))} />
      {cannot && <Notice>{cannotDial(number)}</Notice>}
    </>
  );
}
