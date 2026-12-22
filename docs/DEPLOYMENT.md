# Deployment

Three free services, one job each.

| Service | Job | Why there |
|---|---|---|
| [Neon](https://neon.tech) | PostgreSQL | Free, and keeps data when the server sleeps |
| [Render](https://render.com) | The API and the training | Training needs one long-running process |
| [Vercel](https://vercel.com) | The website | The public pages load at once, even while Render sleeps |

Visitors only ever use the Vercel address. Vercel passes `/api` on to Render, so the browser sees one site and the
session cookie needs no cross-site exceptions.

## Steps

1. **Neon.** Create a project in Singapore, the region `render.yaml` uses. Copy the connection string.
2. **Render.** New, Blueprint, choose this repository. Paste the Neon string as `DATABASE_URL`. For `PUBLIC_URL`, enter
   the Vercel address you plan to use; correct it after step 3 if it differs. When the service is live, note its
   address and copy the value of `PROXY_SECRET`.
3. **Vercel.** Import this repository and leave the build settings alone, since `vercel.json` holds them. Add two
   environment variables, then deploy:
   - `BACKEND_URL`: the Render address, with no slash at the end
   - `PROXY_SECRET`: the value copied from Render
4. **Check.** Open the Vercel address, start a run, and watch it train. Opening the Render address should send you to
   the Vercel one.

Migrations run by themselves whenever the server starts. Both hosts redeploy on every push to `main`.

## Settings

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | Render | The Neon connection string |
| `SESSION_SECRET` | Render, generated | Signs sessions. Changing it signs everyone out |
| `PROXY_SECRET` | Render, generated, and Vercel | Proves a request came through Vercel, so rate limits can trust the visitor's address it reports |
| `PUBLIC_URL` | Render | Sends anyone who opens the Render address to the real site |
| `BACKEND_URL` | Vercel | Where `/api` goes |
| `SITE_URL` | Vercel, optional | Set it for a custom domain. Otherwise Vercel's production address is used in canonical links and the sitemap |

## What free means

- Render stops the server after 15 minutes without traffic. The next visitor waits up to a minute for anything that
  needs it. The front page and How it works do not.
- A run in progress when the server stops or redeploys is marked as interrupted. Its rounds so far are kept.
- The free server has about a tenth of a processor, so runs train one at a time and others queue.

## Everything on one host

The Docker image also serves the website itself. Leave `PUBLIC_URL` and `PROXY_SECRET` empty, and set
`CLIENT_IP_HEADER` only if a proxy you control always overwrites that header.
