import { router } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";
import { Button, Words } from "./kit";

/** Where a session is held, as the website tells it: src/lib/mobile/api.ts. */
export type Place = { meeting: string } | { url: string } | null;

export function Join({ place, label = "Join session", which, quiet = false }: { place: Place; label?: string; which?: string; quiet?: boolean }) {
  if (!place) return <Words kind="small">Your joining link will appear here before the session.</Words>;
  return (
    <Button
      label={label}
      name={which && `${label}, ${which}`}
      icon="camera"
      tone={quiet ? "plain" : "gold"}
      hint={"url" in place ? "Opens your browser" : undefined}
      onPress={() => ("meeting" in place ? router.push({ pathname: "/call/[id]", params: { id: place.meeting } }) : void openBrowserAsync(place.url))}
    />
  );
}
