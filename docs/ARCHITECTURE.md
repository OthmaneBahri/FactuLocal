# Architecture technique — AmaCompta (Manifest V3)

Architecture **100 % locale** pour navigateur Chromium (Chrome / Edge), compilée avec **Vite + TypeScript + Tailwind CSS**, fondée sur le **principe du moindre privilège** et une séparation nette entre logique métier pure et APIs du navigateur.

---

## 1. Vue d'ensemble des composants MV3

```text
[ Page commandes ouverte ]
          │  (lecture DOM uniquement)
          ▼
  Content Script  ◄──── messages Chrome ────►  Side Panel (UI Module 2)
  (selectors.config)                            ├─ boucle & délais 1,5s–3s
                                                ├─ persistance storage.session
                                                └─ génération index_factures.csv (Blob)
                                                         │
                                                         ▼ (actions atomiques)
                                                  Service Worker (sans état)
                                                  └─ chrome.downloads.download()

[ Fichier CSV utilisateur ] ──► Page dédiée (UI Module 1) ──► Moteur CSV pur (TS) ──► Export CSV Excel
```

- **Page dédiée — Module 1 (`cleaner.html`)** : onglet interne 100 % hors-ligne. Import par glisser-déposer (`papaparse`), normalisation en mémoire vive et export via `Blob` (UTF-8 avec BOM, séparateur `;` ou `,`).
- **Side Panel — Module 2 (`sidepanel.html`)** : panneau latéral ancré à droite de la page de commandes. La file séquentielle persiste son état après chaque facture dans `chrome.storage.session` pour permettre Pause/Reprise sans doublon, et génère `index_factures.csv` via `Blob`.
- **Content Script (`src/content/`)** : injecté uniquement sur les URLs de pages de commandes autorisées. Sélecteurs DOM isolés dans `selectors.config.ts` ; détection immédiate d'une déconnexion ou d'une vérification humaine pour interrompre le scan.
- **Service Worker (`src/background/`)** : éphémère et sans état (compatible cycle de vie MV3), limité aux opérations atomiques (`chrome.downloads.download()` et routage de messages vérifiés).

---

## 2. Arborescence du projet

```text
AmaCompta/
├── README.md
├── LICENSE
├── docs/
│   └── ARCHITECTURE.md
└── extension/
    ├── cleaner.html
    ├── sidepanel.html
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── vite.content.config.ts
    ├── public/
    │   ├── manifest.json           # Permissions minimales MV3 + CSP stricte
    │   └── icons/                  # Icônes 16 / 48 / 128 px
    ├── sample-data/
    │   └── commandes_exemple.csv   # Jeu de test CSV
    ├── src/
    │   ├── core/                   # Logique pure TypeScript (testée sans navigateur)
    │   │   ├── csvCleaner.ts       # Parsing, dates, montants FR/US, statuts
    │   │   ├── csvExporter.ts      # Export UTF-8 BOM + anti-injection de formules
    │   │   ├── downloadQueue.ts    # File séquentielle, sanitizeFilename(), index CSV
    │   │   ├── orderDateHuman.ts   # Parsing de dates humaines FR/EN
    │   │   ├── parsers.ts          # Utilitaires de parsing montants & dates
    │   │   ├── pdfValidator.ts     # Validation MIME & magic bytes %PDF-
    │   │   └── types.ts            # Types TypeScript partagés
    │   ├── content/
    │   │   ├── selectors.config.ts # Sélecteurs DOM isolés par domaine
    │   │   └── orderScanner.ts     # Lecture seule + détection CAPTCHA/déconnexion
    │   ├── background/
    │   │   ├── security.ts         # Validation des origines et URLs autorisées
    │   │   └── serviceWorker.ts    # Opérations atomiques chrome.downloads
    │   └── ui/
    │       ├── cleaner/            # Interface Module 1
    │       └── sidepanel/          # Interface Module 2 & persistance session
    └── tests/                      # 8 suites de tests unitaires Vitest
```

---

## 3. Contrats de sécurité

- **Zéro réseau externe** : aucun serveur tiers, zéro tracking, aucun identifiant collecté.
- **Permissions minimales (`manifest.json`)** : `storage`, `downloads`, `sidePanel` et `host_permissions` restreintes aux domaines ciblés (jamais `<all_urls>`).
- **CSP stricte anti-XSS** : `default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none';`, aucun `eval()`, aucun `innerHTML` sur données externes.
- **Anti-injection de formules CSV** : colonnes numériques validées préservées pour les sommes Excel (y compris remboursements négatifs), cellules texte commençant par `=`, `+`, `-`, `@` ou caractère de contrôle neutralisées par un préfixe `'`.
- **Sanitisation des noms de fichiers (`sanitizeFilename()`)** : rejet strict de `..`, `/`, `\`, caractères interdits Windows/macOS et noms réservés système (`CON`, `NUL`, etc.).
- **Vérification binaire PDF (`pdfValidator.ts`)** : contrôle du statut HTTP `200`, du type MIME `application/pdf` et de la signature binaire `%PDF-` pour rejeter toute page HTML/CAPTCHA déguisée.
