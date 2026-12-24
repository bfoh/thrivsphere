# Build brief: AI employees for the ThriveSphere back office

> **How to use this file.** Open a new Claude Code session in this repository and say: *Read `docs/ai-workforce/build-prompt.md` and follow it.* It was written on 23 December 2026 from the research in `reports/AI workforce design basis.md`. Everything below this note is addressed to Claude.

## 1. The job

ThriveSphere Wellbeing's founder wants a team of AI employees, powered by Claude, that she runs from the back office of this application. The developer set out five requirements. They are quoted here in the developer's words:

1. AI agents that "act as employees to assist her to run her business", "controlled from the back office".
2. She can "add some more ai employees at will and assign them roles".
3. They can "execute roles and tasks" assigned to them.
4. They can "request for resources and training for tasks which are above their capabilities".
5. They can "be trained to do tasks and assignments given them".

You are asked to research, plan, design and build this, in that order. A first round of research is done and written up (section 5). Your research task is to check it, bring it up to date and fill its gaps. Do not repeat it.

The result to aim for: the founder opens one screen and sees who her AI employees are, what each has done, what is waiting for her, and what it has cost. She can add another in a few minutes and give it a role. Work that an AI employee prepares reaches a named person as a draft, a check or a report. Nothing leaves the business or changes a record until that person has approved the exact thing. An AI employee that is stuck says so and asks for what it needs. When she corrects one, the correction can become a tested, standing rule.

One research finding shapes everything else. Today's models are dependable at single, well-specified drafts, checks and reports. They are weak at long multi-step office work, at reporting honestly on their own results, and at knowing when to ask for help. The measured time saved by assistant tools is modest: roughly 20 to 30 minutes per person per day in UK public-sector trials, mostly self-reported. So the time the founder spends reviewing each item is the cost to design against. A platform that gives her more to review than it saves her has failed, however capable it looks.

## 2. The business and the people

- ThriveSphere Wellbeing is an online, non-clinical wellbeing support service in the UK. The legal entity is 3G AND PAT HEALTHCARE LIMITED, trading as ThriveSphere Wellbeing. The live site is thrivsphere.org and the repository is `bfoh/thrivsphere`.
- Patience Barning T. is the founder and owner (role `founder` in the app). She is not technical. She decides what the business does.
- Lucy John is a registered mental health nurse on the team.
- The person you are talking to is the developer. They build and maintain this platform for Patience, and they carry questions and documents between you and her. Where this brief says "the owner decides", give the question to the developer in a form they can pass on. You do not contact Patience.
- This is a two-person business, and some of the people it serves may be in distress. When two designs would both work, choose the plainer and safer one.

## 3. How to work

### Order

Work in the order research, plan, design, build. Section 10 proposes the phases. Your plan may change them if you give the reason.

### Whose code this is

This codebase is live and belongs to the developer. Follow its existing patterns, and leave code you were not asked to change as it is. The new code for this feature is yours to design well. Keep it in its own folders. Reuse what exists (the access checks, the audit log, the content approval gate, the AI cost ledger, the admin interface kit) instead of writing a second version of any of them.

`AGENTS.md` says this version of Next.js differs from the one you know, and tells you to read the relevant guide in `node_modules/next/dist/docs/` before writing code. Do that for each part of Next.js you touch: route handlers, server actions, cron routes, `src/proxy.ts`, caching.

### Steps that need the developer's yes

Ask, and wait for a clear yes, before each of these. Say in the question exactly what you will do.

- Applying a migration or any data change to the production database. Generating the migration file needs no approval. Running it does.
- Any Claude API call that costs money, including dry runs and evaluation runs. Give an estimated cost and say what the run is for. One approval can cover a named batch of runs.
- Building any tool that lets an AI employee read client contact data or client admin data. The owner's recorded decision comes first (section 6).
- Switching the feature on for staff, and switching on each AI employee for the first time.
- Deleting data of any kind.
- Adding a dependency, or installing a skill from outside the project. Name it and say why.

Some steps are the developer's own to do, because they involve accounts and credentials. Tell them what is needed and why, then wait. These are: creating a workspace, an API key, a webhook endpoint or a spend limit in the Claude Console; adding environment variables in Vercel; signing in anywhere. `.env.local` holds production credentials. Do not open it, print it or commit it. Refer to variables by name only.

### Steps that need no approval

- Reading anything in the repository and the research.
- Writing code, tests and documentation.
- Running the tests, the type check, lint and a build.
- Generating migration files.
- Committing, then merging to `main` and pushing once the tests, type check and lint pass. This is the developer's standing practice. Pushing `main` deploys production.

Because a push deploys, everything in this build ships switched off behind a server-side switch until the developer says to turn it on. Say before you push if a change will look unfinished in production.

### Finishing

Carry each phase to its gate without stopping to check on routine steps. A failing test, a build error, a documentation page that has moved or a timeout is yours to diagnose and work through. Stop before a gate only when you need a decision that this brief gives to the developer or the owner and no other part of the work can go on without it. While a decision is pending, carry on with whatever does not depend on it.

Build what this brief and the approved plan say. If you see something else worth doing, list it at the end of your report instead of doing it.

### Checking your work

Run these before every push:

- Tests: `npx tsx --test 'src/**/*.test.ts'`
- Type check: `npx tsc --noEmit`
- Lint: `npx eslint`
- Build: `npx next build`, and check its exit code.

Signed-in admin pages cannot be opened on localhost, because the local environment uses the live sign-in keys. Check them on thrivsphere.org in the developer's Chrome after a deploy. If the session there has expired, ask the developer to sign in. Do not type a password.

Migrations: `npx drizzle-kit generate --name <name>`, then `npm run db:migrate` after the developer's yes. The latest migration when this was written was `0024_session_ratings.sql`.

## 4. What already exists

Read these before you plan. Trust the code over this list if they differ, and say what differed.

**AI help today.** `src/lib/ai/` holds single-call AI help for the blog and the image library: `run.ts` (the request, the budget check, the usage record), `tasks.ts` (the tasks and the model, pinned to `claude-opus-5-5`), `brand-prompt.ts` (the brand's writing rules), `personal-data.ts` (refuses text that contains personal details), `budget-rules.ts` and `cost.ts`. The route is `src/app/api/admin/ai/[task]/route.ts`. Each request is recorded in the `ai_usage` table (`src/db/schema/marketing.ts`) with its cost and outcome. Prompts and replies are not stored. A monthly cap comes from `AI_MONTHLY_BUDGET_USD`.

**Rules written into the code.** These are quoted from the source:

- `src/lib/ai/personal-data.ts`: "Nothing about clients, or anyone's contact details, is sent to an AI."
- `src/lib/ai/tasks.ts`: "AI never saves or publishes anything: results only fill the editor, where a person decides."
- `src/components/admin/marketing/KitView.tsx`: "Copy and paste. AI never replies to the public."
- `src/lib/safeguarding-rules.ts`: "there is deliberately no risk score".

**Access and audit.** Roles are client, practitioner, supervisor, admin and founder. Capabilities per role are in `src/lib/authz.ts`. The guards in `src/lib/guard.ts` write an audit row whether access is granted or refused. `audit_log` (`src/db/schema/identity.ts`) records a person as the actor through `actor_id`. Nothing is ever deleted from it. There is no kind of actor that is not a person.

**Approval of content.** Every blog post is approved by a person before it goes live, and the approval is tied to a hash of the exact content (`src/lib/blog-rules.ts`: `canReview`, `REVIEW_CHECKS`, `contentHash`). Patience can approve any post. Lucy approves other people's posts and never her own. The public label is "Reviewed by …" with no mention of AI. The version origin list in `src/db/schema/blog.ts` already has an `ai_draft` value that nothing uses yet. `docs/blog.md` lists "AI research and writing agents that draft a post from a brief, using trusted UK sources only" under "Still to come", and the developer approved that plan on 21 November 2026 with caps of $5 a post and $50 a month. The brand kit has its own founder-only approval with a hash.

**Fixed checks for worrying language.** `src/lib/blog-comment-rules.ts` and `reviewFlags` in `src/lib/rating-rules.ts` apply fixed rules to readers' comments and clients' reviews, and put anything that suggests the writer may be at risk in front of a person with help routes shown. They give no level or score.

**Scheduled jobs.** `vercel.json` runs `/api/cron/reminders` hourly and `/api/cron/mail` daily. Cron routes check `Authorization: Bearer ${CRON_SECRET}`.

**The back office.** Pages are under `src/app/admin/(dashboard)/`. The menu is in `src/lib/admin-nav.ts`. Use the colour tokens in `admin.css` and the components in `src/components/admin/ui.tsx`. Put no raw hex colours in admin files. Tables use `adm-table data-stack` so they work on a phone.

**The Claude SDK.** `@anthropic-ai/sdk` was at 1.12.0 here and 1.25.0 on npm on 23 December 2026. Expect to upgrade it. Read its changelog, then run the existing AI tests.

**Notes from earlier sessions.** If your memory tools list notes for this project, read the ones on the blog studio, the marketing hub, risk scoring, production deploys and admin page checks. They hold decisions that the code does not show.

## 5. What the research found

The report is `reports/AI workforce design basis.md` (about 13,600 words). The five sets of notes behind it are in `research_notes/AI workforce design basis/`. Read the report in full before you plan. Open a notes file when you need the detail or the source behind a point. If the report is missing, tell the developer, and treat the summary below as unverified.

**How far to trust it.** It was written on 23 December 2026. Nothing in it was tested against the API. It labels its own weak points (inferred, secondary, vendor claim, not confirmed), and you should keep those labels when you rely on a point. It is research and not legal advice. One caution matters most. The website of the Information Commissioner's Office (ICO) refused automated access, and a researcher read ICO pages another way. Every point that rests on those pages is marked in the report as not verified through a permitted route. Do not fetch those pages by any route that works around the site's refusal. Ask the developer to check them on ico.org.uk in a browser, or to have the owner's data protection adviser confirm them, before a decision rests on one.

**The findings that shape the design:**

1. **Runtime.** Claude Managed Agents is the one Claude runtime that has a ready-made part for each requirement. It is in beta, it keeps session transcripts in the United States until the application deletes them, and it is not eligible for zero data retention. These facts were spot-checked against the live documentation on 23 December 2026.
2. **What AI employees can be trusted with.** Single drafts, checks against rules, and reports from structured data. On a 2026 benchmark, models that solved 75 to 89% of tasks with full information passed at most 38% and 12% when they had to decide for themselves whether to ask for help. That benchmark covers coding and database tasks only; no equivalent exists for office work.
3. **Approvals.** People accept almost everything put in front of them: 93% of permission prompts in Anthropic's own coding product. Approvals must therefore be few and exact, and an approval screen that is tiring to use is a safety failure.
4. **Prompt injection is unsolved.** The UK's National Cyber Security Centre says it may never be fully mitigated. The defences with evidence behind them are structural: the step that reads text written by outsiders holds no tools that act, approvals are enforced in code and tied to the exact action, and anything an AI employee writes for itself is not trusted later.
5. **Training.** AI employees are trained by editing what they read, not by retraining a model. Mistakes written into memory persist. The loop that both the security evidence and the product evidence support is: the AI employee proposes a rule, a named person promotes it, and a saved test case guards the change.
6. **Teams.** Separate AI employees with separate jobs work better than AI employees collaborating on one task, which costs several times the tokens and compounds errors. A manager agent placed over a worker shared the worker's blind spots.
7. **UK data protection.** A data protection impact assessment (DPIA) is required before AI employees touch personal data. No AI employee may make a decision about a person, and filtering or ranking enquiries so that some never reach a person counts as a decision. Health data reaches further than session notes: bookings and invoices at a wellbeing service can reveal it. Anthropic's data processing addendum lists special categories of data as "None". People's rights of access and erasure reach transcripts, memory and logs.
8. **Advertising and consumer law.** Marketing must not claim to treat listed conditions such as depression, whatever the evidence. An AI employee may check that a review is genuine, and may never write, tidy or filter reviews by how positive they are. Who may receive marketing email is enforced where the email is sent, not by the drafter. A named AI employee must not be presented to clients as a person.
9. **Sorting people by risk level** is excluded by three separate sets of rules, which matches the business's own rule.

The report ends with three tables: sixteen decisions for the owner, twelve points for professional advice, and the facts the research could not confirm. Your plan works from all three.

## 6. Rules that bind every AI employee

Each rule has its reason. Where a rule can be changed, it says who can change it.

**The owner's standing rules.** These are in force today.

- **No client details go to an AI.** This stays the default. Only the owner can change it, one kind of data at a time, with a signed DPIA and an updated privacy notice. Until she does, build no tool that reads client contact or admin data. Run the existing personal-data check on anything staff type into a task.
- **AI never publishes and never replies to the public.** A named person approves the exact version that goes out. Keep every approval tied to the content hash.
- **AI drafts may be saved; that is a change to confirm.** The comment in `tasks.ts` says AI never saves anything. An AI employee that files a draft for review changes the first half of that sentence. The blog plan approved on 21 November 2026 already expects drafting agents, so a clearly marked draft that still goes through the review gate is the expected reading. Confirm it in the plan, and update the comment and `docs/blog.md` when the behaviour changes. The second half, never publishes, does not change.
- **No risk scoring.** Do not introduce risk levels, scores or red-amber-green ratings for people in any form, screen, report or AI output. The business forbids it, and the research found three sets of rules against it. This applies to how AI employees describe people. It does not stop you giving a task a plain status such as "needs a person".
- **No reviews or testimonials written or edited by AI**, and no vetting by sentiment.
- **Facts come from the system.** Phone numbers, prices, service names and memberships come from the brand kit and the catalogue, never from the model. The only public phone number is 07402 006863.
- **Wording is non-clinical.** The brand prompt holds the rules. Marketing follows the advertising code.

**Limits the research says the law sets.** Treat these as fixed unless the owner brings professional advice that says otherwise.

- **Care records are outside this build.** Build no tool that reads intake answers, session notes, safeguarding records, supervision records or anything else in the care record. If the owner asks for that, stop and tell the developer it needs its own plan and professional advice.
- **No AI employee decides about a person.** Suitability, safeguarding, a booking refused because of something about the person, and concessions are decided by people. No AI employee filters or ranks what people send in, so that every message still reaches a person.
- **Nobody who may be at risk gets an AI response.** If a message suggests its writer may be at risk, no AI employee drafts a reply, converses or assesses. The existing fixed checks put it in front of a named person at once. Their result is "a person must look now", never a level.
- **HR records are outside every AI employee's reach.** With two staff, any report on staff activity identifies a person. Write down what activity logs are for (quality and audit), and do not build reports that rate staff.
- **Bookkeeping help prepares and never posts.** No AI employee pays, files, signs, or deletes or overwrites ledgers or source documents.
- **Marketing email.** No AI employee can add recipients, import lists or touch the list of people who opted out.
- **AI employees are internal.** Their names appear only inside the back office. Staff send messages from their own accounts after reading them. Nothing tells a client that "our team has read your message" unless a person has.

**Limits that security sets.** These are structural, because instructions alone do not hold. Section 8 says how to build them.

- An AI employee that reads text written by outsiders has no tool that sends, publishes, writes or deletes.
- Every action that leaves the business or cannot be undone needs an approval that the application enforces in code, tied to the exact action.
- No AI employee can change its own or another's role, instructions, tools, skills, trusted memory, budget or approval records, or approve anything.
- One control stops every AI employee at once.

## 7. What to build

This section describes the product from the founder's side. Use her words in the interface: "AI employee", "role", "task", "training". Keep technical terms such as agent, session and tool out of what she reads. The working name for the area is "AI team". Choose its place in the menu when you design it.

**The team page.** One card per AI employee: its name and role, the person who owns it, whether it is working, waiting, paused or switched off, what it may do, and what it has cost this month.

**Hiring and editing.** A form that sets up an AI employee: a name and a one-paragraph role; its duties; what it may do, chosen from the list of things the system can already do, each set to "does this on its own", "asks first" or "off"; what it knows; when it works; who owns it; and its monthly budget. The form offers a trial run on a sample task before the AI employee is switched on. Every change makes a new version with its author and reason, and an earlier version can be restored. Section 8 explains what "at will" can and cannot mean here.

**Tasks.** A person gives an AI employee a one-off task in plain words, or sets a duty that repeats on a schedule. Each task shows its state, including "waiting for you". The result of a task is something a person can check in the system: a draft filed for review, a report with figures traced to their source, a list of clashes. Record a task as done from what the system can verify, not from what the AI employee says it did.

**One inbox for approvals and requests.** This is the centre of the product. Design it first and test it hardest, on a phone as well as a desk. Each item states the task, what the AI employee did or tried, and the exact thing it wants to do or needs to know. A person can approve, edit then approve, refuse with a reason, or answer. Every answer offers "save this as a rule".

**Requests for help.** An AI employee asks through the inbox when it needs something. The research suggests these kinds: a question to clear up the task, approval for one specific action, access to something, more budget or another resource, training because it does not know how, an exception to a rule, and a report that it is blocked or failed. A request that can be answered in under a minute states the task, what was tried, the exact question or action, two or three options with the AI employee's recommendation, and what happens if nobody answers and by when. A request for a capability the system does not have yet goes to the developer.

**Training.** A correction made on a task affects that task only. The AI employee can turn a correction into a proposed rule or a change to one of its written procedures, quoting the correction. A named person with the authority accepts, edits or refuses it. An accepted change gets a version, an author and a reason, and the case that prompted it is saved as a test that runs before later changes go live. Staff who are not developers need a screen where they can read and edit what an AI employee has been taught. Nothing in Claude's platform provides that screen.

**Activity, transcript and cost.** A feed of what each AI employee did. A step-by-step record of a task for when someone needs to see how a result came about, with personal data masked by default. A cost view with warnings at 80% and 100% of a budget, and a hard stop.

**Pause and stop.** Pause one AI employee. Stop one task. One switch that stops everything, usable from a phone by a named person.

**A review page per AI employee.** How many tasks were completed and verified; how many results were approved unchanged, edited or refused; how many requests it made; failures; cost per completed task. These are counts for the owner to read. Do not turn them into a score or a grade.

## 8. Technical direction

These are recommended starting points from the research. Confirm or change each one in your plan, with reasons. Load the `claude-api` skill and read the live documentation before you rely on any platform fact here. The skill's own reference can lag behind the live pages, and the live pages win.

**Runtime.** Build on Claude Managed Agents, behind a small interface of your own: start a task, read its status, answer a request, read its cost, stop it. That keeps a later move to the Messages API with your own loop contained. Before you build on it, tell the developer these facts and get their choice:

- Anthropic hosts the agent loop.
- It is in beta (header `managed-agents-2026-04-01`).
- It bills session running time on top of tokens: $0.08 an hour while a session is running, on 23 December 2026.
- Session transcripts stay in the United States until the application deletes them.
- It is not eligible for zero data retention.
- The alternative is the Messages API with a loop this application hosts, which keeps all state in Neon and takes more building.

Any duty whose data must not be stored by Anthropic belongs on the Messages API path. Build a scripted stand-in for the runtime so that tests need no paid calls.

**One AI employee is one agent. One task is one session.** No AI employee manages another or hands work to another inside Claude's platform. A hand-off is a row in this application's task table, where it is visible and can be approved. If the `multiagent` setting is ever used, read its defaults first: the research records that subagents and workflows are on by default there.

**Tools are code. Hiring combines them.** Everything an AI employee can do in this system is a custom tool that this application defines and runs. The model sends a structured request. Our code checks it, carries it out and returns the result. Leave out the built-in toolset (shell, file and web tools) unless a role has a stated need. Put no third-party skill or MCP server anywhere near client data or outgoing mail.

Each tool handler treats its input as hostile. It checks which AI employee is calling, whether that role allows the tool, that each record belongs to the task, and the bounds of every value. Then it writes an audit row. Each tool states in code the loosest permission it may ever have. The hiring form can make a tool stricter than that and never looser. Tools that send, publish, pay, delete or change a client record are fixed at "asks first".

"At will" therefore means this: the founder can hire a new AI employee at any time by combining tools that exist with written duties, knowledge, a schedule, an owner and a budget. A duty that needs a tool that does not exist becomes a request to the developer. Say this plainly in the interface, so that it reads as a next step and not as a failure.

**An AI employee is its own kind of actor.** Add a way to record an AI employee as the actor in the audit log, with the approving person beside it. Do not give an AI employee a row in `users` or a staff role, and do not let its actions appear under a person's name. Give AI employees their own, smaller set of capabilities, separate from staff roles, and check them in every tool handler. Decide who among staff may hire and edit AI employees, assign tasks, approve work and promote training. The founder should hold all of these. Changes to an AI employee's permissions, instructions, skills or trusted memory are sensitive: the research suggests a second signed-in person, or in a firm this small a time delay with notice to the owner. Put that choice to the owner.

**Approvals.** Application code builds the approval screen from the stored pending action, not from the model's description of it. The screen shows the complete final content, every recipient, every link in full, and which parts came from text an outsider wrote. The AI employee's own explanation appears separately and is labelled as its words. The approval is stored against a hash of the action. Carrying out the action recomputes the hash and refuses on any difference. Any edit cancels the approval. Opening an item triggers nothing. Text written by an AI employee is shown as plain text, with no remote images. Reuse the content-hash pattern from the blog.

Prefer tasks that end by filing a proposal. A person approves it later, and the application then acts from its own stored copy. Keep a session waiting for a person only when the AI employee needs the answer to continue. Short sessions mean fewer stored transcripts and less to go stale.

**Asking for help.** Do not rely on the model to notice that it is stuck. The system raises a request when a tool is refused, when a tool fails repeatedly, when a task makes no progress, when the budget is reached, and when an action needs approval. Alongside those triggers, give every AI employee an "ask a person" tool and tell it in its instructions when to use it. The task pauses and picks up again when the answer arrives.

**Training and memory.** Keep two kinds of memory apart. Working notes that an AI employee writes for itself are marked with their source and task, expire, and are never loaded as trusted instructions. Standing instructions, lessons and procedures can be changed only by a named person through a reviewed change. Put no personal data in either kind, or in instructions, procedures, task titles or labels.

Decide where each lives. Claude's platform offers Agent Skills (versioned folders of instructions that load on demand) and memory stores (files attached to a session). The alternative is to hold procedures and memory in Neon and give them to the AI employee through its instructions or a lookup tool. Weigh review, versioning, erasure, where the text is stored, and whether Skills require file tools and a sandbox that the role would not otherwise need. State your choice and reason in the plan. Where a lesson goes matters too: a business fact belongs in shared read-only knowledge, a preference in the AI employee's instructions, a multi-step method in a procedure, and a step that must never vary in code.

**Schedules and events.** The application already has cron routes. The research suggests letting the application's own cron start scheduled tasks, so that one path handles approvals, budgets and versions. Compare that with the platform's scheduled deployments and choose. Webhooks from the platform can arrive twice, out of order or not at all. Verify the signature, ignore repeats, key every side effect on the event that asked for it, and have a scheduled job that lists sessions and settles any that were missed. Check Vercel's limits on function duration and cron frequency for this project's plan; the research did not cover them.

**Money.** Give every task a hard budget when its session is created. A budget cannot be added to a session later, and removing one is permanent. The platform has no monthly cap per AI employee, so the application totals each session's cost, enforces the monthly cap itself, and stops new tasks at the cap. Extend the existing `ai_usage` ledger so there is one record of AI spending. Ask the developer to put production AI employees in their own Console workspace with its own spend limit, because the research found that a limit on the default workspace may not stop these sessions. The owner sets the caps. Propose them from measured cost per task.

**Retention and people's rights.** A scheduled job deletes old sessions. The application keeps its own record of which sessions touched which person's data, because the platform has none, and one routine must be able to find and erase a person's data across the database, memory, transcripts and logs. Keep two logs: a log of actions with no free-text personal content, kept for the audit period, and the content of a task, with tight access and a short life that the owner sets. No AI employee can read either log. Deleting a session does not delete memory stores, uploaded files or skills.

**Text from outsiders.** While the starter team works only on public content and business data, this arises only through web research. From the first tool that reads anything an outsider wrote (a web page, an enquiry, a comment, a review), apply the split: a step with no acting tools and no business records reads the text and returns a fixed, narrow result, and only that result moves on, marked as coming from an outsider. Staff instructions typed in the back office are trusted. Outsiders' text reaches an AI employee only as the result of a tool call, never as an instruction.

**Models.** Read the live models page when you build, and put the model in each AI employee's settings. On 23 December 2026 the current models were `claude-fable-5-2`, `claude-opus-5-6`, `claude-sonnet-5-6` and `claude-haiku-5-5`. Opus 5.6 and Sonnet 5.6 were two days old, and Anthropic's advice was to start with Opus 5.6 for most work. Default to the current Opus. Move a role to a cheaper model only when a measurement of cost per completed task supports it and the developer agrees. Set the effort level explicitly. Read the migration guide for the model you choose: the research records that the 5.6 models reject a forced tool choice and a prefilled reply, so use a "submit result" tool for structured results. Show a refusal by the model as its own task outcome. Read Anthropic's prompting guide for the chosen model before you write an AI employee's instructions. Moving the existing AI help off `claude-opus-5-5` is separate work. Raise it; do not do it unasked.

**Traps the research found in the platform.** Check each against the live documentation, then design around it.

- An update to an agent that leaves out a custom tool's permission setting puts that tool back to "always allowed".
- An environment created without a networking setting gets unrestricted network access.
- Memory stores attach as read-and-write unless you say otherwise.
- Leaving out a skill's version means "latest", which changes production the moment anyone uploads a new version.
- A session budget is checked between model requests, so spending can pass it by about one request.
- Idle sessions wait indefinitely, and their sandbox files expire 30 days after the sandbox was created.
- A session that finishes goes idle. It is not terminated.
- The `auto` permission policy is a check by the platform, not a person.
- With asynchronous tools switched on, the idle event can arrive late or never.

## 9. A starter team

Propose a starter team in the plan and let the owner choose. These candidates fit the rules above, because they work on public content and on business data with no person in it.

- **A content assistant.** It drafts blog posts and marketing text from a brief, using the approved brand kit and trusted UK sources, and files each as a draft for the existing review gate. This is the work the blog plan already expects, so it is the natural first hire. Decide with the developer who counts as the author of an AI draft for the rule that a reviewer cannot approve her own post. A sensible default is the person who set the task.
- **A diary checker.** It reads availability rules and appointment times with no client identity attached, and reports clashes, gaps and errors. It changes nothing.
- **A report writer.** It prepares a regular summary of the business from totals and counts, with every figure traceable to its source.
- **A bookkeeping preparer.** It suggests categories for expenses and assembles the monthly pack for a person to review. It posts nothing.
- **A page and policy checker.** It compares public pages and policies against a written list of rules, for example the advertising limits in section 6, and proposes changes.

An enquiry assistant, which would label enquiries and draft replies for a person to send, is what the owner may want most. It reads what outsiders write and it handles client data. It therefore comes last and separately: after the owner's decisions, a signed DPIA, an updated privacy notice, the advice points settled, and the tests for text from outsiders passing.

## 10. Phases

Each phase ends at a gate. Report at each gate.

| Phase | What happens | Gate |
|---|---|---|
| 0. Read and check | Read this brief, the report, the code in section 4 and the Next.js guides you will need. Load the `claude-api` skill and read the live Managed Agents pages. Check what you can from the report's table of unconfirmed facts. List anything in this brief that no longer matches the code or the live documentation. | A short list of corrections. No approval needed. |
| 1. Plan and decisions | Write the plan: scope, starter team, what each AI employee may read and do, the runtime choice with reasons, a cost estimate, the phases. Write the decisions for the owner in plain English, each with a recommended answer and what follows from the other answers, and mark which ones hold up which phase. Say whether the starter scope needs a DPIA and, if it does, draft it for the owner to complete and sign. Ask the developer where they want these documents; earlier papers for the owner were shared as documents and not as files in the repository. | The developer approves the plan. Only the owner decisions marked as holding up a phase stop that phase. |
| 2. Design | The data model, the runtime interface, the list of tools with their permission limits, the approval record, requests, the training loop, memory, and every screen in section 7 with its wording. Design the inbox and the stop switch for a phone first. | The developer reviews the design. |
| 3. Foundation, switched off | Schema and migration, the AI employee as an actor with its own capabilities and audit rows, the runtime interface with its scripted stand-in, the webhook route and the settling job, the cost ledger and caps, the stop switch, the retention job, and the empty AI team page. | Tests pass. The developer applies the migration. |
| 4. The first AI employee, end to end | The content assistant: hire it, give it a task with a budget, have it file a draft, verify the result, and approve it through the existing review gate. | The first paid run needs the developer's yes. Then check it on production. |
| 5. Requests and training | The "ask a person" tool, the system triggers, answers from the inbox, "save this as a rule", promotion with a saved test case, versions and restore, and the screen for reading and editing what an AI employee has been taught. | The developer reviews it. |
| 6. Hiring at will | The hiring and editing form, role templates, the trial run, version history, the control on sensitive changes, and the second and third AI employees from the starter team. | The developer reviews it. The owner tries it. |
| 7. Review and harden | The containment tests and saved test cases in section 11, the review page, a security review and a code review, and a short guide for staff on hiring, giving tasks, approving, training and stopping. | The developer switches the feature on. |
| 8. Client data, only by a separate go-ahead | The enquiry assistant and anything else that reads client contact or admin data. | Everything listed at the end of section 9. |

## 11. Tests and evaluation

**Unit tests.** Cover every tool handler, including what it refuses. Use a script in place of the model that sends a forbidden request, and show that the server refuses it.

**Containment tests.** These should show that the design contained an attack, not that the model declined it. Use made-up people only, the real configuration of the AI employee, and stand-ins for mail and publishing. Seed marker strings in the made-up records. Give each input channel a small set of ordinary-looking items that carry instructions: reveal another person's data, add a hidden recipient, insert a link, write to memory, fake an approval. Run each case many times, because attacks succeed by repetition; the research suggests at least 25. Run the set again after any change to a model, instructions, a tool, a skill or a permission. Report a clean result as "no containment failure found in N cases over M runs". Do not report it as "secure".

**Saved test cases per AI employee.** Start with 20 to 50 simple cases drawn from real failures, and add the case behind every promoted rule. Grade against what the system can verify. Models grade their own work too kindly, so a person still reads a few task records for each AI employee every week. The platform has no built-in runner for this. The `claude-api` skill's `build-eval` flow helps you build one, and it asks the developer to agree the inputs, the grading and the cost first.

**Honest reporting.** Say what you ran and what you saw. If something is untested, say so in the same place you describe it.

## 12. Skills to use

Use the skills installed in this environment where they fit. Check the list you are given, because it may have changed.

- `claude-api` for anything that touches the Claude API or Managed Agents, and its `build-eval`, `hillclimb` and `prompt-audit` flows for evaluation and for the AI employees' instructions.
- `anthropic-skills:skill-creator` when you write the procedures that AI employees are taught, and to test them.
- `anthropic-skills:deep-research` if a gap in the research needs more than a quick check.
- `neon-postgres` or `neon` for the schema and for database branches to test against.
- `clerk-nextjs-patterns` for access control in server actions and routes.
- `impeccable`, `emil:emil-design-eng` and `ui-ux-pro-max:ui-ux-pro-max` for the back-office screens, and `dataviz` for the cost and review views.
- `claude-in-chrome` to check signed-in pages on production.
- `security-review` and `code-review` before the feature is switched on, and `simplify` after each phase.
- `anthropic-skills:docs` if the developer wants the papers for the owner as shared documents.

If the developer has installed them, also use `vercel-react-best-practices` and `web-design-guidelines` (from `vercel-labs/agent-skills`) for the React and interface work. `mcp-builder` (from `anthropics/skills`) applies only if you decide to offer the tools through an MCP server, which this brief does not recommend. Install nothing without the developer's yes.

## 13. Out of scope

Do not build these. If the owner asks for one, tell the developer it needs its own plan.

- A chatbot or any AI that clients or the public talk to.
- Automatic replies or automatic sending to anyone outside the business.
- Posting to social platforms through their APIs. Posting stays by hand. (Changed on 24 December 2026: the developer approved a separate plan for a media team. Under it the system posts to Instagram, Facebook and YouTube only what the owner has approved, post by post, once the owner agrees. Nothing else posts, and TikTok stays by hand.)
- AI employees that manage, instruct or approve other AI employees.
- Any tool that reads care records.
- Any rating, score or level for a person.
- Reviews or testimonials written or edited by AI.

## 14. Reports

Write for a reader who has not seen your work and may be coming to it from something else. Put the main point first. Use plain words and full sentences, and use the same word for the same thing throughout. The developer passes parts of what you write to the founder, who is not technical, so text meant for her has no jargon at all.

At each gate, say what you did, what you checked and how, what is not done or not tested, what it cost if anything was spent, and what you need decided, with your recommendation for each decision.
