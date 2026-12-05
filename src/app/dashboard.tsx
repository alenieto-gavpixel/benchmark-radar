"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import ResearchPanel from "./research-panel";
import {
  ApiErrorSchema,
  BriefResponseSchema,
  BriefSchema,
  CreateProjectRequestSchema,
  CreateProjectResponseSchema,
  IntakeAnswersSchema,
  IntakeResponseSchema,
  ProjectDetailResponseSchema,
  ProjectListResponseSchema,
  ProjectListItemSchema,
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
): Promise<z.infer<TSchema>> {
  const response = await fetch(url, init);
  let payload: unknown;

  try {
    payload = await response.json();
  } catch {
    throw new Error("El servidor devolvió una respuesta inválida.");
  }

  if (!response.ok) {
    const parsedError = ApiErrorSchema.safeParse(payload);
    throw new Error(
      parsedError.success
        ? parsedError.data.error
        : "No se pudo completar la solicitud.",
    );
  }

  return schema.parse(payload);
}

async function fetchProjects(): Promise<ProjectListItem[]> {
  const response = await apiRequest("/api/projects", ProjectListResponseSchema);
  return response.projects;
}

function emptyAnswers(): IntakeAnswers {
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
    language: "",
    competitorType: "",
  };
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
  busy,
  onSubmit,
}: {
  initialAnswers: IntakeAnswers;
  busy: boolean;
  onSubmit: (answers: IntakeAnswers) => Promise<void>;
}) {
  const [answers, setAnswers] = useState(initialAnswers);
  const [formError, setFormError] = useState("");

  function updateAnswer(field: keyof IntakeAnswers, value: string) {
    setAnswers((current) => ({ ...current, [field]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = IntakeAnswersSchema.safeParse(answers);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Revisa las respuestas obligatorias.");
      return;
    }

    setFormError("");
    await onSubmit(parsed.data);
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
          Entrevista de contexto
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-zinc-950">
          Cuéntanos qué quieres investigar
        </h2>
        <p className="mt-2 text-sm leading-6 text-zinc-600">
          La pregunta de investigación guía el brief y es obligatoria. Claude
          solo hará repreguntas si detecta algo crítico o ambiguo.
        </p>
      </div>

      <ErrorNotice message={formError} />
      <div className="grid gap-5 md:grid-cols-2">
        <FormField
          id="product"
          label="¿Qué producto es?"
          value={answers.product}
          required
          onChange={(value) => updateAnswer("product", value)}
        />
        <FormField
          id="problem"
          label="¿Qué problema resuelve?"
          value={answers.problem}
          required
          rows={3}
          onChange={(value) => updateAnswer("problem", value)}
        />
        <FormField
          id="segment"
          label="¿Para quién es? Incluye segmento y tamaño de cliente."
          value={answers.segment}
          required
          rows={3}
          onChange={(value) => updateAnswer("segment", value)}
        />
        <FormField
          id="market"
          label="¿En qué país o mercado opera?"
          value={answers.market}
          required
          onChange={(value) => updateAnswer("market", value)}
        />
        <FormField
          id="research-question"
          label="¿Qué decisión quieres tomar con este benchmark?"
          value={answers.researchQuestion}
          required
          rows={3}
          placeholder="Formula la pregunta de investigación que el benchmark debe responder."
          onChange={(value) => updateAnswer("researchQuestion", value)}
        />
        <FormField
          id="own-value-prop"
          label="¿Cuál es tu propuesta de valor actual?"
          value={answers.ownValueProp}
          rows={3}
          placeholder="Opcional"
          onChange={(value) => updateAnswer("ownValueProp", value)}
        />
        <FormField
          id="own-pricing"
          label="¿Cuál es tu precio, si aplica?"
          value={answers.ownPricing}
          placeholder="Opcional"
          onChange={(value) => updateAnswer("ownPricing", value)}
        />
        <FormField
          id="known-competitors"
          label="¿Qué competidores conoces? Nombre y sitio web."
          value={answers.knownCompetitors}
          rows={3}
          placeholder={"Opcional. Una línea por competidor: nombre — https://sitio.com"}
          onChange={(value) => updateAnswer("knownCompetitors", value)}
        />
        <FormField
          id="dimensions"
          label="¿Qué aspectos quieres comparar?"
          value={answers.dimensions}
          rows={3}
          placeholder="Opcional. Si no lo sabes, Claude propondrá dimensiones."
          onChange={(value) => updateAnswer("dimensions", value)}
        />
        <FormField
          id="language"
          label="Idioma de la investigación"
          value={answers.language}
          placeholder="Opcional; por defecto, español"
          onChange={(value) => updateAnswer("language", value)}
        />
        <FormField
          id="competitor-type"
          label="Tipo de competidor"
          value={answers.competitorType}
          placeholder="Opcional: directo, alternativo o sustituto"
          onChange={(value) => updateAnswer("competitorType", value)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 pt-5">
        <p className="text-xs text-zinc-500">* Campos obligatorios</p>
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-900 disabled:cursor-wait disabled:opacity-60"
        >
          {busy ? "Analizando contexto..." : "Continuar entrevista"}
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
      setFormError("Responde todas las repreguntas para continuar.");
      return;
    }

    setFormError("");
    await onSubmit(responses);
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
          Repregunta {intake.followUpRounds} de 3
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-zinc-950">
          Aclaremos un punto antes del brief
        </h2>
        <p className="mt-2 text-sm leading-6 text-zinc-600">
          Se conserva tu contexto anterior. No se harán más de tres rondas.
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
          {busy ? "Revisando respuestas..." : "Enviar respuestas"}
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
      setFormError(parsed.error.issues[0]?.message ?? "Revisa el brief antes de guardarlo.");
      return;
    }

    setFormError("");
    try {
      await onSave(parsed.data);
      setEditing(false);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "No se pudo guardar el brief.");
    }
  }

  if (!editing) {
    return (
      <section className="space-y-6">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
            Brief de investigación
          </p>
          <h2 className="mt-2 text-2xl font-semibold text-zinc-950">{brief.product}</h2>
          <p className="mt-2 text-sm text-zinc-600">
            Revisa el brief aprobado. Puedes editarlo antes de continuar.
          </p>
        </div>
        <dl className="grid gap-4 md:grid-cols-2">
          <BriefFact label="Problema" value={brief.problem} />
          <BriefFact label="Segmento objetivo" value={brief.segment} />
          <BriefFact label="Mercado" value={brief.market} />
          <BriefFact label="Pregunta de investigación" value={brief.researchQuestion} />
          <BriefFact label="Propuesta de valor propia" value={brief.ownValueProp || "No informada"} />
          <BriefFact label="Precio propio" value={brief.ownPricing || "No informado"} />
        </dl>
        <div className="rounded-2xl border border-zinc-200 p-5">
          <h3 className="font-semibold text-zinc-900">Dimensiones de comparación</h3>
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
            Ver respuestas de la entrevista ({brief.qa.length})
          </summary>
          <dl className="mt-4 space-y-4">
            {brief.qa.map((item, index) => (
              <div key={`${item.question}-${index}`}>
                <dt className="text-sm font-semibold text-zinc-800">{item.question}</dt>
                <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-zinc-600">
                  {item.answer}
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
          Editar brief
        </button>
      </section>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
          Revisión del brief
        </p>
        <h2 className="mt-2 text-2xl font-semibold text-zinc-950">
          Edita y aprueba el brief
        </h2>
        <p className="mt-2 text-sm leading-6 text-zinc-600">
          Las cuatro dimensiones base son obligatorias. La pregunta de
          investigación no puede quedar vacía.
        </p>
      </div>
      <ErrorNotice message={formError} />
      <div className="grid gap-5 md:grid-cols-2">
        <FormField
          id="brief-product"
          label="Producto"
          value={draft.product}
          required
          onChange={(value) => updateBrief("product", value)}
        />
        <FormField
          id="brief-problem"
          label="Problema que resuelve"
          value={draft.problem}
          required
          rows={3}
          onChange={(value) => updateBrief("problem", value)}
        />
        <FormField
          id="brief-segment"
          label="Segmento objetivo"
          value={draft.segment}
          required
          rows={3}
          onChange={(value) => updateBrief("segment", value)}
        />
        <FormField
          id="brief-market"
          label="Mercado"
          value={draft.market}
          required
          onChange={(value) => updateBrief("market", value)}
        />
        <FormField
          id="brief-research-question"
          label="Pregunta de investigación"
          value={draft.researchQuestion}
          required
          rows={3}
          onChange={(value) => updateBrief("researchQuestion", value)}
        />
        <FormField
          id="brief-value-prop"
          label="Propuesta de valor propia"
          value={draft.ownValueProp}
          rows={3}
          onChange={(value) => updateBrief("ownValueProp", value)}
        />
        <FormField
          id="brief-pricing"
          label="Precio propio"
          value={draft.ownPricing}
          onChange={(value) => updateBrief("ownPricing", value)}
        />
        <FormField
          id="brief-dimensions"
          label="Dimensiones (una por línea)"
          value={dimensionsText}
          required
          rows={7}
          onChange={setDimensionsText}
        />
      </div>
      <details className="rounded-2xl border border-zinc-200 p-5">
        <summary className="cursor-pointer font-semibold text-zinc-900">
          Respuestas guardadas de la entrevista ({brief.qa.length})
        </summary>
        <dl className="mt-4 space-y-4">
          {brief.qa.map((item, index) => (
            <div key={`${item.question}-${index}`}>
              <dt className="text-sm font-semibold text-zinc-800">{item.question}</dt>
              <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-zinc-600">
                {item.answer}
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
            Deshacer cambios
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="rounded-xl border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50"
          >
            Cancelar
          </button>
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-900 disabled:cursor-wait disabled:opacity-60"
        >
          {busy ? "Guardando..." : forceEdit ? "Aprobar y guardar brief" : "Guardar cambios"}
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
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    project: Project;
    intake: IntakeSession | null;
    brief: Brief | null;
  } | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [creating, setCreating] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void fetchProjects()
      .then((result) => {
        if (active) {
          setProjects(result);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "No se pudieron cargar los proyectos.");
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
  }, []);

  async function reloadProjects() {
    setProjects(await fetchProjects());
  }

  async function createNewProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = CreateProjectRequestSchema.safeParse({ name: projectName });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Escribe un nombre para el proyecto.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const result = await apiRequest("/api/projects", CreateProjectResponseSchema, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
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
      setError(cause instanceof Error ? cause.message : "No se pudo crear el proyecto.");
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
      );
      setDetail(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo abrir el proyecto.");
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
      );
      setDetail((current) =>
        current?.project.id === selectedProjectId
          ? { ...current, intake: result.intake }
          : current,
      );
      await reloadProjects();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo iniciar la entrevista.");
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
      );
      setDetail((current) =>
        current?.project.id === selectedProjectId
          ? { ...current, intake: result.intake }
          : current,
      );
      await reloadProjects();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron enviar las respuestas.");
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
      });
      const result = await apiRequest(
        `/api/projects/${selectedProjectId}`,
        ProjectDetailResponseSchema,
      );
      setDetail(result);
      await reloadProjects();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar el brief.");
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

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
      <header className="flex flex-wrap items-start justify-between gap-5 border-b border-zinc-200 pb-8">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.24em] text-emerald-800">
            Radar de competencia
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-zinc-950 sm:text-4xl">
            Investigación que empieza con una buena pregunta
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-7 text-zinc-600">
            Organiza proyectos y prepara un brief claro antes de investigar
            información pública de competidores.
          </p>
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
            Nuevo proyecto
          </button>
        )}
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
            ← Todos los proyectos
          </button>
          {detail ? (
            <article className="rounded-3xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-8">
              <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">
                    Proyecto
                  </p>
                  <h2 className="mt-1 text-xl font-semibold text-zinc-950">
                    {detail.project.name}
                  </h2>
                </div>
                {detail.intake && (
                  <span className="rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-700">
                    {detail.intake.status === "approved"
                      ? "Brief aprobado"
                      : detail.intake.status === "review"
                        ? "Pendiente de aprobación"
                        : detail.intake.status === "awaiting_answers"
                          ? "Entrevista en curso"
                          : "Entrevista iniciada"}
                  </span>
                )}
              </div>

              {busy && !detail.intake && <p className="text-sm text-zinc-600">Cargando...</p>}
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
                  initialAnswers={detail.intake?.answers ?? emptyAnswers()}
                  busy={busy}
                  onSubmit={startInterview}
                />
              )}
            </article>
          ) : (
            <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600">
              Cargando proyecto...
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
                  label="Nombre del proyecto"
                  value={projectName}
                  required
                  placeholder="Por ejemplo, nuevo producto o iniciativa"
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
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
                >
                  {busy ? "Creando..." : "Crear proyecto"}
                </button>
              </div>
            </form>
          )}

          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
                Proyectos guardados
              </p>
              <h2 className="mt-2 text-2xl font-semibold text-zinc-950">
                Continúa donde lo dejaste
              </h2>
            </div>
            <span className="text-sm text-zinc-500">{projects.length} proyectos</span>
          </div>

          {loadingProjects ? (
            <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600">
              Cargando proyectos...
            </p>
          ) : projects.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-zinc-300 bg-white p-8 text-center">
              <h3 className="text-lg font-semibold text-zinc-900">Aún no hay proyectos</h3>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-600">
                Crea uno para comenzar la entrevista de contexto y definir la
                pregunta que guiará el benchmark.
              </p>
              {!creating && (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="mt-5 rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900"
                >
                  Crear primer proyecto
                </button>
              )}
            </div>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((project) => (
                <li key={project.id}>
                  <button
                    type="button"
                    onClick={() => void openProject(project.id)}
                    disabled={busy}
                    className="group flex h-full w-full flex-col rounded-3xl border border-zinc-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-md disabled:opacity-60"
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
                      Creado el {project.createdAt.slice(0, 10)}
                    </span>
                    <span className="mt-5 inline-flex w-fit rounded-full bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-700">
                      {project.hasBrief
                        ? "Brief aprobado"
                        : project.intakeStatus === "awaiting_answers"
                          ? "Entrevista en curso"
                          : project.intakeStatus === "review"
                            ? "Brief por aprobar"
                            : project.intakeStatus === "started"
                              ? "Entrevista iniciada"
                              : "Por comenzar"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <footer className="mt-12 border-t border-zinc-200 pt-5 text-xs leading-5 text-zinc-500">
        El brief se guarda en el almacenamiento local del proyecto. Las claves
        de servicios se mantienen solo en el servidor.
      </footer>
    </main>
  );
}
