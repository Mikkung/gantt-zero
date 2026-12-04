import { supabase } from './supabase';

export interface MonthlyReviewFeedback {
  review_id: string;
  period_id: string;
  period_name: string;
  year: number;
  month: number;
  reviewer_name: string | null;
  review_comment: string | null;
  reviewed_at: string | null;
}

export function sortMonthlyFeedback(rows: MonthlyReviewFeedback[]) {
  return [...rows].sort((a, b) => b.year - a.year || b.month - a.month ||
    (Date.parse(b.reviewed_at ?? '') || 0) - (Date.parse(a.reviewed_at ?? '') || 0) ||
    a.review_id.localeCompare(b.review_id));
}

export function monthlyFeedbackError(error: { message: string; code?: string }) {
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code ?? '')) {
    return 'ยังไม่พร้อมแสดงความคิดเห็นรายเดือน กรุณาให้ Admin ติดตั้ง Employee Monthly Feedback migration';
  }
  if (error.code === '42501') return 'คุณไม่มีสิทธิ์เข้าถึงความคิดเห็นรายเดือนนี้';
  return error.message || 'ไม่สามารถโหลดความคิดเห็นรายเดือนได้ กรุณาลองอีกครั้ง';
}

export async function loadMyMonthlyReviewFeedback() {
  const rows: MonthlyReviewFeedback[] = [];
  for (let offset = 0; ; offset += 500) {
    // No employee key is accepted: the RPC derives ownership from the user's JWT.
    const { data, error } = await supabase.rpc('get_my_monthly_review_feedback')
      .order('year', { ascending: false }).order('month', { ascending: false })
      .order('reviewed_at', { ascending: false }).order('review_id')
      .range(offset, offset + 499);
    if (error) throw error;
    rows.push(...(data ?? []) as MonthlyReviewFeedback[]);
    if (!data || data.length < 500) return sortMonthlyFeedback(rows);
  }
}
