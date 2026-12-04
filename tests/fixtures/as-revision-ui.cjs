const ids = {
  user: '10000000-0000-0000-0000-000000000002', manager: '10000000-0000-0000-0000-000000000003', admin: '10000000-0000-0000-0000-000000000001',
  team: '20000000-0000-0000-0000-000000000001', period: '40000000-0000-0000-0000-000000000001', production: '40000000-0000-0000-0000-000000000002',
  request: '50000000-0000-0000-0000-000000000001', v1: '60000000-0000-0000-0000-000000000001', v2: '60000000-0000-0000-0000-000000000002',
};
const profiles = [
  { id: ids.user, role: 'user', display_name: 'Staff A', email: 'staff@example.test', team_id: ids.team },
  { id: ids.manager, role: 'manager', display_name: 'Manager A', email: 'manager@example.test', team_id: ids.team },
  { id: ids.admin, role: 'admin', display_name: 'Administrator', email: 'admin@example.test', team_id: null },
];
function makeWorkspace({ overall = false, status = 'returned' } = {}) {
  const period = { id: ids.period, title: 'AS Revision 2026 Practice', year: 2026, cycle: 'Annual', period_type: 'test',
    status: 'open', starts_at: '2020-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', revision: 1, weight_target: 100, eligible_profile_ids: [], eligible_team_ids: [] };
  const base = { assignee: 'Staff A', team_id: ids.team, status: 'In Progress', priority: 'Medium', progress: 40, is_recurring: false,
    work_type: 'routine', output: 'รายงานสรุปผล', frequency_count: 12, frequency_unit: 'year', quantity_unit: 'document',
    expected_quality: 'ข้อมูลถูกต้องครบถ้วน\nส่งมอบภายในกำหนด', service_recipients: 'บุคลากรและหน่วยงานภายใน',
    start_date: '2026-01-01', end_date: '2026-12-31', description: 'ประสานงานและสรุปผลการดำเนินงาน', counts_toward_assessment: true, task_source: 'as_original' };
  const a = { ...base, id: '30000000-0000-0000-0000-000000000001', name: '1. งานประสานงานและจัดทำรายงาน', weight: 60, parent_id: null };
  const b = { ...base, id: '30000000-0000-0000-0000-000000000002', name: '2. งานบริการและพัฒนากระบวนการ', weight: 40, parent_id: null };
  const c = { ...base, id: '30000000-0000-0000-0000-000000000003', name: '1.1 รวบรวมข้อมูลประกอบรายงาน', weight: 0, parent_id: a.id, task_source: 'user_added', counts_toward_assessment: false };
  const tasks = [a,b,c];
  const items = tasks.map((task,index) => ({ id: '70000000-0000-0000-0000-00000000000' + (index + 1), request_id: ids.request,
    source_task_id: task.id, parent_task_id: task.parent_id, kind: index === 2 ? 'user_added' : 'original', action: index === 2 ? 'keep' : 'original',
    business: { name: task.name, description: task.description, output: task.output, frequency_count: task.frequency_count, frequency_unit: task.frequency_unit,
      quantity_unit: task.quantity_unit, expected_quality: task.expected_quality, service_recipients: task.service_recipients, weight: task.weight,
      work_type: task.work_type, priority: task.priority, start_date: task.start_date, end_date: task.end_date, is_recurring: false },
    original_business: {}, is_new: false, review_status: status === 'returned' ? (overall || index === 1 ? 'returned' : 'approved') : 'pending', approved_by: null,
  }));
  for (const item of items) item.original_business = { ...item.business };
  items[1].business.output = 'รายงานสรุปผลและแนวทางปรับปรุง';
  const versionItems = structuredClone(items).map(item => ({ ...item, review_status: 'pending' }));
  const reviews = [
    { id: 'event-1', request_id: ids.request, version_id: ids.v1, item_id: null, action: 'submit', comment: null, reviewer_id: ids.user, created_at: '2026-12-01T08:00:00Z' },
    { id: 'event-2', request_id: ids.request, version_id: ids.v1, item_id: null, action: 'return', comment: 'OLD feedback: add supporting evidence', reviewer_id: ids.manager, created_at: '2026-12-01T09:00:00Z' },
    { id: 'event-3', request_id: ids.request, version_id: ids.v2, item_id: null, action: 'submit', comment: null, reviewer_id: ids.user, created_at: '2026-12-03T08:00:00Z' },
    { id: 'event-4', request_id: ids.request, version_id: ids.v2, item_id: null, action: 'comment', comment: 'ตรวจสอบรายละเอียดเพิ่มเติมในงานที่ได้รับข้อเสนอแนะ', reviewer_id: ids.manager, created_at: '2026-12-03T08:30:00Z' },
    { id: 'event-5', request_id: ids.request, version_id: ids.v2, item_id: overall ? null : items[1].id, action: 'return',
      comment: overall ? 'กรุณาทบทวนรายละเอียดผลลัพธ์ของงานทั้งฉบับ\nระบุผู้รับบริการให้ชัดเจน' : 'กรุณาระบุผลลัพธ์และเกณฑ์คุณภาพของงานนี้ให้ชัดเจน\nคงน้ำหนักทางการตามเดิม', reviewer_id: ids.manager, created_at: '2026-12-03T09:00:00Z' },
    { id: 'event-6', request_id: ids.request, version_id: ids.v2, item_id: items[1].id, action: 'comment', comment: 'ความคิดเห็นเพิ่มเติม ไม่ใช่คำสั่ง Return ใหม่', reviewer_id: ids.manager, created_at: '2026-12-03T09:05:00Z' },
  ];
  return { request: { id: ids.request, period_id: period.id, employee_profile_id: ids.user, employee_id: 'Staff A', team_id: ids.team,
    baseline: tasks, status, draft_revision: 3, current_version: 2, edit_until: null, submitted_at: '2026-12-03T08:00:00Z', published_at: null },
    period, items, reviews, versions: [{ id: ids.v2, version_no: 2, items: structuredClone(versionItems), submitted_by: ids.user, created_at: '2026-12-03T08:00:00Z' },
      { id: ids.v1, version_no: 1, items: structuredClone(versionItems), submitted_by: ids.user, created_at: '2026-12-01T08:00:00Z' }],
    can_edit: status === 'returned' || status === 'draft', can_review: status === 'submitted', publication: null, available_user_added_tasks: [] };
}
module.exports = { ids, profiles, makeWorkspace };
