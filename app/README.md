# Needle PWA test

A tiny test app that installs on an iPad like an app and still opens without internet.

## Run it on your computer

You need Node.js 22 or newer.

```bash
cd app
npm install
npm run dev
```

Open the address it prints (http://localhost:5173/Needle/).

Note: the offline part (the service worker) only runs in the built app, not in `npm run dev`. To try the built app locally:

```bash
npm run build
npm run preview
```

## Turn on GitHub Pages (one time)

1. Open the repository on GitHub.
2. Go to **Settings** → **Pages**.
3. Under **Build and deployment** → **Source**, choose **GitHub Actions**.

After that, every push to `main` builds the app and puts it online at
`https://USERNAME.github.io/Needle/`.

## New icons

`npm run icons` draws the placeholder icons again into `public/icons/`.
