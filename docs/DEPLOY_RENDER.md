# Put the demo online with Render (open it on any phone)

The app is one Docker web service: FastAPI serves the API and the built phone demo at `/ui/`.
The Dockerfile installs the ML libraries and **trains the risk model during the build**, so the
model file always matches the installed scikit-learn version.

## One-time setup (about 10 minutes)

1. Push this repository to GitHub (Render deploys from GitHub):
   ```bash
   git push
   ```
2. Create a free account at render.com and sign in with GitHub.
3. In Render: **New > Blueprint**, pick this repository. Render reads `render.yaml` and creates
   the service `upi-stepup-demo`. (Alternative: **New > Web Service**, pick the repo, choose
   **Docker**; everything else is automatic.)
4. Wait for the first build (a few minutes: installing packages, then about a minute to train
   the model). When it says **Live**, open the URL Render shows, e.g.
   `https://upi-stepup-demo.onrender.com`. It redirects to the phone demo.

Every `git push` to the main branch redeploys automatically (`autoDeploy: true`).

## Before presenting

- **Free instances sleep after about 15 minutes without visits** and take up to a minute to
  wake. Open the link a couple of minutes before you present, or switch the service to a paid
  instance type in Render.
- The mule demo keeps its memory in the running server only. Use **Reset** in the demo before
  showing it; a restart or redeploy also clears it.
- Check `https://<your-app>.onrender.com/v3/info`: `"model_loaded": true` means the risk model
  is deciding. If it is `false`, the rules are deciding alone and `model_error` says why.

## Model time limit

The rules take over when a model call is slower than the latency budget (50 ms by default,
saved with the model). On the free plan's small CPU share that could happen often, so
`render.yaml` sets `UPI_MODEL_LATENCY_MS=250` for the demo. `/v3/info` shows the budget in use,
and every decision says who decided and why (`decided_by`, `fallback_reason`).

## Run the same image on your Mac (optional, needs Docker Desktop)

```bash
docker build -t upi-stepup .
docker run --rm -p 8000:8000 upi-stepup
open http://localhost:8000/
```

## Measured locally (clean install, same steps as the Dockerfile)

- Training during the build: about 10 seconds, peak memory about 470 MB.
- Running server: about 200 MB of memory, within the free plan's 512 MB.

If a build ever fails while training (for example a memory limit on the build machine), the
service still starts: without a model file the decision endpoint falls back to the rules and
`/v3/info` reports it.

## The two screens after deploying

- `https://<your-service>.onrender.com/ui/` is the **UPI app**. Open it on a phone: it fills the screen.
  To get rid of the browser bar, add it to the home screen. On iPhone: Safari → Share → *Add to Home Screen*.
  On Android: Chrome → ⋮ → *Add to Home screen* / *Install app*. It then opens from its own SafePay icon
  like a normal app.
- `https://<your-service>.onrender.com/ui/#/admin` is the **bank admin dashboard**, made for a laptop screen.

Both screens use the same server, so the demo memory (the network) is shared. Each dashboard story starts
by resetting it. On the free plan the service sleeps after about 15 minutes idle, and the first visit after
that takes up to a minute to wake up. Open the link a few minutes before presenting.
