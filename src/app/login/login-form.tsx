"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/i18n/provider";
import BrandMark from "../brand-mark";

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
    <section className="login-content">
      <div className="login-language">
        <div
          role="group"
          aria-label={t("languageSelector")}
          className="language-control language-control-dark"
        >
          {(["es", "en"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={locale === option}
              onClick={() => setLocale(option)}
              className="language-option"
            >
              {option.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="login-hero">
        <p className="login-brand"><BrandMark />{t("brand")}</p>
        <h1>{t("homeTitle")}</h1>
      </div>
      <div className="login-panel">
      {configurationError ? (
        <p
          role="alert"
          className="login-error"
        >
          {t("authConfigurationError")}
        </p>
      ) : (
        <form onSubmit={submit} className="login-form">
          {error && (
            <p
              role="alert"
              className="login-error"
            >
              {error}
            </p>
          )}
          <label
            htmlFor="app-password"
            className="login-label"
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
              className="login-input"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="login-submit"
          >
            {busy ? t("loginSubmitting") : t("loginEnter")}
          </button>
        </form>
      )}
      </div>
    </section>
  );
}
