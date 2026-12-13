# ThrivMeet with two video services: what was built

Written 13 December 2026, and live since that day with migration 0022
applied. Direct calls and moving between services are off. Setting up and everyday use are in
[`thrivmeet.md`](thrivmeet.md); this is the report on the work.

## 1. Summary

ThrivMeet can now carry a call in two ways. **LiveKit** stays as it was and is
still what every meeting uses. **Direct calls** are new: two people, from one
browser to the other, through Cloudflare's relay. A call that fails on one can
move to the other at the same address. Google Meet, Zoom and pasted links are
unchanged.

**Nothing new is switched on by deploying it.** Direct calls need a Cloudflare
key and an administrator to turn them on. Moving between services is a separate
switch, also off.

## Status

| Feature | Status |
|---|---|
| Direct calls: sound, picture, screen, chat, files, drawing, reactions | Implemented, awaiting credentials |
| Relay passes, renewal and cancelling | Implemented, awaiting credentials |
| Relay-only privacy, enforced in the browser and on our server | Implemented and verified against a local relay |
| Our own signalling, with no extra service | Implemented and verified |
| Recovering a dropped direct call | Implemented and verified |
| LiveKit to direct | Implemented and verified against a local relay, with LiveKit unreachable |
| Direct to LiveKit, and a third person joining a direct call | Implemented and verified against local servers |
| LiveKit calls after the rewrite | Implemented and verified against a local LiveKit server |
| Choosing a service automatically | Implemented and verified |
| Settings, tests panel, usage, warnings, call quality figures | Implemented and verified |
| Emails with a Join meeting button; calendar file | Implemented and verified. No real email was sent |
| Breathing, quiet timer, five senses, words, quick question | Implemented and verified |
| Connection details, own background picture, notes hidden while sharing | Implemented and verified |
| Phone layout, draggable own picture, controls that step back, magnifying a screen, in-app browsers | Implemented, awaiting real-device testing |
| Screen lock, incoming calls, Bluetooth, switching networks | Implemented, awaiting real-device testing |
| Speaking while muted, silent microphone | Implemented, awaiting real-device testing |
| A host forcing mute in a direct call | Unsupported by selected provider: nobody is in the middle. It is a request the other browser carries out |
| Breakout rooms | Pending. Not useful for one-to-one sessions |
| Recording, transcription, AI notes | Requires authorization, and additional infrastructure. Off, with no buttons |

## 2. Architecture

```
  meeting page ── call.ts ── engine.ts (one interface)
                               ├─ engine-livekit.ts ── LiveKit
                               └─ engine-direct.ts ─ link.ts ── other browser
                                        │                  (through Cloudflare's relay)
                                        └── /api/meet/…/sync ── our server ── Neon
```

- **Our server decides** who may come in, which service a meeting uses, and
  whether it may move. A browser is told; what it claims is never taken as given.
- The service is written down when the first person goes in, with a number that
  goes up at each move. Two people pressing the button at once make one move.
- Only the service in use is downloaded and connected. Moving closes the old one
  first, and hands over the same camera and microphone without asking again.
- `call.ts` and the screens don't know which service they are on.

## 3 and 4. Files

Created: `drizzle/0022_thrivmeet_direct.sql`;
`src/lib/meet/{engines,direct,turn,checks}.ts` with tests; `src/lib/calendar.ts`
with tests; `src/components/meet/{engine,engine-livekit,engine-direct,link,pace,mic-watch,activities}.ts`
with tests; `src/components/meet/Together.tsx`;
`src/components/admin/MeetChecks.tsx`; `src/app/join/page.tsx`;
`src/app/api/portal/appointments/[id]/calendar/route.ts`.

Modified: the rest of `src/lib/meet` and `src/components/meet`, the Meetings
page and its form, the email templates and reminder job, the client's
appointments and booking pages, `robots.ts`, and the docs. The full list is
`git diff --stat main...thrivmeet-dual`.

## 5. Dependencies

None added. `@livekit/components-react` was removed: nothing uses it now.

## 6 and 7. Database

Migration **`0022_thrivmeet_direct`** adds four tables (`meeting_engine_changes`,
`meeting_failures`, `meeting_peers`, `meeting_signals`) and columns on
`meetings`, `meeting_attendance` and `meeting_settings`. It removes and rewrites
nothing.

**Apply it before deploying.** The version now live ignores the additions; the
new version can't run without them.

## 8 to 13. Configuration

All in [`thrivmeet.md`](thrivmeet.md): LiveKit (steps 1 to 3), Cloudflare
(step 6), and which service new meetings use (step 6.7).

| Variable | Needed for |
|---|---|
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | LiveKit. Already set |
| `CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_KEY_API_TOKEN` | Direct calls. New, optional |

- **Signalling** needs nothing set up. Browsers ask our server for news about
  three times a second while connecting, then every four seconds. Messages are
  kept encrypted and deleted once read. This avoids a paid messaging service; the
  price is up to a third of a second when connecting.
- **Vercel** needs no change beyond the two variables.

## 14. Browsers

Only Chrome on a Mac has been tested, including at phone sizes. **No real phone
has been used for this version.** The rest is what each browser is documented to
support.

| | Direct calls | LiveKit, encrypted | Share own screen | Background blur |
|---|---|---|---|---|
| Chrome, Edge (computer) | Tested | Tested in version 1 | Yes | Yes |
| Firefox (computer) | Expected | Expected | Yes | Expected |
| Safari (Mac) | Expected | Expected | Yes | Expected |
| Safari (iPhone, iPad) | Expected | Expected | No: Apple doesn't allow it | Offered only if fast enough |
| Chrome (Android) | Expected; tested at phone size | Expected | No | Offered only if fast enough |
| Inside Instagram, WhatsApp, Facebook | Often blocked by the app. People are told to open their browser | Same | No | No |

## 15. The two compared

| | LiveKit | Direct |
|---|---|---|
| People | Up to the limit you set | Two |
| Carried by | LiveKit's servers, EU region | Cloudflare's relay, or straight across if you allow it |
| Encryption | Key from our server, LiveKit can't open it | Key agreed by the two browsers, relay can't open it |
| Other person's internet address | Never shown | Never shown with addresses kept private, which is the default |
| Mute and chat limits | Enforced by a server | Carried out by the browsers |
| Removing someone, ending | Final | Final |
| Weak connection | Several sizes sent, each person gets what suits | One picture, made smaller or stopped so sound keeps going |
| Free each month | 5,000 minutes and 50 GB, then it stops | 1,000 GB, then $0.05 a GB |

## 16. Security

- Relay passes are made by our server, only for someone who has been let in,
  expire, and are cancelled when someone is removed or the meeting ends. The
  Cloudflare key never reaches a browser.
- Every signalling request is checked again: signed in or a valid guest,
  admitted, in this meeting, holding this connection. Sizes and numbers are
  limited, and old or repeated messages are dropped.
- Two places in a direct call, held by the database itself.
- With addresses kept private, both browsers use the relay only, and our server
  strips any other route from what it passes on.
- Nothing in the logs about who, what or where. Failures record a service, a
  stage and a kind of browser.
- Emails carry no meeting address. The button asks people to sign in.

## 17. For the organisation to decide

1. Add Cloudflare to the record of processing and, if used, the privacy policy.
   It doesn't promise that relayed calls stay in the EU.
2. Whether addresses must always be kept private. They are, unless changed.
3. Whether a data protection impact assessment needs updating for direct calls.
4. Whether mute being a request, not a guarantee, matters in a direct call.
5. Recording, transcription and AI remain off until someone decides otherwise.

## 18 and 19. Cost

Expected cost: **nothing** at present numbers, on both free allowances. Estimates
and prices are in [`thrivmeet.md`](thrivmeet.md#cost). Two differences matter:

- LiveKit's free plan stops at its limit. **Cloudflare charges past its own.**
- The Meetings page shows both, warns by email at 50, 75, 90 and 95%. With
  *Choose for me*, new meetings avoid a service near its limit. With a fixed
  choice they don't: that is your instruction, and it is kept. Calls going on are
  left alone. The
  figures are our estimates; the exact ones are on each company's website
  (cloud.livekit.io, and dash.cloudflare.com under Realtime).

## 20 and 21. Tests and measurements

Automated tests: 1,033 run, all pass. Type checks, lint and the production build pass.

Two Chrome windows with pretend cameras, against a small relay running on the
same computer. This shows the code works; it says nothing about Cloudflare's
speed or real networks.

| What | Result |
|---|---|
| Let in, to both pictures showing | 3.9 to 5.7 seconds (target 2 to 5) |
| First sound, after joining | 0.7 to 2.9 seconds |
| Relay gone for 3 seconds | Nobody is told; carries on |
| Relay gone for 8 seconds | Told after about 6; back within 1.5 to 4.5 of its return |
| Relay gone for 45 seconds | Back about 1 second after its return, without being asked for the camera again |
| Our own server unreachable mid-call | The call doesn't notice |
| Reloading the page | Back in 2.8 seconds |
| LiveKit unreachable, moving allowed | In by the direct route after about 31 seconds |
| 600 kbit/s | Picture settles at 270 to 405 lines, sound untouched |
| 150 kbit/s | 180 lines, about 1 to 2% of sound patched over |
| 1 packet in 10 lost | Down to 180 lines within 20 seconds, about 2% of sound patched over |
| After leaving | No camera, microphone or connection left open |
| Long call | 15 minutes: no gap in the picture, memory level at 7 to 8 MB, one connection throughout, 20 requests a minute to our server. About 20 frames a second, all the pretend camera gives |

Missed or not shown: the 5 second target was passed once, on a busy computer.
720 lines is reached after about 20 seconds, not at once. Pretend cameras give 20
frames a second, so 24 to 30 wasn't tested.

An independent review of the code found 13 faults, all fixed: among them a call
that could end just as the other person came back, a mute that did nothing in the
first seconds of a LiveKit call, a shared screen that vanished for someone on
sound only, and relay passes that weren't all cancelled. Those our server decides
have tests of their own; the rest were tried again in the browser.

### LiveKit, repeated after the rewrite

13 December, against LiveKit 1.14.0 running on the same computer. 58 of 59 checks
pass: the waiting room, every in-call feature, guests, files, drawing, muting,
removal, ending, filing notes, encryption (refused without it, and nothing
readable on the wire), phone size, and the pages around a call.

| What | Result |
|---|---|
| LiveKit frozen for 9 seconds | Told; sound and picture back 6 seconds after it returned |
| LiveKit restarted mid-call | Both back by themselves in 9 seconds, still encrypted |
| Third person let in to a direct call | All three see and hear each other on LiveKit after 11 seconds |
| Cloudflare's end fails mid-call, moving allowed | Sound back on LiveKit after 32 seconds, by itself |
| The same, pressing *Try backup connection* | Offered after 16 seconds, back 3 seconds later |
| Cloudflare's end down before anyone joins | Host in on LiveKit after 31 seconds |
| Muting before the sound has gone out | Nothing is heard, on either service |

The one miss: on a very poor line (200 kbit/s, 15% of it lost) sound is broken for
the first 20 to 40 seconds, until the picture has been given up. The version live
before this work, tested side by side, does the same.

## 22. Still to test

- LiveKit's own cloud after the rewrite: one real team call, straight after release.
- Cloudflare's real relay: *Meetings → Run the tests*, once the key is in.
- Real phones: iPhone to Android, each to a computer, two networks, both ways up.
- A phone call arriving, the screen locking, Bluetooth, Wi-Fi to mobile data.
- A full 60 and 90 minute session.

## 23. Known limits

- A direct call drops its picture to one size for the person receiving it, since
  there is only ever one.
- If both browsers are behind networks that block relays, it can't connect. It
  tries secure web ports first; a few company networks block those too.
- Moving services stops sound and picture for a few seconds.
- The relay figures are estimates, from what each browser says it received.

## 24 and 25. What you need to do

1. Done 13 December: migration 0022 and the deployment.
2. For direct calls: the Cloudflare key and two Vercel variables.
3. Run the tests on the Meetings page, then a call on two devices.

## 26. Rolling it out

1. Apply the migration, deploy. Everything stays on LiveKit.
2. One LiveKit team call on two devices, to confirm the rewrite.
3. Add the Cloudflare key, redeploy, run the tests.
4. Turn direct calls on, leave *LiveKit for everything*. Try direct team calls
   between staff on real phones for a few days.
5. Turn on *Let a failing call move*. LiveKit now has a backup.
6. If that goes well, try *Choose for me*. It covers every practitioner at once,
   so pick a quiet week.

## 27. Going back

- **Direct calls only:** set *LiveKit for everything*, untick *Direct calls* and
  *Let a failing call move*. Takes effect for the next meeting, no deployment.
- **The whole change:** in Vercel, promote the previous deployment. The database
  additions can stay; the older version ignores them.
- **ThrivMeet altogether:** untick *ThrivMeet is on*. People go to the backup room
  saved with their session.
