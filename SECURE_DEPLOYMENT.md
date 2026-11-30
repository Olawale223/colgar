# Colgar public site and Admin Studio

The public website and Admin Studio share this Next.js codebase but deploy as separate Cloudflare Workers. MongoDB Atlas stores content, staff roles, newsletter records, finance history, audit events, and orders. A Durable Object owns the MongoDB client and provides strongly consistent rate limits.

## 1. Prepare MongoDB Atlas

1. Create a MongoDB Atlas database and a dedicated database user with read/write access only to the Colgar database. Use TLS and a strong, unique password.
2. Restrict Atlas network access to the static Cloudflare Worker egress IP range available for your Cloudflare plan. Do not use `0.0.0.0/0` as a production allowlist. If your plan does not provide suitable static egress, configure an approved private-network path before deploying.
3. Copy `.env.example` to `.env.local` and set `MONGODB_URI`, `MONGODB_DB`, and a random `RATE_LIMIT_SECRET`.
4. Initialize indexes and seed starter records:

   ```powershell
   npm run db:init
   npm run seed:content
   ```

   The seed uses `$setOnInsert`, so edits and records already in MongoDB are preserved.
5. Add staff accounts explicitly. Provisioning sets or resets the staff password and generates a new authenticator secret:

   ```powershell
   $securePassword = Read-Host "New staff password" -AsSecureString
   $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
   try {
     $env:STAFF_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
     npm run staff:provision -- staff@example.org admin
   } finally {
     Remove-Item Env:\STAFF_PASSWORD -ErrorAction SilentlyContinue
     [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
   }
   ```

   The password is hidden while entered and must be 12–128 characters. Provisioning stores a PBKDF2 password hash and an encrypted authenticator secret, then prints a one-time `otpauth://` enrollment URI. Add that URI to an authenticator app and treat it as a secret. Re-running provisioning resets both credentials. Supported roles are `admin`, `content_editor`, and `finance_manager`; set `enabled` to `false` in MongoDB to revoke application access.

## 2. Configure password and authenticator sign-in

1. Generate three different random secrets of at least 32 characters for `RATE_LIMIT_SECRET`, `ADMIN_SESSION_SECRET`, and `ADMIN_MFA_ENCRYPTION_KEY`. Put them in `.env.local` for local development and `.dev.vars` for OpenNext preview. Keep the session and MFA-encryption secrets stable: changing the session secret invalidates active sessions; changing the MFA key requires provisioning staff accounts again.
2. Set `ADMIN_SESSION_SECRET` and `ADMIN_MFA_ENCRYPTION_KEY` as secrets on the Admin Worker. Do not put either in `vars`, source code, or a client-visible `NEXT_PUBLIC_` variable.
3. Staff sign-in requires an enabled MongoDB staff record, a password, and a current six-digit TOTP authenticator code. Session cookies are signed, HTTP-only, secure on HTTPS, same-site strict, and expire after eight hours. Each admin API checks the live staff role in MongoDB.
4. After the new Admin Worker is deployed and staff credentials are provisioned, disable Cloudflare Access protection on the Admin Studio hostname/Worker. Otherwise Access will intercept the request and its existing login will still appear before the new sign-in page. Do not disable the existing protection until the replacement is deployed and configured.
5. Keep MongoDB, Paystack, Resend, rate-limit, session, and MFA-encryption secrets out of source code and client-visible variables. Store Worker secrets with Wrangler.

## 3. Deploy the two Workers

Set the public production URL in the build environment (`NEXT_PUBLIC_SITE_URL=https://www.colgar.org`) and configure `.env.local` for the Cloudflare build. Install dependencies, generate Worker types, then deploy:

```powershell
npm install
npm run cf:typegen
npm run cf:deploy:public
npm run cf:deploy:admin
```

`wrangler.jsonc` sets `APP_ROLE=public` on the public Worker and `APP_ROLE=admin` on the `admin` environment. Middleware returns 404 for the other deployment's routes. Both environments use their own Durable Object namespace and deployment name while sharing the Atlas database.

Configure these Cloudflare variables on both Workers:

- `MONGODB_DB=colgar`
- `NEXT_PUBLIC_SITE_URL=https://www.colgar.org`

Configure secrets using Wrangler (repeat the commands with `--env admin` for the Admin Worker):

```powershell
npx wrangler secret put MONGODB_URI
npx wrangler secret put RATE_LIMIT_SECRET
npx wrangler secret put PAYSTACK_SECRET_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put NEWSLETTER_FROM
npx wrangler secret put ADMIN_SESSION_SECRET --env admin
npx wrangler secret put ADMIN_MFA_ENCRYPTION_KEY --env admin
```

`PAYSTACK_SECRET_KEY` is only needed on the public Worker. `RESEND_API_KEY` and `NEWSLETTER_FROM` are needed on both Workers. Use separate random rate-limit secrets for public and admin deployments. For local OpenNext Worker preview, copy `.dev.vars.example` to `.dev.vars` and fill in local/test values.

In Paystack, set the webhook URL to `https://www.colgar.org/api/public/payments/webhook`. Set the sender in Resend to a verified domain. Live payment and email flows require real provider secrets and callback/domain configuration.

## 4. Local development and verification

For regular Next.js development, set `MONGODB_URI` in `.env.local`, then run:

```powershell
npm run dev
npm run typecheck
npm run build
```

To test the actual Workers runtime and local Durable Object:

```powershell
npm run cf:preview
```

The adapter's Worker build/deploy commands are used instead of `next start` for Cloudflare. Do not run `npm run db:init` or seed scripts against production unless intentionally provisioning that database.

## Security and operations

- Staff passwords use PBKDF2-HMAC-SHA-256 with 600,000 iterations. Authenticator secrets are encrypted in MongoDB, TOTP codes cannot be reused, and each admin API checks the enabled staff role.
- Admin sessions use signed, HTTP-only cookies with an eight-hour expiry. Login attempts are rate-limited by client IP and account; raw IP addresses are not persisted.
- Rate limits are keyed by an HMAC of the client IP and stored in Durable Object SQLite; raw IP addresses are not persisted.
- Public content reads only published stories and visible products. Checkout prices are re-read from MongoDB on the server; order totals are not trusted from the browser. Payment confirmation verifies Paystack signature and order amount, currency, email, and reference before marking an order paid.
- Finance endpoints require an enabled `admin` or `finance_manager` staff record. Admin write operations are recorded in the MongoDB audit collection. MongoDB Atlas credentials must be least-privilege and rotated using Cloudflare secrets.
- Newsletter signup uses confirmation and unsubscribe tokens. Sending remains direct and capped at 500 confirmed subscribers per request; larger lists should use a queue.
- No live Atlas, Cloudflare Access, Paystack, or Resend credentials were present in this workspace. Run a deployed end-to-end test after provider configuration.
d