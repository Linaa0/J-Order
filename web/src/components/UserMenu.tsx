import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ChevronDown, KeyRound, LogOut, UserRound } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ChangePasswordModal } from '../pages/auth/ChangePassword';
import { cx } from './ui';
import { roleLabel } from '../lib/labels';
import { formatPhone } from '@jgo/shared';
import { t } from '../i18n';

export function UserMenu({ dark, profileHref }: { dark?: boolean; profileHref?: string }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  if (!user) return null;
  const initials = user.fullName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase();
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className={cx('focus-ring flex items-center gap-2 rounded-lg py-1 pr-1.5 pl-1', dark ? 'hover:bg-white/10' : 'hover:bg-ink-100')} aria-haspopup="menu" aria-expanded={open}>
        <span className="grid size-8 place-items-center rounded-full bg-brand text-xs font-semibold text-white">{initials}</span>
        <span className="hidden text-left leading-tight md:block">
          <span className={cx('block max-w-[160px] truncate text-[13px] font-medium', dark ? 'text-white' : 'text-ink-900')}>{user.customer?.displayName ?? user.fullName}</span>
          <span className={cx('block text-[11px]', dark ? 'text-white/60' : 'text-ink-500')}>{roleLabel(user.roleCode)}</span>
        </span>
        <ChevronDown className={cx('size-4', dark ? 'text-white/60' : 'text-ink-400')} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-[1200] mt-2 w-56 overflow-hidden rounded-xl border border-ink-200 bg-white py-1 shadow-pop">
          <div className="border-b border-ink-100 px-3 py-2">
            <p className="truncate text-sm font-medium">{user.fullName}</p>
            <p className="truncate text-xs text-ink-500">{user.hasEmail ? user.email : formatPhone(user.phone)}</p>
          </div>
          {profileHref && (
            <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-ink-50" onClick={() => { setOpen(false); nav(profileHref); }}>
              <UserRound className="size-4 text-ink-400" /> {t('menu.profile')}
            </button>
          )}
          <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-ink-50" onClick={() => { setOpen(false); setPw(true); }}>
            <KeyRound className="size-4 text-ink-400" /> {t('menu.changePassword')}
          </button>
          <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50" onClick={async () => { await logout(); nav('/login'); }}>
            <LogOut className="size-4" /> {t('menu.signOut')}
          </button>
        </div>
      )}
      <ChangePasswordModal open={pw} onClose={() => setPw(false)} />
    </div>
  );
}
