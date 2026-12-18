import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";

const NAV = [
  { href: "/teacher", label: "Dashboard" },
  { href: "/teacher/questions", label: "Question Bank" },
  { href: "/teacher/questions?action=create", label: "Create Question" },
  { href: "/teacher/questions?action=import", label: "Import Questions" },
  { href: "/teacher/exams", label: "Exams & Scheduling" },
  { href: "/teacher/templates", label: "Templates" },
  { href: "/teacher/assistant", label: "AI Assistant" },
];

export default async function TeacherLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "TEACHER" && user.role !== "ADMIN") redirect("/");
  if (user.mustChangePassword) redirect("/change-password");

  return (
    <AppShell title="Teacher Portal" role={user.role} userName={user.fullName} navItems={NAV}>
      {children}
    </AppShell>
  );
}
