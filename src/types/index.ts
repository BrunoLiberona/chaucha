export type TransactionType =
  | 'expense'
  | 'income'
  | 'debt_given'
  | 'debt_received'
  | 'installment'

export interface Category {
  id: string
  name: string
  icon: string
  color: string
}

export interface Transaction {
  id: string
  user_id: string
  type: TransactionType
  amount: number
  currency: string
  description: string
  category_id: string | null
  date: string
  is_recurring: boolean
  recurrence_interval: 'daily' | 'weekly' | 'monthly' | 'yearly' | null
  installments_total: number | null
  installments_paid: number | null
  related_user_name: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface Budget {
  id: string
  user_id: string
  category_id: string | null
  name: string
  amount: number
  currency: string
  period: 'weekly' | 'monthly' | 'yearly'
  start_date: string
  end_date: string | null
  created_at: string
}

export interface Profile {
  id: string
  email: string
  full_name: string | null
  avatar_url: string | null
  default_currency: string
  created_at: string
}
