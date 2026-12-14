# Changing the appearance

This file explains where to change frontend colors, fonts, padding, layout, and responsive behavior: tokens in
`src/styles.css` and each page's CSS files. For frontend startup instructions, see the [main README](../README.md).

The theme follows local reference cards: cream paper, black ink, double borders, rounded corners, and soft blue
and peach accents. References in `communicationfolder` are ignored by Git and are not included as public assets.

Start with **src/styles.css**, in the DESIGN TOKENS and MEJA KAYU (Wooden Desk) sections:

| Variable | Usage |
| --- | --- |
| --color-bg / --color-text | Base page and text colors |
| --color-gold | Focus and text-selection accent |
| --font-body / --font-display / --font-hand | Body, heading, and handwriting fonts |
| --desk-text | Text on the wooden desk |
| --desk-chip-bg / --desk-chip-line | Desk control backgrounds and borders |
| --paper-ink / --paper-label | Text and label colors on paper |
| --radius-control / --shadow-control | Shared control corner radius and shadow |

Padding, column gaps, and page widths are defined in each page's stylesheet.

All pages use wooden scrollbar styling (`::-webkit-scrollbar` at the end of **src/styles.css**). Chromium ignores
this styling on elements with `scrollbar-width` or `scrollbar-color`, so do not set either property in components.
Firefox receives wooden colors through the `@supports not selector(::-webkit-scrollbar)` block.

Fraunces (headings) and Patrick Hand (handwriting) are self-hosted in `public/assets/fonts` (OFL licenses in the same
folder) and registered with `@font-face` at the start of **src/styles.css**, so they work without internet access
or third-party services.

Each page has separate HTML and CSS files in `src/app/features/`. Authentication currently uses `auth.html` and
`auth.scss` from Kimberly's design: a wooden desk, registration paper, and a login binder. Assets are in
`public/assets/`. Adjust `--em`, `.register-sheet`/`.login-journal` padding, and the 899px breakpoint for desktop/mobile
proportions: below 900px, the binder becomes two sheets of paper side by side; on phones (<= 640px), they stack.
Google uses the official GIS button. Main and Lobby templates have no inline styles. CSS uses multiline formatting,
with responsive sections at the bottom of each file.

The **game** page uses the login page's visual language (wooden desk, 9-slice `register-paper.png`, `btn-wood.png`
boards, wood/leather buttons, Fraunces and Patrick Hand fonts). It always fits one screen (100dvh) without page
scrolling; only panel contents scroll. Its styles are split across ten files because of the component stylesheet
budget in `angular.json` (12 kB warning, 16 kB error per file). The `Game` component's `styleUrls` order is:

| File | Contents |
| --- | --- |
| `game.css` | `--pad`/`--game-gap` tokens, paper, boards, buttons, HUD, left panel, role cards, `.sr-only` |
| `game-table.css` | Suspect board, player cards, vote effects, action tray, chat, phone tabs |
| `game-cards.css` | Player-card markers: Intip (Peek) results, Jaga (Guard) aura, GAG labels, *Disandera* (Hostage) and *Gagal* (Failed) stamps |
| `game-screens.css` | `.splash`, `.reveal-nudge` card-reveal prompt, `.chat-jump` new-message button, `.final-count` five-second countdown, composition chips, teammate markers |
| `game-transition.css` | Phase curtain: a paper plaque under a sky window whose sun/moon disc turns clockwise (angles per phase in `SUDUT_LANGIT` in `game.ts`; the overlay length comes from `--dur`, set by the same duration as the timer) |
| `game-preparation.css` | Three preparation-screen cards (`.prep-*`) |
| `game-end.css` | Finished-match HUD bar (round chip + full-width winner highlight), `.survey` questionnaire, rules modal, `.loading-card` and its error message |
| `game-result.css` | `.end-stage` end screen on the desk: verdict stamp, every role card (winning side lit, losing side dimmed), and the survey button with its 10-second countdown ring |
| `game-motion.css` | Animations, responsive rules, `prefers-reduced-motion` |
| `game-side-actions.css` | Wide screens (>= 1100px, three columns): the action tray as a stacked paper card in the left column under the role card. On every screen size, an empty tray (no step for you this phase) is hidden |

**Keyframes rule:** Angular prefixes `@keyframes` per component CSS file, but `animation:` references inside
`@media` blocks are not prefixed. Keyframes used by more than one file, or inside `@media`, must live in the
GERAK BERSAMA (Shared Motion) section of `src/styles.css` (e.g. `cap`, `naik`, `guncang-a`, `panel-tab`); otherwise the
animation silently does nothing. Keyframes used by one file outside `@media` stay in that file. Shared easing curves:
`--ease-out`, `--ease-in-out`, `--ease-pop`, `--ease-stamp`. Page changes use router View Transitions
(`app.config.ts`); modals use `animate.enter`/`animate.leave` with the backdrop lasting as long as the paper, because
Angular only waits for the backdrop element's animation.

Vote heat is controlled by `--heat` (0–1) on each card; `Game.tableColumns` selects the number of table columns from
the board size. Player characters and label colors follow seat order, not roles. Room role composition
(`snapshot.composition`) appears as `.composition`/`.comp-chip` chips (base styles in `game-screens.css`) on the
preparation screen and along the top edge of the board (`.felt-composition`, with space reserved through
`.table-felt.has-composition` padding; icons are omitted on narrow tables). In rooms with multiple Hitmen, the Hitman
chip at the table edge shows "remaining/total" from `snapshot.hitman_remaining` and receives the red
`.comp-chip.reduced` class after a Hitman is eliminated. Screen readers receive the `.sr-only` text
"Hitman tersisa x dari n" (x of n Hitmen remaining). Teammate markers are rendered only for players who receive their
teammate list from the server: `.ally-tag` ("◆ Rekan", Teammate) on Syndicate teammate cards (for Hitmen) or Spy teammate
cards (for Spies in rooms with ≥ 2 Spies), and `.ally-pick` on cards selected by teammates at night ("◆ Incaran", Target,
for Hostage; "◆ Dijaga", Guarded, for Guard). Both are styled in `game-screens.css`.

From 1100px up, the action tray (vote, ability, skip, and after the match Lihat hasil + Main lagi) sits in the left
column under the role card, so the suspect board uses the full height of the middle column (`aksiDiKiri` in
`game.ts`, from `matchMedia`); night does not dim it. At the 1099px breakpoint: table + chat with Meja/Kartu (Table/Cards) tabs (the HUD account box shows only the avatar).
At 899px: the preparation screen scrolls and its table bar stacks. At 759px: one panel per tab (Meja/Chat/Kartu,
Table/Chat/Cards), with an icon-only Keluar (Leave) button. Phone landscape mode (height <= 500px) uses the same tabs
with the action tray beside the table. Changes to these game files do not affect the login or main page.

**Shared desk controls** (end of `src/styles.css`, used by Main, Room, and the game HUD): `--desk-*`, `--paper-*`,
`--danger`, and `--radius-control` tokens; `.desk-chip` (dark buttons on wood, such as "Buka panduan", Open Guide),
`.danger-button` (Leave room / Keluar), `.desk-brand` (wooden nameplate), and `.stamp-label` (stamp labels on paper,
sized with `--stamp-size`). The account box (`core/profile-menu.ts`) uses the same tokens; its parent can set
`--profile-name-max` and `--profile-name-display: none` (avatar only).

**Main and Room** use the same leather binder (`main-page.css`, `lobby.css`). On phones (<= 640px) and portrait
tablets (<= 900px, portrait), the binder becomes two stacked sheets of paper (max 560px wide;
`main-page-responsive.css`, `lobby-responsive.css`), and the page can scroll vertically. Phone landscape mode
(height <= 480px) uses the same sheets, arranged side by side.

**Main hub** (`main-page-hub.css`, its own file to stay under the component-style budget): a ⚙ `.desk-chip` beside
the profile menu opens Pengaturan; "PLAY WITH 5 BOTS" is a dashed paper ticket under JOIN (secondary to the leather
buttons). **Room bookmarks** (`lobby-tabs.css`): four index cards (Panduan, Role, Updates, Riset) tucked under the
right page of the Room binder, muted colors with a page shadow on their left edge; they become a row of chips under
the sheets on phones. Each bookmark opens the same case file at its own tab. Pengaturan is a native `<dialog>` sheet
(`hub-sheet/`, the same cream card as the fullscreen invite). Device settings
(`core/pengaturan.ts`) are attributes on `<html>`: `data-animasi="kurangi"` cuts every animation and transition in
`styles.css`, and `data-chat` sets `--chat-skala` for chat text in `game-table.css`.

**Case file (Berkas meja)** is its own component, `features/main-page/case-file/`: one pop-up with four index tabs,
Panduan, Role, Updates, and Riset, in the same colors as the Room bookmarks (`data-tab`), so players switch without
closing it. The Room opens it from the bookmarks (`tabAwal` picks the tab) and passes `peserta` (room capacity) so the
role composition table marks "Meja ini". Main opens it by itself once per account on this device after the first
login (`STORAGE.guideShown`), only after the loading screen has faded and the fullscreen invite has been answered
(`StatusUndanganLayarPenuh`), and loads it with `@defer` so its styles stay out of the initial bundle. Panduan has four
pages (Mulai, Alur ronde, Status, Menang) picked from a row of page chips or read in order with the
Sebelumnya/Berikutnya footer; the last page leads to Role. The Updates tab has a red dot until `VERSI_CATATAN`
(`case-file/catatan.ts`) has been read; bump it whenever the notes change. The pop-up keeps one height across tabs.
Its sheets are 9-slice `register-paper.png` and role cards use `app-role-reveal-card`. Shell styles live in
`case-file.css`, page content in `case-file-panels.css`, and the Updates and Riset text in the `case-file-notes`
component, so each stays under the `anyComponentStyle` budget.

**Initial loading screen:** `#boot-loader` markup is in `src/index.html` (outside `app-root`, so it appears on first
paint), with styles in `styles.css`. `core/boot-loader.ts` removes it after the first page, fonts, and Main's critical
images (`MAIN_CRITICAL_IMAGES` in `core/asset-preloader.ts`) are ready and one magnifying-glass sweep has finished
(`BOOT_LOADER_SCAN_MS`, 2.4 seconds). The timeout is `BOOT_LOADER_MAX_WAIT_MS` (4 seconds), allowing the application
to open even on slow networks. After login, `BootLoader.bukaSesudahLogin` displays the same screen again, opens Main
behind it, and fades it out only once Main has finished rendering: its critical images, every `<img>` on the page
(role cards, skins, props), and fonts are ready and painted. The timeout is `LOGIN_LOADER_MAX_WAIT_MS` (8 seconds).
Large images in `public/assets` have been resized to match their display sizes; keep new assets close to the size
at which they will be displayed.

To check changes, run this from the repository root while the frontend container is running:

```sh
docker compose exec -T frontend npm run build
```

Do not edit `dist`: it is deployment build output, not the styling source. Setup, application startup, and testing
instructions are centralized in the [main README](../README.md).
