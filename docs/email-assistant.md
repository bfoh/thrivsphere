# The email assistant

Reads the founder's own mailbox when they press a button, says what is in it, and drafts replies
they ask for. It lives in `/admin/mail`. **It is switched off on the live site.**

## What it does

- **Summary** covers the newest 20 emails in the inbox. Every conversation is listed, even one the
  assistant left out. Nothing is marked as read, moved or hidden.
- **Draft a reply** writes what the person says they want to say and opens it in the ordinary
  editor. It goes out only when they press Send.
- An email whose words suggest that somebody may be at risk is not sent to the AI. It is shown
  whole, with no summary, no score and no draft. The AI is told to hand back any others it notices.
  Neither catches everything, so the page says to open an email to be sure.

## What it cannot do

It has no way to send, save, delete, move or file. A draft holding a web address, an email address
or a long number that the person did not give is thrown away. Shared mailboxes such as info@ and
everyone but the founder are refused.

## What leaves our systems

The words, subjects, dates and senders' names of the emails it reads go to Anthropic. The From, To
and Cc addresses do not, nor do attachments, though an address written inside an email does. We
store none of it: only the cost is recorded. The provider's standard terms on keeping data apply
until something else is agreed with them.

## Before it is switched on

1. The owner's written decision.
2. A full data protection assessment, checked by an adviser.
3. New privacy wording, published.
4. Terms with the provider on where the data is handled and how long it is kept.

Then set `MAIL_ASSISTANT=on` and `MAIL_ASSISTANT_ANTHROPIC_API_KEY`, a key made for this alone, in
Vercel (Production). Remove either to switch it off. The limit is $10 a month.
