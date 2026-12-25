import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Circle, Rocket } from 'lucide-react';
import { api } from '../lib/api';
import { Alert, Card, CardHeader, ProgressBar } from './ui';
import { t } from '../lib/i18n';

/** Go-live checklist shown to administrators until everything is configured. */
export function SetupChecklist() {
  const q = useQuery({ queryKey: ['setup-status'], queryFn: () => api.get('/admin/setup-status'), staleTime: 60_000 });
  if (!q.data) return null;
  const { items, ready, sampleDataPresent, production } = q.data;
  const done = items.filter((i: any) => i.done).length;
  return (
    <div className="space-y-3">
      {sampleDataPresent && (
        <Alert tone={production ? 'error' : 'warning'} title={t('Sample (fictional) data is present')}>{t('Products and customers marked “Sample” were created for testing. Do not use this database for real operations — start the live system from an empty database.')}</Alert>
      )}
      {!ready && (
        <Card>
          <CardHeader title={t('Getting ready to go live')} subtitle={t('{done} of {total} steps complete', { done, total: items.length })} icon={Rocket} />
          <div className="px-4 pt-3"><ProgressBar value={(done / items.length) * 100} tone="green" /></div>
          <ul className="grid gap-x-6 gap-y-1 p-4 sm:grid-cols-2">
            {items.map((i: any) => (
              <li key={i.key} className="flex items-start gap-2 py-1 text-sm">
                {i.done ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 size-4 shrink-0 text-ink-300" />}
                <span>
                  {i.href && !i.done ? <Link to={i.href} className="font-medium text-brand hover:underline">{t(i.label)}</Link> : <span className={i.done ? 'text-ink-500 line-through' : 'font-medium'}>{t(i.label)}</span>}
                  {!i.done && i.hint && <span className="block text-xs text-ink-500">{t(i.hint)}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
