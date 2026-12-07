# Comeback OS · The Whole Journey

An offline-first study app for the 2.5-year plan: Python data science (Books 1–8), DSA with C++ (Volumes 1–6) and Market Mastery trading (Volumes 1–10).

- **Today**: the day's four slots, 10-minute review (1 day / 1 week / 1 month), monthly self-test, minimum-day mode, "I missed this day" (moves the whole plan).
- **Journey**: progress per track, master timeline, checkpoints with live dates.
- **Books**: every Python book-day, DSA section and trading section with its date and status.
- **Career**: target roles, application tracker, project idea bank and data sources, freelancing steps, free resources, interview checklist.
- **More**: calendar (Fridays, Eid, catch-up weeks), monthly review, paper-trading journal with the 1% risk check, the full study guide, backup and settings.

Data is stored in IndexedDB database `comeback`, store `kv`, under the key `journey.state`. Existing keys from older versions are never changed, and Export backup saves all of them.

Deploy: put these files at the repository root and enable GitHub Pages (branch `main`, folder `/`).

## Older version
The previous Comeback OS V8 app lives in `v8/`. It uses the same database, so tasks, grades, flashcards and other older records stay available there.
