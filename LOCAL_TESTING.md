# تجربة كل الألعاب على جهازك قبل ما ترفعها لايف

Everything runs on your PC against a **local** database (`heggy_game_local`), never Supabase.

## 1. Start (every time)

Two terminals, from the project folder:

```powershell
npm --prefix server run dev:local
```

```powershell
npm --prefix client run dev
```

Open **http://localhost:5175**.

- `dev:local` reads `server/.env.local` (git-ignored), which points at the local database.
  Plain `npm run dev` still uses `server/.env` (your Supabase), so don't use it for testing.
- To wipe the local database and start fresh: `npm --prefix server run db:local`

## 2. Play with several players

- **Bots:** in the lobby the host sees **"+ بوت للتجربة 🤖"**. It only appears locally (`npm run dev`), never in the live build.
  Bots answer, vote, guess and pass the lighter, but they **don't draw** in ارسم وخمّن.
- **Real players on one PC:** open more windows in **Incognito / InPrivate** (or another browser), log in as a different guest and join with the room code.
- **Your phone:** on the same Wi-Fi open the *Network* address Vite prints, e.g. `http://192.168.1.6:5175`.

## 3. Checklist

| Game | Min players | What to check |
|---|---|---|
| اعرف صاحبك وعلّم عليه | 2 | answer, matching, results. Two players writing "محمد منير" / "محمد فؤاد" are both accepted; "مُحمّد مُنير" after "محمد منير" is rejected |
| 🔥 ادي الولاعة | 3 | lighter starts with the host, moves on every pass, timer passes it at random, the Wrap at the end |
| 🤥 اكدب صح | 3 | writing the real answer is rejected, your own lie can't be picked, points on the results screen |
| 🎨 ارسم وخمّن | 3 (2 humans + 1 bot is fine) | drawing shows up on the other window live, wrong guesses in the feed, "قربت" hint, refresh mid-drawing keeps the picture |
| 🧠 تحدي المعلومات | 2 | category pick rotates, one answer per player, reveal shows ✅ and who picked what |

For every game also try: **refresh the page mid-game** (you come back to the same screen), **العب تاني** (rematch) at the end, and **leaving / closing a window**.

## 4. Automated checks

```powershell
npm --prefix server test
```

Full multiplayer script (creates its own throwaway DB):

```powershell
node server/scripts/e2e/setup-db.mjs server
```

Then start the server on that DB (`DATABASE_URL=postgresql://postgres:postgres@localhost:5432/heggy_hub_test`, `PORT=4555`)
and run `node server/scripts/e2e/hub-games.e2e.mjs http://localhost:4555`.

## 5. Before pushing live

- The live server adds two columns to the `games` table by itself on first start
  (`game_type`, `state`: `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`). Existing rooms keep working as the original game.
- `server/scratch/askpass.bat` contains your SSH password and is committed. Change the password on the server.
- OneDrive: `node_modules` were reinstalled so they're stored locally now. If the server or build ever hangs again, set the
  project folder to *Always keep on this device* (or move it out of OneDrive).
