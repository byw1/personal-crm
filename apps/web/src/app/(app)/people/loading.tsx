import { Skeleton, SkeletonRows } from '@/components/ui';

/** The people list while it loads: filters on the left, rows on the right. */
export default function Loading() {
  return (
    <div
      className="grid gap-6 md:grid-cols-[13rem_1fr]"
      role="status"
      aria-busy="true"
      aria-label="Loading"
    >
      <div className="hidden space-y-3 md:block">
        <Skeleton className="h-9 w-full rounded-lg" />
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className={`h-4 ${i % 2 ? 'w-2/3' : 'w-1/2'}`} />
        ))}
      </div>
      <div>
        <Skeleton className="h-10 w-full rounded-lg" />
        <div className="mt-3">
          <SkeletonRows rows={8} />
        </div>
      </div>
    </div>
  );
}
