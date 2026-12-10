"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { useI18n } from "@/i18n/provider";
import { translate, translateServerMessage } from "@/i18n/messages";
import {
  normalizeResearchLanguage,
  researchLanguageDisplayName,
  type AppLocale,
} from "@/lib/language";
import ResearchPanel from "./research-panel";
import {
  ApiErrorSchema,
  AuthUsageResponseSchema,
  BriefResponseSchema,
  BriefSchema,
  CreateProjectRequestSchema,
  CreateProjectResponseSchema,
  IntakeAnswersSchema,
  IntakeResponseSchema,
  ProjectDetailResponseSchema,
  ProjectListResponseSchema,
  ProjectListItemSchema,
  UpdateProjectRequestSchema,
  type Brief,
  type IntakeAnswers,
  type IntakeSession,
  type Project,
  type ProjectListItem,
} from "@/lib/schemas";

async function apiRequest<TSchema extends z.ZodType>(
  url: string,
  schema: TSchema,
  init?: RequestInit,
  locale: AppLocale = "es",
): Promise<z.infer<TSchema>> {
  const response = await fetch(url, init);
  if (init?.method === "POST" && url.endsWith("/intake")) {
    window.dispatchEvent(new Event("guest-usage-changed"));
  }
  let payload: unknown;

  try {
    payload = await response.json();
  } catch {
    throw new Error(translate(locale, "invalidServerResponse"));
  }

  if (!response.ok) {
    const parsedError = ApiErrorSchema.safeParse(payload);
    throw new Error(
      parsedError.success
        ? translateServerMessage(locale, parsedError.data.error)
        : translate(locale, "requestFailed"),
    );
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(translate(locale, "invalidServerResponse"));
  }
  return parsed.data;
}

async function fetchProjects(locale: AppLocale): Promise<ProjectListItem[]> {
  const response = await apiRequest(
    "/api/projects",
    ProjectListResponseSchema,
    undefined,
    locale,
  );
  return response.projects;
}

function emptyAnswers(locale: AppLocale): IntakeAnswers {
  return {
    product: "",
    problem: "",
    segment: "",
    market: "",
    researchQuestion: "",
    ownValueProp: "",
    ownPricing: "",
    knownCompetitors: "",
    dimensions: "",
    language: locale,
    competitorType: "",
  };
}

function formatColombiaDate(value: string): string {
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

function ErrorNotice({ message }: { message: string }) {
  if (!message) {
    return null;
  }

  return (
    <p
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
    >
      {message}
    </p>
  );
}

function FormField({
  id,
  label,
  value,
  onChange,
  required = false,
  rows,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  rows?: number;
  placeholder?: string;
}) {
  const commonClassName =
    "mt-2 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100";

  return (
    <label htmlFor={id} className="block text-sm font-medium text-zinc-800">
      {label}
      {required && <span className="ml-1 text-emerald-800"> *</span>}
      {rows ? (
        <textarea
          id={id}
          className={`${commonClassName} resize-y`}
          rows={rows}
          required={required}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={id}
          className={commonClassName}
          required={required}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </label>
  );
}

function IntakeForm({
  initialAnswers,
  fresh,
  busy,
  onSubmit,
}: {
  initialAnswers: IntakeAnswers;
  fresh: boolean;
  busy: boolean;
  onSubmit: (answers: IntakeAnswers) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [answers, setAnswers] = useState(initialAnswers);
  const [formError, setFormError] = useState("");
  const [languageTouched, setLanguageTouched] = useState(false);

  function updateAnswer(field: keyof IntakeAnswers, value: string) {
    setAnswers((current) => ({ ...current, [field]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = IntakeAnswersSchema.safeParse({
      ...answers,
      language: fresh && !languageTouched ? locale : answers.language,
    });
    if (!parsed.success) {
      setFormError(
        translateServerMessage(
          locale,
          parsed.error.issues[0]?.message ?? t("completeAllRequired"),
        ),
      );
      return;
    }

    setFormError("");
    await onSubmit(parsed.data);
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
          {t("contextInterview")}
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-zinc-950">
          {t("interviewTitle")}
        </h2>
        <p className="mt-2 text-sm leading-6 text-zinc-600">
          {t("interviewDescription")}
        </p>
      </div>

      <ErrorNotice message={formError} />
      <div className="grid gap-5 md:grid-cols-2">
        <FormField
          id="product"
          label={t("productQuestion")}
          value={answers.product}
          required
          onChange={(value) => updateAnswer("product", value)}
        />
        <FormField
          id="problem"
          label={t("problemQuestion")}
          value={answers.problem}
          required
          rows={3}
          onChange={(value) => updateAnswer("problem", value)}
        />
        <FormField
          id="segment"
          label={t("segmentQuestion")}
          value={answers.segment}
          required
          rows={3}
          onChange={(value) => updateAnswer("segment", value)}
        />
        <FormField
          id="market"
          label={t("marketQuestion")}
          value={answers.market}
          required
          onChange={(value) => updateAnswer("market", value)}
        />
        <FormField
          id="research-question"
          label={t("researchQuestion")}
          value={answers.researchQuestion}
          required
          rows={3}
          placeholder={t("researchQuestionPlaceholder")}
          onChange={(value) => updateAnswer("researchQuestion", value)}
        />
        <FormField
          id="own-value-prop"
          label={t("ownValuePropQuestion")}
          value={answers.ownValueProp}
          rows={3}
          placeholder={t("optional")}
          onChange={(value) => updateAnswer("ownValueProp", value)}
        />
        <FormField
          id="own-pricing"
          label={t("ownPricingQuestion")}
          value={answers.ownPricing}
          placeholder={t("optional")}
          onChange={(value) => updateAnswer("ownPricing", value)}
        />
        <FormField
          id="known-competitors"
          label={t("knownCompetitorsQuestion")}
          value={answers.knownCompetitors}
          rows={3}
          placeholder={t("knownCompetitorsPlaceholder")}
          onChange={(value) => updateAnswer("knownCompetitors", value)}
        />
        <FormField
          id="dimensions"
          label={t("dimensionsQuestion")}
          value={answers.dimensions}
          rows={3}
          placeholder={t("dimensionsPlaceholder")}
          onChange={(value) => updateAnswer("dimensions", value)}
        />
        <label htmlFor="language" className="block text-sm font-medium text-zinc-800">
          {t("researchLanguage")}
          <select
            id="language"
            value={fresh && !languageTouched ? locale : answers.language}
            onChange={(event) => {
              setLanguageTouched(true);
              updateAnswer("language", event.target.value);
            }}
            className="mt-2 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
          >
            <option value="es">{t("researchLanguageSpanish")}</option>
            <option value="en">{t("researchLanguageEnglish")}</option>
          </select>
        </label>
        <FormField
          id="competitor-type"
          label={t("competitorType")}
          value={answers.competitorType}
          placeholder={t("competitorTypePlaceholder")}
          onChange={(value) => updateAnswer("competitorType", value)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 pt-5">
        <p className="text-xs text-zinc-500">{t("requiredFields")}</p>
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-900 disabled:cursor-wait disabled:opacity-60"
        >
          {busy ? t("analyzingContext") : t("continueInterview")}
        </button>
      </div>
    </form>
  );
}

function FollowUpForm({
  intake,
  busy,
  onSubmit,
}: {
  intake: IntakeSession;
  busy: boolean;
  onSubmit: (answers: Array<{ questionId: string; answer: string }>) => Promise<void>;
}) {
  const { t } = useI18n();
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      intake.pendingQuestions.map((question) => [
        question.id,
        intake.followUpAnswers.find((answer) => answer.question === question.question)?.answer ?? "",
      ]),
    ),
  );
  const [formError, setFormError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const responses = intake.pendingQuestions.map((question) => ({
      questionId: question.id,
      answer: answers[question.id] ?? "",
    }));

    if (responses.some((response) => !response.answer.trim())) {
      setFormError(t("answerAllFollowUps"));
      return;
    }

    setFormError("");
    await onSubmit(responses);
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
          {t("followUpRound", { round: intake.followUpRounds })}
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-zinc-950">
          {t("clarifyBeforeBrief")}
        </h2>
        <p className="mt-2 text-sm leading-6 text-zinc-600">
          {t("keepPreviousContext")}
        </p>
      </div>
      <ErrorNotice message={formError} />
      <div className="space-y-4">
        {intake.pendingQuestions.map((question) => (
          <div
            key={question.id}
            className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-5"
          >
            <label
              htmlFor={`follow-up-${question.id}`}
              className="block font-semibold text-zinc-900"
            >
              {question.question}
            </label>
            <p className="mt-1 text-sm leading-6 text-zinc-600">{question.context}</p>
            <textarea
              id={`follow-up-${question.id}`}
              required
              rows={3}
              value={answers[question.id] ?? ""}
              onChange={(event) =>
                setAnswers((current) => ({
                  ...current,
                  [question.id]: event.target.value,
                }))
              }
              className="mt-3 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
            />
          </div>
        ))}
      </div>
      <div className="flex justify-end border-t border-zinc-200 pt-5">
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-900 disabled:cursor-wait disabled:opacity-60"
        >
          {busy ? t("reviewingAnswers") : t("sendAnswers")}
        </button>
      </div>
    </form>
  );
}

function BriefEditor({
  brief,
  forceEdit,
  busy,
  onSave,
}: {
  brief: Brief;
  forceEdit: boolean;
  busy: boolean;
  onSave: (brief: Brief) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const [editing, setEditing] = useState(forceEdit);
  const [draft, setDraft] = useState(brief);
  const [dimensionsText, setDimensionsText] = useState(brief.dimensions.join("\n"));
  const [formError, setFormError] = useState("");

  function updateBrief(field: keyof Omit<Brief, "qa" | "dimensions">, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = BriefSchema.safeParse({
      ...draft,
      dimensions: dimensionsText
        .split(/\r?\n/)
        .map((dimension) => dimension.trim())
        .filter(Boolean),
    });

    if (!parsed.success) {
      setFormError(t("briefValidationError"));
      return;
    }

    setFormError("");
    try {
      await onSave(parsed.data);
      setEditing(false);
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : t("saveBriefError"),
      );
    }
  }

  if (!editing) {
    return (
      <section className="space-y-6">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
            {t("researchBrief")}
          </p>
          <h2 className="mt-2 text-2xl font-semibold text-zinc-950">{brief.product}</h2>
          <p className="mt-2 text-sm text-zinc-600">
            {t("reviewApprovedBrief")}
          </p>
        </div>
        <dl className="grid gap-4 md:grid-cols-2">
          <BriefFact label={t("problem")} value={brief.problem} />
          <BriefFact label={t("targetSegment")} value={brief.segment} />
          <BriefFact label={t("market")} value={brief.market} />
          <BriefFact label={t("researchQuestionLabel")} value={brief.researchQuestion} />
          <BriefFact label={t("ownValueProp")} value={brief.ownValueProp || t("notProvided")} />
          <BriefFact label={t("ownPrice")} value={brief.ownPricing || t("notProvidedMasculine")} />
        </dl>
        <div className="rounded-2xl border border-zinc-200 p-5">
          <h3 className="font-semibold text-zinc-900">{t("comparisonDimensions")}</h3>
          <ul className="mt-3 flex flex-wrap gap-2">
            {brief.dimensions.map((dimension) => (
              <li
                key={dimension}
                className="rounded-full bg-emerald-50 px-3 py-1.5 text-sm text-emerald-900"
              >
                {dimension}
              </li>
            ))}
          </ul>
        </div>
        <details className="rounded-2xl border border-zinc-200 p-5">
          <summary className="cursor-pointer font-semibold text-zinc-900">
            {t("interviewAnswers", { count: brief.qa.length })}
          </summary>
          <dl className="mt-4 space-y-4">
            {brief.qa.map((item, index) => (
              <div key={`${item.question}-${index}`}>
                <dt className="text-sm font-semibold text-zinc-800">{item.question}</dt>
                <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-zinc-600">
                  {item.question.trim().toLowerCase() === "idioma"
                    ? researchLanguageDisplayName(
                        normalizeResearchLanguage(item.answer),
                        locale,
                      )
                    : item.answer}
                </dd>
              </div>
            ))}
          </dl>
        </details>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="rounded-xl border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50"
        >
          {t("editBrief")}
        </button>
      </section>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
          {t("briefReview")}
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-zinc-950">
          {t("editAndApproveBrief")}
        </h2>
        <p className="mt-2 text-sm leading-6 text-zinc-600">
          {t("requiredDimensionsHint")}
        </p>
      </div>
      <ErrorNotice message={formError} />
      <div className="grid gap-5 md:grid-cols-2">
        <FormField
          id="brief-product"
          label={t("product")}
          value={draft.product}
          required
          onChange={(value) => updateBrief("product", value)}
        />
        <FormField
          id="brief-problem"
          label={t("problemSolved")}
          value={draft.problem}
          required
          rows={3}
          onChange={(value) => updateBrief("problem", value)}
        />
        <FormField
          id="brief-segment"
          label={t("targetSegment")}
          value={draft.segment}
          required
          rows={3}
          onChange={(value) => updateBrief("segment", value)}
        />
        <FormField
          id="brief-market"
          label={t("market")}
          value={draft.market}
          required
          onChange={(value) => updateBrief("market", value)}
        />
        <FormField
          id="brief-research-question"
          label={t("researchQuestionLabel")}
          value={draft.researchQuestion}
          required
          rows={3}
          onChange={(value) => updateBrief("researchQuestion", value)}
        />
        <FormField
          id="brief-value-prop"
          label={t("ownValueProp")}
          value={draft.ownValueProp}
          rows={3}
          onChange={(value) => updateBrief("ownValueProp", value)}
        />
        <FormField
          id="brief-pricing"
          label={t("ownPrice")}
          value={draft.ownPricing}
          onChange={(value) => updateBrief("ownPricing", value)}
        />
        <FormField
          id="brief-dimensions"
          label={t("researchDimensionsLines")}
          value={dimensionsText}
          required
          rows={7}
          onChange={setDimensionsText}
        />
      </div>
      <details className="rounded-2xl border border-zinc-200 p-5">
        <summary className="cursor-pointer font-semibold text-zinc-900">
          {t("savedInterviewAnswers", { count: brief.qa.length })}
        </summary>
        <dl className="mt-4 space-y-4">
          {brief.qa.map((item, index) => (
            <div key={`${item.question}-${index}`}>
              <dt className="text-sm font-semibold text-zinc-800">{item.question}</dt>
              <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-zinc-600">
                {item.question.trim().toLowerCase() === "idioma"
                  ? researchLanguageDisplayName(
                      normalizeResearchLanguage(item.answer),
                      locale,
                    )
                  : item.answer}
              </dd>
            </div>
          ))}
        </dl>
      </details>
      <div className="flex flex-wrap justify-end gap-3 border-t border-zinc-200 pt-5">
        {forceEdit ? (
          <button
            type="button"
            onClick={() => {
              setDraft(brief);
              setDimensionsText(brief.dimensions.join("\n"));
              setFormError("");
            }}
            className="rounded-xl border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50"
          >
            {t("undoChanges")}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="rounded-xl border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50"
          >
            {t("cancel")}
          </button>
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-900 disabled:cursor-wait disabled:opacity-60"
        >
          {busy
            ? t("saving")
            : forceEdit
              ? t("approveAndSaveBrief")
              : t("saveChanges")}
        </button>
      </div>
    </form>
  );
}

function BriefFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-zinc-200 p-5">
      <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">
        {label}
      </dt>
      <dd className="mt-2 whitespace-pre-wrap text-sm leading-6 text-zinc-800">{value}</dd>
    </div>
  );
}

export default function Dashboard() {
  const { locale, setLocale, t } = useI18n();
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    project: Project;
    intake: IntakeSession | null;
    brief: Brief | null;
  } | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [authUsage, setAuthUsage] = useState<z.infer<typeof AuthUsageResponseSchema> | null>(null);
  const [creating, setCreating] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [busy, setBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");
  const [projectDialog, setProjectDialog] = useState<
    { kind: "rename" | "delete"; projectId: string; name: string } | null
  >(null);
  const [dialogName, setDialogName] = useState("");
  const [dialogError, setDialogError] = useState("");

  useEffect(() => {
    let active = true;
    void fetchProjects(locale)
      .then((result) => {
        if (active) {
          setProjects(result);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : t("loadProjectsError"),
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoadingProjects(false);
        }
      });

    return () => {
      active = false;
    };
  }, [locale, t]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void apiRequest("/api/auth/usage", AuthUsageResponseSchema, undefined, locale)
        .then((result) => { if (active) setAuthUsage(result); })
        .catch((cause: unknown) => {
          if (active) setError(cause instanceof Error ? cause.message : t("requestError"));
        });
    };
    refresh();
    window.addEventListener("guest-usage-changed", refresh);
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      active = false;
      window.removeEventListener("guest-usage-changed", refresh);
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [locale, t]);

  async function reloadProjects() {
    setProjects(await fetchProjects(locale));
  }

  async function logout() {
    setLoggingOut(true);
    setError("");
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) {
        throw new Error(t("logoutError"));
      }
      router.replace("/login");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("logoutError"));
      setLoggingOut(false);
    }
  }

  async function createNewProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = CreateProjectRequestSchema.safeParse({ name: projectName });
    if (!parsed.success) {
      setError(
        translateServerMessage(
          locale,
          parsed.error.issues[0]?.message ?? t("projectNameRequired"),
        ),
      );
      return;
    }

    setBusy(true);
    setError("");
    try {
      const result = await apiRequest(
        "/api/projects",
        CreateProjectResponseSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
        locale,
      );
      const projectListItem = ProjectListItemSchema.parse({
        ...result.project,
        hasBrief: false,
        intakeStatus: "not_started",
      });
      setProjects((current) => [projectListItem, ...current]);
      setSelectedProjectId(result.project.id);
      setDetail({ project: result.project, intake: null, brief: null });
      setProjectName("");
      setCreating(false);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("createProjectError"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function openProject(projectId: string) {
    setSelectedProjectId(projectId);
    setDetail(null);
    setError("");
    setBusy(true);
    try {
      const result = await apiRequest(
        `/api/projects/${projectId}`,
        ProjectDetailResponseSchema,
        undefined,
        locale,
      );
      setDetail(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("openProjectError"));
      setSelectedProjectId(null);
    } finally {
      setBusy(false);
    }
  }

  async function startInterview(answers: IntakeAnswers) {
    if (!selectedProjectId) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const result = await apiRequest(
        `/api/projects/${selectedProjectId}/intake`,
        IntakeResponseSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "initial", answers }),
        },
        locale,
      );
      setDetail((current) =>
        current?.project.id === selectedProjectId
          ? { ...current, intake: result.intake }
          : current,
      );
      await reloadProjects();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("startInterviewError"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function answerFollowUps(
    answers: Array<{ questionId: string; answer: string }>,
  ) {
    if (!selectedProjectId) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const result = await apiRequest(
        `/api/projects/${selectedProjectId}/intake`,
        IntakeResponseSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "follow_up", answers }),
        },
        locale,
      );
      setDetail((current) =>
        current?.project.id === selectedProjectId
          ? { ...current, intake: result.intake }
          : current,
      );
      await reloadProjects();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("submitFollowUpsError"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveBrief(brief: Brief) {
    if (!selectedProjectId) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/projects/${selectedProjectId}/brief`, BriefResponseSchema, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brief }),
      }, locale);
      const result = await apiRequest(
        `/api/projects/${selectedProjectId}`,
        ProjectDetailResponseSchema,
        undefined,
        locale,
      );
      setDetail(result);
      await reloadProjects();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("saveBriefError"));
      throw cause;
    } finally {
      setBusy(false);
    }
  }

  function returnToProjects() {
    setSelectedProjectId(null);
    setDetail(null);
    setError("");
  }

  function openRenameDialog(project: Project | ProjectListItem) {
    setProjectDialog({ kind: "rename", projectId: project.id, name: project.name });
    setDialogName(project.name);
    setDialogError("");
  }

  function openDeleteDialog(project: Project | ProjectListItem) {
    setProjectDialog({ kind: "delete", projectId: project.id, name: project.name });
    setDialogError("");
  }

  function closeProjectDialog() {
    if (busy) {
      return;
    }
    setProjectDialog(null);
    setDialogError("");
  }

  async function saveProjectName(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!projectDialog || projectDialog.kind !== "rename") {
      return;
    }

    const parsed = UpdateProjectRequestSchema.safeParse({ name: dialogName });
    if (!parsed.success) {
      setDialogError(
        translateServerMessage(
          locale,
          parsed.error.issues[0]?.message ?? t("projectNameRequired"),
        ),
      );
      return;
    }

    setBusy(true);
    setDialogError("");
    try {
      const result = await apiRequest(
        `/api/projects/${projectDialog.projectId}`,
        CreateProjectResponseSchema,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
        locale,
      );
      setProjects((current) =>
        current.map((project) =>
          project.id === result.project.id
            ? { ...project, name: result.project.name }
            : project,
        ),
      );
      setDetail((current) =>
        current?.project.id === result.project.id
          ? { ...current, project: result.project }
          : current,
      );
      setProjectDialog(null);
      setError("");
    } catch (cause) {
      setDialogError(
        cause instanceof Error ? cause.message : t("saveProjectError"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteProject() {
    if (!projectDialog || projectDialog.kind !== "delete") {
      return;
    }

    setBusy(true);
    setDialogError("");
    try {
      await apiRequest(
        `/api/projects/${projectDialog.projectId}`,
        z.object({ deleted: z.literal(true) }),
        { method: "DELETE" },
        locale,
      );
      setProjects((current) =>
        current.filter((project) => project.id !== projectDialog.projectId),
      );
      if (selectedProjectId === projectDialog.projectId) {
        returnToProjects();
      }
      setProjectDialog(null);
      setError("");
    } catch (cause) {
      setDialogError(
        cause instanceof Error ? cause.message : t("requestError"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
      <header className="flex flex-wrap items-start justify-between gap-5 border-b border-zinc-200 pb-8">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.24em] text-emerald-800">
            {t("brand")}
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-zinc-950 sm:text-4xl">
            {t("homeTitle")}
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-7 text-zinc-600">
            {t("homeDescription")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {authUsage?.role === "invitado" && (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
              <p className="font-semibold">{t("guestMode")}</p>
              {authUsage.usage && <p className="text-xs">{t("guestUsageRemaining", {
                ai: authUsage.usage.aiRemaining, pages: authUsage.usage.pagesRemaining,
              })}</p>}
            </div>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            disabled={loggingOut}
            className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-50 disabled:cursor-wait disabled:opacity-60"
          >
            {loggingOut ? t("loggingOut") : t("logout")}
          </button>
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
                className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
                  locale === option
                    ? "bg-emerald-800 text-white"
                    : "text-zinc-700 hover:bg-zinc-100"
                }`}
              >
                {option.toUpperCase()}
              </button>
            ))}
          </div>
          {!selectedProjectId && (
            <button
              type="button"
              onClick={() => {
                setCreating(true);
                setError("");
              }}
              className="rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-900"
            >
              {t("newProject")}
            </button>
          )}
        </div>
      </header>

      <div className="mt-6">
        <ErrorNotice message={error} />
      </div>

      {selectedProjectId ? (
        <section className="mt-8">
          <button
            type="button"
            onClick={returnToProjects}
            disabled={busy}
            className="mb-6 text-sm font-semibold text-emerald-800 hover:text-emerald-950 disabled:cursor-wait disabled:opacity-60"
          >
            {t("allProjects")}
          </button>
          {detail ? (
            <article className="rounded-3xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-8">
              <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
                    {t("project")}
                  </p>
                  <h2 className="mt-1 text-xl font-semibold text-zinc-950">
                    {detail.project.name}
                  </h2>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openRenameDialog(detail.project)}
                    disabled={busy}
                    className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {t("renameProject")}
                  </button>
                  {(authUsage?.role === "dueña" || (authUsage?.role === "invitado" && detail.project.createdByRole === "invitado")) && <button
                    type="button"
                    onClick={() => openDeleteDialog(detail.project)}
                    disabled={busy}
                    className="rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50"
                  >
                    {t("deleteProject")}
                  </button>}
                </div>
                {detail.intake && (
                  <span className="rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-700">
                    {detail.intake.status === "approved"
                      ? t("approved")
                      : detail.intake.status === "review"
                        ? t("awaitingApproval")
                        : detail.intake.status === "awaiting_answers"
                          ? t("interviewInProgressShort")
                          : t("interviewStartedShort")}
                  </span>
                )}
              </div>

              {busy && !detail.intake && <p className="text-sm text-zinc-600">{t("loading")}</p>}
              {detail.intake?.status === "awaiting_answers" && (
                <FollowUpForm
                  key={`${detail.project.id}-${detail.intake.followUpRounds}`}
                  intake={detail.intake}
                  busy={busy}
                  onSubmit={answerFollowUps}
                />
              )}
              {detail.intake?.status === "review" && detail.intake.pendingBrief && (
                <BriefEditor
                  key={`${detail.project.id}-review`}
                  brief={detail.intake.pendingBrief}
                  forceEdit
                  busy={busy}
                  onSave={saveBrief}
                />
              )}
              {detail.intake?.status === "approved" && detail.brief && (
                <>
                  <BriefEditor
                    key={`${detail.project.id}-approved`}
                    brief={detail.brief}
                    forceEdit={false}
                    busy={busy}
                    onSave={saveBrief}
                  />
                  <ResearchPanel
                    key={`${detail.project.id}-${detail.brief.dimensions.join("|")}`}
                    projectId={detail.project.id}
                    projectName={detail.project.name}
                    brief={detail.brief}
                  />
                </>
              )}
              {(!detail.intake || detail.intake.status === "started") && (
                <IntakeForm
                  key={`${detail.project.id}-intake`}
                  initialAnswers={detail.intake?.answers ?? emptyAnswers(locale)}
                  fresh={!detail.intake}
                  busy={busy}
                  onSubmit={startInterview}
                />
              )}
            </article>
          ) : (
            <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600">
              {t("loadingProject")}
            </p>
          )}
        </section>
      ) : (
        <section className="mt-8 space-y-6">
          {creating && (
            <form
              onSubmit={createNewProject}
              className="flex flex-col gap-4 rounded-3xl border border-emerald-200 bg-emerald-50/50 p-5 sm:flex-row sm:items-end"
            >
              <div className="flex-1">
                <FormField
                  id="project-name"
                  label={t("createProjectTitle")}
                  value={projectName}
                  required
                  placeholder={t("createProjectPlaceholder")}
                  onChange={setProjectName}
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setProjectName("");
                    setError("");
                  }}
                  className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-white"
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
                >
                  {busy ? t("creating") : t("createProject")}
                </button>
              </div>
            </form>
          )}

          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
                {t("savedProjects")}
              </p>
              <h2 className="mt-2 text-2xl font-semibold text-zinc-950">
                {t("continueWhereLeft")}
              </h2>
            </div>
            <span className="text-sm text-zinc-500">
              {projects.length === 1
                ? t("oneProjectCount")
                : t("manyProjectsCount", { count: projects.length })}
            </span>
          </div>

          {loadingProjects ? (
            <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600">
              {t("loadingProjects")}
            </p>
          ) : projects.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-zinc-300 bg-white p-8 text-center">
              <h3 className="text-lg font-semibold text-zinc-900">{t("noProjectsYet")}</h3>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-600">
                {t("createToStart")}
              </p>
              {!creating && (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="mt-5 rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900"
                >
                  {t("createFirstProject")}
                </button>
              )}
            </div>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((project) => (
                <li key={project.id}>
                  <article className="flex h-full flex-col rounded-3xl border border-zinc-200 bg-white p-5 shadow-sm transition hover:border-emerald-300 hover:shadow-md">
                    <button
                      type="button"
                      onClick={() => void openProject(project.id)}
                      disabled={busy}
                      className="group flex w-full flex-col text-left disabled:opacity-60"
                    >
                      <span className="flex w-full items-center justify-between gap-3">
                        <span className="text-lg font-semibold text-zinc-950">
                          {project.name}
                        </span>
                        <span className="text-emerald-800 transition group-hover:translate-x-1">
                          →
                        </span>
                      </span>
                      <span className="mt-2 text-xs text-zinc-500">
                        {t("createdOn", {
                          date: formatColombiaDate(project.createdAt),
                        })}
                      </span>
                      <span className="mt-2 inline-flex w-fit rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-900">
                        {t(project.createdByRole === "dueña" ? "createdByOwner" : "createdByGuest")}
                      </span>
                      <span className="mt-5 inline-flex w-fit rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-700">
                        {project.hasBrief
                          ? t("approvedBrief")
                          : project.intakeStatus === "awaiting_answers"
                            ? t("interviewInProgress")
                            : project.intakeStatus === "review"
                              ? t("briefPendingApproval")
                              : project.intakeStatus === "started"
                                ? t("interviewStarted")
                                : t("notStarted")}
                      </span>
                    </button>
                    <div className="mt-4 flex gap-2 border-t border-zinc-100 pt-3">
                      <button
                        type="button"
                        onClick={() => openRenameDialog(project)}
                        disabled={busy}
                        className="rounded-lg border border-zinc-300 px-3 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                      >
                        {t("renameProject")}
                      </button>
                      {(authUsage?.role === "dueña" || (authUsage?.role === "invitado" && project.createdByRole === "invitado")) && <button
                        type="button"
                        onClick={() => openDeleteDialog(project)}
                        disabled={busy}
                        className="rounded-lg border border-red-300 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:opacity-50"
                      >
                        {t("deleteProject")}
                      </button>}
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <footer className="mt-12 border-t border-zinc-200 pt-5 text-xs leading-5 text-zinc-500">
        {t("footer")}
      </footer>
      {projectDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-dialog-title"
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2
              id="project-dialog-title"
              className="text-xl font-semibold text-zinc-950"
            >
              {projectDialog.kind === "rename"
                ? t("renameTitle")
                : t("deleteTitle")}
            </h2>
            {projectDialog.kind === "rename" ? (
              <form onSubmit={saveProjectName} className="mt-4 space-y-4">
                <p className="text-sm leading-6 text-zinc-600">
                  {t("renameDescription")}
                </p>
                <FormField
                  id="rename-project-name"
                  label={t("projectName")}
                  value={dialogName}
                  required
                  onChange={setDialogName}
                />
                <ErrorNotice message={dialogError} />
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={closeProjectDialog}
                    disabled={busy}
                    className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                  >
                    {busy ? t("saving") : t("saveName")}
                  </button>
                </div>
              </form>
            ) : (
              <div className="mt-4 space-y-5">
                <p className="text-sm leading-6 text-zinc-700">
                  {t("deleteConfirmation", { name: projectDialog.name })}
                </p>
                <ErrorNotice message={dialogError} />
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={closeProjectDialog}
                    disabled={busy}
                    className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmDeleteProject()}
                    disabled={busy}
                    className="rounded-xl bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                  >
                    {busy ? t("deleting") : t("confirmDelete")}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
