/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  preferredLanguage: 'ar' | 'en';
  preferredCurrency: 'LYD' | 'USD';
  exchangeRateUSD_LYD: number; // custom conversion rate (e.g. 1 USD = 6.15 LYD)
  defaultExpenseWalletId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Category {
  id: string;
  userId: string; // "system" means preloaded, otherwise user uid
  name: string; // Format "Arabic Name / English Name"
  type: 'income' | 'expense' | 'purchase';
  color: string; // Tailwind color name (e.g. "emerald", "red", "indigo")
  icon: string; // Lucide icon name
  isArchived: boolean;
  parentId?: string | null;
  createdAt: Date;
}

export interface Income {
  id: string;
  userId: string;
  amount: number;
  currency: 'LYD' | 'USD';
  title: string;
  date: string; // YYYY-MM-DD
  categoryId: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
  imageUrl?: string;
  priority?: 'low' | 'medium' | 'high';
  walletId?: string;
  isHistorical?: boolean;
  /** User-classified unpaired movement from a historical import. */
  isInternalImport?: boolean;
  categoryName?: string;
  isOpening?: boolean;
  /** Set when this row is the receiving half of a transfer or currency exchange. */
  transferId?: string;
  /** Which compartment of a card wallet it landed in. Undefined reads as 'card'. */
  incomeKind?: 'card' | 'cash';
  /** Shown to viewers of a partially shared wallet as "معاملة N", amount and date only. */
  hiddenFromViewers?: boolean;
  /** The debt this row belongs to, when it is a lending/borrowing or a repayment. */
  debtId?: string;
  /** Which side of the debt this row is: the original movement or a repayment. */
  debtRole?: 'principal' | 'repayment';
  projectId?: string;
  /** In a shared project: the partner has paid their half. */
  projectSettled?: boolean;
}

export interface Expense {
  id: string;
  userId: string;
  amount: number;
  originalAmount?: number;
  /** How much of a due expense has come back, without rewriting `amount`. */
  recoveredAmount?: number;
  isRefunded?: boolean;
  refundedAt?: string;
  isDue?: boolean;
  currency: 'LYD' | 'USD';
  title: string;
  date: string; // YYYY-MM-DD
  categoryId: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
  imageUrl?: string;
  priority?: 'low' | 'medium' | 'high';
  walletId?: string;
  isHistorical?: boolean;
  /** User-classified unpaired movement from a historical import. */
  isInternalImport?: boolean;
  categoryName?: string;
  /** Which compartment of the wallet moved. Undefined reads as 'wallet_spend'. */
  expenseKind?: 'wallet_spend' | 'cash_withdrawal' | 'cash_spend';
  /** Set when this row is the paying half of a transfer or currency exchange. */
  transferId?: string;
  /** Shared by the parts of one purchase paid from several places. */
  splitId?: string;
  /** Paid outside the app ("Gold"): no wallet, recorded for reference, never counted. */
  externalSource?: string;
  /** Shown to viewers of a partially shared wallet as "معاملة N", amount and date only. */
  hiddenFromViewers?: boolean;
  /** The debt this row belongs to, when it is a lending/borrowing or a repayment. */
  debtId?: string;
  /** Which side of the debt this row is: the original movement or a repayment. */
  debtRole?: 'principal' | 'repayment';
  projectId?: string;
  /** In a shared project: the partner has paid their half. */
  projectSettled?: boolean;
}

export interface Wallet {
  id: string;
  userId: string;
  name: string;
  initialBalance: number;
  currency: 'LYD' | 'USD';
  color: string;
  icon: string;
  isHidden?: boolean;
  /**
   * Whether this wallet contributes to the dashboard's total balance while it is
   * visible. A hidden wallet is always out of the total (see `countsInTotal`).
   * Undefined reads as true: every wallet written before the setting counted.
   */
  countInTotal?: boolean;
  /**
   * A card has two compartments (on the card, and cash withdrawn from it). A
   * cash wallet is all cash. Undefined reads as card: every wallet created
   * before the setting existed was modelled as one.
   */
  isCard?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface FuturePurchase {
  id: string;
  userId: string;
  itemName: string;
  expectedPrice: number;
  currency: 'LYD' | 'USD';
  expectedDate?: string; // YYYY-MM-DD (optional)
  priority: 'low' | 'medium' | 'high';
  categoryId?: string;
  notes?: string;
  isPurchased: boolean;
  matchedExpenseId?: string; // linkage to actual expense when converted
  createdAt: Date;
  updatedAt: Date;
}

export interface SavingsGroupMember {
  id: string; // e.g., member index or custom id
  name: string;
  phone?: string;
  notes?: string;
  isReceived: boolean;
  receiveCycleIndex: number; // 0-indexed order (0 = first mouth, 1 = second, etc.)
  paidCycles: number[]; // track indexes of cycles/rounds paid
}

export interface SavingsGroupPayment {
  cycleIndex: number; // cycle/month sequence (e.g. Month 1, Month 2)
  memberId: string;
  amountPaid: number;
  paymentDate: string; // YYYY-MM-DD
  isLate: boolean;
}

export interface SavingsGroup {
  id: string;
  userId: string;
  name: string;
  currency: 'LYD' | 'USD';
  totalAmount: number;
  numMembers: number;
  paymentPerMember: number;
  paymentCycle: 'monthly' | 'weekly' | 'custom';
  startDate: string; // YYYY-MM-DD
  members: SavingsGroupMember[]; // List of Jamiya members
  receivingOrder: string[]; // member IDs in order of collection
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
  // History is derived or kept as subfields
}

/** A dated step with no money attached ("the goods reached the port"). */
export interface ProjectNote {
  id: string;
  date: string; // YYYY-MM-DD
  text: string;
}

/** Money recorded on a project only: no wallet, never in the ledger. */
export interface ProjectEntry {
  id: string;
  kind: 'expense' | 'income';
  amount: number;
  currency: 'LYD' | 'USD';
  title: string;
  date: string; // YYYY-MM-DD
  notes?: string;
  /** In a shared project: the partner has paid their half. */
  settled?: boolean;
}

/** A file kept with a project; `path` is in the private project-files bucket. */
export interface ProjectAttachment {
  id: string;
  /** Object path, or an inline data: URL inside a backup file only. */
  path: string;
  name: string;
  type: string;
  size: number;
  /** When it was added: YYYY-MM-DD. */
  date: string;
}

/** An investment or venture; its money lives in incomes/expenses tagged with its id. */
export interface Project {
  id: string;
  userId: string;
  name: string;
  description: string;
  /** The project this one sits under, if any. */
  parentId?: string;
  /** Receipts-bucket object path, or an inline data: URL from a restored backup. */
  logoUrl?: string;
  notes: ProjectNote[];
  attachments: ProjectAttachment[];
  entries: ProjectEntry[];
  /** Split 50/50 with one partner. */
  isShared: boolean;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface JamiyaNotification {
  id: string;
  userId: string;
  titleAr: string;
  titleEn: string;
  messageAr: string;
  messageEn: string;
  type: 'general' | 'saving_group' | 'purchase' | 'budget';
  date: Date;
  isRead: boolean;
  createdAt: Date;
}

export interface TransactionComment {
  id: string;
  userId: string;
  transactionId: string;
  transactionType: 'income' | 'expense';
  userName: string;
  userEmail: string;
  text: string;
  createdAt: Date;
}

export interface TrashItem {
  id: string;
  userId: string;
  deletedAt: Date;
  deletedBy: string;
  originalId: string;
  originalType: 'income' | 'expense' | 'future_purchase' | 'savings_group' | 'wallet' | 'comment' | 'debt';
  originalData: any;
}

/** An obligation independent of any one ledger row. */
export interface Debt {
  legacyRepaid?: number;
  id: string;
  userId: string;
  /** `owed_to_me`: someone owes me. `i_owe`: I owe someone. */
  direction: 'owed_to_me' | 'i_owe';
  person: string;
  /** The original principal. Repayments do not rewrite it. */
  amount: number;
  currency: 'LYD' | 'USD';
  dueDate?: string; // YYYY-MM-DD
  status: 'open' | 'settled' | 'written_off';
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}


