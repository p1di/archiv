# Cloudflare Worker für die Känguru-Chroniken

Dieser Worker stellt die beiden Endpunkte `/api/project` und `/api/signedUrl` eigenständig bereit, damit **Känguru-Chroniken** auch direkt über **GitHub Pages** (ohne Cloudflare Pages Functions) funktioniert.

## Deployment

```bash
cd cloudflare-worker
npx wrangler login
npx wrangler deploy
```

Nach dem Deploy erhältst du eine URL wie:

```text
https://archiv-kanguru-worker.<deine-subdomain>.workers.dev
```

## Im Frontend aktivieren

Trage die Worker-URL in `shows.json` beim `kanguru`-Eintrag als `"apiBase"` ein:

```json
{
  "id": "kanguru",
  "path": "kanguru",
  "title": "Känguru Chroniken",
  "status": "active",
  "badge": "4 Hörbücher",
  "cover": "kanguru/cover.jpg",
  "source": "untitled",
  "untitledId": "S2r4xNWIrVPYLOkmqXqFY",
  "apiBase": "https://archiv-kanguru-worker.<deine-subdomain>.workers.dev"
}
```

Alternativ kannst du global `window.UNTITLED_API_BASE = "https://..."` setzen. Wenn nichts gesetzt ist, nutzt die App automatisch den gleichen Origin (`/api/...`) – ideal für Cloudflare Pages.

## Test-Endpunkte

- `GET /health`
- `GET /api/project?id=S2r4xNWIrVPYLOkmqXqFY` (Standard-ID ist bereits hinterlegt)
- `GET /api/signedUrl?object=<bucket/path>`
