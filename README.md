# Little Light

A lightweight [Destiny 2](https://www.bungie.net/7/en/Destiny/NewLight) god-roll inventory manager: sign in with Bungie.net and see your whole vault scored against TheAegisRelic's "Endgame Analysis" spreadsheet — filter for god rolls, inspect perks with community ratings, and track what's left to farm. Built with Angular and the [Bungie.net API](https://bungie-net.github.io/), deployed as a static site on GitHub Pages — no backend required.

**Live:** <https://little-light.net/>

## Features

- **Player search** — find any player by full Bungie Name (`Guardian#1234`), cross-save aware
- **Character overview** — class, race, Power level, emblem, and hours played per character
- **Sign in with Bungie.net** — OAuth (public client) to view your own profile; if your Bungie profile has multiple Destiny 2 platform accounts (no cross save), a header switcher swaps between them
- **Inventory** — DIM-style view of your characters' equipped/carried weapons and armor plus the vault, in aligned bucket bands with Power levels, gear-tier pips, and rarity borders. Each character shows their Postmaster (engram slots and lost items) at the top. Click any item for a detail popover with its stats and perks/mods. Item names and icons come from Bungie's manifest, downloaded once and cached in IndexedDB per game version.
- **Drag-and-drop transfers** — drag unequipped weapons/armor between characters and the vault (character↔character routes through the vault automatically); drop onto an equipped slot to equip. Requires the *Move or equip Destiny gear* OAuth scope — after enabling it on your Bungie app, sign out and back in. Desktop mouse only.
- **Endgame Analysis roll filtering** — weapons are scored against the community "Destiny 2: Endgame Analysis" spreadsheet: tiles show the sheet tier and a ★ when your roll has the recommended perks available in distinct columns (god roll), the item popover shows tier/rank/source/notes with recommended perks ringed, and a filter bar (text + chips for tier, match quality, type, element, slot, gear tier, source) hides everything else. A **Shopping** page renders the sheet's farm list with owned/satisfied checks against your inventory.

- **Armor set bonus tiers** — armor tiles show the sheet's tier for their set bonus, and the item popover lists the set's 2- and 4-piece bonuses with trigger, effect, tier, and commentary. Set membership comes from the manifest's equipable item sets; the sheet's ratings join on the bonus perk name, so set renames don't break the link.

## Stack

Angular 21 (standalone components, signals, zoneless) · TypeScript · no runtime dependencies beyond Angular. The browser talks to `www.bungie.net/Platform` directly.

## Setup

### 1. Register Bungie applications

Create applications at <https://www.bungie.net/en/Application>. Each Bungie app has exactly one Redirect URL, so register **two** — one for local dev, one for production:

| Field | Local dev app | Production app |
| --- | --- | --- |
| Application Status | Active | Active |
| Website | `https://localhost:4200/` | `https://little-light.net/` |
| OAuth Client Type | **Public** | **Public** |
| Redirect URL | `https://localhost:4200/auth/callback` | `https://little-light.net/auth/callback` |
| Scope | ✅ Read your Destiny 2 information · ✅ Move or equip Destiny gear (for drag-and-drop transfers) | same |
| Origin Header | `https://localhost:4200` | `https://little-light.net` |

Notes:

- **Public** client type is correct for a static site — Confidential issues a client secret, which cannot be kept secret in browser-delivered JS. Public clients get 1-hour access tokens and no refresh token, so users re-authenticate when the token expires.
- The basic "read profile information" grant is always included with sign-in. The single Destiny 2 read scope covers characters and (later) vault/inventory features. Add write scopes like *Move or equip gear* only when a feature actually needs them.

### 2. Configure the credentials

Per [Bungie's API terms](https://www.bungie.net/7/en/legal/terms), keys stay out of source control:

- **Local dev**: `npm start` creates the untracked `src/environments/environment.development.ts` from its `.example` template on first run — put the dev app's key/client id there. It is gitignored and never committed.
- **Production**: the deploy workflow generates `src/environments/environment.ts` from the repository secrets `BUNGIE_API_KEY` and `BUNGIE_CLIENT_ID` (`gh secret set BUNGIE_API_KEY`). The committed file holds empty placeholders only.

Note the inherent limit of a static SPA: the deployed JavaScript bundle necessarily contains the key at runtime (true of every browser-only Bungie app). Keeping it out of the repo means it isn't scrapable from source control and rotates without a commit — regenerate keys in the Bungie portal and update the secret if one is ever exposed.

### 3. Run it

```bash
npm install
npm start          # https://localhost:4200 — accept the self-signed certificate once
npm run start:http # http variant — UI only; Bungie rejects its Origin (error 2107)
```

Bungie rejects any request whose `Origin` doesn't exactly match the registered `https://localhost:4200` (`OriginHeaderDoesNotMatchKey`), and OAuth redirect URLs must be `https` — so the https dev server is the default.

## Endgame Analysis data

Roll recommendations, perk ratings, and the shopping list come from the community spreadsheet **"Destiny 2: Endgame Analysis" by [TheAegisRelic](https://linktr.ee/TheAegisRelic)** — all credit for the analysis is theirs. The data ships as [public/endgame-analysis.json](public/endgame-analysis.json), generated from the spreadsheet. To refresh after the sheet updates:

```bash
npm run sheet:convert -- "path/to/Destiny 2_ Endgame Analysis.xlsx"
```

(The path defaults to `C:\Users\mlian\Downloads\Destiny 2_ Endgame Analysis.xlsx`.) Check the printed per-tab counts, then commit the regenerated JSON through a PR. The converter reads the 20 live weapon tabs plus the Shopping List, Perks, Origin Traits, and Set Bonuses tabs, maps columns by their header names, and splits newline-separated option cells.

## Google Drive sync (optional)

The **My List** page can back the custom shopping list up to a hidden per-app file in the user's Google Drive (`drive.appdata` scope — the app sees only its own file, never the rest of Drive). The feature is entirely hidden until a Google OAuth client id is configured. One-time setup:

1. [console.cloud.google.com](https://console.cloud.google.com) → create a project (e.g. `little-light`).
2. **APIs & Services → Library** → enable **Google Drive API**.
3. **APIs & Services → OAuth consent screen** → External → app name + support email → add the scope — paste the full URI `https://www.googleapis.com/auth/drive.appdata` into "Manually add scopes" (the console's `…/auth/…` shorthand is display-only and rejected if pasted) → **Publish** the app (this non-restricted scope needs no verification review; publishing drops the "unverified app" interstitial).
4. **Credentials → Create credentials → OAuth client ID → Web application** → Authorized JavaScript origins: `https://little-light.net`, `https://www.little-light.net`, and `https://localhost:4200`. Leave **redirect URIs empty** — the GIS token popup flow doesn't use one.
5. Copy the client ID into the repo secret **`GOOGLE_CLIENT_ID`** (Settings → Secrets and variables → Actions) and into `googleClientId` in your local `src/environments/environment.development.ts`.

Tokens last about an hour and live only in memory; the page re-prompts on demand rather than storing anything Google-related. Sync is document-level last-write-wins on the list's `updatedAt`.

## Deployment

Every push to `main` deploys to GitHub Pages via [.github/workflows/deploy.yml](.github/workflows/deploy.yml): it copies `index.html` to `404.html` as an SPA fallback (which also keeps the `/auth/callback` route working on Pages) and publishes `dist/little-light/browser` to the custom domain **little-light.net** (A records at the apex → GitHub Pages IPs, `www` CNAME → `mliang1604.github.io`).

One-time repo settings: **Settings → Pages → Source: GitHub Actions**, custom domain `little-light.net`, Enforce HTTPS.

## License

[MIT](LICENSE). Weapon analysis data remains the work of [TheAegisRelic](https://linktr.ee/TheAegisRelic); Destiny 2 assets and API data belong to Bungie.
