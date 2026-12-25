import { MessageCircle } from 'lucide-react';
import { cx } from './ui';

/**
 * Green WhatsApp button that opens a chat with a pre-filled message
 * (click-to-chat: it opens WhatsApp on the phone or computer; nothing is sent
 * until the person presses send there).
 */
export function WhatsAppButton({ href, label, onClick, className }: { href: string | null; label: string; onClick?: () => void; className?: string }) {
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
      className={cx(
        'focus-ring inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#25D366] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#1ebe5a]',
        className,
      )}
    >
      <MessageCircle className="size-4" aria-hidden="true" />
      {label}
    </a>
  );
}
