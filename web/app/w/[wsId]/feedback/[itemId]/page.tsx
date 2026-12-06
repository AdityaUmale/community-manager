'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FeedbackDetail } from '@/components/feedback-detail';
import { useWorkspace } from '@/lib/workspace-context';

/** The full-page view of one feedback item, for long investigations and shared links. */
export default function FeedbackDetailPage() {
  const { wsId } = useWorkspace();
  const { itemId } = useParams<{ itemId: string }>();

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-4">
      <Link href={`/w/${wsId}/feedback?item=${itemId}`} className="inline-flex items-center gap-1.5 self-start text-sm text-fg-3 hover:text-fg">
        <ArrowLeft className="size-4" /> All feedback
      </Link>
      <div className="card">
        <FeedbackDetail wsId={wsId} itemId={itemId} fullPage />
      </div>
    </div>
  );
}
