export type PeriodType = 'production' | 'test';
export function isTestPeriod(period: { period_type?: PeriodType } | null | undefined) {
  return period?.period_type === 'test';
}
export function periodLabel(period: { title: string; period_type?: PeriodType }) {
  return `${isTestPeriod(period) ? '[TEST] ' : ''}${period.title}`;
}
export function periodsOfType<T extends { period_type?: PeriodType }>(periods: T[], type: PeriodType = 'production') {
  return periods.filter(period => (period.period_type ?? 'production') === type);
}
export function assessmentExportMetadata(period: { title: string; period_type?: PeriodType }) {
  return { period_title: periodLabel(period), ...(isTestPeriod(period) ? {
    period_type: 'test', report_notice: 'TEST ONLY - not an official evaluation',
  } : {}) };
}
export function assessmentExportFilename(period: { id: string; period_type?: PeriodType }) {
  return `${isTestPeriod(period) ? 'TEST_' : ''}assessment_summary_${period.id}.csv`;
}
