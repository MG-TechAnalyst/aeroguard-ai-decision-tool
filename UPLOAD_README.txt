AEROGUARD - GITHUB REPOSITORY FILES

This package contains only the website and its supporting runtime source files.

IMPORTANT:
GitHub's browser upload page does not extract ZIP files. Extract this ZIP on your computer,
open the extracted folder, select ALL its contents (including index.html, .nojekyll and the
folders data, worker and tests), and upload those contents to the ROOT of:
MG-TechAnalyst/aeroguard-ai-decision-tool

Do not upload this ZIP itself as the only repository file. GitHub Pages needs index.html
at the repository root.

Security:
- No API key or .env file is included.
- Keep OPENAI_API_KEY and SHEET_CSV_URL as server-side Worker secrets.
- The site remains in Demo Mode until a Worker is deployed and API_BASE_URL in config.js
  is set to the deployed Worker URL.
- Do not expose keys in config.js or any public repository file.

After upload, enable GitHub Pages from Settings > Pages > Deploy from a branch > main > /(root).
The backend in worker/ must be deployed separately to Cloudflare Workers; GitHub Pages cannot
run server-side code.
