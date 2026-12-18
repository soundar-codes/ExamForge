import { redirect } from "next/navigation";
import { prisma } from "@exam/db";
import { getSessionUser } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";

const NAV = [
  { href: "/student", label: "Dashboard" },
  { href: "/student?tab=live", label: "Live Exams" },
  { href: "/student?tab=upcoming", label: "Upcoming Exams" },
  { href: "/student?tab=past", label: "Past Tests" },
  { href: "/student?tab=results", label: "My Results" },
  { href: "/student?tab=performance", label: "My Performance" },
  { href: "/student?tab=notifications", label: "Notifications" },
  { href: "/student?tab=profile", label: "Profile & Settings" },
  { href: "/student?tab=help", label: "Help & Support" },
];

export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "STUDENT") redirect("/");
  if (user.mustChangePassword) redirect("/change-password");

  const activeAttempt = user.studentId
    ? await prisma.attempt.findFirst({
        where: {
          studentId: user.studentId,
          isLocked: false,
          status: "IN_PROGRESS",
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      })
    : null;

  return (
    <AppShell title="Student Portal" role={user.role} userName={user.fullName} navItems={NAV} hideLogout={Boolean(activeAttempt)}>
      {children}
    </AppShell>
  );
}
