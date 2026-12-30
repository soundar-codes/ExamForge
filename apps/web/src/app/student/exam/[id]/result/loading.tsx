import { CardSkeleton, TableSkeleton } from "@/components/ui/loading";

export default function StudentResultLoading() {
  return (
    <div className="mx-auto max-w-4xl p-6 space-y-6">
      <CardSkeleton lines={3} />
      <TableSkeleton rows={4} cols={4} />
    </div>
  );
}
