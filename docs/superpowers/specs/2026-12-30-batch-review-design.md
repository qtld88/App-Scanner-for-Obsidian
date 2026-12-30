# Batch review window — design

Date: 2026-12-30

## Goal

During a sync, never open per-app dialogs. Apps that need human review are collected during the scan and shown in a single batch review window at the end of the run.

## Flow

- For each missing app, hints and LLM metadata are collected as before.
- Confident, complete metadata with `reviewBeforeSaving` off creates the note immediately.
- LLM failures no longer open a retry dialog; the app is queued with its hints (website suggested, `uncertain` when a website hint came from the bundle).
- With the LLM off, every missing app is queued with its hint website (or empty metadata).
- After the scan loop, if any app is queued, a Notice and the status bar show `N app(s) waiting for review` and the sync stays active (`syncing` true) while the batch modal is open.
- Confirm creates notes for every Valid item (edited metadata); Skip items and Cancel/X/Esc create nothing and count as skipped. The final sync summary then appears as before.

## Modal layout

- Wide modal (`app-inventory-review-modal`), scrollable content (max 70vh).
- Title `Review N applications`, live summary line `X valid · Y skip · Z undecided`.
- Top row: `Validate all`, `Skip all`.
- One card per app: name, mutually exclusive Valid/Skip checkboxes, URL input (placeholder `https://`), comma-separated tags input, 2-row description textarea, FOSS checkbox. Edits update the item metadata live.
- Footer: `Confirm` (`mod-cta`), disabled while any item is undecided. Invalid non-http(s) URL shows a Notice and aborts the confirm without closing.
- Closing without Confirm triggers cancel once.

## Pure helpers

`review-batch.ts` (no obsidian import): `ReviewDecision`, `canConfirm(decisions)`, `summarizeDecisions(decisions)`, `bulkDecisions(count, choice)`, `normalizeUrlInput(raw)`.
