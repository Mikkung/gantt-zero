'use client';
import type { PeriodType } from '../utils/periodType';
import { isTestPeriod } from '../utils/periodType';

export function PeriodTypeSelector({ value, onChange, disabled = false }: {
  value: PeriodType; onChange: (value: PeriodType) => void; disabled?: boolean;
}) {
  return <fieldset className="period-type-selector" disabled={disabled}><legend>Period Type</legend>
    {(['production', 'test'] as const).map(type => <label key={type}><input type="radio" name="period-type" value={type} checked={value === type} onChange={() => onChange(type)}/>{type === 'test' ? 'Test Round' : 'Production Round'}</label>)}
  </fieldset>;
}
export function TestRoundNotice({ period }: { period?: { period_type?: PeriodType } | null }) {
  return isTestPeriod(period) ? <aside className="test-round-notice" role="note"><strong>TEST</strong> รอบฝึกใช้งาน / ทดสอบเท่านั้น ไม่ใช่ผลประเมินหรือ AS อย่างเป็นทางการ</aside> : null;
}
export function PeriodTypeFilter({ value, onChange, className }: { value: PeriodType; onChange: (value: PeriodType) => void; className?: string }) {
  return <label className={className ?? 'period-type-filter'}>Period Type <select value={value} onChange={event => onChange(event.target.value as PeriodType)}><option value="production">Production Rounds</option><option value="test">Test Rounds</option></select></label>;
}
