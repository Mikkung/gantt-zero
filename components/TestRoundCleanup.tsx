'use client';
import { useState } from 'react';
import { supabase } from '../utils/supabase';
type Preview = { title: string; counts: Record<string, number>; contents_token: string; can_delete: boolean; blocked_reason: string | null };
export default function TestRoundCleanup({ kind, periodId, onDeleted }: {
  kind: 'as_revision' | 'assessment'; periodId: string; onDeleted: () => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function inspect() {
    setBusy(true); setError(''); setPreview(null); setTitle('');
    try {
      const result = await supabase.rpc('test_round_cleanup_preview', { module_kind: kind, target_period_id: periodId });
      if (result.error) throw result.error;
      setPreview(result.data as Preview);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  async function remove(event: React.FormEvent) {
    event.preventDefault();
    if (!preview?.can_delete || title !== preview.title || busy) return;
    setBusy(true); setError('');
    try {
      const result = await supabase.rpc('delete_test_round', { module_kind: kind, target_period_id: periodId, confirmation_title: title, expected_contents_token: preview.contents_token });
      if (result.error) throw result.error;
      setPreview(null); onDeleted();
    } catch (err) { setError((err as Error).message); setPreview(null); setTitle(''); } finally { setBusy(false); }
  }
  return <section className="test-round-cleanup"><h3>Delete Test Round</h3>
    <p>ลบข้อมูลทดสอบของรอบนี้อย่างถาวร รวมประวัติและผลจำลอง ไม่สามารถกู้คืนผ่านแอปได้ งานจริงและรอบอื่นจะไม่ถูกลบ</p>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={inspect}>Preview test cleanup</button>
    {error && <p role="alert" className="login-error">{error}</p>}
    {preview && <form onSubmit={remove}><h4>{preview.title}</h4><dl>{Object.entries(preview.counts).map(([key, count]) => <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{count}</dd></div>)}</dl>
      {!preview.can_delete ? <p role="alert">{preview.blocked_reason}</p> : <label>พิมพ์ชื่อรอบเพื่อยืนยัน<input className="input" value={title} autoComplete="off" disabled={busy} onChange={event => setTitle(event.target.value)}/></label>}
      <div><button className="btn btn-secondary" disabled={busy || !preview.can_delete || title !== preview.title}>Delete Test Round permanently</button> <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setPreview(null)}>Cancel</button></div>
    </form>}
  </section>;
}
