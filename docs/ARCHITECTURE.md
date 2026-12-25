# Architecture technique — FactuLocale (Manifest V3)

Extension locale pour navigateurs Chromium (Chrome / Edge), compilée avec **Vite + TypeScript + Tailwind CSS**. La logique métier (`src/core/`) est isolée des APIs Chrome pour pouvoir être testée directement sous Node/Vitest.

## Vue d'ensemble

```text
[ Page commandes ouverte ]
          │  (lecture DOM)
          ▼
  Content Script  ◄──── messages Chrome ────►  Side Panel (sidepanel.html)
  (orderScanner.ts)                             ├─ file séquentielle (délais 1,5s–3s)
                                                ├─ persistance chrome.storage.session
                                                └─ export index_factures.csv (Blob)
                                                         │
                                                         ▼
                                                  Service Worker (sans état)
                                                  └─ chrome.downloads.download()

[ Export CSV brut ] ──► Page dédiée (cleaner.html) ──► src/core/csvCleaner.ts ──► Export CSV Excel
```

## Organisation du code (`extension/`)

```text
extension/
├── public/
│   ├── manifest.json           # Permissions MV3 + CSP
│   └── icons/                  # Icônes 16 / 48 / 128 px
├── sample-data/
│   └── commandes_exemple.csv   # Jeu de test CSV
├── scripts/
│   ├── build-zip.mjs           # Empaquetage Chrome Web Store
│   └── generate-license-key.mjs# Génération/signature de clés Ed25519 en local
├── src/
│   ├── core/
│   │   ├── csvCleaner.ts       # Parsing, dates, montants FR/US, statuts
│   │   ├── csvExporter.ts      # Export UTF-8 BOM + protection formules CSV
│   │   ├── downloadQueue.ts    # File de téléchargement, sanitizeFilename(), index CSV
│   │   ├── licenseManager.ts   # Vérification Ed25519 hors-ligne et quotas
│   │   ├── licensePublicKey.ts # Clé publique embarquée
│   │   ├── orderDateHuman.ts   # Parsing des dates textuelles FR/EN
│   │   ├── parsers.ts          # Utilitaires dates & montants
│   │   ├── pdfValidator.ts     # Contrôle MIME, taille et en-tête binaire %PDF-
│   │   ├── productConfig.ts    # Paramètres produit
│   │   └── types.ts            # Types TypeScript
│   ├── content/
│   │   ├── selectors.config.ts # Sélecteurs DOM isolés
│   │   └── orderScanner.ts     # Extraction DOM + détection CAPTCHA/déconnexion
│   ├── background/
│   │   ├── security.ts         # Validation des origines et URLs
│   │   └── serviceWorker.ts    # Téléchargements atomiques chrome.downloads
│   └── ui/
│       ├── cleaner/            # Interface du nettoyeur CSV
│       ├── sidepanel/          # Interface du panneau latéral
│       └── shared/             # Stockage licence
└── tests/                      # 9 suites de tests Vitest
```

## Points de sécurité retenus

- **Permissions limitées** : `storage`, `downloads`, `sidePanel` et `host_permissions` restreintes aux domaines de commandes (pas de `<all_urls>`).
- **CSP stricte** dans `manifest.json` : pas de scripts inline, pas d'`eval()`, pas de rendu HTML brut sur les données extraites.
- **Export CSV** : les nombres validés (y compris les remboursements négatifs) restent des nombres dans Excel ; les champs texte commençant par `=`, `+`, `-`, `@` sont préfixés pour éviter l'exécution de formules.
- **Noms de fichiers PDF** : `sanitizeFilename()` bloque `..`, `/`, `\`, les caractères interdits et les noms réservés Windows (`CON`, `NUL`, etc.).
- **Validation des PDF** : chaque téléchargement vérifie le statut HTTP `200`, le type MIME et l'en-tête binaire `%PDF-` pour ne pas enregistrer une page HTML d'erreur ou un CAPTCHA.
