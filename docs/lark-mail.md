# Mail in the back office (Lark)

Staff read and send their business email at **/admin/mail**. The email stays in
Lark; the website shows it and acts on it through Lark's own API, using each
person's own sign-in.

- Each person opens **their own mailbox** and no one else's.
- **info@** is shared. It opens only for staff the founder has chosen who are
  also members of it in Lark.

## 1. Set up the app in Lark (once)

You need to be an administrator of the business's Lark organisation.

1. Go to <https://open.larksuite.com/app> and choose **Create Custom App**. Name
   it "ThriveSphere back office".
2. **Credentials & Basic Info:** copy the **App ID** and **App Secret** for
   step 2 below.
3. **Security Settings → Redirect URLs:** add exactly

   ```
   https://thrivsphere.org/api/lark/callback
   ```

   To try it on a computer, also add `http://localhost:3000/api/lark/callback`.
4. If **Security Settings** also shows a switch for refreshing
   `user_access_token`, turn it on. Newer apps don't have one (checked 12
   December 2026); for them the `offline_access` permission below does the job.
5. **Permissions & Scopes:** add these as *user* permissions:

   | Permission | Why |
   |---|---|
   | `mail:user_mailbox:readonly` | Whose mailbox this is, and which shared ones they belong to |
   | `mail:user_mailbox.message:readonly` | Read email |
   | `mail:user_mailbox.message.subject:read` | Show subjects |
   | `mail:user_mailbox.message.address:read` | Show who it is from and to |
   | `mail:user_mailbox.message.body:read` | Show the text |
   | `mail:user_mailbox.message:modify` | Mark read, star, move, bin, save drafts |
   | `mail:user_mailbox.message:send` | Send |
   | `mail:user_mailbox.folder:read` | Folders and unread totals |
   | `mail:event` | Be told when mail arrives |
   | `mail:user_mailbox.event.mail_address:read` | Know which mailbox it arrived in |
   | `offline_access` | Stay connected. Without it nobody can |

   Then add one *tenant* permission, `mail:public_mailbox`. It lets a founder
   create shared mailboxes and choose who is in them from Mail settings. It
   can't read email.

   To let a founder give staff their own addresses from Mail settings, add four
   more *tenant* permissions: `contact:contact` (add people), and
   `contact:user.base:readonly`, `contact:user.employee:readonly` and
   `contact:department.organize:readonly` (see who is there and who already has
   an address). Beside **Data access scope** press **Configure** and set
   *Contacts* to *All members*. `contact:contact` is a powerful one: it
   allows adding, changing and removing anyone in the business's Lark. The
   website only ever adds, but anyone who got hold of the App Secret could do
   the rest. Leave them all out if staff will be added in the Lark Admin Console.

   To add them all at once, use **Batch import/export scopes** on that page:

   ```json
   {
     "scopes": {
       "tenant": ["mail:public_mailbox", "contact:contact", "contact:user.base:readonly", "contact:user.employee:readonly", "contact:department.organize:readonly"],
       "user": [
         "mail:user_mailbox:readonly",
         "mail:user_mailbox.message:readonly",
         "mail:user_mailbox.message.subject:read",
         "mail:user_mailbox.message.address:read",
         "mail:user_mailbox.message.body:read",
         "mail:user_mailbox.message:modify",
         "mail:user_mailbox.message:send",
         "mail:user_mailbox.folder:read",
         "mail:event",
         "mail:user_mailbox.event.mail_address:read",
         "offline_access"
       ]
     }
   }
   ```

6. **Events & Callbacks** (optional; new mail then shows within a minute instead
   of about fifteen). Do step 2 below first, because Lark checks the address as
   you save it.
   - *Encryption Strategy:* create an **Encrypt Key**, and copy it and the
     **Verification Token**.
   - *Event configuration:* choose to send events to a **developer's server**,
     at `https://thrivsphere.org/api/lark/webhook`.
   - Add the event `mail.user_mailbox.event.message_received_v1`.
7. **Version Management & Release:** create a version, include Patience, Lucy and
   any other mail users under **Availability**, and submit it. Approve it in the
   Lark **Admin Console**. Nothing above works until a version is released, and
   any later change to permissions needs a new version.

## 2. Add the settings in Vercel

Vercel → Project → Settings → Environment Variables → **Production**:

| Variable | Value |
|---|---|
| `LARK_APP_ID` | From step 1.2 |
| `LARK_APP_SECRET` | From step 1.2. Mark it *Sensitive* |
| `LARK_REDIRECT_URI` | `https://thrivsphere.org/api/lark/callback` |
| `MAIL_ENCRYPTION_KEY` | Run `openssl rand -base64 32`. Mark it *Sensitive* |
| `LARK_WEBHOOK_VERIFICATION_TOKEN` | Optional, from step 1.6 |
| `LARK_WEBHOOK_ENCRYPT_KEY` | Optional, from step 1.6 |

Then redeploy. Never paste these into a chat, an email or the code. Leave them
out of Preview, so test versions of the site can't reach real mailboxes.

## 3. Shared mailboxes

After connecting your own account (step 4), a founder goes to **Mail settings →
Shared mailboxes → Create a shared mailbox**: type the address, such as `info`,
the name people see, tick who can use it, and confirm. The site makes it in Lark
as a *public mailbox* and adds those people there too. Someone who hasn't
connected yet is added to it in Lark when they do.

Ticking or unticking someone later changes both places. If Lark doesn't accept
the change, the page says so and what to do by hand.

- **Already made in Lark?** Use **Add one that's already in Lark**.
- **Without the `mail:public_mailbox` permission**, make it in the Lark Admin
  Console (Product Settings → Mail → Address Management → Public Mailbox), add
  its members there, then use **Add one that's already in Lark**.
- **Deleting a mailbox** is only done in the Lark Admin Console. **Remove** here
  just stops using it on the website.

If `info@` already exists as a person's own mailbox or as an alias, free the
address first; it has to be a public mailbox.

## Staff addresses

**Mail settings → Staff email addresses**, founders only:

- **Add a member of staff:** their name, an email address they already have, and
  the new address. Lark emails them an invitation, and they choose their own
  password. Then they follow step 4.
- **Show everyone in Lark → Give an address:** for someone who is in Lark
  without a business address.

Both make a real address and are recorded in the audit log. Changing or removing
an address or a person is only done in the Lark Admin Console. A Lark address
doesn't let anyone into the back office; invite them under **Staff** for that.

## 4. Connect each person

1. Sign in to the back office and open **Mail → Mail settings**.
2. Press **Connect Lark Mail** and sign in to Lark with your own
   `@thrivsphere.org` account. Accounts at any other domain are refused.
3. Allow the permissions. You come back to Mail settings, which says
   "Connected as …".

**A new member of staff:** give them a Lark account (see *Staff addresses*), add them to the app's
Availability, then steps 1–3. Tick them on any shared mailbox they need.

**When someone leaves:** removing or blocking them under **Staff** ends their
mail here straight away, and takes them off shared mailboxes in Lark where it
can. Close their Lark account too, in the Lark Admin
Console; the website can't do that.

## 5. Check it works

Use a private address of your own for the outside end.

- [ ] Patience connects. Her inbox matches the Lark app.
- [ ] Lucy connects, and sees only her own mailbox and `info@`.
- [ ] Signing in to Lark with the wrong account is refused.
- [ ] Send to the outside address. It arrives once, and shows once in Sent, here
      and in Lark.
- [ ] Reply from outside. It joins the same conversation, and the badge goes up.
- [ ] Reply, reply all and forward. The outside address sees one conversation.
- [ ] Send with a Bcc. The other recipients can't see it.
- [ ] Send a file of about 10 MB, and receive one. Both open.
- [ ] Start an email, close it, and reopen it from Drafts with its files.
- [ ] Read, star, archive and bin an email. The Lark app shows the same.
- [ ] Search for an old email.
- [ ] Open a newsletter. Its pictures stay hidden until **Show pictures**.
- [ ] Reply from `info@`. It comes from `info@`, and the other person can see who
      handled it.
- [ ] Patience unticks Lucy for `info@`. Lucy can't open it. Tick her again.
- [ ] Disconnect and connect again.
- [ ] Do the first few on a phone.
- [ ] The next day, everyone is still connected.

## What the free plan limits

- **10,000 requests a month** for all custom apps in the organisation together,
  starting again on the 1st. Opening a folder takes about three and an email one
  or two. Mail settings shows Patience the count, with a warning at 80%. At 90%
  the background checks stop, to leave the rest for people. If it runs out, mail
  stops here until the 1st but carries on in the Lark app. A paid plan removes
  the limit; then set `LARK_MONTHLY_CALL_LIMIT=0`.
- **20 people and 100 GB** for the whole organisation.
- Lark also limits how much each mailbox can send outside the organisation in a
  day. We stop at 20 emails in ten minutes and 200 a day for each person.

## Things to know

- **Suggested addresses** are people emailed before from any mailbox you can
  open. They're learnt as you send, and once a day from Sent, for email sent in
  the Lark app; the first time goes back through the latest 300. The × beside
  one stops it being suggested until it's written to again. Picking someone in
  the search box finds email to, from or copied to them.
- Sending takes at most 25 MB of files in one email.
- Trash is as far as this goes. Deleting for good is done in the Lark app.
  Drafts are the exception: a discarded draft is gone.
- Pictures can be attached but not placed in the text.
- Folders are made and renamed in the Lark app, and show here.

## How it is kept safe

- Lark sign-ins are stored encrypted, never reach the browser, and are renewed
  once a day by `/api/cron/mail`.
- Every request checks the person again. The browser names a mailbox as
  "personal" or by a shared mailbox's id, so there is no address to change.
- Mail is always read and sent as that person, so Lark applies its own rules as
  well. Only creating shared mailboxes and changing their members is done as the
  app, and only for a founder.
- Incoming email is cleaned and shown in a frame that can't run scripts. Pictures
  from the web are hidden, and come through our server when asked for.
- The addresses suggested are kept encrypted, one list per mailbox, and deleted
  when the mailbox is disconnected or removed. Nobody is shown people from a
  colleague's own mailbox.
- Email text isn't kept in our database. The log says what was done in the shared
  mailbox and by whom, without subjects or addresses.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Mail isn't set up yet" | Mail settings shows Patience which variables are missing. Add them and redeploy |
| Lark says the redirect address is wrong | The address in step 1.3 and `LARK_REDIRECT_URI` must be identical |
| Lark says the app isn't available to you | Add the person to Availability and release a version |
| "Needs reconnecting" for everyone | The app was changed or switched off, or `MAIL_ENCRYPTION_KEY` changed. Everyone connects again |
| "The Lark app needs one more permission" | Add `mail:public_mailbox` as a tenant permission and release a new version |
| `info@` isn't offered | It must be a public mailbox in Lark. Without the permission above, the founder must also be a member of it |
| Someone is refused `info@` though ticked | They aren't a member of it in Lark |
| "Lark is still keeping that address for someone who was deleted" | A deleted person keeps their address until both of their records go. In the Lark Admin Console: **Organization › Member and Department › Member › Deleted Members**, remove them; then **Mail › Address Management › Email Recycle Bin**, delete their mailbox (this throws away its mail; use **Transfer emails** first if any should be kept). Then create the address again |
