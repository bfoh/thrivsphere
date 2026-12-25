import * as React from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { openBrowserAsync } from "expo-web-browser";
import { SITE } from "@/lib/config";
import { colour, font, round } from "@/lib/theme";
import { Icon, type IconName } from "./Icon";
import { Words } from "./kit";
import { Tag } from "./Tag";

export const openPage = (path: string) => void openBrowserAsync(`${SITE}${path}`);

export function ErrorLine({ children }: { children?: string | null }) {
  return children ? <Words kind="small" accessibilityLiveRegion="polite" style={{ color: colour.danger }}>{children}</Words> : null;
}

/** A tick box and its words, all of it one target. */
export function Check({ label, on, set, error, children }: { label: string; on: boolean; set: (on: boolean) => void; error?: string; children?: React.ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={error ? `${label} ${error}` : label} onPress={() => set(!on)} style={({ pressed }) => [form.row, on && form.rowOn, pressed && { opacity: 0.7 }]}>
        <View style={[form.box, on && form.boxOn]}>{on && <Icon name="tick" size={18} color={colour.white} />}</View>
        <Words style={{ flex: 1 }}>{label}</Words>
      </Pressable>
      {children}
      <ErrorLine>{error}</ErrorLine>
    </View>
  );
}

/** One answer from a short list. */
export function Choice({ label, options, value, set, error }: { label: string; options: readonly { value: string; label: string }[]; value: string; set: (v: string) => void; error?: string }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 8 }}>
      <Words kind="label">{label}</Words>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={o.label} onPress={() => set(o.value)} style={({ pressed }) => [form.row, on && form.rowOn, pressed && { opacity: 0.7 }]}>
            <View style={[form.box, form.round, on && { borderColor: colour.link }]}>{on && <View style={form.dot} />}</View>
            <Words style={{ flex: 1 }}>{o.label}</Words>
          </Pressable>
        );
      })}
      <ErrorLine>{error}</ErrorLine>
    </View>
  );
}

export function Chip({ label, on, press, name, many = false }: { label: string; on: boolean; press: () => void; name?: string; many?: boolean }) {
  return (
    <Pressable accessibilityRole={many ? "checkbox" : "radio"} accessibilityState={{ checked: on }} accessibilityLabel={name ?? label} onPress={press} style={({ pressed }) => [form.chip, on && form.chipOn, pressed && { opacity: 0.7 }]}>
      <Words kind="label" style={{ color: on ? colour.white : colour.navy, textAlign: "center" }}>{label}</Words>
    </Pressable>
  );
}

export const Chips = ({ children }: { children: React.ReactNode }) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;

/** A whole number from 0 to 10. Tapping the chosen one again takes it back. */
export function Rating({ label, hint, low, high, value, set, error }: { label: string; hint?: string; low?: string; high?: string; value: string; set: (v: string) => void; error?: string }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 8 }}>
      <Words kind="label">{label}</Words>
      {hint && <Words kind="small">{hint}</Words>}
      <Chips>
        {Array.from({ length: 11 }, (_, n) => String(n)).map((n) => <Chip key={n} label={n} name={`${n} out of 10`} on={value === n} press={() => set(value === n ? "" : n)} />)}
      </Chips>
      {(low || high) && <Words kind="small">{[low, high].filter(Boolean).join("   ·   ")}</Words>}
      <ErrorLine>{error}</ErrorLine>
    </View>
  );
}

/** Day, month and year as three short boxes: quicker than turning a calendar to a day that is far away. */
export function DateBoxes({ label, set, error }: { label: string; set: (iso: string) => void; error?: string }) {
  const [parts, setParts] = React.useState(["", "", ""]);
  const boxes = React.useRef<(React.ComponentRef<typeof TextInput> | null)[]>([]);
  const change = (i: number, v: string) => {
    const next = parts.map((p, j) => (j === i ? v.replace(/\D/g, "") : p));
    setParts(next);
    const [d, m, y] = next;
    set(d && m && y.length === 4 ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : "");
    if (i < 2 && next[i].length === 2) boxes.current[i + 1]?.focus();
  };
  return (
    <View style={{ gap: 6 }}>
      <Words kind="label">{label}</Words>
      <View style={{ flexDirection: "row", gap: 10 }}>
        {(["Day", "Month", "Year"] as const).map((name, i) => (
          <View key={name} style={{ flex: i === 2 ? 1.5 : 1, gap: 4 }}>
            <Words kind="small">{name}</Words>
            <TextInput
              ref={(r) => void (boxes.current[i] = r)}
              accessibilityLabel={`${label}, ${name.toLowerCase()}`}
              value={parts[i]}
              onChangeText={(v) => change(i, v)}
              keyboardType="number-pad"
              maxLength={i === 2 ? 4 : 2}
              maxFontSizeMultiplier={1.8}
              style={[form.date, error ? { borderColor: colour.danger } : null]}
            />
          </View>
        ))}
      </View>
      <ErrorLine>{error}</ErrorLine>
    </View>
  );
}

const HALF_HOURS = Array.from({ length: 33 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

/** A time of day on the half hour, 06:00 to 22:00, along one line that slides. */
export function TimeOfDay({ label, value, set }: { label: string; value: string; set: (v: string) => void }) {
  const line = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const placed = React.useRef(false);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 7 }}>
      <Words kind="label">{label}</Words>
      <ScrollView ref={line} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginHorizontal: -18 }} contentContainerStyle={{ paddingHorizontal: 18, gap: 8 }}>
        {HALF_HOURS.map((t) => (
          <View
            key={t}
            onLayout={(e) => {
              // Starts with the chosen time in view, then stays where it is put.
              if (t !== value || placed.current) return;
              placed.current = true;
              line.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 70), animated: false });
            }}
          >
            <Chip label={t} on={t === value} press={() => set(t)} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** A line that opens another screen. */
export function Row({ icon, label, note, press, outside = false, tag, look = "look" }: { icon?: IconName; label: string; note?: string; press: () => void; outside?: boolean; tag?: string | false | null; look?: "look" | "danger" }) {
  return (
    <Pressable accessibilityRole={outside ? "link" : "button"} accessibilityLabel={[label, tag, note].filter(Boolean).join(". ")} accessibilityHint={outside ? "Opens thrivsphere.org" : undefined} onPress={press} style={({ pressed }) => [form.link, pressed && { opacity: 0.55 }]}>
      {icon && <Icon name={icon} color={colour.link} />}
      <View style={{ flex: 1 }}>
        <Words kind="label" style={{ fontSize: 15.5, lineHeight: 22 }}>{label}</Words>
        {note && <Words kind="small">{note}</Words>}
        {tag && <Tag tone={look}>{tag}</Tag>}
      </View>
      <Icon name={outside ? "out" : "next"} size={18} color={colour.navySoft} />
    </Pressable>
  );
}

/** A label and a value side by side, read out as one. */
export function Fact({ label, children }: { label: string; children: string }) {
  return (
    <View accessible style={{ flexDirection: "row", gap: 12 }}>
      <Words kind="small" style={{ width: 74 }}>{label}</Words>
      <Words kind="label" style={{ flex: 1 }}>{children}</Words>
    </View>
  );
}

type Slot = { iso: string; time: string; practitionerIds?: string[] };
export type Groups = { date: string; label: string; slots: Slot[] }[];
export type Chosen = { startsAt: string; practitionerId: string; when: string; withWhom: string | null };

/** Who, then which day, then what time. The chosen time is said back in full by the screen. */
export function TimePicker({ groups, practitioners = [], chosen, choose }: { groups: Groups; practitioners?: { id: string; name: string }[]; chosen: Chosen | null; choose: (c: Chosen | null) => void }) {
  const [who, setWho] = React.useState("");
  const [picked, setPicked] = React.useState<string | null>(null);
  const days = React.useMemo(
    () => (who ? groups.map((g) => ({ ...g, slots: g.slots.filter((s) => !s.practitionerIds || s.practitionerIds.includes(who)) })).filter((g) => g.slots.length) : groups),
    [groups, who]
  );
  const name = practitioners.find((p) => p.id === who)?.name ?? null;
  const day = days.find((d) => d.date === picked) ?? days[0];

  return (
    <View style={{ gap: 20 }}>
      {practitioners.length > 0 && (
        <View accessibilityRole="radiogroup" accessibilityLabel="Practitioner" style={{ gap: 9 }}>
          <Words kind="heading">Who with</Words>
          <Chips>
            {[{ id: "", name: "First available" }, ...practitioners].map((p) => (
              <Chip key={p.id} label={p.name} on={p.id === who} press={() => {
                setWho(p.id);
                choose(null);
              }} />
            ))}
          </Chips>
        </View>
      )}
      {!day ? (
        <Words>{name ? `${name} has no times available in the next few weeks.` : "There are no times available right now."}</Words>
      ) : (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="Day" style={{ gap: 9 }}>
            <Words kind="heading">Which day</Words>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
              {days.map((d) => {
                const [weekday, date, month] = d.label.split(" ");
                return (
                  <Chip key={d.date} label={`${weekday.slice(0, 3)}\n${date} ${month.slice(0, 3)}`} name={d.label} on={d === day} press={() => {
                    setPicked(d.date);
                    choose(null);
                  }} />
                );
              })}
            </ScrollView>
          </View>
          <View accessibilityRole="radiogroup" accessibilityLabel={`Time on ${day.label}`} style={{ gap: 9 }}>
            <Words kind="heading">{day.label}</Words>
            <Chips>
              {day.slots.map((s) => <Chip key={s.iso} label={s.time} on={chosen?.startsAt === s.iso} press={() => choose({ startsAt: s.iso, practitionerId: who, when: `${day.label}, ${s.time}`, withWhom: name })} />)}
            </Chips>
            <Words kind="small">Times are shown in UK time.</Words>
          </View>
        </>
      )}
    </View>
  );
}

const form = StyleSheet.create({
  row: { minHeight: 52, flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 13, paddingHorizontal: 14, borderRadius: round.field, borderWidth: 1, borderColor: "rgba(31,58,95,0.24)", backgroundColor: colour.white },
  rowOn: { borderColor: colour.link, backgroundColor: colour.tealWash },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: "#6d7d92", alignItems: "center", justifyContent: "center", backgroundColor: colour.white },
  boxOn: { backgroundColor: colour.link, borderColor: colour.link },
  round: { borderRadius: 12 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colour.link },
  chip: { minHeight: 46, minWidth: 48, paddingHorizontal: 15, paddingVertical: 8, borderRadius: 14, borderWidth: 1, borderColor: "rgba(31,58,95,0.3)", backgroundColor: colour.white, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: colour.navy, borderColor: colour.navy },
  date: { minHeight: 52, borderRadius: round.field, borderWidth: 1, borderColor: "rgba(31,58,95,0.45)", backgroundColor: colour.white, paddingHorizontal: 14, fontFamily: font.body, fontSize: 17, color: colour.ink },
  link: { minHeight: 52, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 14 },
});
