import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TRAP_FIELD, trapFilled, trapMessage } from "./form-trap";

const form = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};

describe("the hidden box on public forms", () => {
  it("lets through a form whose browser filled in a company", () => {
    assert.equal(trapFilled(form({ name: "Ama", company: "Example Ltd", [TRAP_FIELD]: "" })), false);
    assert.equal(trapFilled(form({ name: "Ama" })), false);
  });

  it("catches one where the hidden box itself is filled in", () => {
    assert.equal(trapFilled(form({ [TRAP_FIELD]: "x" })), true);
  });

  it("has a name autofill does not recognise", () => {
    assert.doesNotMatch(TRAP_FIELD, /company|organi|name|mail|phone|tel|address|city|country|post|zip|url|web|title|user/i);
  });

  it("never says it was received", () => {
    assert.match(trapMessage("email us"), /wasn't sent.*email us/);
    assert.doesNotMatch(trapMessage(), /received|thank/i);
  });
});
