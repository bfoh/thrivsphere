import * as React from "react";
import { View } from "react-native";
import type { InputField, Item, ScalarField } from "../../../src/lib/forms/types";
import { colour } from "@/lib/theme";
import { groupsIn, shows, tick, type Raw, type Template } from "@/lib/worksheet";
import { Check, Choice, Chip, Chips, Rating, openPage } from "./forms";
import { Card, ErrorLine, Field, TextButton, Words } from "./kit";

type Set = (name: string, values: string[]) => void;
type Props = { raw: Raw; set?: Set; errors: Record<string, string> };

/** A worksheet to fill in or, without `set`, the answers that were sent. */
export function Sheet({ template, raw, set, errors = {} }: { template: Template; raw: Raw; set?: Set; errors?: Record<string, string> }) {
  return (
    <>
      {template.sections.map((s) => {
        const items = s.items.filter((i) => shows(i.showWhen, raw));
        if (!items.length) return null;
        return (
          <Card key={s.id} style={{ gap: 18 }}>
            <View style={{ gap: 6 }}>
              <Words kind="heading">{s.title}</Words>
              {s.intro && <Words>{s.intro}</Words>}
            </View>
            {items.map((i) => <One key={i.id} item={i} raw={raw} set={set} errors={errors} />)}
          </Card>
        );
      })}
      {template.closing && <Words kind="label">{template.closing}</Words>}
    </>
  );
}

function One({ item, ...p }: Props & { item: Item }) {
  if (item.kind === "info")
    return (
      <View style={[{ gap: 8 }, item.tone && item.tone !== "plain" ? { padding: 14, borderRadius: 12, backgroundColor: item.tone === "safety" ? colour.navy : colour.tealWash } : null]}>
        {item.title && <Words kind="label" style={item.tone === "safety" && { color: colour.goldLight }}>{item.title}</Words>}
        {item.body.map((b) => <Words key={b} style={item.tone === "safety" && { color: colour.white }}>{b}</Words>)}
      </View>
    );
  if (item.kind === "table")
    return (
      <View style={{ gap: 10 }}>
        {item.rows.map(([a, b]) => (
          <View key={a} accessible style={{ borderLeftWidth: 3, borderLeftColor: colour.teal, paddingLeft: 12 }}>
            <Words kind="label">{a}</Words>
            <Words>{b}</Words>
          </View>
        ))}
        {item.caption && <Words kind="small">{item.caption}</Words>}
      </View>
    );
  if (item.kind === "repeat") return <Repeat field={item} {...p} />;
  if (item.kind === "tasks") return <Elsewhere label={item.label} />;
  if (item.kind === "checkboxes") {
    const now = p.raw[item.id] ?? [];
    if (!p.set) return <Given label={item.label} value={item.options.filter((o) => now.includes(o.value)).map((o) => o.label).join(", ")} />;
    const set = (v: string) => p.set!(item.id, tick(now, v, item.exclusive));
    // Single words sit side by side; anything longer needs a line of its own.
    const short = item.options.every((o) => o.label.length <= 16);
    return (
      <View style={{ gap: 9 }}>
        <Words kind="label">{item.label}</Words>
        {item.hint && <Words kind="small">{item.hint}</Words>}
        {short ? (
          <Chips>{item.options.map((o) => <Chip key={o.value} many label={o.label} on={now.includes(o.value)} press={() => set(o.value)} />)}</Chips>
        ) : (
          item.options.map((o) => <Check key={o.value} label={o.label} on={now.includes(o.value)} set={() => set(o.value)} />)
        )}
        <ErrorLine>{p.errors[item.id]}</ErrorLine>
      </View>
    );
  }
  return <Scalar field={item} name={item.id} {...p} />;
}

function Scalar({ field, name, raw, set, errors }: Props & { field: ScalarField; name: string }) {
  const value = raw[name]?.[0] ?? "";
  const change = (v: string) => set?.(name, v ? [v] : []);
  const error = errors[name];
  if (!set) return <Given label={field.label} value={field.kind === "choice" ? (field.options.find((o) => o.value === value)?.label ?? "") : field.kind === "rating" && value ? `${value} out of 10` : value} />;
  if (field.kind === "rating") return <Rating label={field.label} hint={field.hint} low={field.minLabel === "0" ? undefined : field.minLabel} high={field.maxLabel === "10" ? undefined : field.maxLabel} value={value} set={change} error={error} />;
  if (field.kind === "choice") return <Choice label={field.label} options={field.options} value={value} set={change} error={error} />;
  if (field.kind === "text" || field.kind === "textarea")
    return <Field label={field.label} hint={field.hint} value={value} onChangeText={change} error={error} maxLength={field.maxLength ?? (field.kind === "text" ? 300 : 4000)} multiline={field.kind === "textarea"} placeholder={field.placeholder} />;
  return <Elsewhere label={field.label} />;
}

function Repeat({ field, ...p }: Props & { field: Extract<InputField, { kind: "repeat" }> }) {
  const [count, setCount] = React.useState(() => Math.min(field.maxItems, groupsIn(p.raw, field.id)));
  return (
    <View style={{ gap: 20 }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ gap: 14, borderLeftWidth: 3, borderLeftColor: colour.sage, paddingLeft: 14 }}>
          <Words kind="label">{field.itemLabel} {i + 1}</Words>
          {field.fields.map((f) => <Scalar key={f.id} field={f} name={`${field.id}.${i}.${f.id}`} {...p} />)}
        </View>
      ))}
      {p.set && count < field.maxItems && <TextButton label={`Add another ${field.itemLabel.toLowerCase()}`} onPress={() => setCount((n) => n + 1)} />}
    </View>
  );
}

function Given({ label, value }: { label: string; value: string }) {
  return (
    <View accessible style={{ gap: 2 }}>
      <Words kind="label">{label}</Words>
      <Words style={!value && { color: colour.navySoft }}>{value || "Not answered"}</Words>
    </View>
  );
}

/** A kind of question a newer worksheet has and this version of the app doesn't know. */
function Elsewhere({ label }: { label: string }) {
  return (
    <View>
      <Words kind="label">{label}</Words>
      <TextButton label="Answer this one on thrivsphere.org" onPress={() => openPage("/portal/worksheets")} />
    </View>
  );
}
