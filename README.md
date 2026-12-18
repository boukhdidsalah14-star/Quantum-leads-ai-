# Quantum Leads AI

Mobile-first lead finder and tracker for promoting your memecoin, forex and binary trading apps. Runs on Cloudflare Workers + D1.

## What it does
- **Finder**: searches public posts on Mastodon, Reddit, Bluesky and public Telegram channels for people asking about memecoins, forex or binary trading. Each post gets an interest score (0-100); promoters and bots are filtered out or scored down.
- **Leads**: save matches, search, filter, add notes, import/export CSV.
- **Reply helper**: writes a short reply that discloses you are the developer and never promises profit. Uses Workers AI if the `AI` binding exists, otherwise a built-in template.
- **Tracker**: New, Contacted, Replied, Customer, Archived.
- Installable PWA, works well on a phone.

Nothing is sent automatically. You copy the reply, open the post and send it yourself.

## Deploy
The database tables and columns create themselves on the first request, so no manual migration is needed. Push to `main` and Cloudflare deploys it.

Optional: lock the app with an access key.
```sh
npx wrangler secret put APP_KEY
```
When `APP_KEY` is set, the app asks for it once per device.

## Notes
- Reddit often blocks requests from cloud servers. If it fails, use Mastodon or Bluesky.
- The finder reads public posts only. It does not collect private data or emails.
- Binary options are banned or restricted in many countries. Check local rules before promoting.

## Local
```sh
npm install
npx wrangler dev
```
