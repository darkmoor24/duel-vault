import React from 'react';
import { MenuIcon } from './Icons';

export interface AppTopBarProps {
  title: string;
  subtitle?: string;
  onOpenMenu: () => void;
  rightSlot?: React.ReactNode;
  hasAlertDot?: boolean;
}

export const AppTopBar: React.FC<AppTopBarProps> = ({
  title,
  subtitle,
  onOpenMenu,
  rightSlot,
  hasAlertDot = false,
}) => {
  return (
    <header className="cyber-topbar safe-pt safe-pl safe-pr sticky top-0 z-20 shrink-0">
      <div className="h-14 px-3 flex items-center justify-between gap-2 max-w-5xl mx-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onOpenMenu}
            aria-label="Abrir menú"
            className="cyber-ring-btn relative shrink-0"
          >
            <span className="w-9 h-9 text-cyan-200">
              <MenuIcon className="w-5 h-5" />
            </span>
            {hasAlertDot && (
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-400 border border-[#060e24]" />
            )}
          </button>

          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-black tracking-wide text-slate-100 truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="text-[11px] text-cyan-300/80 font-medium truncate">{subtitle}</p>
            )}
          </div>
        </div>

        {rightSlot && <div className="flex items-center gap-2 shrink-0">{rightSlot}</div>}
      </div>
    </header>
  );
};
