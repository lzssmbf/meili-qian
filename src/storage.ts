import { DEFAULT_DATA, type AppData } from './types'

const DATABASE_NAME = 'meili-qian'
const DATABASE_VERSION = 1
const STORE_NAME = 'app-state'
const CURRENT_STATE_KEY = 'current'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('This browser does not support local database storage.'))
      return
    }

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not open local storage.'))
    request.onblocked = () => reject(new Error('Close other open Meili Money tabs to update local storage.'))
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Local storage transaction failed.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Local storage transaction was cancelled.'))
  })
}

export async function loadData(): Promise<AppData> {
  const database = await openDatabase()
  try {
    const transaction = database.transaction(STORE_NAME, 'readonly')
    const done = transactionDone(transaction)
    const request = transaction.objectStore(STORE_NAME).get(CURRENT_STATE_KEY)
    const result = await new Promise<{ data?: AppData }>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as { data?: AppData } | undefined ?? {})
      request.onerror = () => reject(request.error ?? new Error('Could not read local data.'))
    })
    await done
    return result.data ? parseBackup(result.data) : structuredClone(DEFAULT_DATA)
  } finally {
    database.close()
  }
}

export async function saveData(data: AppData): Promise<void> {
  const database = await openDatabase()
  try {
    const transaction = database.transaction(STORE_NAME, 'readwrite')
    const done = transactionDone(transaction)
    transaction.objectStore(STORE_NAME).put({ id: CURRENT_STATE_KEY, data })
    await done
  } finally {
    database.close()
  }
}

const COLLECTIONS = [
  'workplaces',
  'shifts',
  'daysOff',
  'categories',
  'accounts',
  'transactions',
  'salaryPayments',
] as const

type BackupRecord = Record<string, unknown>

function isRecord(value: unknown): value is BackupRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function finiteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function validRecord(collection: (typeof COLLECTIONS)[number], value: BackupRecord): boolean {
  switch (collection) {
    case 'workplaces':
      return typeof value.name === 'string' && (value.hourlyRate === null || finiteNonNegative(value.hourlyRate))
    case 'shifts': {
      const time = (item: unknown) => typeof item === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(item)
      const minutes = (item: unknown) => typeof item === 'string' ? Number(item.slice(0, 2)) * 60 + Number(item.slice(3)) : -1
      return validDate(value.date) && time(value.startTime) && time(value.endTime) &&
        minutes(value.endTime) > minutes(value.startTime) &&
        typeof value.workplaceId === 'string' && typeof value.workplaceName === 'string' &&
        finiteNonNegative(value.breakMinutes) && value.breakMinutes < minutes(value.endTime) - minutes(value.startTime) &&
        finiteNonNegative(value.hourlyRate) &&
        typeof value.holidayEligible === 'boolean' && typeof value.holidayMultiplier === 'number' &&
        Number.isFinite(value.holidayMultiplier) && value.holidayMultiplier >= 1
    }
    case 'daysOff':
      return validDate(value.date) && typeof value.note === 'string'
    case 'categories':
      return typeof value.name === 'string' && (value.kind === 'income' || value.kind === 'expense')
    case 'accounts':
      return value.name === 'Bank' || value.name === 'Cash'
    case 'transactions':
      return validDate(value.date) && (value.kind === 'income' || value.kind === 'expense') &&
        typeof value.amount === 'number' && Number.isSafeInteger(value.amount) && value.amount > 0 &&
        typeof value.accountId === 'string' && typeof value.accountName === 'string' &&
        typeof value.categoryId === 'string' && typeof value.categoryName === 'string' &&
        typeof value.description === 'string' &&
        (value.salaryPaymentId === undefined || typeof value.salaryPaymentId === 'string')
    case 'salaryPayments':
      return typeof value.period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value.period) &&
        validDate(value.date) && typeof value.amount === 'number' &&
        Number.isSafeInteger(value.amount) && value.amount > 0 && typeof value.accountId === 'string'
  }
}

export function parseBackup(value: unknown): AppData {
  if (!isRecord(value)) throw new Error('The selected file is not a valid Meili Money backup.')
  const backup = value as Partial<AppData>
  if (backup.schemaVersion !== 1 || !isRecord(backup.settings)) {
    throw new Error('This backup version is not supported.')
  }
  const settings = backup.settings as Record<string, unknown>
  if (
    !finiteNonNegative(settings.hourlyRate) ||
    typeof settings.holidayMultiplier !== 'number' ||
    !Number.isFinite(settings.holidayMultiplier) ||
    settings.holidayMultiplier < 1 ||
        (settings.openingBalance !== undefined &&
      (typeof settings.openingBalance !== 'number' || !Number.isFinite(settings.openingBalance))) ||
    !['light', 'dark', 'system'].includes(String(settings.appearance))
  ) {
    throw new Error('The backup contains invalid settings.')
  }
  const holidayRules = settings.holidayRules ?? []
  if (!Array.isArray(holidayRules) || !holidayRules.every((rule) =>
    isRecord(rule) && typeof rule.id === 'string' && rule.id.length > 0 && validDate(rule.date) &&
    typeof rule.label === 'string' && typeof rule.multiplier === 'number' &&
    Number.isFinite(rule.multiplier) && rule.multiplier >= 1,
  )) {
    throw new Error('The backup contains invalid holiday pay rules.')
  }
  for (const collection of COLLECTIONS) {
    const records = value[collection]
    if (!Array.isArray(records) || !records.every((record) =>
      isRecord(record) && typeof record.id === 'string' && record.id.length > 0 && validRecord(collection, record),
    )) {
      throw new Error(`The backup contains invalid ${collection} records.`)
    }
    const ids = records.map((record: BackupRecord) => record.id)
    if (new Set(ids).size !== ids.length) {
      throw new Error(`The backup contains duplicate IDs in ${collection}.`)
    }
  }
  const parsed = {
    ...(backup as AppData),
    settings: { ...settings, holidayRules } as AppData['settings'],
  }
  if (
    !parsed.accounts.some((account) => account.id === 'account-bank' && account.name === 'Bank') ||
    !parsed.accounts.some((account) => account.id === 'account-cash' && account.name === 'Cash') ||
    !parsed.categories.some((category) => category.id === 'category-salary' && category.kind === 'income')
  ) {
    throw new Error('The backup is missing required Bank, Cash, or Salary records.')
  }
  const workplaces = new Set(parsed.workplaces.map((item) => item.id))
  const accounts = new Set(parsed.accounts.map((item) => item.id))
  const categories = new Map(parsed.categories.map((item) => [item.id, item.kind]))
  const payments = new Map(parsed.salaryPayments.map((item) => [item.id, item]))
  if (parsed.shifts.some((shift) => !workplaces.has(shift.workplaceId))) {
    throw new Error('The backup contains shifts with missing workplaces.')
  }
  if (parsed.transactions.some((item) =>
    !accounts.has(item.accountId) || categories.get(item.categoryId) !== item.kind ||
    (item.salaryPaymentId !== undefined && !payments.has(item.salaryPaymentId)),
  )) {
    throw new Error('The backup contains money entries with missing linked records.')
  }
  if (parsed.salaryPayments.some((payment) =>
    !accounts.has(payment.accountId) ||
    !parsed.transactions.some((item) => item.salaryPaymentId === payment.id && item.accountId === payment.accountId && item.amount === payment.amount),
  )) {
    throw new Error('The backup contains salary payments with missing account entries.')
  }
  const holidayIds = parsed.settings.holidayRules.map((rule) => rule.id)
  const holidayDates = parsed.settings.holidayRules.map((rule) => rule.date)
  if (new Set(holidayIds).size !== holidayIds.length || new Set(holidayDates).size !== holidayDates.length) {
    throw new Error('The backup contains duplicate holiday rules.')
  }
  return parsed
}

export function mergeData(current: AppData, incoming: AppData): { data: AppData; conflicts: number } {
  const merged = structuredClone(current)
  let conflicts = 0
  const currentPaymentIds = new Set(current.salaryPayments.map((payment) => payment.id))
  const currentTransactionIds = new Set(current.transactions.map((transaction) => transaction.id))
  const blockedPaymentIds = new Set<string>()
  for (const payment of incoming.salaryPayments) {
    const linkedTransaction = incoming.transactions.find((item) => item.salaryPaymentId === payment.id)
    if (currentPaymentIds.has(payment.id) || !linkedTransaction || currentTransactionIds.has(linkedTransaction.id)) {
      blockedPaymentIds.add(payment.id)
      conflicts += 1
      if (currentPaymentIds.has(payment.id) || (linkedTransaction && currentTransactionIds.has(linkedTransaction.id))) conflicts += 1
    }
  }
  for (const collection of COLLECTIONS) {
    const target = merged[collection] as Array<{ id: string }>
    const existing = new Set(target.map((record) => record.id))
    for (const record of incoming[collection] as Array<{ id: string }>) {
      if (
        collection === 'transactions' &&
        'salaryPaymentId' in record &&
        typeof record.salaryPaymentId === 'string' &&
        blockedPaymentIds.has(record.salaryPaymentId)
      ) continue
      if (collection === 'salaryPayments' && blockedPaymentIds.has(record.id)) continue
      if (existing.has(record.id)) {
        if (collection !== 'transactions' || !('salaryPaymentId' in record && typeof record.salaryPaymentId === 'string' && blockedPaymentIds.has(record.salaryPaymentId))) {
          conflicts += 1
        }
      } else {
        target.push(structuredClone(record) as never)
      }
    }
  }
  return { data: merged, conflicts }
}
