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
| 2026-12-15 | **Calm first screen**: "Secure account" is a quiet outlined button on an empty install and turns red and pulsing once the first camera exists. | A pulsing red alarm was the loudest element on the very first screen, before there was anything to protect. |

## Next, in order

1. **Goal-first onboarding** ("What should Nurby tell you?"), ending in a real
   alert received, not a configured rule (product review 2026-09-16 item 3).
2. **Blue Iris and Scrypted importers.** Same wedge as Frigate; Blue Iris has
   the largest installed base of self-hosters.
3. **Alert feedback loop** (Useful / Incorrect, two taps). False alerts are the
   top reason people abandon camera software; being measurably better here is
   the moat.
4. **Shareable moment links** that open without an account, as an organic loop.

## Not doing yet

- New detection categories. Breadth is not what blocks adoption.
- More integrations before the three importers above.
