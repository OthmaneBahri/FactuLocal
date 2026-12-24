<div align="center">

<img src="extension/public/icons/icon128.png" alt="AmaCompta Icon" width="96" />

# AmaCompta

**100% local Chrome / Edge (Manifest V3) extension for e-commerce CSV cleanup & PDF invoice collection**  
*Extension Chrome / Edge (Manifest V3) 100 % locale pour nettoyer vos CSV e-commerce et collecter vos factures PDF*

![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Manifest V3](https://img.shields.io/badge/Chrome-Manifest_V3-10B981?style=for-the-badge&logo=googlechrome&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Vitest](https://img.shields.io/badge/Tested_with-Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-F59E0B?style=for-the-badge)

[🇺🇸 English](#-english) · [🇫🇷 Français](#-français) · [📐 Architecture](docs/ARCHITECTURE.md)

</div>

---

## 🇺🇸 English

### Overview
**AmaCompta** is a **100% local, privacy-first** Chrome / Edge browser extension (Manifest V3) built in **TypeScript** to simplify accounting for e-commerce orders — with zero external servers, zero telemetry, and zero credential sharing.

### Core Modules
- **Module 1 — Local CSV Cleaner (`cleaner.html`)**
  - Drag-and-drop import of raw e-commerce order exports via `papaparse` (sample file included in `extension/sample-data/`).
  - Automatic ISO date formatting (`DD/MM/YYYY`, `Year`, `Month`), FR/US decimal amount normalization, and clean separation of cancellations, refunds, and split payments.
  - Period filtering, **Business / Personal** tagging, and Excel / Google Sheets-ready CSV export (UTF-8 BOM, `;` or `,` delimiter, formula-injection protection on text fields while preserving negative refund amounts).
- **Module 2 — PDF Invoice Collector & Renamer (`sidepanel.html`)**
  - Runs directly from the browser **Side Panel** alongside the user's open order history page.
  - Controlled sequential download queue persisted in `chrome.storage.session` with randomized human-paced delays, pause/resume support, and automatic stop on CAPTCHA or session expiration.
  - Verifies binary `%PDF-` headers before saving, safely renames files to `YYYY-MM-DD_OrderID_Amount.pdf`, and generates a matching `index_factures.csv`.

### Security & Privacy by Design
- **Zero external network calls** — All parsing, validation, and exporting happen locally inside the browser.
- **Least-privilege Manifest V3** — Minimal permissions (`storage`, `downloads`, `sidePanel`) and scoped `host_permissions` (never `<all_urls>`).
- **Strict CSP** — `default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none';` with no `eval()` or unsafe `innerHTML`.
- **Hardened CSV & Filenames** — Protects against spreadsheet formula injection (`=`, `+`, `-`, `@`) and blocks path traversal (`..`, `/`, `\`) or reserved OS filenames.
- **8 Automated Vitest Suites** — Covering CSV cleaning, CSV export security, download queueing, DOM order scanning, PDF header validation, session storage, and service worker security.

### Quick Start

```bash
git clone https://github.com/OthmaneBahri/AmaCompta.git
cd AmaCompta/extension
npm install
npm test          # Run Vitest unit test suites
npm run build     # Build extension into extension/dist/
```

**Load in Chrome / Edge:**
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `extension/dist/`.

---

## 🇫🇷 Français

### Présentation
**AmaCompta** est une extension navigateur **Chrome / Edge (Manifest V3) 100 % locale** écrite en **TypeScript**, conçue pour préparer la comptabilité de ses achats e-commerce sans serveur externe, sans pistage et sans partage de mot de passe.

### Modules principaux
- **Module 1 — Nettoyeur CSV local (`cleaner.html`)** :
  - Import glisser-déposer (`papaparse`), conversion des dates ISO (`JJ/MM/AAAA`, `Année`, `Mois`), normalisation des montants FR/US, séparation des annulations et remboursements.
  - Filtres par période, classement **Pro / Perso** et export CSV prêt pour Excel / Google Sheets (UTF-8 avec BOM, séparateur `;` ou `,`, protection anti-injection de formules tout en préservant les montants négatifs).
- **Module 2 — Collecteur & Renommeur de factures PDF (`sidepanel.html`)** :
  - Pilotage depuis le **Side Panel** sur la page de commandes ouverte.
  - File de téléchargement séquentielle persistée (`chrome.storage.session`) avec délais aléatoires, Pause/Reprise, vérification réelle de l'en-tête binaire `%PDF-` et arrêt immédiat en cas de déconnexion ou vérification humaine.
  - Renommage sécurisé en `AAAA-MM-JJ_NumeroCommande_Montant.pdf` + génération de `index_factures.csv`.

### Installation & Tests

```bash
git clone https://github.com/OthmaneBahri/AmaCompta.git
cd AmaCompta/extension
npm install
npm test          # Lance les 8 suites de tests unitaires Vitest
npm run build     # Compile l'extension dans extension/dist/
```

Pour la charger : ouvrir `chrome://extensions` (ou `edge://extensions`), activer le **Mode développeur**, puis **Charger l'extension non empaquetée** en sélectionnant `extension/dist/`.

---

### Documentation & License
- Architecture détaillée : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Licence : [MIT](LICENSE)
