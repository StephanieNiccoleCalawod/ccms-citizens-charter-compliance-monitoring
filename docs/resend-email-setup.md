 Resend Email Setup (CCMS)

**Goal:** turn on the CCMS emails through Resend on the Vercel deployment.
**Code changes needed:** none. The code already supports Resend. This is configuration only.

> Do **not** commit the Resend API key. Put it only in Vercel env vars or in local `.env.local` (git-ignored).

---

## 1. Emails covered by this setup

| # | Email | Service | Trigger | Sent through | Timing |
|---|---|---|---|---|---|
| 1 | Acknowledgement – "Acknowledgement of your request {tracking no}" | operations-service | Transaction started **with a client email** (`modules/transaction/start.js:248`) | Resend HTTP API (`lib/idempotent-mail.js`). SMTP is not allowed for this one. | Cron `/api/jobs/acknowledgement-emails` (09:00 UTC = 5:00 PM PH), retry 17:00 UTC (1:00 AM PH) |
| 2 | Transaction receipt – "Your CCMS transaction receipt {tracking no}" | operations-service | Transaction receipt queued (`modules/transaction/receipt.js`) | SMTP (`lib/mailer.js`) | Cron `/api/jobs/receipt-emails` (01:30 UTC = 9:30 AM PH) |
| 3 | Complaint reference – "Your CCMS complaint {reference}" | oversight-service | Citizen files a complaint (`modules/complaints/complaints.js:142`) | SMTP (`lib/mailer.js`) | Immediately |
| 4 | Password reset link | identity-service | Super Admin requests a reset (`lib/accounts.js:290`) | SMTP via nodemailer (`lib/mailer.js`) | Immediately |

**Clerk emails** (invitations, sign-in codes, verification) are **not** part of this setup. Clerk sends them itself, so no Clerk dashboard change is needed.

**Current state:** email settings are empty in every service, so nothing is being sent. Receipts and acknowledgements stay `PENDING`, and complaint and reset emails are skipped or only printed to the console.

---

## 2. Resend account setup

1. Log in to <https://resend.com>.
2. **Domains → Add Domain** → enter **`cccms.pupqc.tech`** (our CCMS subdomain, which already points to the Vercel frontend).
3. Ask the **owner of the `pupqc.tech` DNS** to add the records Resend shows. We cannot add them ourselves.

   > **Who owns the DNS:** `pupqc.tech` is hosted at **Name.com** (nameservers `ns*.name.com`, checked 2026-11-30). It is managed by the **PUP QC AAIP provider team**, the same team that owns the shared Clerk application and added `cccms.pupqc.tech` → Vercel and the Clerk records (`clerk.pupqc.tech`, `clkmail.pupqc.tech`, ...). **Clerk is not a DNS provider.** Clerk only shows the records; they live at Name.com.
   >
   > Send them the exact records from the Resend dashboard (a screenshot or copied table) and ask them to add them to the `pupqc.tech` zone.

   The records look roughly like this; copy the exact values from Resend:

   | Type | Name (host) | Value | Purpose |
   |---|---|---|---|
   | TXT | `resend._domainkey.cccms` | `p=MIGf...` (long key from Resend) | DKIM |
   | MX | `send.cccms` | `feedback-smtp.<region>.amazonses.com` (priority 10) | Bounce handling |
   | TXT | `send.cccms` | `v=spf1 include:amazonses.com ~all` | SPF |
   | TXT *(optional)* | `_dmarc.cccms` | `v=DMARC1; p=none;` | DMARC |

   - The host is shown relative to the `pupqc.tech` zone. Some DNS panels want only the host part (`resend._domainkey.cccms`), others want the full name (`resend._domainkey.cccms.pupqc.tech`). If the panel adds the zone itself, do not type `.pupqc.tech`.
   - These do **not** conflict with the existing records: Clerk's are at the `pupqc.tech` level (`clerk.`, `accounts.`, `clkmail.`, `clk._domainkey`, `clk2._domainkey`), and the `cccms` CNAME to Vercel stays as is. The Resend records are *children* of `cccms` (`resend._domainkey.cccms`, `send.cccms`), so they can coexist with that CNAME. **Do not delete or edit any existing record.**
   - If a `_dmarc.cccms` record already exists, keep it and do not add a second one.
4. Click **Verify** in Resend and wait until the status shows **Verified**. This is usually minutes, but can take up to a few hours.
5. **API Keys → Create API Key** with *Sending access*. Copy the key (`re_...`). It is shown only once.

> Until `cccms.pupqc.tech` shows Verified, you can test with `onboarding@resend.dev` as the sender, but Resend will deliver **only to the Resend account owner's email**.

Sender used below: `PUP CCMS <no-reply@cccms.pupqc.tech>`. Every FROM value must use the verified domain.

---

## 3. Vercel environment variables

For each project: **Vercel → Project → Settings → Environment Variables**. Tick **Production** (and **Preview** if used).

### 3a. operations-service (emails #1 and #2)

| Key | Value |
|---|---|
| `ACK_EMAIL_PROVIDER` | `resend` |
| `RESEND_API_KEY` | `re_...` |
| `ACK_EMAIL_FROM` | `PUP CCMS <no-reply@cccms.pupqc.tech>` |
| `SMTP_HOST` | `smtp.resend.com` |
| `SMTP_PORT` | `465` |
| `SMTP_USER` | `resend` (the literal word) |
| `SMTP_PASS` | `re_...` (same API key) |
| `EMAIL_FROM` | `PUP CCMS <no-reply@cccms.pupqc.tech>` |

Also confirm that `CRON_SECRET` is set. The jobs refuse to run without it.

### 3b. oversight-service (email #3)

| Key | Value |
|---|---|
| `SMTP_HOST` | `smtp.resend.com` |
| `SMTP_PORT` | `465` |
| `SMTP_USER` | `resend` |
| `SMTP_PASS` | `re_...` |
| `EMAIL_FROM` | `PUP CCMS <no-reply@cccms.pupqc.tech>` |

### 3c. identity-service (email #4)

Same five keys as 3b.

### 3d. Redeploy

New env vars are only picked up by a new deployment. In each of the three projects: **Deployments → ⋯ on the latest → Redeploy**.

---

## 4. Local development (optional)

Put the same keys in each service's `.env.local`:

- `apps/operations-service/.env.local`: the keys from 3a (`SMTP_HOST` is currently empty there).
- `apps/oversight-service/.env.local`: the keys from 3b.
- `apps/identity-service/.env.local`: the keys from 3b. The `SMTP_*` lines are commented out (`#`) now, so uncomment them first.

Cron does not run locally. Trigger the jobs by hand:

```powershell
curl.exe -H "Authorization: Bearer <CRON_SECRET>" http://localhost:<operations-port>/api/jobs/acknowledgement-emails
curl.exe -H "Authorization: Bearer <CRON_SECRET>" http://localhost:<operations-port>/api/jobs/receipt-emails
```

---

## 5. Verification checklist

- [ ] Domain shows **Verified** in Resend
- [ ] Env vars added to operations, oversight and identity on Vercel
- [ ] All three projects redeployed
- [ ] **Complaint test:** file a complaint with your own email. It should arrive within seconds. This proves SMTP works.
- [ ] **Password reset test:** as Super Admin, reset a test account's password. The link email should arrive.
- [ ] **Acknowledgement test:** start a transaction with a client email, then in **Vercel → operations project → Settings → Cron Jobs**, click **Run** on `/api/jobs/acknowledgement-emails`. The email should arrive.
- [ ] **Receipt test:** same as above, but run `/api/jobs/receipt-emails`.
- [ ] Each sent email appears in **Resend → Emails** as *Delivered*.

---

## 6. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| Resend shows *403 / domain not verified* | The FROM address does not match a verified domain. Fix the DNS records or the FROM value. |
| Delivered only to my own email | Still using `onboarding@resend.dev`. Verify a real domain. |
| Nothing in Resend, nothing in logs | Env vars were added but the project was not redeployed. |
| Acknowledgement stays `PENDING` | `ACK_EMAIL_PROVIDER` is not exactly `resend`, `RESEND_API_KEY`/`ACK_EMAIL_FROM` is empty, the cron has not run yet, or the transaction has no client email. |
| Receipt stays `PENDING`/`FAILED` | `SMTP_HOST` or `EMAIL_FROM` is empty, or the SMTP auth is wrong (`SMTP_USER` must be `resend`). The job retries on the next run. |
| Cron returns 401 | `CRON_SECRET` is missing or does not match. |
| Password reset returns `EMAIL_DELIVERY_FAILED` | Check the identity-service logs for the `[identity] password reset email failed:` line. It is usually SMTP auth or the FROM domain. |

Where to look: **Resend → Emails / Logs** and **Vercel → Project → Logs**.
