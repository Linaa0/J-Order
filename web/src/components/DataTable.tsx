import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cx, EmptyState, ErrorState, LoadingBlock } from './ui';
import type { LucideIcon } from 'lucide-react';
import { t } from '../lib/i18n';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T, index: number) => ReactNode;
  className?: string;
  headerClassName?: string;
  sortKey?: string;
  align?: 'left' | 'right' | 'center';
  sticky?: boolean;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  loading,
  error,
  onRetry,
  empty,
  sort,
  onSort,
  dense,
  rowClassName,
  selectedKeys,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (r: T) => string | number;
  onRowClick?: (r: T) => void;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: { icon?: LucideIcon; title: string; description?: ReactNode; action?: ReactNode };
  sort?: { key: string; dir: 'asc' | 'desc' };
  onSort?: (key: string) => void;
  dense?: boolean;
  rowClassName?: (r: T) => string | undefined;
  selectedKeys?: Set<string | number>;
}) {
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (loading && !rows) return <LoadingBlock rows={6} />;
  if (!rows?.length) return <EmptyState title={empty?.title ?? t('Nothing here yet')} description={empty?.description} icon={empty?.icon} action={empty?.action} />;
  return (
    <div className={cx('scroll-thin relative overflow-x-auto', loading && 'opacity-60')}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-ink-200 bg-ink-50/80">
            {columns.map((c) => {
              const active = sort && c.sortKey && sort.key === c.sortKey;
              return (
                <th
                  key={c.key}
                  scope="col"
                  className={cx(
                    'px-3 py-2.5 text-left text-[11px] font-semibold tracking-wide whitespace-nowrap text-ink-500 uppercase first:pl-4 last:pr-4',
                    c.align === 'right' && 'text-right',
                    c.align === 'center' && 'text-center',
                    c.sticky && 'sticky left-0 z-10 bg-ink-50',
                    c.headerClassName,
                  )}
                  aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  {c.sortKey && onSort ? (
                    <button className="focus-ring inline-flex items-center gap-1 rounded hover:text-ink-800" onClick={() => onSort(c.sortKey!)}>
                      {c.header}
                      {active ? sort!.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : <ArrowUpDown className="size-3 opacity-40" />}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const k = rowKey(r);
            return (
              <tr
                key={k}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                onKeyDown={onRowClick ? (e) => e.key === 'Enter' && onRowClick(r) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                className={cx(
                  'group border-b border-ink-100 last:border-0',
                  onRowClick && 'focus-ring cursor-pointer hover:bg-ink-50/70',
                  selectedKeys?.has(k) && 'bg-brand/5',
                  rowClassName?.(r),
                )}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cx(
                      'px-3 align-middle first:pl-4 last:pr-4',
                      dense ? 'py-2' : 'py-2.5',
                      c.align === 'right' && 'tabular text-right',
                      c.align === 'center' && 'text-center',
                      c.sticky && 'sticky left-0 z-[1] bg-white group-hover:bg-ink-50',
                      c.className,
                    )}
                  >
                    {c.cell(r, i)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
