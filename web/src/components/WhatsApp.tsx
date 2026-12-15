import { MessageCircle } from 'lucide-react';
import { whatsappLink } from '@jgo/shared';
import { cx } from './ui';

/**
 * Green WhatsApp button that opens a chat with a pre-filled message
 * (click-to-chat: no API needed; it opens WhatsApp on the phone or computer).
 */
export function WhatsAppButton({
  phone,
  message,
  label,
  onClick,
  size = 'md',
  variant = 'solid',
  className,
}: {
  phone: string | null | undefined;
  message?: string;
  label: string;
  onClick?: () => void;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'solid' | 'outline';
  className?: string;
}) {
  const href = whatsappLink(phone, message);
  if (!href) return null;
  const sizes = { sm: 'h-8 px-3 text-xs', md: 'h-10 px-4 text-sm', lg: 'h-12 px-5 text-base' };
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
      className={cx(
        'focus-ring inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors',
        variant === 'solid' ? 'bg-[#25D366] text-white hover:bg-[#1ebe5a]' : 'border border-[#25D366] bg-white text-[#128C4A] hover:bg-[#25D366]/10',
        sizes[size],
        className,
      )}
    >
      <MessageCircle className={size === 'sm' ? 'size-3.5' : 'size-4'} aria-hidden="true" />
      {label}
    </a>
  );
}
