import { useState } from 'react'
import { Trash2, Edit3, Clock } from 'lucide-react'
import { Button } from '@/components/obsidian/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/obsidian/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/obsidian/dialog'
import { Input } from '@/components/obsidian/input'
import { Toggle } from '@/components/obsidian/toggle'
import {
  addExpense,
  addRecurringBill,
  editExpense,
  editRecurringBill,
  markBillPaid,
  removeBill,
  removeExpense,
  selectExpenses,
  selectRecurringBills,
  selectTotalExpenses,
  selectTotalRecurring,
  selectUpcomingBills,
} from '@/store'
import type { BillFrequency, Expense, RecurringBill } from '@/state'

const FREQUENCIES: Array<{ id: BillFrequency; label: string }> = [
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'quarterly', label: 'Quarterly' },
  { id: 'yearly', label: 'Yearly' },
]

function money(n: number): string {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(n)
}

/* ---------------- Add Bill Modal ---------------- */

function AddBillDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [frequency, setFrequency] = useState<BillFrequency>('monthly')
  const [nextDue, setNextDue] = useState('')
  const [category, setCategory] = useState('')
  const [error, setError] = useState('')

  const today = new Date().toISOString().slice(0, 10)

  function handleSave() {
    setError('')
    if (!name.trim()) { setError('Name is required'); return }
    const amt = parseFloat(amount)
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter a valid amount'); return }
    if (!nextDue) { setError('Next due date is required'); return }
    addRecurringBill({ name: name.trim(), amount: amt, frequency, nextDue, category: category.trim(), note: '', paid: false })
    setName(''); setAmount(''); setCategory(''); setNextDue(today)
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">+ Add Bill</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add recurring bill</DialogTitle>
          <DialogDescription>Set up a bill that repeats on its schedule.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); handleSave() }} className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rent" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Amount (CAD)</label>
            <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Frequency</label>
            <select value={frequency} onChange={(e) => setFrequency(e.target.value as BillFrequency)} className="border bg-input/30 h-9 rounded-md px-3 text-sm w-full">
              {FREQUENCIES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label className="text-xs text-muted-foreground">Next due date</label>
            <Input type="date" defaultValue={today} onChange={(e) => setNextDue(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label className="text-xs text-muted-foreground">Category</label>
            <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Housing" />
          </div>
          {error && <p className="text-xs text-[#f07a6a]">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" onClick={handleSave}>Add bill</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ---------------- Add Expense Modal ---------------- */

function AddExpenseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState('')
  const [date, setDate] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const today = new Date().toISOString().slice(0, 10)

  function handleSave() {
    setError('')
    if (!name.trim()) { setError('Name is required'); return }
    const amt = parseFloat(amount)
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter a valid amount'); return }
    if (!date) { setError('Date is required'); return }
    addExpense({ name: name.trim(), amount: amt, category: category.trim(), date, note: note.trim(), paid: true })
    setName(''); setAmount(''); setCategory(''); setNote(''); setDate(today)
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">+ Add Expense</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add expense</DialogTitle>
          <DialogDescription>Record a one-off expense.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); handleSave() }} className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Grocery" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Amount (CAD)</label>
            <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-muted-foreground">Category</label>
            <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Food" />
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label className="text-xs text-muted-foreground">Date</label>
            <Input type="date" defaultValue={today} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <label className="text-xs text-muted-foreground">Note</label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="optional" />
          </div>
          {error && <p className="text-xs text-[#f07a6a]">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" onClick={handleSave}>Add expense</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ---------------- Recurring Bills list ---------------- */

function RecurringBillsList() {
  const bills = selectRecurringBills()
  const [addOpen, setAddOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editAmount, setEditAmount] = useState('')
  const [editFrequency, setEditFrequency] = useState<BillFrequency>('monthly')
  const [editNextDue, setEditNextDue] = useState('')
  const [editCategory, setEditCategory] = useState('')
  const [error, setError] = useState('')

  function startEdit(bill: RecurringBill) {
    setEditingId(bill.id)
    setEditName(bill.name)
    setEditAmount(String(bill.amount))
    setEditFrequency(bill.frequency)
    setEditNextDue(bill.nextDue)
    setEditCategory(bill.category)
    setError('')
  }

  function cancelEdit() {
    setEditingId(null)
    setError('')
  }

  function saveEdit() {
    setError('')
    const amt = parseFloat(editAmount)
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter a valid amount'); return }
    if (!editNextDue) { setError('Next due date is required'); return }
    editRecurringBill(editingId!, { name: editName.trim(), amount: amt, frequency: editFrequency, nextDue: editNextDue, category: editCategory.trim() })
    setEditingId(null)
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader className="px-5 pt-4 pb-2 border-b">
        <div className="flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <CardTitle className="text-sm font-medium text-foreground">Recurring bills</CardTitle>
            <CardDescription className="text-xs">{bills.length} bill(s) &bull; {money(selectTotalRecurring())} / month</CardDescription>
          </div>
          <AddBillDialog open={addOpen} onClose={() => setAddOpen(false)} />
          <Button type="button" size="sm" variant="outline" onClick={() => setAddOpen(true)}>+ Add Bill</Button>
        </div>
      </CardHeader>
      <CardContent className="px-5 pb-4">
        {bills.length === 0 ? (
          <div className="text-xs text-muted-foreground text-center py-6">No recurring bills. Add one to track upcoming payments.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm divide-y divide-white/[0.05]">
              <thead className="text-xs text-muted-foreground uppercase tracking-wider">
                <tr>
                  <th className="text-left pb-2">Name</th>
                  <th className="text-right pb-2 w-[96px]">Amount</th>
                  <th className="text-left pb-2 w-[80px]">Frequency</th>
                  <th className="text-left pb-2 w-[96px]">Next due</th>
                  <th className="text-center pb-2 w-[72px]">Paid</th>
                  <th className="text-right pb-2 w-[96px]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.03]">
                {bills.map((b) => {
                  const editing = editingId === b.id
                  return (
                    <tr key={b.id} className={editing ? 'bg-white/[0.03]' : ''}>
                      {editing ? (
                        <td className="py-2" colSpan={6}>
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                            <div className="flex flex-col gap-1">
                              <label className="text-[0.65rem] text-muted-foreground">Name</label>
                              <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
                            </div>
                            <div className="flex flex-col gap-1">
                              <label className="text-[0.65rem] text-muted-foreground">Amount</label>
                              <Input type="number" value={editAmount} onChange={(e) => setEditAmount(e.target.value)} />
                            </div>
                            <div className="flex flex-col gap-1">
                              <label className="text-[0.65rem] text-muted-foreground">Frequency</label>
                              <select value={editFrequency} onChange={(e) => setEditFrequency(e.target.value as BillFrequency)} className="border bg-input/30 h-9 rounded-md px-3 text-sm w-full">
                                {FREQUENCIES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                              </select>
                            </div>
                            <div className="flex flex-col gap-1">
                              <label className="text-[0.65rem] text-muted-foreground">Next due</label>
                              <Input type="date" value={editNextDue} onChange={(e) => setEditNextDue(e.target.value)} />
                            </div>
                            <div className="flex flex-col gap-1 sm:col-span-2">
                              <label className="text-[0.65rem] text-muted-foreground">Category</label>
                              <Input value={editCategory} onChange={(e) => setEditCategory(e.target.value)} />
                            </div>
                            {error && <p className="text-xs text-[#f07a6a] sm:col-span-4">{error}</p>}
                            <div className="flex items-end gap-2 sm:col-span-4">
                              <Button type="button" size="sm" variant="outline" onClick={saveEdit}>Save</Button>
                              <Button type="button" size="sm" variant="ghost" onClick={cancelEdit}>Cancel</Button>
                            </div>
                          </div>
                        </td>
                      ) : (
                        <>
                          <td className="py-2.5">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-medium text-foreground">{b.name}</span>
                              {b.paid ? <span className="text-[0.6rem] text-[#3ddc7a]">paid</span> : null}
                            </div>
                            <div className="text-[0.65rem] text-muted-foreground">{b.category}</div>
                          </td>
                          <td className="py-2.5 text-right tabular-nums text-xs">{money(b.amount)}</td>
                          <td className="py-2.5 text-xs">{b.frequency}</td>
                          <td className="py-2.5 text-xs">{b.nextDue}</td>
                          <td className="py-2.5 text-center">
                            <Toggle checked={b.paid} onCheckedChange={() => markBillPaid(b.id)} />
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="flex items-center gap-1.5">
                              <Button type="button" size="icon-sm" variant="ghost" onClick={() => startEdit(b)} title="Edit" className="text-white/60 hover:text-foreground">
                                <Edit3 className="size-3.5" />
                              </Button>
                              <Button type="button" size="icon-sm" variant="destructive" onClick={() => removeBill(b.id)} title="Delete" className="text-white/60 hover:text-foreground">
                                <Trash2 className="size-3.5" />
                              </Button>
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/* ---------------- Expenses list ---------------- */

function ExpensesList() {
  const expenses = selectExpenses()
  const [addOpen, setAddOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editAmount, setEditAmount] = useState('')
  const [editCategory, setEditCategory] = useState('')
  const [editDate, setEditDate] = useState('')
  const [editNote, setEditNote] = useState('')
  const [error, setError] = useState('')

  function startEdit(e: Expense) {
    setEditingId(e.id)
    setEditName(e.name)
    setEditAmount(String(e.amount))
    setEditCategory(e.category)
    setEditDate(e.date)
    setEditNote(e.note)
    setError('')
  }

  function cancelEdit() {
    setEditingId(null)
    setError('')
  }

  function saveEdit() {
    setError('')
    const amt = parseFloat(editAmount)
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter a valid amount'); return }
    if (!editDate) { setError('Date is required'); return }
    editExpense(editingId!, { name: editName.trim(), amount: amt, category: editCategory.trim(), date: editDate, note: editNote.trim() })
    setEditingId(null)
  }

  return (
    <Card className="overflow-hidden mt-6">
      <CardHeader className="px-5 pt-4 pb-2 border-b">
        <div className="flex flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <CardTitle className="text-sm font-medium text-foreground">One-off expenses</CardTitle>
            <CardDescription className="text-xs">{expenses.length} expense(s) &bull; {money(selectTotalExpenses())} total</CardDescription>
          </div>
          <AddExpenseDialog open={addOpen} onClose={() => setAddOpen(false)} />
          <Button type="button" size="sm" variant="outline" onClick={() => setAddOpen(true)}>+ Add Expense</Button>
        </div>
      </CardHeader>
      <CardContent className="px-5 pb-4">
        {expenses.length === 0 ? (
          <div className="text-xs text-muted-foreground text-center py-6">No one-off expenses recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm divide-y divide-white/[0.05]">
              <thead className="text-xs text-muted-foreground uppercase tracking-wider">
                <tr>
                  <th className="text-left pb-2">Date</th>
                  <th className="text-left pb-2">Category</th>
                  <th className="text-left pb-2 w-[96px]">Amount</th>
                  <th className="text-left pb-2 w-[140px]">Name / note</th>
                  <th className="text-right pb-2 w-[96px]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.03]">
                {expenses.map((e) => {
                  const editing = editingId === e.id
                  return (
                    <tr key={e.id} className={editing ? 'bg-white/[0.03]' : ''}>
                      {editing ? (
                        <td className="py-2" colSpan={5}>
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                            <div className="flex flex-col gap-1">
                              <label className="text-[0.65rem] text-muted-foreground">Name</label>
                              <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
                            </div>
                            <div className="flex flex-col gap-1">
                              <label className="text-[0.65rem] text-muted-foreground">Amount</label>
                              <Input type="number" value={editAmount} onChange={(e) => setEditAmount(e.target.value)} />
                            </div>
                            <div className="flex flex-col gap-1">
                              <label className="text-[0.65rem] text-muted-foreground">Category</label>
                              <Input value={editCategory} onChange={(e) => setEditCategory(e.target.value)} />
                            </div>
                            <div className="flex flex-col gap-1">
                              <label className="text-[0.65rem] text-muted-foreground">Date</label>
                              <Input type="date" value={editDate} onChange={(e) => setEditDate(e.target.value)} />
                            </div>
                            <div className="flex flex-col gap-1 sm:col-span-2">
                              <label className="text-[0.65rem] text-muted-foreground">Note</label>
                              <Input value={editNote} onChange={(e) => setEditNote(e.target.value)} />
                            </div>
                            {error && <p className="text-xs text-[#f07a6a] sm:col-span-4">{error}</p>}
                            <div className="flex items-end gap-2 sm:col-span-4">
                              <Button type="button" size="sm" variant="outline" onClick={saveEdit}>Save</Button>
                              <Button type="button" size="sm" variant="ghost" onClick={cancelEdit}>Cancel</Button>
                            </div>
                          </div>
                        </td>
                      ) : (
                        <>
                          <td className="py-2.5 text-xs">{e.date}</td>
                          <td className="py-2.5 text-xs text-muted-foreground">{e.category}</td>
                          <td className="py-2.5 text-right tabular-nums text-xs">{money(e.amount)}</td>
                          <td className="py-2.5 text-xs">{e.name}{e.note ? ` <span className="text-white/50">— {e.note}</span>` : ''}</td>
                          <td className="py-2.5 text-right">
                            <div className="flex items-center gap-1.5">
                              <Button type="button" size="icon-sm" variant="ghost" onClick={() => startEdit(e)} title="Edit" className="text-white/60 hover:text-foreground">
                                <Edit3 className="size-3.5" />
                              </Button>
                              <Button type="button" size="icon-sm" variant="destructive" onClick={() => removeExpense(e.id)} title="Delete" className="text-white/60 hover:text-foreground">
                                <Trash2 className="size-3.5" />
                              </Button>
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/* ---------------- Page ---------------- */

export function ExpensesPage() {
  const upcoming = selectUpcomingBills(30)
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold text-foreground">Expenses</h1>
          <p className="text-xs text-muted-foreground">Track recurring bills and one-off expenses. Bills are counted in your monthly cash flow.</p>
        </div>
      </div>

      {upcoming.length > 0 && (
        <Card className="overflow-hidden">
          <CardHeader className="px-5 pt-4 pb-2 border-b">
            <CardTitle className="text-sm font-medium text-foreground">Upcoming bills (next 30 days)</CardTitle>
            <CardDescription className="text-xs">{upcoming.length} bill(s) due</CardDescription>
          </CardHeader>
          <CardContent className="px-5 pb-4">
            <div className="space-y-1.5">
              {upcoming.map((b) => (
                <div key={b.id} className="flex items-center justify-between gap-3 px-2 py-1.5 rounded-lg hover:bg-white/[0.03] cursor-default group">
                  <div className="flex items-center gap-2 min-w-0">
                    <Clock className="size-3.5 shrink-0 text-muted-foreground" />
                    <div>
                      <div className="text-xs font-medium text-foreground truncate">{b.name}</div>
                      <div className="text-[0.65rem] text-muted-foreground">{b.nextDue} &bull; {b.frequency}</div>
                    </div>
                  </div>
                  <div className="text-right tabular-nums text-xs font-medium">{money(b.amount)}</div>
                </div>
              ))}
              <div className="flex items-center justify-between pt-2 border-t border-white/[0.05]">
                <span className="text-xs font-medium text-muted-foreground">Total upcoming</span>
                <span className="text-xs font-semibold tabular-nums text-foreground">{money(selectTotalRecurring())}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <RecurringBillsList />
      <ExpensesList />
    </div>
  )
}
