import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { ErrorMessage, Notice } from './states';

/**
 * What the last save said. With `fallback` it's one line of text, for a settings card's footer:
 * the error or the confirmation when there is one, the fallback (the card's help) otherwise.
 */
export function MutationStatus({ m, fallback }: { m: { message: string | null; error: string | null }; fallback?: ReactNode }) {
  if (fallback !== undefined) {
    if (m.error)
      return (
        <span role="alert" className="flex items-center gap-1.5 text-danger">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {m.error}
        </span>
      );
    if (m.message)
      return (
        <span role="status" className="flex items-center gap-1.5 text-success">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          {m.message}
        </span>
      );
    return <>{fallback}</>;
  }
  if (m.error) return <ErrorMessage>{m.error}</ErrorMessage>;
  if (m.message) return <Notice>{m.message}</Notice>;
  return null;
}
