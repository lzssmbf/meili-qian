export type EntryKind = 'income' | 'expense'

export interface Workplace {
  id: string
  name: string
  hourlyRate: number | null
}

export interface Shift {
  id: string
  date: string
  startTime: string
  endTime: string
  breakMinutes: number
  workplaceId: string
  workplaceName: string
  hourlyRate: number
  holidayEligible: boolean
  holidayMultiplier: number
}

export interface DayOff {
  id: string
  date: string
  note: string
}

export interface Category {
  id: string
  name: string
  kind: EntryKind
}

export interface Account {
  id: string
  name: 'Bank' | 'Cash'
}

export interface MoneyTransaction {
  id: string
  date: string
  kind: EntryKind
  amount: number
  accountId: string
  accountName: string
  categoryId: string
  categoryName: string
  description: string
  salaryPaymentId?: string
}

export interface SalaryPayment {
  id: string
  period: string
  date: string
  amount: number
  accountId: string
}

export interface AppSettings {
  hourlyRate: number
  holidayMultiplier: number
  openingBalance: number
  appearance: 'light' | 'dark' | 'system'
  holidayRules: HolidayRule[]
}

export interface HolidayRule {
  id: string
  date: string
  label: string
  multiplier: number
}

export interface AppData {
  schemaVersion: 1
  settings: AppSettings
  workplaces: Workplace[]
  shifts: Shift[]
  daysOff: DayOff[]
  categories: Category[]
  accounts: Account[]
  transactions: MoneyTransaction[]
  salaryPayments: SalaryPayment[]
}

export const DEFAULT_DATA: AppData = {
  schemaVersion: 1,
  settings: { hourlyRate: 200, holidayMultiplier: 2, openingBalance: 0, appearance: 'light', holidayRules: [] },
  workplaces: [],
  shifts: [],
  daysOff: [],
  categories: [
    { id: 'category-salary', name: 'Salary', kind: 'income' },
    { id: 'category-other-income', name: 'Other income', kind: 'income' },
    { id: 'category-food', name: 'Food', kind: 'expense' },
    { id: 'category-transport', name: 'Transport', kind: 'expense' },
    { id: 'category-bills', name: 'Bills', kind: 'expense' },
    { id: 'category-other-expense', name: 'Other expense', kind: 'expense' },
  ],
  accounts: [
    { id: 'account-bank', name: 'Bank' },
    { id: 'account-cash', name: 'Cash' },
  ],
  transactions: [],
  salaryPayments: [],
}
