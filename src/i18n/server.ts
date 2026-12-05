import { cookies } from "next/headers";
import { AppLocaleSchema, type AppLocale } from "@/lib/language";

export async function getRequestLocale(): Promise<AppLocale> {
  const cookieStore = await cookies();
  const parsed = AppLocaleSchema.safeParse(
    cookieStore.get("wat-ui-language")?.value,
  );
  return parsed.success ? parsed.data : "es";
}
