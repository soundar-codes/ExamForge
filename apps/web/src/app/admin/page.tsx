import { prisma } from "@exam/db";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getExecutionQueue, getRedis } from "@/lib/queue";
import { AdminCleanupPanel } from "@/components/admin-cleanup-panel";
import { AdminPasswordResetsPanel } from "@/components/admin-password-resets-panel";

export default async function AdminDashboardPage() {
  const [userCount, teacherCount, studentCount, questionCount, examCount, activeAttempts, auditLogs] =
    await Promise.all([
      prisma.user.count({ where: { deletedAt: null } }),
      prisma.teacher.count(),
      prisma.student.count(),
      prisma.question.count({ where: { deletedAt: null } }),
      prisma.exam.count({ where: { deletedAt: null } }),
      prisma.attempt.count({ where: { status: "IN_PROGRESS" } }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 15,
        include: { actor: { select: { email: true } } },
      }),
    ]);

  let redisOk = false;
  let queueCounts = { waiting: 0, active: 0, completed: 0, failed: 0 };
  try {
    redisOk = (await getRedis().ping()) === "PONG";
    queueCounts = (await getExecutionQueue().getJobCounts("waiting", "active", "completed", "failed")) as typeof queueCounts;
  } catch {
    redisOk = false;
  }

  const stats = [
    { label: "Total Users", value: userCount },
    { label: "Teachers", value: teacherCount },
    { label: "Students", value: studentCount },
    { label: "Questions", value: questionCount },
    { label: "Exams", value: examCount },
    { label: "Live Attempts", value: activeAttempts },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium text-muted-foreground">{s.label}</CardTitle>
            </CardHeader>
            <CardContent><div className="text-2xl font-bold">{s.value}</div></CardContent>
          </Card>
        ))}
      </div>

      <div className="grid md:grid-cols-4 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">Platform Health</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            <div className="flex justify-between"><span>PostgreSQL</span><Badge variant="success">Connected</Badge></div>
            <div className="flex justify-between"><span>Redis</span><Badge variant={redisOk ? "success" : "destructive"}>{redisOk ? "PONG" : "Down"}</Badge></div>
            <div className="text-muted-foreground pt-1">
              Queue: {queueCounts.waiting} wait • {queueCounts.active} active • {queueCounts.completed} done • {queueCounts.failed} failed
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">User & Roster Control</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">Manage users, roles, password resets, sessions & CSV roster import.</p>
            <Button asChild size="sm"><Link href="/admin/users">Manage Users</Link></Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Global Code Templates</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">Configure default head/body/tail driver code for all 5 languages.</p>
            <Button asChild size="sm" variant="outline"><Link href="/admin/templates">Edit Templates</Link></Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Exams & Analytics</CardTitle></CardHeader>
          <CardContent className="flex gap-2">
            <Button asChild size="sm" variant="outline"><Link href="/teacher/exams">Exams</Link></Button>
            <Button asChild size="sm" variant="outline"><Link href="/admin/analytics">Analytics</Link></Button>
          </CardContent>
        </Card>
      </div>

      <AdminPasswordResetsPanel />

      <AdminCleanupPanel />
    </div>
  );
}
