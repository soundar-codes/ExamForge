import { CardSkeleton, TableSkeleton } from "@/components/ui/loading";

export default function AdminLoading() {
  return (
    <div className="mx-auto max-w-6xl p-6 space-y-6">
      <div className="grid gap-4 md:grid-cols-4">
        <CardSkeleton lines={2} />
        <CardSkeleton lines={2} />
        <CardSkeleton lines={2} />
        <CardSkeleton lines={2} />
      </div>
      <TableSkeleton rows={6} cols={5} />
    </div>
  );
}
