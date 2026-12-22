This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Database

The app uses Drizzle and Postgres. Set the server-only `DATABASE_URL` to a pooled
connection for a role scoped to the seven public application tables. Keep the
owner's direct `DATABASE_URL_UNPOOLED` in the migration and backup environment.
The application role must have no access to `mongo_archive`. Keep the existing
Auth.js secret, Google configuration and Resend configuration across cutover.

Grant the application role `USAGE` on `public.users_user_number_seq` after
migrating or restoring. New signups receive a unique number shown in their
account menu with at least three digits. PostgreSQL sequences can skip numbers
when a transaction fails. Existing numbers are preserved. Accounts without
numbers are numbered in creation order, with the original ID breaking ties.
The restricted import table keeps assignments stable across source refreshes.

### Schema and data migration

Use Node 24 and Yarn. Run `yarn db:generate` after changing the schema, review
the generated SQL and run `yarn db:migrate` against the intended direct endpoint.
Treat the branch, host, database name and role as separate checks.

The one-time import expects a MongoDB server supporting snapshot reads, the
existing `MONGODB_URI`, and an empty migrated Postgres database named `archery`.
It holds a full snapshot in memory, appropriate for this dataset. Keep the
migration credentials out of the web deployment. If using a separate ignored
environment file, run the importer directly, for example
`node --env-file=.env.migration.local --import tsx scripts/import-mongo.ts --verify`.

1. Back up MongoDB with `yarn backup:mongo`. Keep the original database intact.
2. Run `yarn db:import --stage` on an isolated target and `yarn db:verify` to
   compare every row. The importer validates aggregates, imports the active
   shoots and archives legacy collections and orphaned auth records as raw BSON.
   A mismatch rolls back the transaction. Repeating an identical import is safe.
3. Before switching, pause **all** MongoDB writers (including sign-in, session
   refresh and verification links) and keep the new app offline. Confirm the
   endpoints again. Run `yarn db:import --refresh-staging --writes-paused`
   to replace the staged snapshot including any source deletions. The flag
   acknowledges a manual pause. It does not stop any writers. Refresh refuses
   a target that changed independently. If it refuses, reconcile changes before
   proceeding. Do not clear the target.
4. Run `yarn db:verify`, test the scoped role, back up Postgres and check the
   restore. Confirm account access, Google and email sign-in, shared histories,
   privacy and score edits in an isolated rehearsal. Switch app traffic only
   after checks pass. Roll back to the original app and MongoDB before accepting
   Postgres writes if needed. After any new writes, pause and reconcile them
   before switching back. Never refresh a live database.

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

Recreate role grants separately before allowing app access. Check table
counts, archive isolation and the verification results. Continue MongoDB
source backups with `yarn backup:mongo` while the old app accepts writes.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
