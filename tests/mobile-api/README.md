# Mobile API: local end-to-end test

`run-e2e.mjs` drives the mobile API (`/api/mobile/v1`) the way the app would:
sign-up and login, password reset, the job board, applying with a CV, video
screening, interviews, hire requests, invoices with PayPal and bank transfer,
admin tools, account deletion and rate limits. It makes 75 checks.

It never touches production:

- the website runs from a **throwaway copy** on your machine;
- data goes to a **throwaway local PostgreSQL** database;
- PayPal, Supabase Storage and Resend are replaced by **fakes**
  (`fake-services.mjs`), so no money moves, no files are uploaded and no
  emails are sent.

The runner refuses to start if the website, the fakes or `DATABASE_URL` are not
on `127.0.0.1` / `localhost`. Each run signs up its own users (with a unique
suffix), so you can run it again on the same test database.

Needs Node.js 20 or newer.

## 1. Make a throwaway copy of the website

```bash
rsync -a --exclude node_modules --exclude .next --exclude .git ./ ../hiring-remote-test/
cd ../hiring-remote-test
npm ci
```

Never copy the production `.env` into it.

## 2. Start a local PostgreSQL with SSL

`lib/prisma.ts` always connects with SSL, so the test server must have SSL
turned on (a self-signed certificate is fine). Any local PostgreSQL 14 or newer
works. This is the setup that was used, with no install and no Docker:

```bash
mkdir -p /tmp/rh-pg && cd /tmp/rh-pg
npm init -y > /dev/null && npm i embedded-postgres@17.12.0-beta.19
BIN=node_modules/@embedded-postgres/darwin-arm64/native/bin   # e.g. linux-x64 on Linux
# Only if npm skipped install scripts (the binaries then fail to start):
#   node node_modules/@embedded-postgres/darwin-arm64/scripts/hydrate-symlinks.js
$BIN/initdb -D data -U postgres --auth=trust -E UTF8
openssl req -new -x509 -days 30 -nodes -subj "/CN=localhost" \
  -keyout data/server.key -out data/server.crt && chmod 600 data/server.key
printf "port = 55432\nlisten_addresses = '127.0.0.1'\nssl = on\nunix_socket_directories = ''\n" >> data/postgresql.conf
$BIN/pg_ctl -D data -l pg.log start -w
```

Then, in the website copy, create the database and its tables:

```bash
node -e "const {Client}=require('pg');const c=new Client({connectionString:'postgresql://postgres@127.0.0.1:55432/postgres?sslmode=no-verify'});c.connect().then(()=>c.query('CREATE DATABASE hiring')).then(()=>c.end())"
DATABASE_URL='postgresql://postgres@127.0.0.1:55432/hiring?sslmode=no-verify' npx prisma db push
```

## 3. Point the copy at the fakes (in the copy only)

Create `.env` in the copy:

```bash
DATABASE_URL=postgresql://postgres@127.0.0.1:55432/hiring?sslmode=no-verify
SESSION_SECRET=any-long-random-string-for-testing-only
RESEND_API_KEY=re_test_dummy_key
RESEND_BASE_URL=http://127.0.0.1:4030
EMAIL_FROM=Remote Hirring <hr@remotehirring.com>
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4020
NEXT_PUBLIC_SUPABASE_ANON_KEY=fake-anon-key
SUPABASE_SERVICE_ROLE_KEY=fake-service-role-key
NEXT_PUBLIC_PAYPAL_CLIENT_ID=fake-paypal-client
PAYPAL_CLIENT_SECRET=fake-paypal-secret
PAYPAL_ENV=sandbox
NEXT_PUBLIC_APP_URL=http://127.0.0.1:3111
NEXT_PUBLIC_PAYMENT_BANK_NAME=Test Bank
NEXT_PUBLIC_PAYMENT_BANK_ACCOUNT_NAME=Remote Hirring Ltd
NEXT_PUBLIC_PAYMENT_BANK_ACCOUNT_NUMBER=12345678
MOBILE_APP_PAYPAL_RETURN_URL=remotehirring://paypal
```

Three code changes, also in the copy only:

1. **PayPal.** Its address is hard-coded. Send it to the fake:
   ```bash
   sed -i.bak 's#https://api-m.sandbox.paypal.com#http://127.0.0.1:4010#' lib/paypal.ts lib/mobile-api/paypal.ts
   ```
2. **Sentry.** The DSN is hard-coded in `sentry.server.config.ts`,
   `sentry.edge.config.ts` and `instrumentation-client.ts`. Set `dsn: ""` in all
   three, or test errors are reported to the real Sentry project.
3. **Build config.** Replace `next.config.mjs` with the same settings minus the
   Sentry wrapper (which uploads source maps):
   ```js
   const nextConfig = {
     typescript: { ignoreBuildErrors: true },
     serverExternalPackages: ['@supabase/supabase-js'],
   }
   export default nextConfig
   ```

## 4. Run

Use three terminals, all in the copy:

```bash
node tests/mobile-api/fake-services.mjs                    # 1: fakes on 4010, 4020, 4030
npx next build && npx next start -p 3111 -H 127.0.0.1     # 2: the website
DATABASE_URL='postgresql://postgres@127.0.0.1:55432/hiring?sslmode=no-verify' \
  node tests/mobile-api/run-e2e.mjs                        # 3: the test
```

A good run ends with `75 passed, 0 failed` and exit code 0. A failed check
prints the request, the expected status and what came back.

While it runs you can look at what the fakes received:

- `http://127.0.0.1:4030/__debug/emails`: every email, including reset codes;
- `http://127.0.0.1:4020/__debug/files`: every stored file (CVs, videos, images).

## What the database step does

The only direct database write is in the first check: it promotes the first
test account to `super_admin`, because no endpoint can create one. Everything
else goes through the API, exactly as the app would.

## Clean up

Stop the three processes, then stop and delete the test database:

```bash
/tmp/rh-pg/node_modules/@embedded-postgres/darwin-arm64/native/bin/pg_ctl -D /tmp/rh-pg/data stop -m fast
rm -rf /tmp/rh-pg
```

Finally delete the `hiring-remote-test` copy from step 1.
