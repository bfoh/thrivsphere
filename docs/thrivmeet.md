# ThrivMeet

Our own video calls, inside the website. Sound, picture and screen sharing
travel through LiveKit; everything about who may come in, and when, is decided
by our own server.

Google Meet, Zoom and any other link still work exactly as before. ThrivMeet is
one more choice, and a saved link stays with a ThrivMeet session as its backup.

## Switching it on

Nothing changes for clients until step 5. Steps 1 to 4 take about fifteen
minutes.

### 1. LiveKit Cloud

1. Create an account at <https://cloud.livekit.io>, with an email address the
   business owns. Choose the free **Build** plan. It needs no card.
2. Create a project. **Choose the EU region for its data when asked: it can't
   be changed later.**
3. **Settings → Keys → Create key.** Keep the page open: the secret is shown
   once. You need the **project URL** (starts `wss://`), the **API key** and
   the **API secret**.
4. Accept LiveKit's data processing agreement: <https://livekit.com/legal>.

### 2. Vercel

**Project → Settings → Environment Variables**, for **Production** only:

| Name | Value |
|---|---|
| `LIVEKIT_URL` | the project URL, `wss://…livekit.cloud` |
| `LIVEKIT_API_KEY` | the API key |
| `LIVEKIT_API_SECRET` | the API secret. Mark it **Sensitive** |

Then redeploy: variables only apply to new deployments. Don't give these a
`NEXT_PUBLIC_` name, and don't put the live ones on your own computer. For
testing, make a second LiveKit project and use its keys.

### 3. Messages from LiveKit

LiveKit → **Settings → Webhooks → Create**:

- URL: `https://thrivsphere.org/api/webhooks/livekit`
- Signing key: the key made in step 1

This is how we learn that someone joined or left, for attendance and for the
allowance. Every message is signed, and anything unsigned is refused.

### 4. Try it

**Back office → Meetings → Start a call.** Open the link on a phone, signed in
as a colleague, and let yourself in. Check sound, picture, screen sharing and
**End for everyone**. Afterwards it should be under *Past meetings* with both
people's times: that shows the webhook works.

### 5. Use it for sessions

Each practitioner chooses at **Availability → default meeting room → ThrivMeet**.
New bookings use it from then on; tick the box to change sessions already booked.
One session can be changed at **Appointments → Manage**. Keep a Zoom or Google
Meet link saved beside it as the backup.

## How a session goes

1. The client opens **Join session** in their account. The email says only that
   there is a session and when: a joining link is never put in an email.
2. They check their camera, microphone, speaker and connection, then ask to
   join. The door opens 15 minutes early (Meetings → settings).
3. The practitioner is told: in the meeting, across the top of the back office
   if it's open, and by one email with no names.
4. The practitioner lets them in. **Nobody else comes in without being let in,
   however they got the link.**
5. At the end, the practitioner can save their notes to the client's record and
   mark the session attended. The client can rate the call and book again.

**Guests** (an interpreter, a family member): in the meeting, *People → Invite a
guest*. The link works for one device, stops when the meeting does, and still
goes through the waiting room. Send it yourself.

**If something goes wrong,** a dropped connection comes back by itself. A weak
one gets a smaller picture first, then sound only, so voices keep going. If
ThrivMeet can't be reached, the page offers the backup room.

**When time runs out,** nobody new can join after the closing time, but a call
still going isn't cut off at that moment. It is closed by the next hourly run.
The practitioner can add time, up to an hour.

## Privacy

- Sound, picture, shared screens, chat, files and drawings are end-to-end
  encrypted: LiveKit passes them on and can't open them. If a browser can't do
  that, it isn't let in; encryption is never quietly turned off. Our server
  holds each meeting's key, encrypted, and gives it only to people let in, so
  this protects against LiveKit and the network, not against our own systems.
  (For developers: LiveKit's library 2.26.3 marks decrypted chat as
  "unencrypted". It is a wrong label, not a leak: the packets were checked on the
  wire. But it means a message's label can't be used as proof of anything.)
- LiveKit does see which connection is which, by a random id, and when. It is
  never sent a name, an email address, an appointment or what a meeting is for.
- Nothing is recorded. Chat, files and drawings are gone when the meeting ends.
- Kept by us: who came and when, how good the connection was, the client's
  check-in and the practitioner's notes (both encrypted), and any rating.
- Private notes go straight from the practitioner's browser to our server.
  Clients, guests, co-hosts and managers can't open them.
- Nobody can turn on someone else's microphone or camera. A host can mute
  someone or ask.

LiveKit is a processor of personal data. Add it to the record of processing, and
check whether the privacy policy should name it.

## Cost

The free plan includes **5,000 minutes** and **50 GB** a month, and up to 100
people connected at once. Minutes are per person, so a 50-minute session with
two people is 100: **about 50 sessions a month**. At full picture quality those
50 sessions use roughly 30 to 60 GB, so data may run out first; low-data mode
uses far less.

The free plan has no bill. When it runs out calls stop until the 1st. Before
that:

- **Meetings** shows how much is left and how the month is going. Minutes and
  data there are our own estimates, and labelled so: LiveKit only reports usage
  to other software on its $500 plan. Its website has the exact figures.
- An email goes to the owner at 50, 75, 90 and 95%.
- From 95%, new bookings use the practitioner's own link, if they have one.

The next plan is **Ship, $50 a month**: 150,000 minutes and 250 GB, then $0.0005
a minute and $0.12 a GB. That is roughly 1,500 sessions by minutes, or about 200
to 400 by data before the extra applies. Nothing here buys or changes a
plan; a person has to do it on LiveKit's website, and then update the limits in
Meetings → settings. (Prices checked 12 December 2026.)

**Moving to our own server:** LiveKit's server is free software. Run it, change
the three variables, and nothing else changes.

## Not switched on: recording, captions and AI notes

There are no buttons for these, on purpose. The database can already store each
person's consent, with the exact words they agreed to. Before building them:

- **They end end-to-end encryption for that meeting.** Recording and live
  captions need a computer in the middle that can hear. People would have to be
  told first, and the meeting would have to say so throughout.
- **Recording** (LiveKit Egress): the free plan has 60 minutes a month. It needs
  private storage, a deletion date and a way to answer a client's request for
  their copy. Sound only is cheaper and less intrusive.
- **Captions and transcripts:** a speech service, paid by the minute, that would
  hear every word. It would need a UK or EU location and no training on the data.
- **AI summaries and action points:** a transcript first, then an AI provider,
  and a practitioner checking each one before it reaches a record.
- For a wellbeing service these are special category data. Do a data protection
  impact assessment first, and ask everyone every time, with "no" costing them
  nothing.

Also left out for now: polls and breakout rooms. Neither helps a one-to-one
session.

## For developers

| Where | What |
|---|---|
| `src/lib/meet/rules.ts` | Every decision about who may do what, with no database or network |
| `src/lib/meet/service.ts` | Carries them out. Routes, webhooks and the hourly job all go through it |
| `src/lib/meet/livekit.ts` | The only file that talks to LiveKit |
| `src/lib/meet/server.ts` | What bookings and pages use: `joinHref`, `meetingFollowsAppointment` |
| `src/app/api/meet/`, `src/app/api/webhooks/livekit/` | The meeting page's requests; LiveKit's messages |
| `src/app/meet/`, `src/components/meet/` | The page. `call.ts` is the connection, without React |
| `src/db/schema/meetings.ts` | Tables |

- A pass into the room lasts 60 seconds, is for one person and one room, and is
  given only after the server has checked again that they are let in.
- Link to `/meet/…` with a plain `<a>`, never `<Link>`: the camera is allowed on
  those pages alone, and browsers decide that on a full load.
- `scripts/copy-vision.mjs` puts the background-blur program in `public/vision`
  before each build. The model beside it, `selfie_segmenter.tflite`, is Google's
  and is kept in the repository. Backgrounds aren't offered on a computer with no
  graphics acceleration, and switch themselves off, saying so, if they make the
  page slow.
- Tests: `npx tsx --test 'src/lib/meet/*.test.ts' 'src/components/meet/*.test.ts'`.
- To run it all locally, start LiveKit's own server with `livekit-server --dev`
  and set `LIVEKIT_URL=ws://localhost:7880`, key `devkey`, secret `secret`. Point
  its webhook at `/api/webhooks/livekit`.
