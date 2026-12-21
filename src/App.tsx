import { useEffect, useRef, useState, type FormEvent } from 'react'
import { loadData, mergeData, parseBackup, saveData } from './storage'
import {
  DEFAULT_DATA,
  type AppData,
  type Category,
  type DayOff,
  type EntryKind,
  type HolidayRule,
  type MoneyTransaction,
  type SalaryPayment,
  type Shift,
  type Workplace,
} from './types'
import './App.css'

type Page = 'Calendar' | 'Money' | 'Reports' | 'Settings'
const NAV_ITEMS: Page[] = ['Calendar', 'Money', 'Reports', 'Settings']
const today = () => {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const monthKey = (date: string) => date.slice(0, 7)
const makeId = () => crypto.randomUUID()
const money = (amount: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'TWD', maximumFractionDigits: 0 }).format(amount)
const hoursForShift = (shift: Shift) => {
  const [startHour, startMinute] = shift.startTime.split(':').map(Number)
  const [endHour, endMinute] = shift.endTime.split(':').map(Number)
  return Math.max(0, (endHour * 60 + endMinute - startHour * 60 - startMinute - shift.breakMinutes) / 60)
}
const payForShift = (shift: Shift) =>
  Math.round(hoursForShift(shift) * shift.hourlyRate * (shift.holidayEligible ? shift.holidayMultiplier : 1))
const monthLabel = (month: string) =>
  new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  )
const shiftEarnings = (data: AppData, month: string) =>
  data.shifts.filter((shift) => monthKey(shift.date) === month).reduce((sum, shift) => sum + payForShift(shift), 0)
const monthHours = (data: AppData, month: string) =>
  data.shifts
    .filter((shift) => monthKey(shift.date) === month)
    .reduce((sum, shift) => sum + hoursForShift(shift), 0)
const monthPayments = (data: AppData, month: string) =>
  data.salaryPayments.filter((payment) => payment.period === month).reduce((sum, payment) => sum + payment.amount, 0)
const monthTransactions = (data: AppData, month: string) =>
  data.transactions.filter((transaction) => monthKey(transaction.date) === month)
const accountBalance = (data: AppData, accountId: string) =>
  (accountId === 'account-bank' ? data.settings.openingBalance ?? 0 : 0) +
  data.transactions
    .filter((transaction) => transaction.accountId === accountId)
    .reduce((sum, transaction) => sum + (transaction.kind === 'income' ? transaction.amount : -transaction.amount), 0)
const currentMonth = () => today().slice(0, 7)
const previousMonth = (month: string) => {
  const [year, value] = month.split('-').map(Number)
  return new Date(Date.UTC(year, value - 2, 1)).toISOString().slice(0, 7)
}

function App() {
  const [data, setData] = useState<AppData>(DEFAULT_DATA)
  const dataRef = useRef(data)
  const writeQueue = useRef<Promise<void>>(Promise.resolve())
  const [activePage, setActivePage] = useState<Page>('Calendar')
  const [month, setMonth] = useState(currentMonth)
  const [selectedDate, setSelectedDate] = useState(today)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [backupPreview, setBackupPreview] = useState<AppData | null>(null)

  useEffect(() => {
    let active = true
    loadData()
      .then((saved) => {
        if (active) {
          dataRef.current = saved
          setData(saved)
          setReady(true)
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setLoadError(cause instanceof Error ? cause.message : 'Local data could not be opened.')
          setReady(true)
        }
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = data.settings.appearance
  }, [data.settings.appearance])

  const commit = (change: (current: AppData) => AppData): Promise<boolean> => {
    const operation = writeQueue.current.then(async () => {
      const next = change(dataRef.current)
      await saveData(next)
      dataRef.current = next
      setData(next)
      setError('')
      setNotice('Saved on this device')
      window.setTimeout(() => setNotice(''), 2200)
    })
    writeQueue.current = operation.catch(() => {})
    return operation.then(
      () => true,
      (cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Your changes could not be saved to this device.')
        return false
      },
    )
  }

  const moveMonth = (offset: number) => {
    if (offset === 0) {
      const current = currentMonth()
      setMonth(current)
      setSelectedDate(today())
      return
    }
    const [year, value] = month.split('-').map(Number)
    const next = new Date(Date.UTC(year, value - 1 + offset, 1)).toISOString().slice(0, 7)
    setMonth(next)
    setSelectedDate(`${next}-01`)
  }

  const handleBackupFile = async (event: FormEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    if (!file) return
    try {
      setBackupPreview(parseBackup(JSON.parse(await file.text()) as unknown))
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'This backup could not be read.')
      setBackupPreview(null)
    } finally {
      input.value = ''
    }
  }

  const restoreBackup = async (mode: 'replace' | 'merge') => {
    if (!backupPreview) return
    let next = backupPreview
    let conflicts = 0
    if (mode === 'merge') {
      const result = mergeData(dataRef.current, backupPreview)
      next = result.data
      conflicts = result.conflicts
    }
    const saved = await commit(() => next)
    if (saved) {
      setBackupPreview(null)
      setNotice(mode === 'replace' ? 'Backup restored' : `Backup merged · ${conflicts} existing records kept`)
    }
  }

  const exportBackup = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `meili-money-backup-${today()}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    setNotice('Backup downloaded')
  }

  if (!ready) {
    return <main className="loading-screen"><span className="brand-mark">m</span><p>Opening your money space…</p></main>
  }
  if (loadError) {
    return <main className="loading-screen storage-error-screen" role="alert">
      <span className="brand-mark">m</span>
      <h1>Your local data could not be opened</h1>
      <p>{loadError}</p>
      <button type="button" className="button-secondary" onClick={() => window.location.reload()}>Try again</button>
    </main>
  }

  return (
    <div className="app-shell">
      <aside className="desktop-sidebar">
        <Brand />
        <Navigation activePage={activePage} onChange={setActivePage} />
        <div className="sidebar-note"><span className="online-dot" />Private &amp; stored on this device</div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <div className="mobile-brand"><Brand /></div>
          <div className="topbar-copy">
            <span className="eyebrow">MARY’S PERSONAL MONEY SPACE</span>
            <h1>{activePage === 'Calendar' ? 'Your month, at a glance' : activePage}</h1>
          </div>
          <div className="topbar-actions">
            <span className="privacy-pill"><span className="online-dot" />On this device</span>
            <button type="button" className="avatar" aria-label="Mary’s profile">M</button>
          </div>
        </header>

        {error && <div className="message error-message" role="alert">{error}</div>}
        {notice && <div className="message notice-message" role="status">{notice}</div>}

        <main className="page-content">
          {activePage === 'Calendar' && (
            <CalendarPage
              data={data}
              month={month}
              selectedDate={selectedDate}
              onMonthChange={moveMonth}
              onSelectDate={setSelectedDate}
              onCommit={commit}
            />
          )}
          {activePage === 'Money' && <MoneyPage data={data} month={month} onCommit={commit} />}
          {activePage === 'Reports' && <ReportsPage data={data} month={month} onMonthChange={moveMonth} />}
          {activePage === 'Settings' && (
            <SettingsPage
              data={data}
              onCommit={commit}
              onExport={exportBackup}
              onBackupFile={handleBackupFile}
            />
          )}
        </main>
      </div>
      <nav className="mobile-navigation" aria-label="Main navigation">
        <Navigation activePage={activePage} onChange={setActivePage} />
      </nav>

      {backupPreview && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setBackupPreview(null)
        }}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="restore-title">
            <button className="modal-close" type="button" onClick={() => setBackupPreview(null)} aria-label="Close">×</button>
            <span className="eyebrow">BACKUP PREVIEW</span>
            <h2 id="restore-title">How would you like to restore?</h2>
            <p>Your file contains {backupPreview.shifts.length} shifts, {backupPreview.transactions.length} money entries, and {backupPreview.salaryPayments.length} salary payments.</p>
            <div className="restore-choice">
              <button type="button" className="button-primary" onClick={() => void restoreBackup('replace')}>Replace my current data</button>
              <button type="button" className="button-secondary" onClick={() => void restoreBackup('merge')}>Merge non-conflicting records</button>
            </div>
            <p className="muted small-copy">Replace overwrites the current dataset. Merge keeps existing records with matching IDs and your current preferences.</p>
          </section>
        </div>
      )}
    </div>
  )
}

function Brand() {
  return <div className="brand">
    <span className="brand-mark">m</span>
    <span className="brand-name">meili<span> money</span></span>
  </div>
}

function Navigation({ activePage, onChange }: { activePage: Page; onChange: (page: Page) => void }) {
  const labels: Record<Page, string> = { Calendar: 'Calendar', Money: 'Money', Reports: 'Reports', Settings: 'Settings' }
  const symbols: Record<Page, string> = { Calendar: '▦', Money: '$', Reports: '↗', Settings: '⚙' }
  return <div className="nav-items">
    {NAV_ITEMS.map((item) => (
      <button key={item} type="button" className={`nav-item ${activePage === item ? 'active' : ''}`}
        aria-current={activePage === item ? 'page' : undefined} onClick={() => onChange(item)}>
        <span className="nav-symbol" aria-hidden="true">{symbols[item]}</span><span>{labels[item]}</span>
      </button>
    ))}
  </div>
}

function CalendarPage({
  data, month, selectedDate, onMonthChange, onSelectDate, onCommit,
}: {
  data: AppData
  month: string
  selectedDate: string
  onMonthChange: (offset: number) => void
  onSelectDate: (date: string) => void
  onCommit: (change: (current: AppData) => AppData) => Promise<boolean>
}) {
  const [showShiftForm, setShowShiftForm] = useState(false)
  const [isDayDetailsOpen, setIsDayDetailsOpen] = useState(false)
  const [editingShift, setEditingShift] = useState<Shift | null>(null)
  const [dayOffNote, setDayOffNote] = useState('')
  const [formError, setFormError] = useState('')
  useEffect(() => {
    if (!isDayDetailsOpen) return
    const previousOverflow = document.body.style.overflow
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsDayDetailsOpen(false)
    }
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isDayDetailsOpen])

  const openDayDetails = (date: string) => {
    onSelectDate(date)
    setDayOffNote('')
    setEditingShift(null)
    setFormError('')
    setShowShiftForm(true)
    setIsDayDetailsOpen(true)
  }
  const selectedShifts = data.shifts.filter((shift) => shift.date === selectedDate)
  const selectedOff = data.daysOff.find((day) => day.date === selectedDate)
  const holidayRule = data.settings.holidayRules.find((rule) => rule.date === selectedDate)
  const monthShifts = data.shifts.filter((shift) => monthKey(shift.date) === month)
  const earnings = shiftEarnings(data, month)
  const [year, monthNumber] = month.split('-').map(Number)
  const firstDay = new Date(year, monthNumber - 1, 1)
  const daysInMonth = new Date(year, monthNumber, 0).getDate()
  const offset = (firstDay.getDay() + 6) % 7
  const calendarCells: Array<string | null> = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) =>
      `${month}-${String(index + 1).padStart(2, '0')}`),
  ]
  while (calendarCells.length % 7) calendarCells.push(null)

  const submitShift = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const workplaceId = String(values.get('workplaceId') ?? '')
    const workplace = data.workplaces.find((item) => item.id === workplaceId)
    const startTime = String(values.get('startTime') ?? '')
    const endTime = String(values.get('endTime') ?? '')
    const breakMinutes = Number(values.get('breakMinutes') ?? 0)
    const hourlyRate = Number(values.get('hourlyRate') ?? data.settings.hourlyRate)
    const holidayEligible = values.get('holidayEligible') === 'on'
    if (!workplace) {
      setFormError('Add a workplace in Settings before recording a shift.')
      return
    }
    if (!startTime || !endTime || endTime <= startTime) {
      setFormError('End time must be later than start time. Add overnight work as two dated shifts.')
      return
    }
    if (!Number.isFinite(breakMinutes) || breakMinutes < 0 || !Number.isFinite(hourlyRate) || hourlyRate < 0) {
      setFormError('Enter a valid break duration and hourly rate.')
      return
    }
    const shiftDuration = (() => {
      const [startHour, startMinute] = startTime.split(':').map(Number)
      const [endHour, endMinute] = endTime.split(':').map(Number)
      return endHour * 60 + endMinute - startHour * 60 - startMinute
    })()
    if (breakMinutes >= shiftDuration) {
      setFormError('Break time must be shorter than the shift.')
      return
    }
    const shift: Shift = {
      id: editingShift?.id ?? makeId(), date: selectedDate, startTime, endTime, breakMinutes,
      workplaceId, workplaceName: workplace.name,
      hourlyRate, holidayEligible,
      holidayMultiplier: editingShift?.holidayEligible && holidayEligible
        ? editingShift.holidayMultiplier
        : holidayRule?.multiplier ?? data.settings.holidayMultiplier,
    }
    const saved = await onCommit((current) => ({
      ...current,
      shifts: editingShift
        ? current.shifts.map((item) => item.id === editingShift.id ? shift : item)
        : [...current.shifts, shift],
    }))
    if (saved) {
      form.reset()
      setFormError('')
      setEditingShift(null)
      setShowShiftForm(false)
    }
  }

  const toggleDayOff = async () => {
    if (selectedOff) {
      await onCommit((current) => ({ ...current, daysOff: current.daysOff.filter((item) => item.id !== selectedOff.id) }))
    } else {
      const dayOff: DayOff = { id: makeId(), date: selectedDate, note: dayOffNote.trim() }
      if (await onCommit((current) => ({ ...current, daysOff: [...current.daysOff, dayOff] }))) setDayOffNote('')
    }
  }

  const removeShift = (shift: Shift) => {
    if (window.confirm('Delete this shift? This also changes your salary and reports.')) {
      void onCommit((current) => ({ ...current, shifts: current.shifts.filter((item) => item.id !== shift.id) }))
    }
  }

  return <div className="page-stack">
    <section className="welcome-row">
      <div><p className="muted">A little structure for a lot of peace of mind.</p></div>
    </section>
    <section className="overview-cards">
      <article className="overview-card card-lilac"><span className="card-label">Expected earnings</span><strong>{money(earnings)}</strong><span className="card-foot">{monthLabel(month)}</span></article>
      <article className="overview-card card-peach"><span className="card-label">Hours worked</span><strong>{monthHours(data, month).toFixed(1)} <small>hrs</small></strong><span className="card-foot">{monthShifts.length} {monthShifts.length === 1 ? 'shift' : 'shifts'} logged</span></article>
    </section>
    <div className="calendar-layout">
      <section className="panel calendar-panel">
        <div className="panel-heading calendar-heading">
          <div><span className="eyebrow">YOUR SCHEDULE</span><h2>{monthLabel(month)}</h2></div>
          <div className="month-controls">
            <button type="button" className="icon-button" aria-label="Previous month" onClick={() => onMonthChange(-1)}>‹</button>
            <button type="button" className="text-button" onClick={() => onMonthChange(0)}>Today</button>
            <button type="button" className="icon-button" aria-label="Next month" onClick={() => onMonthChange(1)}>›</button>
          </div>
        </div>
        <div className="calendar-grid" role="grid" aria-label={`${monthLabel(month)} calendar`}>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <div className="weekday" key={day}>{day}</div>)}
          {calendarCells.map((date, index) => {
            const shifts = date ? data.shifts.filter((shift) => shift.date === date) : []
            const workedHours = shifts.reduce((total, shift) => total + hoursForShift(shift), 0)
            const off = date ? data.daysOff.find((day) => day.date === date) : undefined
            return date ? <button type="button" role="gridcell" key={date}
              className={`calendar-day ${shifts.length ? 'shift-day' : ''} ${off ? 'day-off' : ''} ${date === selectedDate ? 'selected' : ''} ${date === today() ? 'is-today' : ''}`}
              aria-label={`${date}${workedHours > 0 ? `, ${workedHours.toFixed(1)} hours worked` : ''}${off ? ', day off' : ''}`}
              aria-selected={date === selectedDate} onClick={() => openDayDetails(date)}>
              <span className="day-number">{Number(date.slice(-2))}</span>
              {workedHours > 0 && <span className="day-shift-count">{Number.isInteger(workedHours) ? workedHours : workedHours.toFixed(1)}h</span>}
              {off && <span className="day-off-tag">Day off</span>}
              {shifts.length > 0 && <span className="day-dots">{shifts.slice(0, 3).map((shift) => <i key={shift.id} />)}</span>}
            </button> : <div className="calendar-day empty-day" key={`empty-${index}`} role="gridcell" aria-hidden="true" />
          })}
        </div>
        <div className="calendar-legend"><span><i className="legend-dot shift-dot" /> Work shift</span><span><i className="legend-dot off-dot" /> Day off</span></div>
      </section>

    </div>
    {isDayDetailsOpen && <div className="modal-backdrop day-details-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setIsDayDetailsOpen(false)
    }}>
      <section className="panel day-panel day-details-modal" role="dialog" aria-modal="true" aria-labelledby="day-details-title">
        <div className="panel-heading day-details-heading">
          <div><span className="eyebrow">DAY DETAILS</span><h2 id="day-details-title">{new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${selectedDate}T12:00:00`))}</h2></div>
          <button type="button" className="modal-close" onClick={() => setIsDayDetailsOpen(false)} aria-label="Close day details">×</button>
        </div>
        {selectedOff ? <div className="day-off-note"><span className="day-off-icon">✿</span><div><strong>Day off</strong><p>{selectedOff.note || 'A little room to recharge.'}</p></div></div> : null}
        {selectedShifts.length ? <div className="shift-list">{selectedShifts.map((shift) => <article className="shift-item" key={shift.id}>
          <span className="shift-accent" />
          <div className="shift-info"><strong>{shift.workplaceName}</strong><span>{shift.startTime} – {shift.endTime} · {hoursForShift(shift).toFixed(1)} hrs</span>{shift.holidayEligible && <small>Holiday pay applied</small>}</div>
          <div className="shift-trailing"><strong>{money(payForShift(shift))}</strong><button type="button" className="text-button shift-edit-button" onClick={() => {
            setEditingShift(shift)
            setFormError('')
            setShowShiftForm(true)
          }}>Edit</button><button type="button" className="remove-button" onClick={() => removeShift(shift)} aria-label={`Delete ${shift.workplaceName} shift`}>×</button></div>
        </article>)}</div> : !selectedOff && <div className="empty-state compact-empty"><span className="empty-illustration">☼</span><strong>No plans on this day</strong><p>Add a shift or mark it as a day off.</p></div>}
        {!showShiftForm && <button type="button" className="button-secondary add-shift-modal-button" onClick={() => {
          setEditingShift(null)
          setFormError('')
          setShowShiftForm(true)
        }}>＋ Add a shift</button>}
        {showShiftForm && <form className="form-card shift-form" onSubmit={(event) => void submitShift(event)}>
          <div className="form-heading"><strong>{editingShift ? 'Edit work shift' : 'New work shift'}</strong><button type="button" className="remove-button" onClick={() => {
            setShowShiftForm(false)
            setEditingShift(null)
          }} aria-label="Close shift form">×</button></div>
          {formError && <p className="form-error" role="alert">{formError}</p>}
          {data.workplaces.length === 0 ? <p className="muted small-copy">First add a workplace in Settings.</p> : <>
            <label>Workplace<select name="workplaceId" required defaultValue={editingShift?.workplaceId ?? ''} onChange={(event) => {
              const workplace = data.workplaces.find((place) => place.id === event.currentTarget.value)
              const rateField = event.currentTarget.form?.elements.namedItem('hourlyRate')
              if (rateField instanceof HTMLInputElement) rateField.value = String(workplace?.hourlyRate ?? data.settings.hourlyRate)
            }}><option value="" disabled>Choose workplace</option>{data.workplaces.map((place) => <option value={place.id} key={place.id}>{place.name}</option>)}</select></label>
            <div className="form-grid shift-time-grid"><label>Start<input name="startTime" type="time" required defaultValue={editingShift?.startTime ?? '09:00'} /></label><label>End<input name="endTime" type="time" required defaultValue={editingShift?.endTime ?? '17:00'} /></label></div>
            <div className="form-grid"><label>Break (minutes)<input name="breakMinutes" type="number" min="0" max="720" defaultValue={editingShift?.breakMinutes ?? 0} /></label><label>Hourly rate<input name="hourlyRate" type="number" min="0" step="1" defaultValue={editingShift?.hourlyRate ?? data.workplaces.find((place) => place.id === editingShift?.workplaceId)?.hourlyRate ?? data.settings.hourlyRate} /></label></div>
            <label className="check-label"><input name="holidayEligible" type="checkbox" defaultChecked={editingShift?.holidayEligible ?? Boolean(holidayRule)} /> Apply holiday pay ({editingShift?.holidayMultiplier ?? holidayRule?.multiplier ?? data.settings.holidayMultiplier}×){holidayRule ? ` · ${holidayRule.label}` : ''}</label>
            <button className="button-primary full-button" type="submit">{editingShift ? 'Update shift' : 'Save shift'}</button>
          </>}
        </form>}
        <div className="day-off-control">
          {!selectedOff && <input aria-label="Day-off note" placeholder="Add a note (optional)" value={dayOffNote} onChange={(event) => setDayOffNote(event.target.value)} />}
          <button type="button" className="text-button" onClick={() => void toggleDayOff()}>{selectedOff ? 'Remove day off' : '＋ Mark day off'}</button>
        </div>
      </section>
    </div>}
  </div>
}

function MoneyPage({ data, month, onCommit }: {
  data: AppData
  month: string
  onCommit: (change: (current: AppData) => AppData) => Promise<boolean>
}) {
  const [kind, setKind] = useState<EntryKind>('expense')
  const [formError, setFormError] = useState('')
  const earnings = shiftEarnings(data, month)
  const paid = monthPayments(data, month)
  const unpaid = Math.max(0, earnings - paid)
  const overpaid = Math.max(0, paid - earnings)
  const transactions = monthTransactions(data, month).sort((a, b) => b.date.localeCompare(a.date))
  const income = transactions.filter((item) => item.kind === 'income').reduce((sum, item) => sum + item.amount, 0)
  const expenses = transactions.filter((item) => item.kind === 'expense').reduce((sum, item) => sum + item.amount, 0)

  const addTransaction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const amount = Number(values.get('amount'))
    const account = data.accounts.find((item) => item.id === String(values.get('accountId')))
    const category = data.categories.find((item) => item.id === String(values.get('categoryId')) && item.kind === kind)
    if (!Number.isFinite(amount) || amount <= 0 || !account || !category) {
      setFormError('Enter an amount and choose an account and category.')
      return
    }
    const transaction: MoneyTransaction = {
      id: makeId(), date: String(values.get('date')), kind, amount: Math.round(amount),
      accountId: account.id, accountName: account.name, categoryId: category.id, categoryName: category.name,
      description: String(values.get('description') ?? '').trim(),
    }
    if (await onCommit((current) => ({ ...current, transactions: [...current.transactions, transaction] }))) {
      form.reset()
      setFormError('')
    }
  }

  const addSalaryPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const amount = Number(values.get('amount'))
    const accountId = String(values.get('accountId'))
    const account = data.accounts.find((item) => item.id === accountId)
    const category = data.categories.find((item) => item.id === 'category-salary' && item.kind === 'income')
    if (!Number.isFinite(amount) || amount <= 0 || amount > unpaid || !account || !category) {
      setFormError(unpaid > 0 ? `Enter a payment up to ${money(unpaid)} and choose an account.` : 'There is no unpaid salary for this month.')
      return
    }
    const salaryPaymentId = makeId()
    const payment: SalaryPayment = {
      id: salaryPaymentId, period: month, date: String(values.get('date')), amount: Math.round(amount), accountId,
    }
    const transaction: MoneyTransaction = {
      id: makeId(), date: payment.date, kind: 'income', amount: payment.amount, accountId,
      accountName: account.name, categoryId: category.id, categoryName: category.name,
      description: `Salary payment · ${monthLabel(month)}`, salaryPaymentId,
    }
    if (await onCommit((current) => ({
      ...current, salaryPayments: [...current.salaryPayments, payment], transactions: [...current.transactions, transaction],
    }))) {
      form.reset()
      setFormError('')
    }
  }

  const removeTransaction = (transaction: MoneyTransaction) => {
    if (transaction.salaryPaymentId) {
      if (!window.confirm('Delete this salary payment and its account entry?')) return
      void onCommit((current) => ({
        ...current,
        salaryPayments: current.salaryPayments.filter((payment) => payment.id !== transaction.salaryPaymentId),
        transactions: current.transactions.filter((item) => item.id !== transaction.id),
      }))
    } else if (window.confirm('Delete this money entry?')) {
      void onCommit((current) => ({ ...current, transactions: current.transactions.filter((item) => item.id !== transaction.id) }))
    }
  }

  return <div className="page-stack">
    <section className="welcome-row"><div><p className="muted">Your balances and monthly salary, all in one place.</p></div><span className="month-chip">{monthLabel(month)}</span></section>
    <section className="overview-cards money-overview">
      <article className="overview-card card-lilac"><span className="card-label">Salary earned</span><strong>{money(earnings)}</strong><span className="card-foot">From your logged shifts</span></article>
      <article className="overview-card card-peach"><span className="card-label">Paid so far</span><strong>{money(paid)}</strong><span className="card-foot">Partial payments included</span></article>
      <article className="overview-card card-sage"><span className="card-label">Still unpaid</span><strong>{money(unpaid)}</strong><span className="card-foot">{overpaid ? `${money(overpaid)} more paid than logged earnings` : earnings ? `${Math.round(paid / earnings * 100)}% paid` : 'No salary logged yet'}</span></article>
    </section>
    <section className="panel">
      <div className="panel-heading"><div><span className="eyebrow">YOUR ACCOUNTS</span><h2>Money you have</h2></div></div>
      <div className="account-grid">{data.accounts.map((account) => <article className="account-card" key={account.id}>
        <span className={`account-icon ${account.name === 'Bank' ? 'bank-icon' : 'cash-icon'}`}>{account.name === 'Bank' ? 'B' : 'C'}</span>
        <div><span className="muted">{account.name}</span><strong>{money(accountBalance(data, account.id))}</strong></div>
        <span className="account-caption">Available balance</span>
      </article>)}</div>
    </section>
    <div className="money-layout">
      <section className="panel transaction-panel">
        <div className="panel-heading"><div><span className="eyebrow">MONEY IN &amp; OUT</span><h2>Add an entry</h2></div></div>
        <div className="segmented-control"><button type="button" className={kind === 'expense' ? 'selected' : ''} onClick={() => setKind('expense')}>Expense</button><button type="button" className={kind === 'income' ? 'selected' : ''} onClick={() => setKind('income')}>Income</button></div>
        <form className="stacked-form" onSubmit={(event) => void addTransaction(event)}>
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <label>Amount (NT$)<input name="amount" type="number" min="1" step="1" required placeholder="0" /></label>
          <div className="form-grid"><label>Category<select name="categoryId" required defaultValue=""><option value="" disabled>Choose</option>{data.categories.filter((category) => category.kind === kind).map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label>
            <label>Account<select name="accountId" required>{data.accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}</select></label></div>
          <label>Date<input name="date" type="date" required defaultValue={today()} /></label>
          <label>Note <span className="muted">(optional)</span><input name="description" type="text" maxLength={100} placeholder="What was it for?" /></label>
          <button className="button-primary full-button" type="submit">Save {kind}</button>
        </form>
      </section>
      <section className="panel transaction-panel">
        <div className="panel-heading"><div><span className="eyebrow">SALARY PAYMENT</span><h2>Record money received</h2></div></div>
        <p className="salary-helper">Track all or part of your {monthLabel(month)} salary. Each payment is added to the account you choose.</p>
        <form className="stacked-form" onSubmit={(event) => void addSalaryPayment(event)}>
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <label>Payment amount (up to {money(unpaid)})<input name="amount" type="number" min="1" max={unpaid} step="1" required placeholder="0" disabled={!unpaid} /></label>
          <div className="form-grid"><label>Received into<select name="accountId">{data.accounts.map((account) => <option value={account.id} key={account.id}>{account.name}</option>)}</select></label><label>Payment date<input name="date" type="date" defaultValue={today()} required /></label></div>
          <button className="button-secondary full-button" type="submit" disabled={!unpaid}>＋ Add salary payment</button>
          {!unpaid && <p className="muted small-copy">Log a shift in Calendar to add earned salary.</p>}
        </form>
      </section>
    </div>
    <section className="panel">
      <div className="panel-heading"><div><span className="eyebrow">{monthLabel(month).toUpperCase()}</span><h2>Recent activity</h2></div><span className="muted">{money(income)} in · {money(expenses)} out</span></div>
      {transactions.length ? <div className="activity-list">{transactions.map((transaction) => <article className="activity-row" key={transaction.id}>
        <span className={`activity-kind ${transaction.kind}`}>{transaction.kind === 'income' ? '↑' : '↓'}</span>
        <div className="activity-copy"><strong>{transaction.categoryName}</strong><span>{transaction.description || transaction.accountName} · {transaction.date}</span></div>
        <strong className={transaction.kind === 'income' ? 'positive-amount' : ''}>{transaction.kind === 'expense' ? '−' : '+'}{money(transaction.amount)}</strong>
        <button type="button" className="remove-button" aria-label={`Delete ${transaction.categoryName}`} onClick={() => removeTransaction(transaction)}>×</button>
      </article>)}</div> : <div className="empty-state compact-empty"><strong>No money entries yet</strong><p>Your activity will appear here as you add it.</p></div>}
    </section>
  </div>
}

function ReportsPage({ data, month, onMonthChange }: {
  data: AppData
  month: string
  onMonthChange: (offset: number) => void
}) {
  const prior = previousMonth(month)
  const currentTransactions = monthTransactions(data, month)
  const priorTransactions = monthTransactions(data, prior)
  const totalByKind = (transactions: MoneyTransaction[], kind: EntryKind) =>
    transactions.filter((item) => item.kind === kind).reduce((sum, item) => sum + item.amount, 0)
  const currentIncome = totalByKind(currentTransactions, 'income')
  const currentExpense = totalByKind(currentTransactions, 'expense')
  const priorIncome = totalByKind(priorTransactions, 'income')
  const priorExpense = totalByKind(priorTransactions, 'expense')
  const currentSalary = shiftEarnings(data, month)
  const previousSalary = shiftEarnings(data, prior)
  const currentHours = monthHours(data, month)
  const previousHours = monthHours(data, prior)
  const categoryTotals = data.categories.filter((category) => category.kind === 'expense').map((category) => ({
    ...category,
    total: currentTransactions.filter((item) => item.kind === 'expense' && item.categoryId === category.id).reduce((sum, item) => sum + item.amount, 0),
  })).filter((category) => category.total > 0).sort((a, b) => b.total - a.total)
  const maxCategory = Math.max(1, ...categoryTotals.map((item) => item.total))
  const comparisonMax = Math.max(1, currentIncome, currentExpense, priorIncome, priorExpense)
  const changeText = (current: number, previous: number) => previous ? `${((current - previous) / previous * 100).toFixed(0)}% vs last month` : 'No previous month data'

  return <div className="page-stack">
    <section className="welcome-row reports-welcome"><p className="muted">Small trends, clearer choices.</p><div className="month-controls"><button type="button" className="icon-button" aria-label="Previous month" onClick={() => onMonthChange(-1)}>‹</button><span className="month-chip">{monthLabel(month)}</span><button type="button" className="icon-button" aria-label="Next month" onClick={() => onMonthChange(1)}>›</button></div></section>
    <section className="overview-cards report-cards">
      <article className="overview-card card-lilac"><span className="card-label">Income received</span><strong>{money(currentIncome)}</strong><span className="card-foot">{changeText(currentIncome, priorIncome)}</span></article>
      <article className="overview-card card-peach"><span className="card-label">Expenses</span><strong>{money(currentExpense)}</strong><span className="card-foot">{changeText(currentExpense, priorExpense)}</span></article>
      <article className="overview-card card-sage"><span className="card-label">Working hours</span><strong>{currentHours.toFixed(1)} <small>hrs</small></strong><span className="card-foot">{changeText(currentHours, previousHours)}</span></article>
    </section>
    <div className="reports-grid">
      <section className="panel chart-panel"><div className="panel-heading"><div><span className="eyebrow">MONTHLY COMPARISON</span><h2>Income &amp; expenses</h2></div><span className="chart-legend"><i className="legend-income" /> Income <i className="legend-expense" /> Expenses</span></div>
        <div className="bar-chart" role="img" aria-label={`Income and expenses compared with ${monthLabel(prior)}`}>
          {[{ label: monthLabel(prior).split(' ')[0], income: priorIncome, expense: priorExpense }, { label: monthLabel(month).split(' ')[0], income: currentIncome, expense: currentExpense }].map((item) => <div className="bar-group" key={item.label}>
            <div className="bar-pair"><div className="bar-column"><span className="bar-value">{item.income ? money(item.income) : ''}</span><i className="bar income-bar" style={{ height: `${Math.max(3, item.income / comparisonMax * 100)}%` }} /></div><div className="bar-column"><span className="bar-value">{item.expense ? money(item.expense) : ''}</span><i className="bar expense-bar" style={{ height: `${Math.max(3, item.expense / comparisonMax * 100)}%` }} /></div></div>
            <span className="bar-month">{item.label}</span>
          </div>)}
        </div>
      </section>
      <section className="panel chart-panel"><div className="panel-heading"><div><span className="eyebrow">SPENDING BREAKDOWN</span><h2>By category</h2></div></div>
        {categoryTotals.length ? <div className="category-chart">{categoryTotals.map((category) => <div className="category-chart-row" key={category.id}>
          <div><span>{category.name}</span><strong>{money(category.total)}</strong></div><i><b style={{ width: `${category.total / maxCategory * 100}%` }} /></i>
        </div>)}</div> : <div className="empty-state compact-empty"><strong>No expenses to chart yet</strong><p>Add a categorized expense to see the breakdown.</p></div>}
      </section>
    </div>
    <section className="panel salary-report"><div className="panel-heading"><div><span className="eyebrow">SALARY SUMMARY</span><h2>{monthLabel(month)}</h2></div></div>
      <div className="salary-report-grid"><div><span>Earned</span><strong>{money(currentSalary)}</strong></div><div><span>Paid</span><strong>{money(monthPayments(data, month))}</strong></div><div><span>Still unpaid</span><strong>{money(Math.max(0, currentSalary - monthPayments(data, month)))}</strong></div><div><span>Previous month</span><strong>{money(previousSalary)}</strong></div></div>
    </section>
  </div>
}

function SettingsPage({ data, onCommit, onExport, onBackupFile }: {
  data: AppData
  onCommit: (change: (current: AppData) => AppData) => Promise<boolean>
  onExport: () => void
  onBackupFile: (event: FormEvent<HTMLInputElement>) => void
}) {
  const [formError, setFormError] = useState('')
  const [categoryKind, setCategoryKind] = useState<EntryKind>('expense')
  const [appearance, setAppearance] = useState(data.settings.appearance)

  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const hourlyRate = Number(values.get('hourlyRate'))
    const holidayMultiplier = Number(values.get('holidayMultiplier'))
        const openingBalance = Number(values.get('openingBalance') || 0)
    if (!Number.isFinite(hourlyRate) || hourlyRate < 0 || !Number.isFinite(holidayMultiplier) || holidayMultiplier < 1 || !Number.isFinite(openingBalance)) {
      setFormError('Enter a valid hourly rate and a holiday multiplier of at least 1.')
      return
    }
    if (await onCommit((current) => ({
      ...current,
      settings: { ...current.settings, hourlyRate, holidayMultiplier, openingBalance, appearance },
    }))) setFormError('')
  }

  const addWorkplace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const name = String(values.get('name') ?? '').trim()
    const rateText = String(values.get('rate') ?? '').trim()
    const hourlyRate = rateText ? Number(rateText) : null
    if (!name || (hourlyRate !== null && (!Number.isFinite(hourlyRate) || hourlyRate < 0))) {
      setFormError('Enter a workplace name and a valid optional rate.')
      return
    }
    const workplace: Workplace = { id: makeId(), name, hourlyRate }
    if (await onCommit((current) => ({ ...current, workplaces: [...current.workplaces, workplace] }))) {
      form.reset()
      setFormError('')
    }
  }

  const addCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const name = String(new FormData(form).get('name') ?? '').trim()
    if (!name) return
    const category: Category = { id: makeId(), name, kind: categoryKind }
    if (await onCommit((current) => ({ ...current, categories: [...current.categories, category] }))) form.reset()
  }

  const addHoliday = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const date = String(values.get('holidayDate') ?? '')
    const label = String(values.get('holidayName') ?? '').trim()
    const multiplier = Number(values.get('holidayRate'))
    if (!date || !label || !Number.isFinite(multiplier) || multiplier < 1) {
      setFormError('Enter a holiday name, date, and multiplier of at least 1.')
      return
    }
    if (data.settings.holidayRules.some((rule) => rule.date === date)) {
      setFormError('A holiday rule already exists for that date.')
      return
    }
    const rule: HolidayRule = { id: makeId(), date, label, multiplier }
    if (await onCommit((current) => ({
      ...current, settings: { ...current.settings, holidayRules: [...current.settings.holidayRules, rule] },
    }))) {
      form.reset()
      setFormError('')
    }
  }

  const removeHoliday = (rule: HolidayRule) => {
    if (window.confirm(`Remove the ${rule.label} holiday rule? Saved shifts keep their recorded pay.`)) {
      void onCommit((current) => ({
        ...current,
        settings: { ...current.settings, holidayRules: current.settings.holidayRules.filter((item) => item.id !== rule.id) },
      }))
    }
  }

  const removeWorkplace = (workplace: Workplace) => {
    if (data.shifts.some((shift) => shift.workplaceId === workplace.id)) {
      setFormError('This workplace has shift history and cannot be removed. Historical records are protected.')
      return
    }
    if (window.confirm(`Remove ${workplace.name}?`)) {
      void onCommit((current) => ({ ...current, workplaces: current.workplaces.filter((item) => item.id !== workplace.id) }))
    }
  }
  const removeCategory = (category: Category) => {
    if (category.id === 'category-salary') {
      setFormError('The built-in Salary category is required for salary payments.')
      return
    }
    if (data.transactions.some((item) => item.categoryId === category.id)) {
      setFormError('This category is used by existing entries and cannot be removed.')
      return
    }
    if (window.confirm(`Remove ${category.name}?`)) {
      void onCommit((current) => ({ ...current, categories: current.categories.filter((item) => item.id !== category.id) }))
    }
  }

  return <div className="page-stack settings-layout">
    <section className="settings-intro"><span className="eyebrow">MAKE IT YOURS</span><h2>A money space that feels like you.</h2><p>Adjust your work details, spending labels, and how the app looks.</p></section>
    {formError && <p className="form-error settings-error" role="alert">{formError}</p>}
    <div className="settings-grid">
      <section className="panel settings-panel"><div className="panel-heading"><div><span className="eyebrow">WORK PREFERENCES</span><h2>Rates &amp; holidays</h2></div></div>
        <form className="stacked-form" onSubmit={(event) => void saveSettings(event)}>
          <label>Default hourly rate (NT$)<input name="hourlyRate" type="number" min="0" step="1" defaultValue={data.settings.hourlyRate} /></label>
          <label>Holiday pay multiplier<input name="holidayMultiplier" type="number" min="1" step="0.1" defaultValue={data.settings.holidayMultiplier} /><span className="field-hint">Only shifts you mark as holiday-eligible use this rate.</span></label>
          <label>Appearance<select value={appearance} onChange={(event) => setAppearance(event.target.value as 'light' | 'dark' | 'system')}><option value="light">Light</option><option value="dark">Dark</option><option value="system">Match device setting</option></select></label>
                    <label>Opening balance (NT$)<input name="openingBalance" type="number" step="1" defaultValue={data.settings.openingBalance ?? 0} /><span className="field-hint">Your starting cash before tracked transactions.</span></label>
          <button className="button-primary" type="submit">Save preferences</button>
        </form>
        <div className="holiday-settings">
          <strong>Holiday dates</strong>
          <p className="field-hint">Mark matching shifts as holiday-eligible to use the saved multiplier.</p>
          {data.settings.holidayRules.map((rule) => <div className="holiday-rule-row" key={rule.id}>
            <span><strong>{rule.label}</strong><small>{rule.date} · {rule.multiplier}×</small></span>
            <button type="button" className="remove-button" onClick={() => removeHoliday(rule)} aria-label={`Remove ${rule.label}`}>×</button>
          </div>)}
          <form className="holiday-form" onSubmit={(event) => void addHoliday(event)}>
            <input name="holidayName" required maxLength={50} placeholder="Holiday name" aria-label="Holiday name" />
            <input name="holidayDate" required type="date" aria-label="Holiday date" />
            <input name="holidayRate" required type="number" min="1" step="0.1" defaultValue={data.settings.holidayMultiplier} aria-label="Holiday multiplier" />
            <button className="button-secondary" type="submit">Add</button>
          </form>
        </div>
      </section>
      <section className="panel settings-panel"><div className="panel-heading"><div><span className="eyebrow">WHERE YOU WORK</span><h2>Workplaces</h2></div></div>
        {data.workplaces.length ? <div className="settings-list">{data.workplaces.map((workplace) => <div className="settings-list-row" key={workplace.id}><span className="list-avatar workplace-avatar">{workplace.name.slice(0, 1).toUpperCase()}</span><div><strong>{workplace.name}</strong><span>{workplace.hourlyRate === null ? `Default · ${money(data.settings.hourlyRate)}/hr` : `${money(workplace.hourlyRate)}/hr`}</span></div><button type="button" className="remove-button" onClick={() => removeWorkplace(workplace)} aria-label={`Remove ${workplace.name}`}>×</button></div>)}</div> : <p className="muted small-copy">Add the places where you work to get started.</p>}
        <form className="inline-add-form" onSubmit={(event) => void addWorkplace(event)}><input name="name" required maxLength={60} placeholder="Workplace name" aria-label="Workplace name" /><input name="rate" type="number" min="0" step="1" placeholder="Default rate" aria-label="Optional hourly rate" /><button className="button-secondary" type="submit">Add</button></form>
      </section>
      <section className="panel settings-panel"><div className="panel-heading"><div><span className="eyebrow">ORGANIZE YOUR MONEY</span><h2>Categories</h2></div></div>
        <div className="segmented-control compact-segment"><button type="button" className={categoryKind === 'expense' ? 'selected' : ''} onClick={() => setCategoryKind('expense')}>Expenses</button><button type="button" className={categoryKind === 'income' ? 'selected' : ''} onClick={() => setCategoryKind('income')}>Income</button></div>
        <div className="settings-list">{data.categories.filter((category) => category.kind === categoryKind).map((category) => <div className="settings-list-row" key={category.id}><span className="category-swatch" /><div><strong>{category.name}</strong></div><button type="button" className="remove-button" onClick={() => removeCategory(category)} aria-label={`Remove ${category.name}`}>×</button></div>)}</div>
        <form className="inline-add-form category-add-form" onSubmit={(event) => void addCategory(event)}><input name="name" required maxLength={40} placeholder={`New ${categoryKind} category`} aria-label={`New ${categoryKind} category`} /><button className="button-secondary" type="submit">Add</button></form>
      </section>
      <section className="panel settings-panel backup-panel"><div className="panel-heading"><div><span className="eyebrow">YOUR DATA, YOURS</span><h2>Backup &amp; restore</h2></div></div>
        <p className="muted">Your records stay in this browser. Download a backup to keep a copy somewhere safe.</p>
        <button type="button" className="button-secondary" onClick={onExport}>↓ Download JSON backup</button>
        <label className="file-picker">Choose a backup to restore<input type="file" accept="application/json,.json" onChange={onBackupFile} /></label>
        <p className="field-hint">Restore offers a preview and lets you replace or merge data. This app never uploads your backup.</p>
      </section>
    </div>
    <section className="privacy-card"><span className="privacy-icon">♡</span><div><strong>Your privacy comes first</strong><p>Meili Money stores information locally on this device. There’s no account, cloud sync, or server backup. Export regularly to protect your records.</p></div></section>
  </div>
}

export default App
