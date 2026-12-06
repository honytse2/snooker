# Google Sheet sync — setup (about 5 minutes, once)

The Google Sheet is the source of truth for the Cue-Ball Ledger. The phone
keeps a full copy so the app works offline, and syncs with the Sheet when
it opens, when it comes back to the foreground, and after every save or
delete. Lose the phone: open the app on the new one, paste the same link,
and every session comes back.

## 1 · The Sheet and its script

1. Open (or create) the Google Sheet that will hold the sessions.
2. **Extensions → Apps Script.** Delete what is in `Code.gs`, paste the whole
   of [`Code.gs`](Code.gs), and change `KEY` to a long random word of your own.
   Save.
3. In the editor's function menu pick **setup** and press **▶ Run**. Allow the
   permissions it asks for (it only touches this Sheet). A tab called
   **Sessions** appears with its headers.

## 2 · Publish it as a web app

1. **Deploy → New deployment → ⚙ → Web app.**
2. Execute as: **Me**. Who has access: **Anyone**.
3. **Deploy**, then copy the **Web app URL** (it ends in `/exec`).
4. Add your key to the end: `https://script.google.com/macros/s/…/exec?key=YOUR-KEY`.
   That full link is what the app needs. Keep it private: anyone with it can
   read and write the Sheet.

## 3 · Connect the app

History → **Google Sheet · source of truth** → paste the link → **Connect**.
The first sync uploads every session on the phone.

## How the Sheet works

- One row per session. `json` holds the full session; the columns before it
  (date, mode, the feel scores, the side products, foundation first, note)
  are a readable copy. A value typed into a readable column wins over `json`.
- You can add a session by typing a row with just a date and scores. It gets
  an `id` at the next sync.
- To delete a session, tick `deleted` (or put TRUE). Don't remove the row, or
  a phone that still has it will put it back.
- Each row's `updatedAt` decides conflicts: the newer copy wins. Typing in the
  Sheet stamps it automatically. Anything writing through the Sheets API
  (Claude, for example) must set `updatedAt` to the current ISO time itself.

## Updating the script later

Deploy → **Manage deployments** → ✏ → Version: **New version** → Deploy. The
link stays the same.
