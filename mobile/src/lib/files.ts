import { Directory, File, Paths } from "expo-file-system";
import * as React from "react";
import { API } from "./config";
import { DEVICE } from "@/lib/device";
import { useSession } from "./session";

const folder = () => new Directory(Paths.cache, "opened");

/** Nothing a client opened stays in the app: cleared as it starts, on signing out, and before the next one. */
export function forgetFiles() {
  try {
    const d = folder();
    if (d.exists) d.delete();
  } catch {
    // Tried again next time.
  }
}

/** Fetches one file with the person's own pass and hands it to the phone to show. */
export function useOpenFile() {
  const { token } = useSession();
  const [opening, setOpening] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const open = async (path: string, name: string, mimeType: string) => {
    if (opening) return;
    setOpening(path);
    setError(null);
    try {
      forgetFiles();
      const d = folder();
      d.create({ intermediates: true });
      const safe = name.replace(/[^\p{L}\p{N} ._()-]/gu, "_").replace(/^\.+/, "").slice(-120) || "file";
      const file = await File.downloadFileAsync(`${API}${path}`, new File(d, safe), { headers: { Authorization: `Bearer ${await token(true)}` } });
      if (await file.canPreview({ mimeType })) await file.preview({ title: safe, mimeType });
      else setError(`There's no app on this ${DEVICE} that can open this kind of file. You can open it on thrivsphere.org instead.`);
    } catch {
      setError("We couldn't open that just now. Check your internet connection and try again.");
    }
    setOpening(null);
  };
  return { open, opening, error };
}
