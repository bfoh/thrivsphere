import { test } from "node:test";
import assert from "node:assert/strict";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { errorName } from "./error-name";

test("a failed query is named without the words it was saving", () => {
  const err = new DrizzleQueryError("insert into t values ($1)", ["private words"], Object.assign(new Error("private words"), { code: "23505" }));
  assert.match(err.message, /private words/);
  assert.doesNotMatch(errorName(err), /private/);
  assert.match(errorName(err), /23505/);
  assert.equal(errorName("private words"), "error");
});
