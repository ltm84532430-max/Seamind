import { useState } from 'react';
import './ebook-page-navigation.css';

const pages = [
  ['shelf', '我的书架'],
  ['notebook', '研究笔记本'],
  ['plan', '阅读计划'],
  ['online', '在线找书'],
  ['heatmap', '阅读热力'],
] as const;

export type EbookPage = (typeof pages)[number][0];

const collapsedKey = 'seamind.ebook.sidebarCollapsed';

export function EbookPageNavigation({
  page,
  onSelect,
  books,
  plans,
  categories,
}: {
  page: EbookPage;
  onSelect: (next: EbookPage) => void;
  books: number;
  plans: number;
  categories: number;
}) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(collapsedKey) === 'true';
    } catch {
      return false;
    }
  });
  const toggleLabel = collapsed ? '展开电子书侧栏' : '收起电子书侧栏';

  const collapseButton = (
    <button
      type="button"
      className="ebook-page-collapse-btn"
      aria-label={toggleLabel}
      aria-expanded={!collapsed}
      title={toggleLabel}
      onClick={() => {
        setCollapsed(!collapsed);
        try {
          localStorage.setItem(collapsedKey, String(!collapsed));
        } catch {
          // The sidebar still works when storage is unavailable.
        }
      }}
    >
      <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d={collapsed ? 'M6 3.5 10.5 8 6 12.5' : 'M10 3.5 5.5 8 10 12.5'}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );

  return (
    <aside
      className={`ebook-page-sidebar${collapsed ? ' is-collapsed' : ''}`}
      aria-label="电子书导航"
    >
      {collapsed && (
        <div className="ebook-page-sidebar-bar">{collapseButton}</div>
      )}
      <div
        className="ebook-page-nav"
        role="tablist"
        aria-label="电子书页面切换"
        aria-orientation="vertical"
      >
        {pages.map(([value, label], index) => {
          const count =
            value === 'shelf' ? books : value === 'plan' ? plans : 0;
          const summary =
            value === 'shelf' && books
              ? ` · ${books} 本书${categories ? ` · ${categories} 分类` : ''}`
              : value === 'plan' && plans
                ? ` · ${plans} 个计划`
                : '';
          const tabButton = (
            <button
              key={value}
              type="button"
              role="tab"
              className="ebook-page-tab"
              id={`ebook-tab-${value}`}
              aria-controls={`ebook-panel-${value}`}
              aria-selected={page === value}
              aria-label={label}
              title={label + summary}
              tabIndex={page === value ? 0 : -1}
              onClick={() => onSelect(value)}
              onKeyDown={(event) => {
                if (event.ctrlKey || event.metaKey || event.altKey) return;
                let next: number;
                switch (event.key) {
                  case 'ArrowDown':
                  case 'ArrowRight':
                    next = (index + 1) % pages.length;
                    break;
                  case 'ArrowUp':
                  case 'ArrowLeft':
                    next = (index + pages.length - 1) % pages.length;
                    break;
                  case 'Home':
                    next = 0;
                    break;
                  case 'End':
                    next = pages.length - 1;
                    break;
                  default:
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                onSelect(pages[next][0]);
                event.currentTarget
                  .closest('[role="tablist"]')
                  ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                  [next]?.focus();
              }}
            >
              <EbookTabIcon page={value} />
              {!collapsed && <span>{label}</span>}
              {!collapsed && count > 0 && <small>{count}</small>}
            </button>
          );

          if (!collapsed && index === 0) {
            return (
              <div key={value} className="ebook-page-nav-first-row">
                {tabButton}
                {collapseButton}
              </div>
            );
          }
          return tabButton;
        })}
      </div>
    </aside>
  );
}

function EbookTabIcon({ page }: { page: EbookPage }) {
  const props = {
    width: 14,
    height: 14,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.45,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (page) {
    case 'shelf':
      return (
        <svg {...props}>
          <path d="M2 2.5v11M5.4 2.5v11M8.6 3l1.7-.5 3.6 10.4-1.8.6L8.6 3Z" />
        </svg>
      );
    case 'notebook':
      return (
        <svg {...props}>
          <path d="M2.4 11.4a5.6 5.6 0 0 1 11.2 0" />
          <path d="M4.8 11.4a3.2 3.2 0 0 1 6.4 0" />
          <path d="M7.2 11.4a.8.8 0 0 1 1.6 0" />
        </svg>
      );
    case 'plan':
      return (
        <svg {...props}>
          <circle cx="8" cy="8" r="5.6" />
          <path d="m5.7 8.1 1.6 1.6 3.1-3.3" />
        </svg>
      );
    case 'online':
      return (
        <svg {...props}>
          <circle cx="7.3" cy="7.3" r="4.6" />
          <path d="m10.7 10.7 2.8 2.8" />
        </svg>
      );
    case 'heatmap':
      return (
        <svg {...props}>
          <rect x="2.5" y="2.5" width="4.4" height="4.4" rx="1.2" />
          <rect x="9.1" y="2.5" width="4.4" height="4.4" rx="1.2" />
          <rect x="2.5" y="9.1" width="4.4" height="4.4" rx="1.2" />
          <rect x="9.1" y="9.1" width="4.4" height="4.4" rx="1.2" />
        </svg>
      );
  }
}
