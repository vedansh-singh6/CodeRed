# Deploying the LegacyLift AI demo (public URL, no .env needed)

The repo ships a `Dockerfile` (Node 22 + OpenJDK 17 + GnuCOBOL 3) and a `render.yaml`.
The server really compiles and runs both the COBOL and the Java, so it needs those
tools, which is why it is deployed as a Docker image.

Evaluators only open the URL. They never need a `.env`, an API key or any install.

## What works with and without a Gemini key

| Feature | No key on the host | Key set on the host |
|---|---|---|
| Analysis, business rules, code intelligence | yes | yes |
| Hand-written Java (Reference), real COBOL vs Java run | yes | yes |
| Wrong translation demo (verifier catches the bug) | yes | yes |
| Replay last Gemini run (saved real Gemini Java, executed for real) | yes, for samples with a saved run | yes |
| Ghost Logic Eliminator scan, eliminate and verify | yes | yes |
| Shadow Mode on any finished run | yes | yes |
| Convert with Gemini (live) | falls back to Replay with a note | yes |
| Ghost "Modernize the cleaned COBOL with Gemini" | shows a clear note | yes |

If the key is wrong or expired (Google answers 401/403/"API key not valid"), live
conversion switches to Replay with a friendly note instead of an error, and the
header chip says "Gemini · replay mode". The server re-checks the key every 10 minutes.

The key is read **only** from the host's environment variable `GEMINI_API_KEY`.
It is never in the repo, the image or the browser.

## Deploy on Render (free, no card)

1. Go to <https://render.com> and sign up with GitHub (Free plan).
2. Click **New +** → **Web Service**.
3. Choose the **Public Git Repository** tab and paste
   `https://github.com/vedansh-singh6/CodeRed`, then **Connect**.
   (The repo is public, so this needs no GitHub permissions from the repo owner.)
4. Fill in:
   - **Name**: `legacylift-ai` (this becomes `https://legacylift-ai.onrender.com`; pick another if taken)
   - **Region**: Singapore (closest to India)
   - **Branch**: `main` once the deploy PR is merged; until then the deploy branch
   - **Runtime / Language**: Docker (it detects the `Dockerfile`)
   - **Instance type**: **Free**
5. Under **Environment Variables** add:
   - `GEMINI_API_KEY` = paste a **fresh** key from <https://aistudio.google.com/apikey>
     directly into Render's value field. Never paste it into a chat, a file or a commit.
   - `PREWARM_REPLAYS` = `1` (makes one real Gemini run per sample at startup if a sample has no saved run, so Replay works)
   - `GEMINI_MODEL` = `gemini-3.8-flash` (optional; this is the default)
6. Open **Advanced** and set **Health Check Path** to `/healthz`.
7. Click **Deploy Web Service**. The first build takes about 5 minutes.
   When the log shows `LegacyLift running ... [public demo mode]`, open the URL.
8. Check: `https://<name>.onrender.com/healthz` returns `{"ok":true,...}`, and
   `https://<name>.onrender.com/app` shows green GnuCOBOL and Java chips.

Submit `https://<name>.onrender.com/app` (the workspace) or the root URL (overview page) in the form.

To change or remove the key later: Render dashboard → the service → **Environment** →
edit `GEMINI_API_KEY` → **Save, rebuild and deploy**.

### Free-tier behaviour to know before recording

- The free instance **sleeps after 15 minutes without traffic** and takes about a minute to wake.
  Open the URL a couple of minutes before recording or before the deadline.
  Optional: a free monitor such as UptimeRobot pinging `/healthz` every 10 minutes keeps it awake.
- The free CPU is small: a 10-test verification takes roughly 15 to 40 seconds there
  (2 to 5 seconds on a laptop). Shadow Mode is capped at 200 requests on the public demo.
- Files written at runtime (approvals, reports, new Gemini runs) are lost when the instance restarts.

## Ship saved Gemini runs with the image (recommended)

Replay uses `deploy/replays/<PROGRAM>/run.json` + `Main.java`, copied into `generated/`
at startup. These must be **real** Gemini output. Two ways to fill it:

- From the laptop, after "Convert with Gemini" has run for each sample:
  `node deploy/save-replays.js` then commit `deploy/replays/` and push.
- From the deployed server, after it has prewarmed with a key:
  `node deploy/save-replays.js https://<name>.onrender.com` then commit and push.

After that, Replay works on every restart even with no key or a stale key.

## Abuse protection (on automatically in the Docker image, `PUBLIC_DEMO=1`)

- Request bodies over 64 KB are refused (413).
- Per IP: 40 runs per 10 minutes; 6 live Gemini conversions per 10 minutes.
  Whole server: 60 live Gemini conversions per hour; at most 3 runs at once.
- cobc/javac compiles time out after 60 s, each program run after 10 s.
- Old finished runs are dropped from memory after 200.

All limits can be changed with env vars: `RATE_ACTIONS_PER_10MIN`, `RATE_LLM_PER_10MIN`,
`RATE_LLM_PER_HOUR`, `MAX_CONCURRENT_RUNS`, `MAX_BODY_BYTES`, `KEEP_FINISHED_RUNS`,
`SHADOW_MAX_REQUESTS`.

Local `npm start` is unchanged: none of these limits apply unless `PUBLIC_DEMO=1`.

## Run the same image locally (optional)

```
docker build -t legacylift .
docker run -p 3000:10000 legacylift                          # no key: replay mode
docker run -p 3000:10000 -e GEMINI_API_KEY=... legacylift    # live Gemini
```

Then open <http://localhost:3000/app>.

## Other hosts

The `Dockerfile` works unchanged on any Docker host that sets `PORT`
(Railway, Koyeb, Fly.io, Google Cloud Run). Set `GEMINI_API_KEY` as that platform's secret.
