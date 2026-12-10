import { randomUUID } from "node:crypto";
import {
  IntakeRequestSchema,
  IntakeResponseSchema,
  IntakeSessionSchema,
  type IntakeSession,
} from "@/lib/schemas";
import {
  getIntakeSession,
  getProject,
  saveIntakeSession,
} from "@/server/db";
import { ClaudeConfigurationError, evaluateIntake } from "@/server/claude";
import { getRequestRole } from "@/lib/auth";
import { guestUsageErrorResponse, reserveGuestAiCall } from "@/server/guest-usage";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const role = getRequestRole(request);
  if (!role) return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo de la solicitud no es JSON válido." }, { status: 400 });
  }

  const parsed = IntakeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Las respuestas de la entrevista son inválidas." },
      { status: 400 },
    );
  }

  const existing = getIntakeSession(projectId);
  let session: IntakeSession;

  if (parsed.data.kind === "initial") {
    if (existing && existing.status !== "started") {
      return Response.json(
        { error: "La entrevista ya comenzó. Continúa con las repreguntas pendientes." },
        { status: 409 },
      );
    }

    session = IntakeSessionSchema.parse({
      projectId,
      answers: parsed.data.answers,
      followUpAnswers: [],
      followUpRounds: 0,
      pendingQuestions: [],
      pendingBrief: null,
      status: "started",
      updatedAt: new Date().toISOString(),
    });
  } else {
    if (!existing || existing.status !== "awaiting_answers") {
      return Response.json(
        { error: "No hay repreguntas pendientes para este proyecto." },
        { status: 409 },
      );
    }

    if (parsed.data.answers.length !== existing.pendingQuestions.length) {
      return Response.json(
        { error: "Debes responder todas las repreguntas pendientes." },
        { status: 400 },
      );
    }

    const submittedIds = new Set(parsed.data.answers.map((answer) => answer.questionId));
    if (
      submittedIds.size !== parsed.data.answers.length ||
      existing.pendingQuestions.some((question) => !submittedIds.has(question.id))
    ) {
      return Response.json(
        { error: "Las respuestas no corresponden a las repreguntas pendientes." },
        { status: 400 },
      );
    }

    const recordedAnswers = new Map(
      existing.followUpAnswers.map((answer) => [answer.question, answer]),
    );
    for (const answer of parsed.data.answers) {
      const question = existing.pendingQuestions.find(
        (pending) => pending.id === answer.questionId,
      );
      if (!question) {
        return Response.json(
          { error: "Las respuestas no corresponden a las repreguntas pendientes." },
          { status: 400 },
        );
      }
      recordedAnswers.set(question.question, {
        question: question.question,
        answer: answer.answer,
      });
    }

    session = IntakeSessionSchema.parse({
      ...existing,
      followUpAnswers: [...recordedAnswers.values()],
      updatedAt: new Date().toISOString(),
    });
  }

  saveIntakeSession(session);

  try {
    const result = await evaluateIntake(
      session, role === "invitado" ? reserveGuestAiCall : undefined,
    );
    if (result.kind === "questions") {
      if (session.followUpRounds >= 3) {
        throw new Error("Claude intentó exceder el máximo de rondas de repreguntas.");
      }
      session = IntakeSessionSchema.parse({
        ...session,
        followUpRounds: session.followUpRounds + 1,
        pendingQuestions: result.questions.map((question) => ({
          ...question,
          id: randomUUID(),
        })),
        pendingBrief: null,
        status: "awaiting_answers",
        updatedAt: new Date().toISOString(),
      });
    } else {
      session = IntakeSessionSchema.parse({
        ...session,
        pendingQuestions: [],
        pendingBrief: result.brief,
        status: "review",
        updatedAt: new Date().toISOString(),
      });
    }

    saveIntakeSession(session);
    return Response.json(IntakeResponseSchema.parse({ intake: session }));
  } catch (error) {
    const usageResponse = guestUsageErrorResponse(error);
    if (usageResponse) return usageResponse;
    if (error instanceof ClaudeConfigurationError) {
      console.error("[claude:intake] unavailable", {
        stop_reason: null,
        input_tokens: null,
        output_tokens: null,
        parse_error: error.message,
        validation_failures: [error.message],
      });
      return Response.json({ error: error.message }, { status: 503 });
    }

    const rawMessage = error instanceof Error ? error.message : "Error inesperado.";
    const message = process.env.ANTHROPIC_API_KEY
      ? rawMessage.replaceAll(process.env.ANTHROPIC_API_KEY, "[redacted]")
      : rawMessage;
    console.error("[claude:intake] request failed", {
      stop_reason: null,
      input_tokens: null,
      output_tokens: null,
      parse_error: message,
      validation_failures: [message],
    });
    return Response.json(
      { error: "No se pudo completar la entrevista. Puedes volver a intentarlo." },
      { status: 502 },
    );
  }
}
