# Fresh-install audit — 13 December 2026

Method: a clean clone followed the README exactly on a Windows 11 PC (16 cores,
16 GB RAM, Docker Desktop) with **no AI provider** (no Ollama, no API key), then
the first-run wizard was driven in a real browser. The question was twofold:
how painful is a first install, and does Nurby still turn on and do its core job
(person detection, recording, rules) on a machine that cannot run a vision
model? Everything below was observed live or pinned to code. Items fixed the
same day are marked **Fixed in #342**.

Prior art: `docs/ux-review-first-run-2026-09-26.md` (all eight of its issues
were verified as still fixed, see "Still working" below).

## Headline

The no-provider promise **holds, but only after one fix.** With no AI provider
the product did run end to end (detection, recording, rules, stats-only digest),
yet on a stock Docker install the demo camera never opened at all, and the
dashboard said "All systems live" while nothing was recording.

## Install timeline (README steps, Windows + Docker Desktop)

| Step | Result |
|---|---|
| Docker Desktop installed but not running | The first `docker` call failed with a daemon-not-found error. The README says to start it; it was not started on this machine. |
| `bash scripts/fetch-models.sh` | Worked under Git Bash, 30 s, 426 MB. The repo has no `.gitattributes`, so shell scripts check out with CRLF on Windows (`core.autocrlf=true`). It did not break here, but nothing guards it. |
| `cp .env.example .env` | Fine. |
| `docker compose up --build` | **~21 min** cold, against the README's "5 to 15" (now "5 to 20"). |
| Open http://localhost:4747 | Wizard opened on its own. |

## Findings

### Fixed in #342

1. **Demo camera could not open in Docker (P0).** OpenCV's bundled ffmpeg does
   not read the system CA store, so every `https://` source failed with
   "certificate verify failed". The system `ffmpeg` and Python in the same
   container worked; OpenCV worked once `SSL_CERT_FILE` was set. Affects every
   Docker user and any https clip, not only this machine. Fix: `SSL_CERT_FILE`
   in both Dockerfiles and in `docker-compose.yml` (so already-pulled images are
   fixed too).
2. **"All systems live" while nothing recorded (P0).** The pill only looked at
   worker heartbeats, so a healthy worker with an unreachable camera read as
   fine. `/api/system/health` now returns `cameras_offline` and
   `cameras_enabled`; the pill and dashboard strip show "Camera offline" (red if
   every enabled camera is down, amber otherwise). A camera must be offline on
   two consecutive 20 s polls so one that is still connecting does not flash.
3. **Silent 578 MB download stalled the pipeline (P1).** The CLIP model used for
   plateless-vehicle re-identification was loaded inline on the first car frame,
   so no observation was stored for about 3 minutes. `embed_image` now returns
   immediately and loads in the background; the weights are baked into the
   perception image (non-fatal if the build host is offline).
4. **One demo camera used about 13 cores (P1).** The demo camera is a `file`
   source with an `https://` URL, and http(s) file sources were excluded from
   frame pacing. The clip decoded flat out (16 ffmpeg decode threads) and
   "ended" every ~40 s, flapping offline in a reconnect loop. All file cameras
   are now paced to their frame rate.
5. **README said a vision model is required (P2).** Requirements and intro now
   say it is optional.

Measured on the rebuilt stack, no override:

| | Before | After |
|---|---|---|
| Ingestion CPU, one demo camera | ~1360% | ~150% |
| Demo camera opens in Docker | no (TLS) | yes |
| Reconnect flaps | every ~40 s | none in 4 min |
| CLIP weights | downloaded at first car | in the image |
| Pill with camera offline | "All systems live" | "Camera offline" |

### Still open

6. **Cold build time.** ~21 min on this machine. Prebuilt images (the README
   already mentions GHCR) would remove it; tracked by the release and
   reproducible-deploy backlog (#331, #332).
7. **Startup race.** Perception logged `relation "cameras" does not exist` at
   startup because it starts before the API has migrated the database. It
   recovered on its own, but it prints a long traceback on every fresh install.
8. **Residual ingestion CPU.** About 1.5 cores remain for one 1080p H.264 demo
   clip decoding in real time. A smaller demo clip would cut it further.
9. **Demo needs internet.** The demo camera streams a remote clip, so an offline
   install has no demo footage (it should say so, and the new "Camera offline"
   status now does).
10. **Three overlapping "AI is optional" prompts** appear at once on the
    dashboard (a banner and two cards), plus a "Secure account" button.
11. **401 burst on first load.** The browser console shows ~17 `401` responses
    before the provisional owner is established.
12. **Unnamed-rule preview** reads "Rule 'this rule' triggered".
13. **No `.gitattributes`.** CRLF checkouts of shell scripts on Windows.
14. **CI does not build the Docker images**, so a broken Dockerfile step (such as
    the CLIP bake) is not caught before merge.

### Still working (the 26 September fixes)

The wizard auto-opens; magic mode offers "Continue without AI descriptions" when
no local model is found and the summary states what still works; timezone is
detected and confirmed; system rules are grouped and labelled and no longer look
like user rules; the empty dashboard is calm (no red "Not recording"); the
AI-optional banner is dismissible; the digest degrades to a detections-only
summary; Ask explains it needs a model instead of failing.

## No-provider verification

Checked live with no provider configured: detection on CPU (first frame logged
9 persons, 5 cars, 3 bicycles), observations stored with detections and no
description, recording segments saved, a rule created in the UI that fired and
stored an event, a stats-only digest ("No AI provider is configured, so this
digest shows detections only"), and an Ask page that explains the missing model.
Code review agrees: the pipeline stores the observation before any VLM call and
skips the VLM when there is no provider (`pipeline.py`), and the rule engine does
not depend on VLM text. There is a unit test for the journey, incident and report
fallbacks (`tests/test_no_vlm_graceful.py`) but still no automated test of the
whole ingest, detect, record and rule path with no provider (see
"Recommended next").

## Not tested

- **A low-core machine has not been tested.** All measurements are from a
  16-core PC. The pacing fix should help most on weak hardware, but real numbers
  on a 2 to 4 core machine, or on a Raspberry Pi class device, are still needed
  before claiming Nurby is comfortable there. The remaining ~1.5-core decode cost
  and the CLIP load (about 600 MB of RAM) are the first things to measure.
- The CLIP bake step has not run in CI (CI does not build images).
- Only Windows with Docker Desktop was tried; macOS and Linux were not.
- Only the demo camera was used; no real RTSP or ONVIF camera was connected.

## Recommended next

1. Measure on a 2 to 4 core machine and record CPU, RAM and time-to-first-observation.
2. Add an end-to-end no-provider test in CI (ingest, detect, record, rule fires).
3. Build the images in CI so Dockerfile regressions are caught.
4. Ship prebuilt images and a one-line installer to remove the 21 minute build.
5. Make perception wait for the migrated database instead of logging a traceback.
6. Collapse the overlapping AI-optional prompts into one.
