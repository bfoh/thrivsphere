import { z } from "zod";
import { lessonsRead } from "../training/compile";
import { defineTool } from "./types";

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Read one written method in full. An AI employee's standing instructions list its methods by
 * title only; this returns the steps. It reads the wording its own version was made with, so a
 * method that is being reworded does not change under a task that has already started.
 */
export const getProcedure = defineTool({
  key: "get_procedure",
  label: "Read a written method",
  did: "Read a written method.",
  explains: "Lets it read, in full, a method it has been taught. Its instructions list the methods by title.",
  description: "Returns one of your written methods in full. Give its title exactly as your instructions list it. Follow the method when the task is the kind it covers.",
  input: z.object({ title: z.string().trim().min(1).max(200) }),
  reads: ["lessons"],
  changes: "nothing",
  loosest: "auto",
  limitPerTask: 5,
  everyone: true,
  async run({ db, version }, input) {
    const methods = await lessonsRead(db, version.lessonRefs, "method");
    const method = methods.find((m) => same(m.title, input.title));
    if (!method) return { ok: false, code: "no_such_method", text: methods.length ? `There is no method with that title. Yours are: ${methods.map((m) => m.title).join("; ")}.` : "You have no written methods." };
    return { ok: true, text: `Method: ${method.title}\n\n${method.body}` };
  },
});
