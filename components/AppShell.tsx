// components/AppShell.tsx
'use client';

import { ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import type { Profile, Team } from '../types';
import type { TaskSourceFilter } from '../utils/taskSource';
import { supabase } from '../utils/supabase';

type ViewType = 'gantt' | 'list' | 'board' | 'calendar';

interface AppShellProps {
  children: ReactNode;

  // top-right: new task
  onNewTask: () => void;
  onDownloadAddedTaskTemplate?: () => void;
  onImportAddedTasks?: () => void;

  // views : List / Board / Calendar / Gantt
  activeView: ViewType;
  onChangeView: (view: ViewType) => void;

  // filters
  teams: Team[];
  users: Profile[];
  activeTeamId: string | null;
  activeAssignee: string | null;
  activeTaskSourceFilter: TaskSourceFilter;
  onSelectTeam: (teamId: string | null) => void;
  onSelectAssignee: (name: string | null) => void;
  onSelectTaskSourceFilter: (filter: TaskSourceFilter) => void;
  onFilterMyTasks: () => void;
  onFilterThisWeek: () => void;
  onFilterOverdue: () => void;

  // auth / profile
  currentProfile: Profile | null;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function AppShell({
  children,
  onNewTask,
  onDownloadAddedTaskTemplate,
  onImportAddedTasks,
  activeView,
  onChangeView,
  teams,
  users,
  activeTeamId,
  activeAssignee,
  activeTaskSourceFilter,
  onSelectTeam,
  onSelectAssignee,
  onSelectTaskSourceFilter,
  onFilterMyTasks,
  onFilterThisWeek,
  onFilterOverdue,
  currentProfile,
  onSignIn,
  onSignOut,
}: AppShellProps) {
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [pendingRevisions,setPendingRevisions]=useState(0);
  useEffect(()=>{
    if(!currentProfile||currentProfile.role==='user')return;
    let active=true;
    const load=async()=>{const {count,error}=await supabase.from('as_revision_requests').select('id',{count:'exact',head:true}).eq('status','submitted');if(active&&!error)setPendingRevisions(count??0);};
    void load();window.addEventListener('focus',load);return()=>{active=false;window.removeEventListener('focus',load);};
  },[currentProfile?.id,currentProfile?.role]);

  const viewItems: { key: ViewType; label: string }[] = [
    { key: 'list', label: 'List' },
    { key: 'board', label: 'Board' },
    { key: 'calendar', label: 'Calendar' },
    { key: 'gantt', label: 'Gantt' },
  ];

  const displayName =
    currentProfile?.display_name || currentProfile?.email || 'User';
  const initials = displayName.charAt(0).toUpperCase();

  // role label ที่ให้ user เห็น
  const roleLabel =
    currentProfile?.role === 'admin'
      ? 'admin'
      : currentProfile?.role === 'manager'
      ? 'user.M'
      : 'user';

  // manager (user.M) = read only → ไม่ให้สร้าง task
  const canCreateTask =
    !!currentProfile && currentProfile.role !== 'manager';
  const canUseAddedTaskImport =
    !!currentProfile &&
    currentProfile.role !== 'manager' &&
    !!onDownloadAddedTaskTemplate &&
    !!onImportAddedTasks;

  return (
    <div className="app-shell">
      {/* ========== Sidebar ========== */}
      <aside className="app-sidebar">
        {/* logo / workspace */}
        <div className="app-sidebar-header">
          <div className="app-logo">ISE</div>
          <div>
            <div className="app-logo-text-main">Work Tracker</div>
            <div className="app-logo-text-sub">
              Internal tasks &amp; timeline
            </div>
          </div>
        </div>

        {/* views */}
        <div>
          <div className="app-sidebar-section-title">VIEWS</div>
          <nav className="app-sidebar-nav">
            {viewItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onChangeView(item.key)}
                className={item.key === activeView ? 'is-active' : undefined}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        {/* filters */}
        <div>
          <div className="app-sidebar-section-title">FILTERS</div>
          <div className="app-sidebar-nav">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onFilterMyTasks}
            >
              My tasks
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ marginTop: 4 }}
              onClick={onFilterThisWeek}
            >
              This week
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ marginTop: 4 }}
              onClick={onFilterOverdue}
            >
              Overdue
            </button>
            <select
              className="filter-select"
              value={activeTaskSourceFilter}
              onChange={(event) =>
                onSelectTaskSourceFilter(event.target.value as TaskSourceFilter)
              }
            >
              <option value="all">ทั้งหมด</option>
              <option value="as_original">งานจาก AS</option>
              <option value="added">งานที่เพิ่มเอง</option>
            </select>
          </div>
        </div>

        {/* assessment */}
        <div>
          <div className="app-sidebar-section-title">ASSESSMENT</div>
          <div className="app-sidebar-nav">
            <Link
              href="/employee/assessment"
              style={{
                width: '100%',
                borderRadius: 10,
                padding: '8px 10px',
                fontSize: 13,
                color: '#475569',
                textDecoration: 'none',
                display: 'flex',
              }}
            >
              Self evaluation
            </Link>
            {(currentProfile?.role === 'user' ||
              currentProfile?.role === 'admin') && (
              <Link
                href="/employee/peer-feedback"
                style={{
                  width: '100%',
                  borderRadius: 10,
                  padding: '8px 10px',
                  fontSize: 13,
                  color: '#475569',
                  textDecoration: 'none',
                  display: 'flex',
                }}
              >
                Peer Feedback Review
              </Link>
            )}
            {currentProfile?.role === 'admin' && (
              <>
                <Link
                  href="/admin/assessment-periods"
                  style={{
                    width: '100%',
                    borderRadius: 10,
                    padding: '8px 10px',
                    fontSize: 13,
                    color: '#475569',
                    textDecoration: 'none',
                    display: 'flex',
                  }}
                >
                  Period setup
                </Link>
                <Link
                  href="/admin/peer-feedback-assignments"
                  style={{
                    width: '100%',
                    borderRadius: 10,
                    padding: '8px 10px',
                    fontSize: 13,
                    color: '#475569',
                    textDecoration: 'none',
                    display: 'flex',
                  }}
                >
                  Peer Feedback Assignment
                </Link>
                <Link
                  href="/admin/attendance-import"
                  style={{
                    width: '100%',
                    borderRadius: 10,
                    padding: '8px 10px',
                    fontSize: 13,
                    color: '#475569',
                    textDecoration: 'none',
                    display: 'flex',
                  }}
                >
                  Attendance/Leave Import
                </Link>
                <Link
                  href="/admin/attendance-dashboard"
                  style={{
                    width: '100%',
                    borderRadius: 10,
                    padding: '8px 10px',
                    fontSize: 13,
                    color: '#475569',
                    textDecoration: 'none',
                    display: 'flex',
                  }}
                >
                  Attendance Dashboard
                </Link>
              </>
            )}
            {(currentProfile?.role === 'admin' ||
              currentProfile?.role === 'manager') && (
              <>
                <Link
                  href="/manager/evaluations"
                  style={{
                    width: '100%',
                    borderRadius: 10,
                    padding: '8px 10px',
                    fontSize: 13,
                    color: '#475569',
                    textDecoration: 'none',
                    display: 'flex',
                  }}
                >
                  Manager evaluation
                </Link>
                {currentProfile?.role === 'manager' && (
                  <Link
                    href="/manager/attendance-dashboard"
                    style={{
                      width: '100%',
                      borderRadius: 10,
                      padding: '8px 10px',
                      fontSize: 13,
                      color: '#475569',
                      textDecoration: 'none',
                      display: 'flex',
                    }}
                  >
                    Attendance Dashboard
                  </Link>
                )}
              </>
            )}
          </div>
        </div>

        {currentProfile?.role === 'user' && (
          <div>
            <div className="app-sidebar-section-title">MY FEEDBACK</div>
            <nav className="app-sidebar-nav">
              <Link href="/employee/monthly-reviews" style={{ display: 'flex', padding: '8px 10px', fontSize: 13, color: '#475569', textDecoration: 'none' }}>
                My Monthly Feedback
              </Link>
            </nav>
          </div>
        )}

        {(currentProfile?.role === 'admin' || currentProfile?.role === 'manager') && (
          <div>
            <div className="app-sidebar-section-title">MANAGEMENT</div>
            <nav className="app-sidebar-nav">
              <Link
                href={`/${currentProfile.role}/monthly-reviews`}
                style={{ display: 'flex', padding: '8px 10px', fontSize: 13, color: '#475569', textDecoration: 'none' }}
              >
                Monthly Progress Review
              </Link>
            </nav>
          </div>
        )}

        {currentProfile&&<div><div className="app-sidebar-section-title">AS REVISION</div><nav className="app-sidebar-nav">
          {currentProfile.role==='admin'&&<Link href="/admin/as-revisions" style={{display:'flex',padding:'8px 10px',fontSize:13,color:'#475569',textDecoration:'none'}}>AS Revision Period Setup</Link>}
          {currentProfile.role==='user'?<Link href="/employee/as-revisions" style={{display:'flex',padding:'8px 10px',fontSize:13,color:'#475569',textDecoration:'none'}}>My AS Revision</Link>
            :<Link href={currentProfile.role==='admin'?'/admin/as-revisions/reviews':'/manager/as-revisions'} style={{display:'flex',padding:'8px 10px',fontSize:13,color:'#475569',textDecoration:'none'}}>AS Revision Review{pendingRevisions>0?` (${pendingRevisions})`:''}</Link>}
        </nav></div>}
        {/* team / assignee */}
        <div>
          <div className="app-sidebar-section-title">Team</div>
          <div className="app-sidebar-nav">
            <select
              className="filter-select"
              value={activeTeamId ?? ''}
              onChange={(e) => onSelectTeam(e.target.value || null)}
            >
              <option value="">All teams</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="app-sidebar-section-title">Assigned to</div>
          <div className="app-sidebar-nav">
            <select
              className="filter-select"
              value={activeAssignee ?? ''}
              onChange={(e) => onSelectAssignee(e.target.value || null)}
            >
              <option value="">Anyone</option>
              {users.map((u) => (
                <option key={u.id} value={u.display_name}>
                  {u.display_name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* footer */}
        <div className="app-sidebar-footer">
          <div className="app-sidebar-footer-title">v0.1 · Internal use</div>
        </div>
      </aside>

      {/* ========== Main area ========== */}
      <div className="app-main">
        {/* top bar */}
        <header className="app-topbar">
          <div>
            <div className="app-topbar-title">Project timeline &amp; tasks</div>
            <div className="app-topbar-subtitle">
              Track progress, dates, and ownership in one place.
            </div>
          </div>

          <div className="app-topbar-right">
            {/* search */}
            <div className="app-search">
              <span>🔍</span>
              <input placeholder="Search tasks..." aria-label="Search tasks" />
            </div>

            {/* new task (ซ่อนถ้า role = manager) */}
            {canCreateTask && (
              <>
                {canUseAddedTaskImport && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={onDownloadAddedTaskTemplate}
                    >
                      Download Added Task Template
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={onImportAddedTasks}
                    >
                      Import Added Tasks
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onNewTask}
                >
                  + New Task
                </button>
              </>
            )}

            {/* profile or login */}
            {currentProfile ? (
              <div className="profile-wrapper">
                {/* avatar (click to open menu) */}
                <button
                  type="button"
                  className="profile-avatar"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setUserMenuOpen((v) => !v)}
                >
                  {initials}
                </button>

                {userMenuOpen && (
                  <div className="profile-menu">
                    <div className="profile-menu-name">{displayName}</div>
                    <div className="profile-menu-email">
                      {currentProfile.email}
                    </div>
                    <div className="profile-menu-role">
                      Role: {roleLabel}
                    </div>

                    {/* ไปหน้าเปลี่ยน password */}
                    <Link href="/account" className="profile-menu-item">
                      Change password
                    </Link>

                    {/* Logout button */}
                    <button
                      type="button"
                      className="profile-menu-item profile-menu-item-logout"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onSignOut();
                      }}
                    >
                      Log out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onSignIn}
              >
                Log in
              </button>
            )}
          </div>
        </header>

        {/* content card */}
        <main className="app-main-content">
          <div className="app-card">{children}</div>
        </main>
      </div>
    </div>
  );
}
