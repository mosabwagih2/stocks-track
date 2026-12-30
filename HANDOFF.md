# Fémini Stock: how the live system is built, changed and deployed

> **للي هيكمّل (إنسان أو AI):** اقرأ الملف ده الأول. فيه إيه اللي شغّال على الموقع فعلًا، وإزاي تعدّل،
> وتختبر، وترفع، من غير ما تبوّظ بيانات المصنع. النظام ده مخزن حقيقي و«لا يحتمل الخطأ».

Last updated: 2026-12-11.

---

## 1. What is live

| | |
|---|---|
| Live site | https://stock.whynet.shop |
| Hosting | cPanel (Namecheap), user `whynaqgj` |
| Repo | https://github.com/mosabwagih2/stocks-track, branch **`add-lovable-v2`** (the live branch) |
| Server code | `php-app/` (PHP 8.2 + MySQL, database `whynaqgj_femini`) |
| Browser app | `lovable-v2/` (React + TypeScript + Tailwind). Its production build is committed into `php-app/public/app/` |
| Docroot | `/home/whynaqgj/stocks-track/php-app/public` (inside the cPanel Git clone) |

The PHP server serves the lovable-v2 bundle (`php-app/public/app/cpanel.html` + `assets/`) and does the API, rules,
auth, files and sync.
The early single-file editions that used to sit at the repo root (`apps/`, `variants/`, `web/`, `supabase/`, `src/`, `tests/`,
`data/`, `docs/`) were removed from the branch; they are all in the git tag `archive/early-editions`. Only
`apps/edition-3-brand-v2/index.html` stays, because `php-app/tests/import_test.js` builds a backup from it.

## 2. How the code is organised

```
lovable-v2/src/femini/
  domain/      pure business rules (no React, no storage): ops.ts, ledger.ts, settle.ts, holds.ts, trends.ts,
               pickup.ts, scan.ts, flow.ts, reports.ts … each with *.test.ts next to it
  data/        the repository: memory.ts (the state + every command: postOp, holdOut, importSettlement …)
    cpanel/    the server edition: backend.ts (pull/push/epoch/files), v3.ts (server rows <-> app state),
               fake-server.ts (an in-memory COPY of the PHP rules, used by tests and the local test server)
  hooks/data.tsx  Derived: everything computed once from the snapshot (blocked orders, demand, pull, modelOrder …)
  pages/       one file per page (Today, Stock, Orders, Operations, Insights, Ledger, Files, Settings)
  components/  shared UI: ui.tsx (Card, Kpi, Sheet, Seg …), charts.tsx (all charts), OrderSheets, DeliveryNote …
php-app/app/src/
  Sync/Rules.php        server-side validation of every move/doc (which places each move type may use)
  Auth/Permissions.php  which permission each doc type needs
  Sync/SyncService.php, Snapshot.php, Restore.php, Controllers/*
```

### Rules that must not be broken
- **Stock is an immutable ledger.** Balances are always derived from moves (`domain/ledger.ts`). Never write a
  balance, never edit an old move. A correction is a new move.
- Every stock operation goes through the pure `buildOp` (`domain/ops.ts`) and `repo.postOp`.
- **A new move type needs 4 places changed together**: `domain/ops.ts` (the moves), `php-app/app/src/Sync/Rules.php`
  (`MOVE_TYPES` + `placesFit`), `php-app/app/src/Auth/Permissions.php` (`DOC`), and the copy of those rules in
  `data/cpanel/fake-server.ts`. Add it to `DRAFTABLE` in `data/cpanel/v3.ts` and to `TYPE_AR` in `domain/constants.ts`.
  Example: the shop return `SRT` (EXT_SHOP <-> READY/DIRTY/SCRAP).
- Money (costs, settlements) is hidden from users without the `money` permission; the server strips `settles`
  in pull for them. Keep that when adding money views.
- Dates: Cairo day (`domain/dates.ts`: `cairoDay`, `addDays`). Digits are English (`ar-EG-u-nu-latn`).
- Customer names/phones from Vendoor sheets are never stored or printed.
- The repo is connected to **Lovable**: never force-push, never rewrite pushed history.

## 3. Day-to-day workflow (what was done for every change)

```sh
cd lovable-v2
npm install                         # once
```

1. **Edit** the code in `lovable-v2/src/femini/` (and `php-app/app/src/` if a server rule changes).
2. **Type check and lint**
   ```sh
   npx tsc --noEmit -p .
   npx eslint src/femini --rule 'prettier/prettier: off'      # 0 errors expected (warnings are known)
   ```
3. **Tests** (vitest). The two env vars run the extra tests against a copy of the live data and the real
   settlement sheets; without them those tests are skipped.
   ```sh
   FEMINI_LIVE_BOOT=$(pwd)/.local/boot.json FEMINI_SETTLE_DIR="C:/Users/PRINGLESS/Downloads" npx vitest run
   ```
4. **Try it for real in a browser on a copy of the live data** (never on the live site):
   ```sh
   npx vite --config vite.cpanel-dev.config.ts      # http://localhost:5181
   ```
   This runs the real app against `fake-server.ts` (the PHP rules in memory), loaded from `.local/boot.json`
   (made from a downloaded backup with `tools/backup-to-boot.mjs`; `.local/` is never committed). Restarting it
   resets everything. Its limits: uploaded files are not listed, `POST /api/users` is not stored, and
   `/api/admin/restore/*` does not exist. Check those on live.
   To test an upload, put a generated test file in `lovable-v2/public/` and remove it afterwards.
5. **Build the production bundle** (writes `php-app/public/app/`):
   ```sh
   npm run build:cpanel
   ```
6. **Commit and push** (from the repo root, on `add-lovable-v2`). Always fetch first; if `origin` has new
   commits, rebase on them and run the build again (the bundle files conflict otherwise).
   ```sh
   git -c core.longpaths=true fetch origin
   git log --oneline HEAD..origin/add-lovable-v2      # must be empty, or rebase first
   git add -A lovable-v2/src php-app/app php-app/public/app
   git commit -m "…"
   git -c core.longpaths=true push origin add-lovable-v2
   ```
   (The "commit-graph" warnings on this Windows checkout are harmless.)
7. **Deploy:** cPanel → Git™ Version Control → `stocks-track` → Manage → **Pull or Deploy** → **Update from Remote**.
   The docroot is inside that clone, so the pull *is* the deploy. ("Deploy HEAD Commit" is not used; there is no
   `.cpanel.yml`.) There is no SSH/Terminal; server scripts were run once via a temporary cron job, only with
   the owner's OK, and removed afterwards.
8. **Verify on live without writing data**: reload the site, check that the new bundle name
   (`/app/assets/cpanel-XXXX.js`) is loaded, and read the changed pages. Do not post test operations or
   upload files on live; ask the owner to do the first real one.

PHP has no local runtime on this machine; PHP changes are kept small, mirrored in `fake-server.ts`, and tested
there. `php-app/tests/` has the PHP test scripts (run on a server with PHP).

## 4. Data safety
- Backups: Settings → «النسخة الاحتياطية» downloads everything (data + files). Restore (admin, «استرجاع من نسخة احتياطية») is in Settings too,
  keeps a safety copy, and can be undone. Any restore stamps a new epoch; other open pages reload.
- Automatic: `tools/tick.php` (cron, every 5 min) makes one copy a day into `storage/restore/daily-YYYY-MM-DD-….json.gz`,
  keeps the newest 30 (`backup.keep`), and they show in Settings › نسخ الأمان (restore / undo / download). Uploaded files stay on disk.
- Before anything risky on live, ask the owner to download a backup.
- Reading the live database is only for checks; writing to it is only through the app's normal operations.

## 5. Where things are (recent features)
| Feature | Code |
|---|---|
| Today: «متأخر من أيام سابقة» card + list | `pages/Today.tsx` (`older`, `FlowSheet` key `older`) |
| Finance trends (value / pieces per day) | `components/FinancialReport.tsx` `StockTrend`, `domain/trends.ts` `stockByDay` |
| Collections trends | `components/Collections.tsx` `CollectTrend`, `domain/trends.ts` `collectByDay` |
| Shared trend chart | `components/charts.tsx` `TrendArea` (pass axes as an array, not a fragment: recharts ignores fragments) |
| Heatmap colour popup (stock + demand maps) | `charts.tsx` `Heatmap` `breakdown` (portal to body; cards have a transform) |
| Settlements (تسوية) | `domain/settle.ts`, `components/Collections.tsx`, server collection `settles` |
| Shop return SRT + delivery notes | `domain/ops.ts`, `pages/Operations.tsx`, `components/DeliveryNote.ts`, `components/logo.ts` |
| Catalog prefill from an unlinked pickup line | `components/OrderSheets.tsx` (`toLink`), `CatalogSheets.tsx` (`prefill`, `addVariant`) |
| Model order in pickers | `hooks/data.tsx` `orderModels` / `d.modelOrder` |
| Hold settle | `components/Holds.tsx`, `domain/holds.ts` |
| Users / new account | `components/ServerAccount.tsx` `UsersCard` → `/api/users` |
| «افتكرني على الجهاز ده» at sign-in (30 days unused, 90 at most; a token per browser, replaced at each use, only its hash in `login_remember`; the password is never stored) | `php-app/app/src/Auth/Auth.php` `remember` / `resume`, `views/login.php`, `sql/012_login_remember.sql` |
| «تقفيل يوم المخزن» (orders by the day they left, money from any settlement day) | `domain/warehouseDay.ts`, `components/WarehouseDay.tsx`, Insights tab `whday` |
| Linking unlinked pickup lines (order card and scan upload) | `components/OrderSheets.tsx` `LinkLines` |
| Scan upload blocked when stock would go negative: every user sees the short variants; the size-swap button is the manager's | `components/OrderSheets.tsx` `UploadSheet` (`neg`) |
| Size swap (SWP) is a request approved by the other side (since 2026-12-15, second change): the warehouse («swap» / «count») approves the manager's request, the admin / a manager the warehouse's. The request is an SWP draft with `hdr.review.side` = its writer's side; the approval is a NEW done doc with `hdr.fromDraft`, once, moving exactly the request's lines; undo is a manager's. `Rules.php` `checkSwapDoc` + `SyncService::checkSwapMatchesRequest`, mirrored in `fake-server.ts`; app `memory.ts` `submitSwap` / `reviewSwap`; home list `components/WaitingApproval.tsx` | `Sync/Rules.php`, `Sync/SyncService.php`, `access.ts`, `pages/Operations.tsx` |
| Amazon / noon from the sales sheet (Apps Script → `GET /api/market/sheets`, cron `tools/market-refresh.php` every 10 min, `market` in config.php) | `domain/market.ts`, `hooks/market.ts`, `components/Market.tsx`, `php-app/app/src/Market/SalesSheet.php` |
| Marketplace codes confirmed once per channel (recipes, collection `mkrec`) | `RecipeSheet` in `components/Market.tsx`, `repo.saveRecipe` |
| Marketplace exits posted automatically (doc `MKS`, READY→EXT_CH, one `mkpost` row per sheet line so nothing posts twice) and returns received by hand (doc `MKR`, EXT_CH→READY/DIRTY/SCRAP). Since 2026-12-14 an `MKR` needs «retok» (Rules.php, like `RTN`): the warehouse counts the return (`repo.countMarketReturn`, the `mkpost` row's `count`, label «‹name› جرد المرتجع · مستني موافقة المدير», no stock moves) and the approver confirms or sends it back (`repo.reviewMarketReturn`); an approver may still record one straight away. The document keeps `countedBy` / `approvedBy`. These two types do NOT go through `buildOp`; they have no reversal (the scan/receipt/return reversals check their own type) | `repo.postMarketShip` / `receiveMarketReturn` / `closeMarketReturn` in `data/memory.ts`, `useMarketAutoPost` mounted in `components/Shell.tsx` |
| Whole demand (shop + Amazon + noon) in the shared data: `d.rateAll`, `d.openAll`, `d.pullAll` (stock page, item card, Today's low, model order, catalog removal, alerts, decisions); `d.velocity` / `d.demand` / `d.pull` stay the shop's | `hooks/data.tsx` (reads the sheet through `hooks/marketSource.ts`), `insights-tools.ts` `shopRates` |
| Who shipped Amazon / noon: an order that left on a day counts for the person who scanned the shop's orders that day; two people or nobody → the supervisor (Abdallah). noon by its shipping day, Amazon by its order day | `domain/market.ts` `marketShippers` / `scannersOf`, `d.mkShippers`; Today's team, Insights team, day close report, Team › أوردرات الفريق |
| Server daily shortage report counts Amazon / noon with the app's rules | `php-app/app/src/Market/MarketDemand.php`, `Ops/Tick.php` `shortages` |
| Sheets from WhatsApp (inbox): the archiver (repo `whatsapp-DB`, Coolify) posts each file sent in the Femini groups to `POST /api/inbox/hook` (Bearer `inbox.key` in config.php), with the group's slot: `ops` (pickup or scan, told apart by the file itself, `domain/sheetKind.ts`), `returns`, `settle`. The server keeps the file only. A pickup / scan opens from Today's «وصل من الواتساب» in the usual upload screen and is saved only on the person's confirm; a returns sheet (the courier's report, only its `return` rows) opens in العمليات ← مرتجع (`/operations?op=RTN&inbox=<id>`) and the item closes when the return is confirmed or sent for approval. A cancel request (a message in the Operation group naming an order code and asking «الغاء», forwarded by the archiver as slot `cancel` with `ref`, the photo when the message was one; `sql/011_inbox_cancel.sql`) opens «إلغاء أوردر» with the code, the photo and the text, and closes once the order is really cancelled. «تمام» closes any item done by hand. A settlement is recorded by itself on the admin's open page (`useInboxAutoSettle`, same `repo.importSettlement`) when `settleVerdict` finds nothing to look at; else it waits with the reason. One page at a time (`claim`) | `Ops/Inbox.php`, `sql/010_inbox.sql`, `components/Inbox.tsx`, `hooks/inbox.ts`, `domain/inbox.ts` |

| **Operations features (server edition only, `php-app/app/src/Ops/`, routes in `public/api/index.php`, `Controllers/OpsController.php`)** | |
| Notices (bell, Telegram, phone push) | `Ops/Notify.php` (`notices` table, dedupe), `Ops/Telegram.php`, `Ops/WebPush.php` (VAPID + aes128gcm, no packages), `public/sw.js`; app: `components/Notifications.tsx`, `components/OpsSettings.tsx` |
| Background work (backup, alerts, delivery) | `Ops/Tick.php`, cron `tools/tick.php`; without cron it runs after the bell check (`OpsController::notices`) |
| Order tickets (TKT-0001) | `Ops/Tickets.php`; app `pages/Tickets.tsx`. Order codes only, never customer data. Tickets never move stock |
| Attendance + fingerprint | `Ops/Attendance.php` (settings in `server_kv` key `att`), `Ops/WebAuthn.php` + `Cbor.php` + `Der.php`; app `pages/Team.tsx` |
| Activity log | `Ops/Activity.php`; app `components/ActivityReport.tsx` (reports every minute), `pages/Team.tsx` tab `activity` |
| قراراتك (overview, month vs last month, targets) | `OpsController::overview`, app `pages/Desk.tsx`, `insights-tools.ts` `monthCompare` |
| AI link (MCP, read only) | `Ops/Ai.php`, `POST /api/mcp/<key>`; keys hashed in `ai_keys`; Settings card in `components/OpsSettings.tsx`. A tool per page in `Ops/AiPages.php` (access as in `access.ts`), numbers in `Plan/Pages.php`, `Plan/Planner.php`, `Plan/Factory.php` |
| The pages' numbers in PHP | A rule changed in the app (`domain/*.ts`) must change in `app/src/Plan/` too: `plan-parity.test.tsx` + `php tests/plan.php` fail when they part. After a change made on purpose: `PARITY_WRITE=1 npx vitest run plan-parity`, then fix PHP until `php tests/plan.php` passes |
| Ctrl+K search | `components/CommandPalette.tsx` |
| Renaming a model's code: only `cat.ren` (first code → present code) is written. Items' own codes, moves, orders, prices, recipes and supply rules stay by the first code for good; the app translates in one place (`allSkus` / `snapshot` in `data/memory.ts`, `Sku.was`), commands translate back (`firstOf`), a pickup may say either code. Mirrored in PHP: `State::shown`, `Ops/Catalog.php`. Show an item's code with `skuCode(k)`, never `k.id` | `data/rename-model.test.ts`, `components/CatalogSheets.tsx` |
| Colour dots from the name (Arabic / English, any spelling, two colours = two halves): add a colour or a spelling to `DICT`. A dot picked by hand is kept in `cat.hex` for everyone and wins | `domain/colors.ts`, `components/swatch.ts`, `components/ColorDot.tsx` |
| Scan upload also reads the typed «شيت سكان» (Excel: م / الكود / ملاحظات): its number of orders comes from the title. The day is suggested from the file's name (QRbot stamps it), else from the title; a day picked by hand wins | `domain/scan.ts` `fileDay` / `scanTitle`, `domain/sheetKind.ts` |
| A photo for each colour (optional) | Uploaded in the model photo sheet (`Thumb.tsx ModelImageSheet`), shown by `Thumb color=` (now in `VariantPicker`). The file goes to `/api/files` as `model_img`; the catalog keeps only its number: `cat.pics` (`BR1-GRY` → `srvfile:123`, `domain/colourPhoto.ts`), so nothing heavy is loaded until it shows. Small copies (160 px) of all of them come in one request (`photoPack.ts`, `GET /api/files/pack?ids=`) soon after the app opens, so a change of colour shows at once; never ask for them one by one, the host takes about a second for each. Keyed by the item code without the size, so a renamed model or colour keeps it. `Restore.php` keeps the file numbers |
| Colour names of a model | The model's edit sheet, «أسماء الألوان» (`CatalogSheets.tsx`, `catalogEditModel renameColors`): one name for each colour, the one Vendoor writes. A rename changes only `cat.skus[].c`: the item's own code (`F956-MNT-…`) keeps the first colour's code for good, so no move, order or balance changes. Colours of the built-in models (seed) keep their names |
| Auto deploy + migrations | `.github/workflows/check-and-deploy.yml`, `app/src/Deploy.php`, `/api/deploy/migrate`, `/api/admin/migrations` |
| New permissions | `tickets` (all tickets), `team` (attendance report, activity log, hours) in `Auth/Permissions.php` and `ServerAccount.tsx` |
| Local stand-in for these endpoints | `data/cpanel/fake-ops.ts` (wired in `vite.cpanel-dev.config.ts`) |
| Customer return answered order by order | `pages/Operations.tsx` (`ReturnLines` pick, `answerPart`, `ticketPart`), `memory.ts` `reviewReturnPart`; sent-back orders become their own RTN draft (`hdr.sheetsFrom` keeps its sheets), tickets per order in `hdr.tickets` |
| Tickets page | `/tickets` (`pages/Tickets.tsx` default export); `/orders?tab=tickets` still works for old links and notifications |
| English version (زر العربية / English في آخر القائمة وصفحة الدخول) | **The app is written, stored and calculated in Arabic; English is only how it is shown.** `src/femini/i18n/`: `en.json` (Arabic text → English; «بعت {0} قطعة» for a text with values, `{0#pc\|pcs}` for singular / plural), `tr.ts` (finds the English), `jsx-runtime.ts` (translates the texts of every HTML tag as it is made: the three cPanel / test configs set `jsxImportSource`), `words.ts` (colours, governorates, product names from the data), `index.ts` (cookie `femini_lang`, `keepLang`, `trHtml` for print pages, `saveBook` for Excel, `typedWord`). `src/spa/boot.tsx` sets the language, then starts `main.tsx`; `index.php` / `login.php` read the same cookie. **Write new texts in Arabic as always**, then run `node tools/i18n-extract.mjs` (in `lovable-v2/`): it lists what has no English; add it to `en.json`. A missing one shows in Arabic (a warning on GitHub, a failing test locally). A word with two meanings: `say('برا', 'Out')`. Never use `tr` / `say` on something saved, sent or compared. A left / right class needs its mirror: `start` / `end`, or `ltr:`. Rules and data with English on: `FEMINI_TEST_LANG=en npx vitest run src/femini/domain src/femini/data`. **The switch changes the language in place, without a reload** (`i18n/live.ts` `changeLang`; the app's root is keyed by the language in `spa/main.tsx`, so everything is drawn again; the dictionary comes down when an Arabic page is idle). So never keep a translated text, a format of dates or an `<element>` with text in a module constant: write a function or a component. Not translated: push notifications, Telegram, the MCP answers, people's own notes and file names; the Lovable edition (`vite.config.ts`) stays Arabic | `src/femini/i18n/*`, `components/LangSwitch.tsx`, `tools/i18n-extract.mjs`, `src/spa/boot.tsx` |
| Partial delivery in a customer return («تسليم جزئي» beside «مفقود») | The pieces the customer kept: mark `p` in `hdr.marks[order][sku]`. `markOf` / `orderMarks` / `returnLines` (`domain/ops.ts`) are the one place marks are read: `p` pieces are left out of what is expected back, so no stock move and not lost. An order kept whole is refused (`keptWhole`, in the form and in `submitReturn` / `postOp`). Not a problem for the ticket, only named in it. Kept pieces are sold: the planner's return rate leaves them out and does not wait for them (`ShipEvent.kept`), and «تقفيل يوم المخزن» counts them as collected pieces (`WhOrder.cameBack`); the order count and its money stay whole. Server copies: `State::returnMarks` / `State::kept`. Missing pieces (`l`) still count as returned in both, as before |
| Order number and waybill of every operation (list, details, ledger, Today) and searching by them | `domain/docRefs.ts` (`refsOf(snap, docNo)`: scans and cancels from the orders, RTN from `hdr.refs` / `hdr.parcels`, MKS / MKR from `mkposts`), `components/OrderRefs.tsx`. Amazon / noon have an order number only: their sheets give no waybill. `/market?order=AMAZON\|<number>` opens one order |
| A ticket's section («تبع قسم»: customer return, factory delivery, shop supply, Amazon / noon, Vendoor order, general) | `Ops/Tickets.php` `SECTIONS`, kept in the ticket's payload; older tickets get it from `sectionOf` (title, order number, type; a noon order is one kept in `mk_orders`). Mirrored in `fake-ops.ts` |
| Amazon / noon returns are customer returns | One form (`pages/Operations.tsx` `ReturnLines`), one draft and approval (`submitReturn`, `reviewReturn(Part)`, `reopenReturn`): the return's `hdr.mk` says what each line is (`refs` are `mkpost` ids), so nothing asks the sheet again. Drafts are type RTN, the confirmed document and its moves are MKR (LOST allowed in `Rules.php`). `/operations?op=RTN&mk=<id>,<id>` opens it with lines chosen on `/market`. `withDraftCounts` / `State.php` show a line's draft as its `count`. `reviewMarketReturn` only answers the ones counted the old way |
| A return of an order the sheet still calls waiting | `MkLineRef.out` holds what left with it (`exitOf`, by its code's recipe). Confirmed, `exitsFirst` records the exit (MKS, `hdr.auto` false; a day before the count: noted only) and the return in one action, so the stock does not grow; if the sheet posted it meanwhile, its own exit is used. Every return by hand stays in «مرتجع يدوي، والشيت لسه ما سجّلوش» on `/market` until the sheet says so (`notInSheetYet`) |
| WhatsApp sheets uploaded by hand | `Inbox::closeUploaded` (run by every `GET /api/inbox`): the same content kept with a standing pickup / scan / return, or for returns a later return that names the sheet, closes the item («اترفع بإيد · number»). «رجّعه» in the card brings it back for good (`result` = `reopened`) |
| An operation left before it is confirmed | `hooks/autoDraft.ts`: every form of the operations page is saved as a draft when it is left, or when the page is hidden or closed (`keepalive`), if something was written since it opened. Not a request waiting for an answer, and not what the form filled by itself (`opened`). The draft's id is known from its first save (`draftKey`), so confirming replaces it. With no connection it waits in `localStorage` (`domain/autoDraft.ts`) and is sent the next time the operations open |
| The order of a count | `domain/count.ts countOrder`: a colour with all its sizes, then the next colour, each with how many of it were counted |
| One return form for every channel | `/operations?op=RTN` takes a Vendoor waybill / order or an Amazon / noon order number, together, typed or from a sheet (`ReturnLines.addCodes`: the shop's orders first, then `mkpost`). While written the return may hold both (`returnKind` = `both`); `splitReturn` makes one per kind when it is sent or confirmed (`postOp`, `submitReturn`: RTN + MKR, saved whole or not at all; the second request's id is the first's + `m`). A return already sent or opened to correct keeps its kind |
| An Amazon / noon return before the sheet says so | Typed by its number in the same form: a line that left (`mkpost`) and the sheet does not call returned is added with `hdr.mk[ref].early`, all its pieces expected. It needs a picture (`uploadReturnPhoto`, file kind `ret_photo`, on the server BEFORE the return is sent; the admin alone may skip it). **Never twice:** the line's own `ret` is the one record, so when the sheet catches up `expectedReturns` / `Sheet::returns` skip it; `Rules::checkMarketReturn` refuses a line already back or waiting in another return, and `mkpost` refuses a second `ret` (all mirrored in `fake-server.ts`). `notInSheetYet`: the ones the sheet has not confirmed, listed on `/market`. **Asking is not recording:** the search there answers «رجع ولا لأ» (`didItComeBack`) and writes nothing; recording has its own box and button |
| Pieces that did not come back («ما رجعش») | One counter and a choice, «مفقود» (`l`) or «تسليم جزئي» (`p`), or some of each: `ShortCell`. Filter chips by what orders came back with: `MARK_KINDS` (the form and `OrderRefs`) |
| What is in a damaged state | `components/StatePieces.tsx`: every piece by model, colour and size, and a tap adds it to the operation. In every operation that takes from a state other than «جاهز», in `LocDetail` (with what can be done next: `ACTS`) (opened from the stock page and the home chart). `VariantPicker` says how many each choice has in `from` |
| Several cells of the stock table, one action | On `/stock`, in every state but «جاهز», a tap chooses a cell (a colour or size name, the model or everything shown choose together). `components/MoveMany.tsx` lists them with how many pieces of each to move (all, until changed; the cell shows «1/3»), offers the state's steps (`NEXT` in `domain/flow.ts`) and records them all as one operation (`stepOp`) |
| Ticket page | The system's own texts are read back into facts by `domain/ticketText.ts` (returns: `returnTicket.ts`; deliveries: `deliveryDiffText`): change a text there and its reader together. New tickets choose from `NEW_TYPES`, closing from `CLOSE_WITH` (`Ops/Tickets.php`, `fake-ops.ts`); the older names stay for older tickets |
| Objection to a received delivery (اعتراض المخزن على توريد استلمه) | The warehouse («receive») writes what really came and why; **nothing moves** until somebody else on the factory's side («fdsend») agrees. Kept on the delivery row: `fix` (open or refused, with the reply) and `fixes` (agreed ones: was / now / who). Agreed: `recv.lines` becomes what was asked, what the factory sent stays, and **only the difference** moves, type RCV under «<receipt> (تعديل)» on the receipt's own day (so receipts per day, the production orders and the day report stay net). An item may go down to exactly zero, never below: checked when it is asked, when it is agreed, and by the server (`checkNoNegative`). A corrected receipt is not reversed: another objection. Shown on توريدات المصنع (in front of any period), its menu badge, and the home «مستني موافقتك» | `domain/delivery.ts` (`fixedLines`, `fixShort`, `fixDoc`), `components/DeliveryFix.tsx`, `data/memory.ts` (`askDeliveryFix` / `dropDeliveryFix` / `answerDeliveryFix`), server `Rules::checkDeliveryFix`, `SyncService::checkFixedReceipts`, mirrored in `fake-server.ts`; tests `delivery.test.ts`, `php-app/tests/run.php` |

### The day's production order (`/mfg`)
- Since order #10 (24-12-2026) it is made by demand: `domain/mfgDemand.ts` `demandOrder` = the planner's own `plan()`, so `/mfg` and `/plan`
  give the same pieces for the same days. Demand = Vendoor + Amazon + noon + the shop. Orders before it are never touched (they keep `lv`).
- Its numbers (أيام التصنيع, تكفي كام يوم بعد الاستلام, أقصى قطع المصنع يصنعها) are kept on the order (`dm`) and go on to the next one (`nextSet`):
  whoever may make an order (`pickup`) may set them, no settings permission needed. The first one starts from the settings' planning days.
- What the factory still owes on earlier OPEN orders is taken off, or the same shortage would be ordered every day. An order that will not
  come has to be closed («اقفل الباقي»). An item below zero is left out and shown to be counted.
- The levels (`lv`, `planMfg`, `buildMfg`) only feed «مقارنة بالقاعدة» in the planner and the MCP tools. A page left open from before
  the update cannot put the levels back on an order by demand (`Rules.php` 'mfg', 409 `old_page`, mirrored in `fake-server.ts`).

### The planner (التخطيط, `/plan`)
- Looks forward: what runs out before an order made today arrives, what to make, what is over 60 days, what changed, what if.
  Admin and managers (`seesPlanner`). It only reads: no moves, no saved rows, no server change.
- Rules in `domain/planner.ts` (pure, `planner.test.ts`), fed by `hooks/planner.ts`, page `pages/Planner.tsx`. Demand = the mean of the last
  14 and 28 days, every channel; the range comes from trying the forecast on past weeks; expected customer returns are taken off.
- A return's day is its document's (`docs`), not `order.returned.at`: many were marked in one go on 11-12-2026.
- An item with a balance below zero is never planned on: it has to be counted first.
- What the factory owes on open production orders is counted only after the lead days: it lowers what to order, it never hides an item
  that runs out first (`posOf` in `domain/planner.ts`). An old order that will not be delivered must be closed, or the plan orders too little.
- «احسب أوامر التصنيع المفتوحة» off (`withoutOrders`, kept in the browser): no open production order counts in any number on the page; what the
  factory already sent still does. It changes nothing on the production page. The assistant is in the owner's trial copy only.
- Demand is every channel's: Vendoor, the shop, and Amazon / noon from the sheet plus the exits recorded here (`recordedPieces`, never both).
  The history starts with the biggest channel's first day, so a small channel's older orders do not read as a jump.
- A return is dated by its document. Orders archived by «بداية جديدة» lost theirs: only the day typed on the order is left (`rt.date`), up to
  two weeks late, so the measured return share reads a little high (27 instead of 23 in 100 on 2026-12-23).
- `num` is inline-block: never put it on a `td` (the cell leaves its column). Wrap the number inside.
- The plan is arithmetic, not a language model. An assistant over it exists only in the trial copy (it needs a server route and a key).

## 6. CI and deploy
- Every push runs `.github/workflows/check-and-deploy.yml`: types, vitest, the cPanel build, `php -l`, `php tests/run.php` and
  `php tests/features.php` on MySQL 8, and an independent Web Push check (`tests/push-check.mjs` with `http_ece`).
- A push to the live branch also deploys: cPanel's Git pull through the UAPI (`VersionControl/update`), waits for
  `/api/health` to report the new commit, then applies database updates (`/api/deploy/migrate`). It needs the GitHub
  secrets `CPANEL_HOST`, `CPANEL_USER`, `CPANEL_TOKEN`, `DEPLOY_KEY` (environment `live`); without them it only prints a notice.
  The four secrets are set (2026-12-11); `deploy.key` is in the server's config.php. A failed check never deploys.
- Work goes on a branch first (e.g. `features/ops-upgrade`); merge to `add-lovable-v2` only with the owner's OK.

## 7. Open items
- «شيل المخزون اللون» (item 3 of an earlier list) is waiting for the owner to explain it.
- Not yet exercised on live: the first real shop return (SRT) and the first new account.
- Old test folders in `/home/whynaqgj` (`femtest-code`, `femtest-storage`, `femtest-log*.txt`, `femtest-done*`) can be deleted from File Manager.
- Stock value uses today's recorded cost for all days (there is no cost history); only models with a cost count.

## 8. The factory (المصنع / MRP): «صفحة التصنيع»
The side menu has a switch at the top: **المخزن** (everything above) and **المصنع**. The factory part:
- **Manufacturing is on hold (Dec 2026):** `MFG_PAUSED` in `components/factory/kit.tsx` shows only sales, materials, models and
  clients; the other pages redirect to `/factory/sales`, and the order sheet drops its production tabs. Code and data stay; set it
  to false to bring them back. While on hold: orders and deliveries are entered in المبيعات والمتابعة on any past day, orders are
  numbered per client (`clientJobNo`), an order can be edited after deliveries, a delivery is corrected with `dlvEdit` (day,
  pieces, note), more than the order may be delivered (`extraQty`: billed at the piece price; an order is done when `leftQty`
  is 0 for every size), a wrong delivery is cancelled with `dlvCancel` (kept in `FacJob.dlvx`), and an order with deliveries cannot be cancelled before them.
- Pages `/factory` (board by stage), `/factory/jobs` (work orders), `/factory/plan` (hall capacity + material needs),
  `/factory/sales` (المبيعات والمتابعة), `/factory/workers` (العمال والجودة), `/factory/purchasing` (المشتريات والموردين), `/factory/materials`, `/factory/models`, `/factory/clients` (account statements). Code: `lovable-v2/src/femini/pages/factory/`,
  `components/factory/` (the order sheet, shared kit).
- Rules: `domain/factory.ts` (pure; `applyFac(state, cmd, ctx)` runs one command) with `factory.test.ts`; the repo command is
  `repo.factory(cmd)` (memory.ts). Stages: جديد → الباترون → الماركر → القص → صالة الإنتاج → التشطيب والتغليف → جاهز → اتسلّم.
- Cost of a piece: materials × (1 + waste %) × price + work (piece rate, or seconds ÷ 60 × minute cost). No overhead.
  Hall capacity a day = workers × hours × 60 × efficiency %; orders are planned one after another by due date (Friday off).
- Server: collections `f_clients`, `f_models`, `f_mats`, `f_mmoves`, `f_jobs`, `f_pay`, `f_sup`, `f_po`, `f_spay`, `f_qt`, `f_act`,
  `f_wk`, `f_wt`, `f_wpay` and meta `f_st` (Collections.php), boot keys `fcl fmd fmt fmv fjb fpy fsu fpo fsp fqt fat fwk fwt fwp fst` (Snapshot.php, Restore.php, v3.ts).
- **Permission «صفحة التصنيع» (`mrp`).** The admin has it; no role has it by default (not even المصنع or المدير). The admin
  gives it to a role from Settings → users → صلاحيات الأدوار, and can take it back. Without it the factory does not exist:
  no menu switch, no `/factory` routes, no factory data in the boot or any pull (SyncService::pull, Snapshot.php), and a
  plain 403 that names nothing on any write. The permission itself is listed for the admin alone: whoever manages users
  never sees it on a role (`Permissions::shownTo`). Factory pages and actions are kept out of the activity log.
  No database change is needed (rows live in coll_rows and meta). Material moves, client and supplier payments, work tickets and worker pay are
  written once (409 immutable; a payment may only be archived); no factory row is ever removed (archived instead).
  Mirrored in `fake-server.ts`; tests in `data/cpanel/factory.test.ts` and `php-app/tests/run.php`.
- The factory is separate from the warehouse (Dec 2026): no linked models, no warehouse orders turned into work orders, no
  delivery sent to the warehouse from here. Rows from before keep their fields (FacModel.wh, FacClient.own, FacJob.mfg,
  FacDelivery.fd: such a delivery still can't be edited). The warehouse's own أوردرات التصنيع and توريدات المصنع are untouched.
- The bell (`components/Notifications.tsx`) shows the alerts of the part that is open: in the factory `facAlerts`, elsewhere the
  warehouse's (`riskAlerts` and the server's notices).
- Production on the floor: each step (القص، الخياطة، التشطيب) is entered per day, colour × size (FacJob.prod, command
  `output`; a negative cell corrects). Sewing comes out of what was cut, finishing out of what was sewn, per cell (cutting may
  go over the order). `cut`/`sewn`/`fin` are their totals. Per day: `outputByDay`, and the line's efficiency = sewing minutes
  earned (pieces × the model's seconds) ÷ (workers × hours × 60).
- Actual cost of an order (`jobCost`): the materials it took (issued − returned) at their average purchase price, the labour of
  the pieces made; against the model's standard, with the waste per material. Before any cutting it is an estimate.
- Purchasing (`/factory/purchasing`): the buy list (`buyList`: short for the open orders or under the minimum, less what is
  already on order in sent / part-received purchase orders, grouped by each material's supplier `FacMat.supId`); purchase
  orders (`f_po`, «أش-0001»: draft → sent → part → received, or cancelled while nothing came; commands `po`, `poState`,
  `poRecv`); receiving puts the quantity into stock as a `rcv` move at the order's price (FacMove.po) and updates the material's
  cost; suppliers (`f_sup`) with their account (`supStatement`: received at the order price + opening, less payments and
  discounts, `f_spay`, command `spay`). Older states without these lists are filled in by `facOf`.
- Sales (`/factory/sales`, `components/factory/Sales.tsx`):
  - The cards on top (all clients, or the one picked): value ordered, value delivered, collected and what is left (`clientMoney`:
    collected = payments only; left = the clients' account balances, with how much of it is overdue; an advance is kept apart).
  - Quotations and follow-ups were taken out of the app (Dec 2026). Their rows (`f_qt`, `f_act`) are still carried by sync and backups, so
    an older backup restores whole; nothing shows or makes them.
  - Samples: a sample job gets the client's answer (FacJob.appr, command `sample`); a bulk order opens from an approved one
    (FacJob.from; a refused one cannot).
  - Clients have payment days (`terms`) and a credit limit (`limit`): `aging` spreads what is owed by how late it is (the
    payments pay the oldest first), `credit` = balance + orders not delivered against the limit. A new order warns when the
    client is late paying or would go over (a warning, not a block).
- Workers and quality (`/factory/workers`):
  - Workers (`f_wk`): section, paid by the piece or by the day (`day` = the day's wage).
  - Work tickets (`f_wt`, commands `work`, `attend`, `tkArch`): pieces of a model operation on an order at its piece rate
    (`opRate`: the operation's rate, or its seconds ÷ 60 × the minute cost), capped at the order's quantity per operation; or a
    day / half day present at the wage. Each keeps the minutes earned (pieces × the operation's seconds ÷ 60).
  - Worker pay (`f_wpay`, command `wpay`): pay, advance, deduction, bonus. `workerStatement`: earned + bonuses − the rest.
  - `workerStats`: per worker over a period: pieces, minutes earned, days, efficiency (minutes earned ÷ days × hours × 60).
  - Quality checks on an order (FacJob.qc, commands `qc`, `qcFix`): checked, sent back to fix, thrown out, by defect
    (`DEFECTS`) and the worker responsible; `qcStats` for a period. jobCost.labPaid = the piece work booked on the order.
- Planning in time, lots and records (no new collections: every field below lives in a row that already exists):
  - Lead times: `FacMat.lead` (days) or else its supplier's `FacSupplier.lead` (`leadOf`). `hallPlan` rows carry `start`, the
    day the hall gets to an order (today for one already cut: `needDays`).
  - `readiness`: the stock handed to the open orders in the hall's order (by due date), each material as far as it goes, then
    what is on order; per order ready / part (some short) / blocked (a material with nothing for it). Shown on the orders list
    (filter «ناقصها خامات»), the hall schedule and the order's materials tab. Nothing is reserved in the ledger: it is worked out.
  - `buyPlan`: the buy list with, per material, the first order short of it, the day it has to arrive (`needBy`) and the day
    to order it by (`orderBy` = needBy − lead); late when that has passed. A purchase order made from it gets that date as due.
  - Lots (dye lots): `FacMove.lot` on a receipt (`move` rcv, `poRecv` lots), an issue (`issue` lots, not more than the lot holds)
    and a return (back to the lot it came from). `lotBalances`, `jobLots` (`mixed`: a fabric issued to one order from 2+ lots).
  - Where-used (`whereUsed`): the models that take a material and the open orders that still need it (material sheet).
  - A model's change log `FacModel.log` (`modelDiff`: name/code, price, sizes, colours, materials ±, operations, pattern/marker),
    the last 100.
  - Supplier record `supPerf`: orders on time against the PO due (`FacPo.sent` = the day sent), days from sending to the first
    receipt, each material's price over time.
- Excel (`components/factory/facExcel.tsx`): «تصدير Excel» on the factory board writes one workbook (materials with lots and
  lead times, work orders with readiness, the buy plan, suppliers, workers' 30 days, client aging; prices and money only with
  `money`). Materials (`matImport`, by name) and models (`modelImport`, by code; sizes and colours added) come in from a sheet,
  read by the header names, with a template to download.
- Printouts (`components/factory/print.ts`): كارت الشغل (job card), تذكرة القص (cut ticket), A4.
- Backups and restore: the downloaded backup carries the factory under its boot keys; `Restore::run` (restore from a backup
  and «بداية جديدة») puts it back. Server safety copies are table dumps and always hold it.
- Built in the separate project `mosabwagih2/femini-mrp` and brought here without its name or deploy settings.
