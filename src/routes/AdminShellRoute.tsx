import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  IconActivityHeartbeat,
  IconAlertTriangle,
  IconBook2,
  IconBroadcast,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDatabase,
  IconFileText,
  IconLayoutDashboard,
  IconLogout,
  IconMenu2,
  IconMinus,
  IconSearch,
  IconSettings,
  IconShield,
  IconUsers,
  IconX,
} from '@tabler/icons-react';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../core/platform';
import { ROUTES } from '../constants/routes';
import {
  ADMIN_NAV_GROUPS,
  resolveAdminWorkspaceFromPath,
  type AdminWorkspaceId,
} from '../config/adminCapabilityRegistry';
import { AdminShellProvider, useAdminShell } from '../context/AdminShellContext';
import { AdminQuickFinder, type AdminQuickFinderResult } from '../components/admin/shell';
import { toast } from '../components/modern/ToastNotification';
import '../styles/admin-workspace.css';
import '../components/admin/admin-warm-matte.css';
import './AdminShellRoute.css';

function renderWorkspaceIcon(id: AdminWorkspaceId): React.ReactNode {
  switch (id) {
    case 'overview':
      return <IconLayoutDashboard size={18} stroke={1.8} aria-hidden="true" />;
    case 'people':
      return <IconUsers size={18} stroke={1.8} aria-hidden="true" />;
    case 'academics':
      return <IconBook2 size={18} stroke={1.8} aria-hidden="true" />;
    case 'materials':
      return <IconFileText size={18} stroke={1.8} aria-hidden="true" />;
    case 'sessions':
      return <IconBroadcast size={18} stroke={1.8} aria-hidden="true" />;
    case 'health':
      return <IconActivityHeartbeat size={18} stroke={1.8} aria-hidden="true" />;
    case 'backup':
      return <IconDatabase size={18} stroke={1.8} aria-hidden="true" />;
    case 'settings':
      return <IconSettings size={18} stroke={1.8} aria-hidden="true" />;
  }
}

function renderHealthIcon(state: string): React.ReactNode {
  if (state === 'healthy') return <IconCheck size={15} stroke={2} aria-hidden="true" />;
  if (state === 'no_telemetry') return <IconMinus size={15} stroke={2} aria-hidden="true" />;
  return <IconAlertTriangle size={15} stroke={2} aria-hidden="true" />;
}

const WORKSPACE_TITLES: Record<AdminWorkspaceId, string> = {
  overview: 'Operations',
  people: 'People & Access',
  academics: 'Classes & Courses',
  materials: 'Materials & Reviews',
  sessions: 'Live Sessions',
  health: 'Health & Audit',
  backup: 'Backup & Recovery',
  settings: 'Platform Config',
};

const AdminShellFrame: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { logout } = useAuth();
  const {
    sidebarCollapsed,
    toggleSidebarCollapsed,
    quickFinderOpen,
    openQuickFinder,
    closeQuickFinder,
    quickSearchLoading,
    quickSearchError,
    pageTitle,
    setPageTitle,
    badges,
    pipelineHealth,
    searchQuickFinderEntities,
  } = useAdminShell();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const mainAreaRef = useRef<HTMLDivElement | null>(null);
  const mobileCloseRef = useRef<HTMLButtonElement | null>(null);
  const mobileTriggerRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileOpenRef = useRef(false);

  const activeWorkspace = useMemo(
    () => resolveAdminWorkspaceFromPath(location.pathname),
    [location.pathname],
  );

  useEffect(() => {
    setPageTitle(WORKSPACE_TITLES[activeWorkspace]);
  }, [activeWorkspace, setPageTitle]);

  useDocumentTitle(`${pageTitle} — Admin`);

  // Global Ctrl+K / Cmd+K Quick Finder binding
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (quickFinderOpen) {
          closeQuickFinder();
        } else {
          setQuickQuery('');
          openQuickFinder();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [quickFinderOpen, openQuickFinder, closeQuickFinder]);

  // Accessible mobile drawer inert + Escape + focus restoration
  useLayoutEffect(() => {
    const mainArea = mainAreaRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (!mainArea) return;
    if (mobileMenuOpen) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && mainArea.contains(active)) {
        active.blur();
      }
      mainArea.inert = true;
      mainArea.setAttribute('inert', '');
      mainArea.setAttribute('aria-hidden', 'true');
      return () => {
        mainArea.inert = false;
        mainArea.removeAttribute('inert');
        mainArea.removeAttribute('aria-hidden');
      };
    }
    mainArea.inert = false;
    mainArea.removeAttribute('inert');
    mainArea.removeAttribute('aria-hidden');
    return undefined;
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (mobileMenuOpen) {
      wasMobileOpenRef.current = true;
      mobileCloseRef.current?.focus();
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
          event.preventDefault();
          setMobileMenuOpen(false);
        }
      };
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }
    if (wasMobileOpenRef.current) {
      wasMobileOpenRef.current = false;
      mobileTriggerRef.current?.focus();
    }
    return undefined;
  }, [mobileMenuOpen]);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
      navigate(ROUTES.LOGIN_PAGE, { replace: true });
    } catch {
      toast.error('Could not sign out. Please try again.');
    }
  }, [logout, navigate]);

  const handleNavigate = useCallback(
    (path: string) => {
      setMobileMenuOpen(false);
      navigate(path);
    },
    [navigate],
  );

  const rawSearchResults = useMemo(
    () => (quickFinderOpen ? searchQuickFinderEntities(quickQuery) : []),
    [quickFinderOpen, quickQuery, searchQuickFinderEntities],
  );

  const quickFinderItems: AdminQuickFinderResult[] = useMemo(
    () =>
      rawSearchResults.map((item) => ({
        id: item.id,
        kind: item.kind,
        title: item.title,
        subtitle: item.subtitle,
        badge: item.badge,
      })),
    [rawSearchResults],
  );

  const handleSelectQuickResult = useCallback(
    (id: string) => {
      const match = rawSearchResults.find((item) => item.id === id);
      closeQuickFinder();
      setQuickQuery('');
      if (match) {
        navigate(match.path);
      }
    },
    [rawSearchResults, closeQuickFinder, navigate],
  );

  const renderRailContent = (isCollapsed: boolean, isMobileDrawer: boolean) => (
    <>
      <div className="admin-shell-brand">
        {!isCollapsed && (
          <div className="admin-shell-brand-title">
            <span>LuyenTap</span>
            <span className="admin-shell-brand-tag">Admin</span>
          </div>
        )}
        {isMobileDrawer ? (
          <button
            ref={mobileCloseRef}
            type="button"
            className="admin-wm-icon-btn"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close admin navigation"
          >
            <IconX size={18} stroke={1.8} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="admin-wm-icon-btn"
            onClick={toggleSidebarCollapsed}
            aria-label={isCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
            title={isCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
          >
            {isCollapsed ? (
              <IconChevronRight size={18} stroke={1.8} aria-hidden="true" />
            ) : (
              <IconChevronLeft size={18} stroke={1.8} aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      <nav className="admin-shell-nav" aria-label="Admin workspaces">
        {ADMIN_NAV_GROUPS.map((group) => (
          <div key={group.id}>
            {!isCollapsed && <div className="admin-shell-group-label">{group.label}</div>}
            <div className="admin-shell-group-list">
              {group.items.map((item) => {
                const isActive = activeWorkspace === item.id;
                const badgeCount = item.badgeKey ? badges[item.badgeKey] : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="admin-shell-nav-btn"
                    onClick={() => handleNavigate(item.path)}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={isCollapsed ? item.label : undefined}
                    title={isCollapsed ? item.label : undefined}
                  >
                    {renderWorkspaceIcon(item.id)}
                    {!isCollapsed && <span>{item.label}</span>}
                    {!isCollapsed && badgeCount > 0 && (
                      <span className="admin-shell-nav-badge">{badgeCount}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="admin-shell-rail-footer">
        <button
          type="button"
          className="admin-shell-health-btn"
          data-state={pipelineHealth.state}
          onClick={() => handleNavigate(ROUTES.ADMIN_HEALTH)}
          title={`Pipeline: ${pipelineHealth.label}`}
          aria-label={`Pipeline status: ${pipelineHealth.label}. Open Health & Audit.`}
        >
          {renderHealthIcon(pipelineHealth.state)}
          {!isCollapsed && <span>{pipelineHealth.label}</span>}
        </button>

        <button
          type="button"
          className="admin-shell-nav-btn"
          onClick={() => void handleLogout()}
          aria-label={isCollapsed ? 'Sign out' : undefined}
          title={isCollapsed ? 'Sign out' : undefined}
        >
          <IconLogout size={18} stroke={1.8} aria-hidden="true" />
          {!isCollapsed && <span>Sign out</span>}
        </button>
      </div>
    </>
  );

  return (
    <div className="admin-workspace-root admin-wm-root">
      <div className="admin-shell-viewport">
        {/* Desktop persistent collapsible rail */}
        <aside
          className={`admin-shell-rail admin-shell-rail--desktop${sidebarCollapsed ? ' admin-shell-rail--collapsed' : ''}`}
          aria-label="Admin sidebar"
        >
          {renderRailContent(sidebarCollapsed, false)}
        </aside>

        {/* Mobile navigation drawer */}
        {mobileMenuOpen && (
          <>
            <div
              className="admin-shell-mobile-scrim"
              aria-hidden="true"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside
              className="admin-shell-mobile-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Admin navigation"
            >
              {renderRailContent(false, true)}
            </aside>
          </>
        )}

        {/* Flush sticky top bar */}
        <header className="admin-shell-topbar">
          <div className="admin-shell-topbar-left">
            <button
              ref={mobileTriggerRef}
              type="button"
              className="admin-wm-icon-btn admin-shell-mobile-trigger"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open admin navigation"
              aria-expanded={mobileMenuOpen}
            >
              <IconMenu2 size={20} stroke={1.8} aria-hidden="true" />
            </button>
            <span className="admin-shell-topbar-title">{pageTitle}</span>
          </div>

          <button
            type="button"
            className="admin-shell-search-trigger"
            onClick={() => {
              setQuickQuery('');
              openQuickFinder();
            }}
            aria-label="Open admin quick finder"
          >
            <span className="admin-shell-search-label">
              <IconSearch size={15} stroke={1.8} aria-hidden="true" />
              <span>Jump to user, class, material, action...</span>
            </span>
            <kbd className="admin-shell-kbd">Ctrl K</kbd>
          </button>

          <div className="admin-shell-topbar-right">
            <span className="admin-shell-role-pill">
              <IconShield size={14} stroke={1.9} aria-hidden="true" />
              <span>Super Admin</span>
            </span>
          </div>
        </header>

        {/* Main Workspace Stage */}
        <div ref={mainAreaRef} className="admin-shell-main">
          <main id="admin-workspace-main" className="admin-workspace-stage" tabIndex={-1}>
            <Outlet />
          </main>
        </div>
      </div>

      <AdminQuickFinder
        opened={quickFinderOpen}
        onClose={() => {
          closeQuickFinder();
          setQuickQuery('');
        }}
        query={quickQuery}
        onQueryChange={setQuickQuery}
        loading={quickSearchLoading}
        error={quickSearchError}
        results={quickFinderItems}
        onSelect={handleSelectQuickResult}
      />
    </div>
  );
};

export default function AdminShellRoute() {
  return (
    <AdminShellProvider>
      <AdminShellFrame />
    </AdminShellProvider>
  );
}
