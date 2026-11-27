# Warehouse Pilot

## Run it locally

From the project folder, run this command with Node.js 24 installed.

```powershell
node scripts/dev.mjs
```

The terminal prints two links. **Editor** lets you save changes with a local test identity. **Visitor** opens the same data in read-only mode. Select **Open local Editor** in Visitor to switch to the editable view. Both use the same local SQLite database at `.local/warehouse-pilot.sqlite`, which keeps your practice edits between runs.

Press **Ctrl+C** to stop the preview. Restart it after changing code. To start with fresh sample data in a temporary database, run `node scripts/dev.mjs --memory`.

## Follow one task save

1. Start the preview with `--memory` for a fresh example. Open **Editor**, press **F12**, and select **Network**.
2. Open **WPT-006 — Verify alerts with sample readings**, change it from **In progress** to **Done**, and save. Look for `PUT /api/project` with HTTP status `200`.
3. Open the same task through **Visitor** and expand **Status history**. Confirm the old status, new status, and local save time. The visitor tab’s `GET /api/task-history` response shows the same save time in UTC.

Follow the code in this order.

| File | What to look for |
| --- | --- |
| [dist/app.js](dist/app.js) | `saveProject()` sends the edit. `loadTaskHistory()` displays the history. |
| [server/project.js](server/project.js) | `projectApi()` checks editor access and the revision, then saves the project and history together. |
| [drizzle/0001_task_status_history.sql](drizzle/0001_task_status_history.sql) | The table that holds the task ID, revision, old status, new status, and save time. |
| [dist/warehouse-scene.js](dist/warehouse-scene.js) | The Three.js scene, camera, and warehouse model. |

The same Worker handles the browser requests in both environments. The preview uses local SQLite and a test identity. The [live site](https://warehouse-pilot-tracker.fahad-3100.chatgpt.site/) uses Cloudflare D1 and ChatGPT sign-in for editing.

## Deploy on Vercel

Import this repository in Vercel using the Other framework preset. The tracked Vercel configuration serves `dist/` and runs the API as Node.js functions.

1. Connect a private Vercel Blob store to the project. This supplies `BLOB_READ_WRITE_TOKEN` or the Blob OIDC configuration.
2. Add `PILOT_EDITOR_KEY` as a sensitive production environment variable. Use a randomly generated key of 32 to 256 characters.
3. Deploy to production. Open **Sign in to edit** and enter the key. Visitors can view project data and status history without an account.

Without a connected Blob store and editor key, the Vercel deployment displays the sample project in view-only mode. Vercel starts at the bundled sample data and saves its own project state and status history.

## Run the backend tests

```powershell
node scripts/build.mjs
node --test tests/project.test.mjs
```
