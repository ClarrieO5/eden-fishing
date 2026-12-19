# Eden Fishing

Personal fishing planner for Eden (Aslings Beach) and Merimbula, NSW: tides, bite times, catch chances, spot picks, bait and prawn times, day planner, catch log, rigs, knots and fish guide. Installable on a phone and works offline.

- `public/` – the app (static files, no build step)
- `netlify/functions/plan.mjs` – live plan: anyone with the app link can read it; only the phone holding the owner key can change it (stored in Netlify Blobs)
- `public/report.json` – today's fishing report, rewritten every morning by a scheduled task from local reports (summarised, with sources)
- `public/vendor/` – Leaflet map library for the satellite spot map (imagery from Esri World Imagery)
