# LegacyLift AI website

- `index.html`, `styles.css`, `script.js`: the overview page. Its pipeline panel is an animated illustration and is labelled as one.
- `app.html`, `app.css`, `app.js`: the workspace. It calls the real API in `server/index.js`.

Serve both with the local server from the repo root (no install step):

    npm start          # http://localhost:3000 and http://localhost:3000/app

Opening `index.html` straight from disk still works for the overview, but the workspace needs the server.
Fonts load from Google Fonts; offline they fall back to system fonts. Animations respect "reduce motion".
