import { Suspense } from "react";
import { cookies } from "next/headers";
import { getAuthConfigurationError } from "@/lib/auth";
import LoginForm from "./login-form";

async function LoginContent() {
  await cookies();
  const configurationError = Boolean(
    getAuthConfigurationError({
      APP_PASSWORD: process.env.APP_PASSWORD,
      SESSION_SECRET: process.env.SESSION_SECRET,
    }),
  );
  return <LoginForm configurationError={configurationError} />;
}

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-zinc-50 px-5 py-12">
      <Suspense fallback={<div className="h-64 w-full max-w-md" />}>
        <LoginContent />
      </Suspense>
    </main>
  );
}
