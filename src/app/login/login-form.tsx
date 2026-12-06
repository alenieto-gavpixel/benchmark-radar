"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/i18n/provider";

export default function LoginForm({
  configurationError,
}: {
  configurationError: boolean;
}) {
  const { locale, setLocale, t } = useI18n();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (response.status === 401) {
        setError(t("loginInvalidPassword"));
        return;
      }
      if (response.status === 429) {
        setError(t("loginRateLimited"));
        return;
      }
      if (response.status === 503) {
        setError(t("authConfigurationError"));
        return;
      }
      if (!response.ok) {
        setError(t("loginRequestError"));
        return;
      }
      router.replace("/");
    } catch {
      setError(t("loginRequestError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="w-full max-w-md rounded-3xl border border-zinc-200 bg-white p-7 shadow-sm sm:p-9">
      <div className="mb-7 flex justify-end">
        <div
          role="group"
          aria-label={t("languageSelector")}
          className="inline-flex rounded-xl border border-zinc-300 bg-white p-1"
        >
          {(["es", "en"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={locale === option}
              onClick={() => setLocale(option)}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                locale === option
                  ? "bg-emerald-800 text-white"
                  : "text-zinc-700 hover:bg-zinc-100"
              }`}
            >
              {option.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-emerald-800">
        {t("brand")}
      </p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight text-zinc-950">
        {t("loginTitle")}
      </h1>
      <p className="mt-2 text-sm leading-6 text-zinc-600">
        {t("loginDescription")}
      </p>

      {configurationError ? (
        <p
          role="alert"
          className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900"
        >
          {t("authConfigurationError")}
        </p>
      ) : (
        <form onSubmit={submit} className="mt-7 space-y-5">
          {error && (
            <p
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error}
            </p>
          )}
          <label
            htmlFor="app-password"
            className="block text-sm font-medium text-zinc-800"
          >
            {t("loginPasswordLabel")}
            <input
              id="app-password"
              type="password"
              autoComplete="current-password"
              required
              maxLength={1024}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-2 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-900 disabled:cursor-wait disabled:opacity-60"
          >
            {busy ? t("loginSubmitting") : t("loginButton")}
          </button>
        </form>
      )}
    </section>
  );
}
