# Growth PM backlog (running)

Owner view: Nurby wins CCTV monitoring by being the easiest serious option to
adopt, then the one people cannot give up because it understands their footage.
Depth is already strong (people, journeys, Ask, rules, Guardian). The gap is
**acquisition and time-to-first-wow**, so each item is ranked by how many
people it converts into running installs.

Method: boot the stack, use it as a new user, log friction, ship the smallest
change that removes it. Basis and limits: this is observation of the shipped UI
and code, not customer research. Treat priorities as hypotheses.

## Shipped

| Date | Change | Why |
|---|---|---|
| 2026-12-15 | **Switch from Frigate**: paste `config.yml` in Add Camera, preview what translates, import. Resolves go2rtc aliases, splits credentials out of URLs (sealed at rest), reports zones and masks it does not copy. | Frigate users already run the hardware and are the best-qualified adopters. Re-typing every camera is the main switching cost. |
| 2026-12-15 | Top-bar status pill refreshes immediately when cameras are added. | Found by use: it kept saying "No cameras yet" for up to 20s right after import. |
| 2026-12-15 | **One-command installer** (`scripts/install.sh`): checks prerequisites with plain-language fixes, clones, creates `.env`, generates a persistent `JWT_SECRET`, fetches models, builds, waits for health, opens the browser. | Install was six manual steps and 5 to 20 minutes before anyone saw a camera. A persistent secret also stops sealed camera passwords breaking across restarts. |
| 2026-12-15 | **Frigate migration guide** (`docs/migrating-from-frigate.md`) and README entry point. | The importer was undiscoverable; nothing told Frigate users it existed. |
| 2026-12-15 | **Calm first screen**: "Secure account" is a quiet outlined button on an empty install and turns red and pulsing once the first camera exists. | A pulsing red alarm was the loudest element on the very first screen, before there was anything to protect. |

## Next, in order

Correction (2026-12-15): goal-first onboarding (`lib/onboarding.ts` goals),
alert feedback (`EventFeedback`, `tuning`) and no-account share links already
exist. They are not backlog items; the open question for each is whether it
converts, which needs usage data rather than more building.

1. **Measure first-run drop-off.** The wizard, goals and activation milestones
   exist; what is missing is a view of where installs stall (install, first
   camera, first alert received). Without it every other priority is a guess.
2. **Blue Iris and Scrypted importers.** Same wedge as Frigate; needs real
   sample exports to build against, which I do not have. Ask for them.
3. **Hardware sizing guidance.** "Will this run on my box?" is the first
   question from any CPU-first NVR; publish measured camera counts per class
   of hardware.
4. **Honest comparison page** (Nurby vs Frigate, Blue Iris, Scrypted) with
   trade-offs, for people searching for alternatives.

## Not doing yet

- New detection categories. Breadth is not what blocks adoption.
- More integrations before the three importers above.
