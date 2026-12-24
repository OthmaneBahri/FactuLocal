export type OrderStatus = 'validee' | 'annulee' | 'retour';

export type OrderCategory = 'pro' | 'perso';

export type CsvFormatPreset = 'fr-excel' | 'us-sheets';

export type ExportViewMode = 'synthetique' | 'detaillee';

export interface NormalizedOrder {
  /** Identifiant unique de la ligne dans la session courante */
  id: string;
  /** Clé stable pour mémoriser le choix Pro/Perso localement */
  storageKey: string;
  /** Date formatée JJ/MM/AAAA (ou vide si invalide) */
  dateFr: string;
  /** Date ISO AAAA-MM-JJ pour le tri et les filtres de période */
  dateIso: string;
  /** Année numérique (ex. 2026) ou null si date absente/invalide */
  annee: number | null;
  /** Mois sur 2 chiffres ('01' à '12') ou vide */
  mois: string;
  /** Numéro de commande normalisé */
  orderId: string;
  /** Libellé de l'article */
  productName: string;
  /** Quantité entière (>= 1 par défaut) */
  quantity: number;
  /** Montant normalisé (négatif pour un retour/remboursement) */
  amount: number;
  /** Code devise ISO (ex. EUR, USD, GBP) */
  currency: string;
  /** Statut comptable normalisé */
  status: OrderStatus;
  /** Statut brut issu du CSV source */
  rawStatus: string;
  /** Indique un paiement combinant plusieurs moyens (ex. carte cadeau + CB) */
  isMixedPayment: boolean;
  /** Moyen de paiement brut nettoyé */
  paymentMethod: string;
  /** Classement comptable choisi par l'utilisateur */
  category: OrderCategory;
}

export interface CleanSummary {
  totalRows: number;
  validCount: number;
  cancelledCount: number;
  refundCount: number;
  mixedPaymentCount: number;
  /** Somme nette des commandes validées + retours (hors annulées) */
  netValidTotal: number;
  proTotal: number;
  persoTotal: number;
  refundTotal: number;
  cancelledTotal: number;
  currencies: string[];
}

export interface CleanResult {
  orders: NormalizedOrder[];
  summary: CleanSummary;
  warnings: string[];
  detectedDelimiter: string;
}

export interface OrderFilters {
  year: string; // 'all' ou '2026'
  month: string; // 'all' ou '01'..'12'
  dateFrom: string; // '' ou 'AAAA-MM-JJ'
  dateTo: string; // '' ou 'AAAA-MM-JJ'
  status: 'all' | OrderStatus | 'mixte';
  category: 'all' | OrderCategory;
  search: string;
}

export interface ExportOptions {
  preset: CsvFormatPreset;
  viewMode: ExportViewMode;
}
