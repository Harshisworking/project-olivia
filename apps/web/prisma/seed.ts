import { db } from "@/lib/db";
import { UserRole } from "@prisma/client";
import bcrypt from "bcryptjs";

async function main() {
    const adminEmail = (process.env.ADMIN_EMAIL)?.trim().toLowerCase();
    const adminPassword = (process.env.ADMIN_PASSWORD);
    const adminName = (process.env.ADMIN_NAME)?.trim();

    if (!adminEmail || !adminPassword || !adminName || adminPassword.length < 10) {
        throw new Error("Either admin info is missing or the password is too weak");
    }

    const salt = await bcrypt.genSalt(12);
    const encryptedPass = await bcrypt.hash(adminPassword, salt);

    const admin = await db.user.upsert({
        where: { email: adminEmail },
        update: {
            passwordHash: encryptedPass,
            role: UserRole.ADMIN,
            isApproved: true,
            expiresAt: null
        },
        create: {
            email: adminEmail,
            name: adminName,
            passwordHash: encryptedPass,
            isApproved:true,
            role:UserRole.ADMIN
        }

    })

    console.log("Seeded ADMIN user:", { id: admin.id, email: admin.email, role: admin.role });
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(() => db.$disconnect());