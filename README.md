# In the Forest

Track archery scores for members and guests, resume a shoot offline, and review
rounds in History and Trends.

## Local development

Use Node 24 and Yarn. In `.env.local`, configure the app's pooled `DATABASE_URL`
and `AUTH_SECRET`. Google sign-in uses
`AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`. Email sign-in uses `AUTH_RESEND_KEY`
and a verified sender in `AUTH_EMAIL`.

With the database schema in place, run `yarn install --frozen-lockfile` and
`yarn dev:local`, then open [localhost:3000](http://localhost:3000).
This binds to localhost and uses Cloudflare's public Turnstile test keys.
Sign-in emails and Google authentication still use your configured providers.

For `yarn dev` and production, set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` before
building and `TURNSTILE_SECRET_KEY` on the server. Allow the site's hostname
in the Cloudflare widget. Both login methods require a verified `login` action.
Email requests are limited to three outstanding links per address issued
within the last 15 minutes.

Run `yarn lint`, `yarn test --runInBand` and `yarn build` to check changes.
The database tests run locally in PGlite.

## Database

The app uses Drizzle and Postgres. Set the server-only `DATABASE_URL` to a pooled
connection for a role scoped to the seven public application tables. Keep the
owner's direct `DATABASE_URL_UNPOOLED` in the migration and backup environment.
The application role must have no access to `mongo_archive`.

Grant the application role `USAGE` on `public.users_user_number_seq` after
migrating or restoring. New signups receive a unique number shown in their
account menu with at least three digits. PostgreSQL sequences can skip numbers
when a transaction fails. Existing numbers are preserved. Accounts without
numbers are numbered in creation order, with the original ID breaking ties.

### Schema migrations

Run `yarn db:generate` after changing the schema, review
the generated SQL and run `yarn db:migrate` against the intended direct endpoint.
Treat the branch, host, database name and role as separate checks.

### Backups

Install PostgreSQL client tools (`brew install libpq` on macOS) matching or
newer than the server. Run `yarn backup:db` with the direct owner connection.
The custom-format dump includes the restricted archive and migration state.
It contains personal data and credentials. Protect it like the database.
Use a fresh, isolated database and an owner connection for a test restore.

```bash
pg_restore --exit-on-error --single-transaction --no-owner --no-acl \
  --dbname="$EMPTY_RESTORE_DATABASE" backups/archery-YYYY-MM-DDTHH-MM-SS.sssZ.dump
```

Recreate role grants separately before allowing app access. Check table counts
and archive isolation after restoring.
