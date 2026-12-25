<p align="center">
  <img src="extension/public/icons/icon128.png" alt="FactuLocale" width="76" />
</p>

# FactuLocale

Extension navigateur Chrome / Edge (Manifest V3) fonctionnant en local pour préparer sa comptabilité d'achats e-commerce, sans serveur externe ni partage d'identifiants. *(Outil indépendant, non affilié à Amazon ou tout autre site marchand.)*

*Local Chrome / Edge (Manifest V3) extension for cleaning e-commerce order CSVs and organizing PDF invoices directly in the browser, with no external backend.*

---

## Fonctionnalités / Features

### 1. Nettoyeur CSV (`cleaner.html`)
- Import d'exports CSV/TSV (UTF-8 ou Windows-1252) par glisser-déposer via `papaparse` (un fichier d'exemple est fourni dans `extension/sample-data/`).
- Conversion des dates (`JJ/MM/AAAA`, colonnes `Année` et `Mois`) et normalisation des montants FR/US.
- Séparation des annulations, retours/remboursements et paiements mixtes.
- Filtre par période, classement **Pro / Perso** sauvegardé localement et export CSV compatible Excel / Google Sheets (UTF-8 BOM, `;` ou `,`, échappement des formules sur les champs texte tout en gardant les montants négatifs exploitables).

### 2. Collecteur de factures PDF (`sidepanel.html`)
- Accessible depuis le panneau latéral (**Side Panel**) sur une page d'historique de commandes déjà ouverte.
- File de téléchargement séquentielle persistée dans `chrome.storage.session` (délais aléatoires `1,5 s–3 s`, pause/reprise, arrêt automatique en cas de CAPTCHA, déconnexion ou HTTP `429`/`503`).
- Vérification du format PDF réel (en-tête `%PDF-`, taille max, timeout) avant renommage en `FactuLocale_<Année>/AAAA-MM-JJ_NumeroCommande_Montant.pdf` et génération d'un `index_factures.csv`.

### 3. Vérification de licences hors-ligne
- Validation locale par signature cryptographique **Ed25519** (Web Crypto API) : aucun appel réseau pour activer ou vérifier une licence.

---

## Stack technique

- **TypeScript**, **Vite**, **Tailwind CSS**
- **Chrome / Edge Manifest V3** (`storage`, `downloads`, `sidePanel`, `host_permissions` restreintes et CSP stricte)
- **Vitest** + `jsdom` (9 fichiers de tests : nettoyage/export CSV, file de téléchargement, parsing DOM, validation PDF, sécurité du service worker, licences Ed25519)

---

## Installation & tests

```bash
git clone https://github.com/OthmaneBahri/FactuLocale.git
cd FactuLocale/extension
npm install
npm test          # Lance les tests Vitest
npm run build     # Compile l'extension dans extension/dist/
```

Pour la charger dans Chrome ou Edge :
1. Ouvrir `chrome://extensions` (ou `edge://extensions`).
2. Activer le **Mode développeur**.
3. Cliquer sur **Charger l'extension non empaquetée** et choisir `extension/dist/`.

---

## Documentation

- Architecture technique : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Licence : [MIT](LICENSE)
