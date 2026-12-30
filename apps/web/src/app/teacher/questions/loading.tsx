import { CardSkeleton, TableSkeleton } from "@/components/ui/loading";

export default function TeacherQuestionsLoading() {
  return (
    <div className="mx-auto max-w-6xl p-6 space-y-6">
      <CardSkeleton lines={2} />
      <TableSkeleton rows={6} cols={4} />
    </div>
  );
}
