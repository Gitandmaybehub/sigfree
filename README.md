# SigFree

![SigFree](docs/screenshot.png)

SigFree is a free email signature maker that runs locally on your own computer with no sign-up, tracking, or watermarks.

- **Profiles:** keep separate signatures (Work, Personal, and Student by default) and switch with one click. Profiles save in browser localStorage. You can replace the sample defaults with your own git-ignored `src/lib/presets.local.ts` file exporting `NAMED_PRESETS`.
- **11 email-safe layouts:** Photo Card (default, 360 to 720 px wide, photo and logo left, right, above, or below text, picture sizes, spacing, and optional border) plus 10 other table-based layouts.
- **Styling and extras:** 6 fonts (including Google Sans), accent, text, and soft text colors, 13 social networks with drawn PNG icons (brand colors or one color, 4 shapes, adjustable size), handwritten signature, banner, call-to-action button, badge, and disclaimer.
- **Preview and Edit freely:** switch between Desktop, Phone, and Dark mode previews. Click **Edit freely** to format text and move or resize pictures directly, with **Undo text**, **Rebuild from fields**, and **Form layout** to return to the fields.
- **Backups:** **Save backup** and **Load backup** export and restore a version-1 JSON file. Invalid files leave current edits unchanged.
- **Copy steps for each mail app:** 6 tabs (Gmail with its 10,000-character size check, Mail on Mac, iPhone Mail, Outlook computer, Outlook phone, and iCloud.com) with rich copy, `.html` download, and plain-text copy. Editing in SigFree does not automatically update existing mail app settings; copy and paste again after making changes.
- **Chrome add-on for iCloud.com:** iCloud.com's built-in signature setting saves plain text only, so the add-on inserts the full HTML signature into new emails on `icloud.com`.
  1. Open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, and select the `extension` folder.
  2. In SigFree's **iCloud.com** tab, click **Use on iCloud.com**. SigFree writes the signature to `.local/webmail-signature.json` (served at `http://127.0.0.1:8793/api/webmail-signature`), and the add-on caches a copy in Chrome so it keeps working when SigFree is closed.
  3. On `icloud.com/mail` (**Settings > Composing**), turn off **Add a signature** so iCloud does not add a second plain-text signature.
  A plain-text fallback is also available in the iCloud.com tab for other browsers.

## Run it

```sh
npm install
npm run build
npm start
```

Then open http://127.0.0.1:8793 (or set `PORT` to change the loopback port; `npm run dev` runs Vite for development). The local server uses Node's standard library and listens on `127.0.0.1` only.

## Picture hosting and privacy

The built-in sample profile uses placeholder images stored only in the browser, so **Copy signature** stays disabled until you upload your own pictures, paste public HTTPS image URLs under **Links & extras > Extra images and text**, or remove them.

To upload photos (JPG, PNG, WebP, GIF, or HEIC up to 5 MB) and host drawn social icons:

1. Create your own **public** GitHub repository with a `main` branch.
2. Set `repo` at the top of `scripts/server.mjs` (replacing `your-github-name/sigfree-pictures`).
3. Run on macOS (uses `/usr/bin/sips` to verify images and convert HEIC) with the GitHub CLI (`gh`) signed in.

Your profiles stay in your browser. Uploaded pictures and drawn social icons are committed to your public GitHub repository with SHA-256 content-based filenames so email apps can load them without breaking sent signatures. Never upload private images.

## Checks

```sh
npm run lint
node scripts/render.test.mjs
node scripts/freeform.test.mjs
node scripts/server.test.mjs
node scripts/extension.test.mjs
```

`server.test.mjs` expects `npm start` to be running (and respects `PORT`). `freeform.test.mjs` and `extension.test.mjs` use Playwright.

License: MIT
