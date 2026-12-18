import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";

const NAV = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/users", label: "User Management" },
  { href: "/teacher/questions", label: "Question Management" },
  { href: "/teacher/exams", label: "Exam Management" },
  { href: "/admin/templates", label: "Global Templates" },
  { href: "/admin/content", label: "Tech & Reviews" },
  { href: "/admin/analytics", label: "Analytics" },
  { href: "/admin/assistant", label: "AI Assistant" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ADMIN") redirect("/");

  return (
    <AppShell title="Admin Console" role={user.role} userName={user.fullName} navItems={NAV}>
      {children}
    </AppShell>
  );
}
