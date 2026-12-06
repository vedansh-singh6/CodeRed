# LegacyLift AI website

Static site for the CODERED'26 entry. No build step, no dependencies.

Open `index.html` in a browser, or serve the folder:

    npx serve .        # or: python -m http.server 8000

- `index.html`: content
- `styles.css`: dark design and CSS animations (rising card stack, flowing wires, glow)
- `script.js`: scroll reveals, word-by-word headings, pipeline simulation, report, live INTCALC demo

Fonts load from Google Fonts; offline it falls back to system fonts.
Animations respect the "reduce motion" setting.
