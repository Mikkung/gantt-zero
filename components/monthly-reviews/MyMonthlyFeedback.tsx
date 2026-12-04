'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Profile } from '../../types';
import { supabase } from '../../utils/supabase';
import { formatMonthlyReviewDate } from '../../utils/monthlyReviews';
import { loadMyMonthlyReviewFeedback, monthlyFeedbackError, type MonthlyReviewFeedback } from '../../utils/monthlyReviewFeedback';
import styles from './MonthlyReviews.module.css';
import feedbackStyles from './MyMonthlyFeedback.module.css';

function FeedbackEntry({ feedback, latest = false }: { feedback: MonthlyReviewFeedback; latest?: boolean }) {
  return <article className={`${feedbackStyles.entry} ${latest ? feedbackStyles.latest : ''}`} aria-labelledby={'feedback-' + feedback.review_id}>
    <div className={feedbackStyles.entryHeading}>
      <h2 id={'feedback-' + feedback.review_id}>{feedback.period_name}</h2>
      <span className={styles.reviewed}>Reviewed</span>
    </div>
    <dl className={feedbackStyles.metadata}>
      <div><dt>เดือน</dt><dd>{feedback.year}-{String(feedback.month).padStart(2, '0')}</dd></div>
      <div><dt>ผู้ตรวจทาน</dt><dd>{feedback.reviewer_name?.trim() || 'ไม่ระบุผู้ตรวจทาน'}</dd></div>
      <div><dt>ตรวจทานเมื่อ</dt><dd>{feedback.reviewed_at ? <time dateTime={feedback.reviewed_at}>{formatMonthlyReviewDate(feedback.reviewed_at)}</time> : '-'}</dd></div>
    </dl>
    <h3>ความคิดเห็นโดยรวมจากผู้บริหาร</h3>
    {feedback.review_comment?.trim() ? <p className={feedbackStyles.comment}>{feedback.review_comment}</p> :
      <p className={styles.muted}>ตรวจทานแล้ว โดยไม่มีความคิดเห็นเพิ่มเติม</p>}
  </article>;
}

export default function MyMonthlyFeedback() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [rows, setRows] = useState<MonthlyReviewFeedback[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
      if (!['SIGNED_OUT', 'SIGNED_IN', 'USER_UPDATED'].includes(event)) return;
      generation.current++;
      setRows([]); setProfile(null); setError(''); setLoading(true);
      if (event === 'SIGNED_OUT') router.replace('/login');
      else setRefresh(value => value + 1);
    });
    return () => subscription.unsubscribe();
  }, [router]);

  useEffect(() => {
    const ticket = ++generation.current;
    const current = () => ticket === generation.current;
    setLoading(true); setError(''); setRows([]); setProfile(null);
    void (async () => {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError && authError.name !== 'AuthSessionMissingError') throw authError;
        if (!current()) return;
        if (!user) { router.replace('/login'); return; }
        const { data: employee, error: profileError } = await supabase.from('profiles')
          .select('id,display_name,role').eq('id', user.id).maybeSingle();
        if (profileError) throw profileError;
        if (!current()) return;
        setProfile(employee as Profile | null);
        if (employee?.role !== 'user') return;
        const feedback = await loadMyMonthlyReviewFeedback();
        if (current()) setRows(feedback);
      } catch (err) {
        if (current()) setError(monthlyFeedbackError(err as { message: string; code?: string }));
      } finally {
        if (current()) setLoading(false);
      }
    })();
    return () => { generation.current++; };
  }, [router, refresh]);

  return <main className={`${styles.page} ${feedbackStyles.page}`}>
    <header className={styles.header}>
      <div><div className={styles.brand}>ISE Work Tracker</div><h1>My Monthly Feedback</h1></div>
      <Link href="/" className="btn btn-secondary">Back to Main App</Link>
    </header>
    {loading ? <p className={styles.notice} role="status">กำลังโหลดความคิดเห็นรายเดือน...</p> : error ?
      <div><p className={styles.error} role="alert">{error}</p><button type="button" className="btn btn-secondary" onClick={() => setRefresh(value => value + 1)}>ลองอีกครั้ง</button></div> :
      profile?.role !== 'user' ? <p className={styles.error} role="alert">คุณไม่มีสิทธิ์เข้าถึงหน้านี้</p> : <>
        <div className={styles.toolbar}><span>{profile.display_name}</span><button type="button" className="btn btn-secondary" onClick={() => setRefresh(value => value + 1)}>Refresh</button></div>
        {rows.length === 0 ? <p className={styles.notice} role="status">ยังไม่มีความคิดเห็นรายเดือนที่ตรวจทานแล้ว</p> : <>
          <section aria-labelledby="latest-monthly-feedback"><h2 className={feedbackStyles.sectionTitle} id="latest-monthly-feedback">ความคิดเห็นล่าสุด</h2><FeedbackEntry feedback={rows[0]} latest/></section>
          {rows.length > 1 && <section className={feedbackStyles.history} aria-labelledby="monthly-feedback-history"><h2 className={feedbackStyles.sectionTitle} id="monthly-feedback-history">ประวัติความคิดเห็นรายเดือน</h2>{rows.slice(1).map(feedback => <FeedbackEntry key={feedback.review_id} feedback={feedback}/>)}</section>}
        </>}
      </>}
  </main>;
}
