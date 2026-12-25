import type { AiMediaChecks } from "@/db/schema/ai-media";

/** What the check of the words on screen found, in plain words. It never says more than the check can know. */
export function ScreenWords({ found }: { found: NonNullable<AiMediaChecks["words"]> }) {
  const list = { margin: "4px 0 0", paddingLeft: 20 } as const;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <p style={{ margin: 0 }}>
        {found.extra.length || found.missing.length ? "These differ from the script. Look at each one in the video." : "Every line read on screen is in the script, and every line the script puts on screen was seen."} An AI read {found.stills} stills, one for each second.
        It can misread a word.
      </p>
      {found.extra.length > 0 && (
        <div>
          <strong>On screen, but not in the script:</strong>
          <ul style={list}>
            {found.extra.map((line) => (
              <li key={`${line.second} ${line.text}`} style={{ overflowWrap: "anywhere" }}>
                “{line.text}”, at about {line.second} {line.second === 1 ? "second" : "seconds"}
              </li>
            ))}
          </ul>
        </div>
      )}
      {found.missing.length > 0 && (
        <div>
          <strong>In the script, but not seen on screen:</strong>
          <ul style={list}>
            {found.missing.map((line) => (
              <li key={line} style={{ overflowWrap: "anywhere" }}>
                “{line}”
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
