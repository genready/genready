import { useState } from 'react';
import { SidebarNewScan } from './sidebar-new-scan';
import { SidebarScanHistory } from './sidebar-scan-history';
import { SidebarDomains } from './sidebar-domains';
import { AddDomainModal } from './add-domain-modal';

interface Props {
  collapsed: boolean;
  onToggle: () => void;
}

export function DashboardSidebar({ collapsed, onToggle }: Props) {
  const [addDomainOpen, setAddDomainOpen] = useState(false);

  return (
    <>
      <aside
        className={`bg-white border-r border-gray-200 flex flex-col h-full transition-all duration-200 ${
          collapsed ? 'w-0 overflow-hidden' : 'w-[260px] min-w-[260px]'
        }`}
      >
        {/* Header with toggle */}
        <div className="flex items-center justify-between px-3 py-3 border-b border-gray-100">
          <span className="text-sm font-semibold text-gray-700">GenReady</span>
          <button
            onClick={onToggle}
            className="p-1 text-gray-400 hover:text-gray-600 rounded"
            title="Collapse sidebar"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M10.3 12.3a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4l4-4a1 1 0 0 1 1.4 1.4L7 8l3.3 3.3a1 1 0 0 1 0 1.4z" />
            </svg>
          </button>
        </div>

        {/* Actions zone */}
        <SidebarNewScan />
        <div className="px-3 pb-2">
          <button
            onClick={() => setAddDomainOpen(true)}
            className="w-full text-sm text-gray-600 border border-dashed border-gray-300 rounded-lg py-1.5 hover:border-gray-400 hover:text-gray-800 transition-colors"
          >
            + Add domain
          </button>
        </div>

        {/* Scan history zone */}
        <SidebarScanHistory />

        {/* Domains zone */}
        <SidebarDomains />
      </aside>

      {/* Collapsed expand button */}
      {collapsed && (
        <button
          onClick={onToggle}
          className="fixed top-3 left-3 z-40 p-2 bg-white border border-gray-200 rounded-lg shadow-sm hover:bg-gray-50"
          title="Expand sidebar"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M5.7 3.7a1 1 0 0 1 1.4 0l4 4a1 1 0 0 1 0 1.4l-4 4a1 1 0 0 1-1.4-1.4L9 8 5.7 4.7a1 1 0 0 1 0-1.4z" />
          </svg>
        </button>
      )}

      <AddDomainModal
        open={addDomainOpen}
        onClose={() => setAddDomainOpen(false)}
        onAdded={() => {}}
      />
    </>
  );
}
