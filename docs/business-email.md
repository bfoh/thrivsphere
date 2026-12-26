# Business email (checklist §8)

The checklist asks for:

- a shared general mailbox (such as `info@`) that Patience and Lucy each open
  with their own login;
- an individual mailbox for each of them;
- room for more staff;
- MFA, business ownership of the admin account, and website enquiries
  delivered to the business mailbox.

## Where things stand (checked 26 December 2026)

- Business email is with **Lark**, on the free Starter plan. The domain's MX
  records point to Lark, so `@thrivsphere.org` addresses can receive mail.
- Staff can read and send it inside the back office, under **Mail**. Setting
  that up, including the shared `info@` mailbox, is in `docs/lark-mail.md`.
- The website still shows `patbarning@yahoo.co.uk` as the contact address, and
  its emails use it as their reply-to address, until the owner confirms a
  domain address. It is `brand.email` in `src/data/site.ts`.
- Website enquiries and the other team alerts go to the address in
  `ENQUIRY_TO_EMAIL`: `info@thrivsphere.org` since 26 December 2026. It was a
  Gmail inbox before.
- The website's own emails are sent by Brevo from `no-reply@thrivsphere.org`.

## 1. Accounts in Lark

1. **Users:** `patience@thrivsphere.org` and `lucy@thrivsphere.org`, each with
   their own sign-in. Never share one.
2. **Shared mailbox:** `info@thrivsphere.org` as a *public mailbox*, with both
   as members.
3. **MFA:** turn on two-step verification for every user in the Lark Admin
   Console.
4. **Admin:** the owner is the main administrator. A developer, if needed, gets
   a limited role that can be removed.

## 2. DNS

- **MX:** Lark's three records. Already in place.
- **SPF:** a domain may have only **one** SPF record. The present one names
  Lark alone: `v=spf1 +include:spf.onlarksuite.com -all`. To cover the website's
  emails as well, change it to
  `v=spf1 include:spf.onlarksuite.com include:spf.brevo.com ~all`.
- **DKIM:** off in Lark until an administrator turns it on, and without it email
  is likelier to land in spam. Lark Admin Console → Product Settings → Mail →
  Security and Anti-spam → DKIM Authentication → **Turn On**, add the TXT record
  it shows in Vercel's DNS, then **Verify**. It sits beside Brevo's; they use
  different names.
- **DMARC:** keep the `_dmarc` record. Once mail has flowed cleanly for a few
  weeks, tighten `p=none` to `p=quarantine`.
- **Keep:** the `brevo-code` TXT record and Brevo's DKIM records.

## 3. Point the website at the shared mailbox

Once `info@` receives mail:

```bash
vercel env rm ENQUIRY_TO_EMAIL production
printf '%s' "info@thrivsphere.org" | vercel env add ENQUIRY_TO_EMAIL production
```

Then redeploy. Send a test enquiry from `/contact` and a test reply to a
booking email, and check both arrive in `info@` (§15).

If the owner chooses an address other than `hello@` for the website, change
`brand.email` in `src/data/site.ts`.
