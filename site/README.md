# Pulse site (static, runs in your browser)

Drop a Google Takeout zip, get the full report as an HTML page. The zip is read and analysed **inside your browser**
(zip.js + Pyodide running the same Python engine as `apps/api`). Nothing is uploaded, nothing is stored, no server code.
That is also why it fits Vercel's free tier: a 250 MB zip could never be POSTed to a free serverless function (4.5 MB limit).

## Deploy to Vercel (free Hobby plan)
**CLI (2 minutes):**

    cd site
    npx vercel --prod        # first time: log in, accept defaults (no build command, output directory "." )

**Or via GitHub:** push this repo, go to vercel.com/new, import it, set *Root Directory* = `site`, *Framework Preset* = Other,
leave build/output settings empty, Deploy. Any static host works the same way (Cloudflare Pages, Netlify, GitHub Pages).

## Use
Open the site, drop the zip, wait ~1 minute (first visit also downloads ~30 MB of Python engine from jsDelivr, then it is cached).
Buttons: download the report as a standalone HTML file, print/save as PDF, download the raw JSON.

## Limits
- Desktop Chrome/Edge/Firefox/Safari recommended; a phone may run out of memory on big exports.
- One zip at a time. If Takeout split your export into several zips, use the one that contains `Takeout/Google Health`.
- Needs internet on first load (Pyodide comes from cdn.jsdelivr.net, pinned to v0.26.4).

## Develop
    npm install && npm run sync                      # refresh site/py and site/vendor from apps/api
    PYODIDE_DIR=/path/to/pyodide ZIP=takeout.zip npm run test:browser    # full engine run in Node
    npm run test:render                                                  # renders /tmp/browser-report.json in jsdom
(`PYODIDE_DIR` = the `pyodide/` folder from https://github.com/pyodide/pyodide/releases/tag/0.26.4 full tarball.)
