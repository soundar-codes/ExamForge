import bcrypt from "bcryptjs";
import { prisma, Role } from "../dist/index.js";

export async function seedKitcbeAccounts() {
  const adminEmail = "admin@kitcbe.com";
  const teacherEmail = "teacher@kitcbe.com";

  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existingAdmin) {
    const adminHash = await bcrypt.hash("admin", 12);
    await prisma.user.create({
      data: {
        email: adminEmail,
        fullName: "KITCBE Administrator",
        passwordHash: adminHash,
        role: Role.ADMIN,
        isActive: true,
        mustChangePassword: true,
      },
    });
  }

  const existingTeacher = await prisma.user.findUnique({ where: { email: teacherEmail } });
  if (!existingTeacher) {
    const teacherHash = await bcrypt.hash("teacher", 12);
    await prisma.user.create({
      data: {
        email: teacherEmail,
        fullName: "KITCBE Teacher",
        passwordHash: teacherHash,
        role: Role.TEACHER,
        isActive: true,
        mustChangePassword: true,
        teacher: { create: { department: "CSE" } },
      },
    });
  }

  return {
    admin: adminEmail,
    teacher: teacherEmail,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedKitcbeAccounts()
    .then((r) => {
      console.log("Idempotent KITCBE seed complete:", r);
      return prisma.$disconnect();
    })
    .catch(async (e) => {
      console.error(e);
      await prisma.$disconnect();
      process.exit(1);
    });
}
