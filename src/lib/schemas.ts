import { z } from "zod";

export const REQUIRED_DIMENSIONS = [
  "Propuesta de valor",
  "Segmento objetivo",
  "Funcionalidades clave",
  "Precios y planes",
] as const;

export function normalizeDimensionKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export const ProjectSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  createdAt: z.string().datetime(),
  createdByRole: z.enum(["dueña", "invitado"]),
});

export const ProjectListItemSchema = ProjectSchema.extend({
  hasBrief: z.boolean(),
  stage: z.enum(["entrevista", "plan", "competidores", "paginas", "matriz", "insights"]),
  intakeStatus: z.enum([
    "not_started",
    "started",
    "awaiting_answers",
    "review",
    "approved",
  ]),
});

export const IntakeAnswersSchema = z.object({
  product: z.string().trim().min(1, "Describe el producto.").max(300),
  problem: z.string().trim().min(1, "Describe el problema que resuelve.").max(2000),
  segment: z.string().trim().min(1, "Describe el segmento objetivo.").max(2000),
  market: z.string().trim().min(1, "Indica el país o mercado.").max(500),
  researchQuestion: z
    .string()
    .trim()
    .min(1, "La pregunta de investigación es obligatoria.")
    .max(2000),
  ownValueProp: z.string().trim().max(2000).default(""),
  ownPricing: z.string().trim().max(1000).default(""),
  knownCompetitors: z.string().trim().max(5000).default(""),
  dimensions: z.string().trim().max(2500).default(""),
  language: z.enum(["es", "en"]).default("es"),
  competitorType: z.string().trim().max(300).default(""),
});

export const FollowUpAnswerRequestSchema = z.object({
  questionId: z.string().uuid(),
  answer: z.string().trim().min(1, "Responde cada repregunta.").max(2000),
});

export const RecordedAnswerSchema = z.object({
  question: z.string().trim().min(1),
  answer: z.string().trim().min(1),
});

export const ClarifyingQuestionSchema = z.object({
  id: z.string().uuid(),
  question: z.string().trim().min(1),
  context: z.string().trim().min(1),
});

const BriefFieldsSchema = z.object({
  product: z.string().trim().min(1).max(300),
  problem: z.string().trim().min(1).max(2000),
  segment: z.string().trim().min(1).max(2000),
  market: z.string().trim().min(1).max(500),
  researchQuestion: z.string().trim().min(1).max(2000),
  ownValueProp: z.string().trim().max(2000),
  ownPricing: z.string().trim().max(1000),
  dimensions: z.array(z.string().trim().min(1).max(120)).min(4).max(20),
});

export const ClaudeBriefSchema = BriefFieldsSchema;

export const BriefSchema = BriefFieldsSchema.extend({
  qa: z.array(RecordedAnswerSchema).max(40),
}).superRefine((brief, context) => {
  const dimensions = new Set(brief.dimensions.map(normalizeDimensionKey));
  for (const requiredDimension of REQUIRED_DIMENSIONS) {
    if (!dimensions.has(normalizeDimensionKey(requiredDimension))) {
      context.addIssue({
        code: "custom",
        message: `La dimensión obligatoria "${requiredDimension}" no puede eliminarse.`,
        path: ["dimensions"],
      });
    }
  }
});

export const ClaudeClarifyingQuestionSchema = z.object({
  question: z.string().trim().min(1).max(500),
  context: z.string().trim().min(1).max(300),
});

export const ClaudeInterviewDecisionSchema = z.object({
  decision: z.enum(["clarify", "brief"]),
  questions: z.array(ClaudeClarifyingQuestionSchema).max(3),
  brief: ClaudeBriefSchema.nullable(),
});

export const IntakeRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("initial"),
    answers: IntakeAnswersSchema,
  }),
  z.object({
    kind: z.literal("follow_up"),
    answers: z.array(FollowUpAnswerRequestSchema).min(1).max(3),
  }),
]);

export const IntakeSessionSchema = z.object({
  projectId: z.string().uuid(),
  answers: IntakeAnswersSchema,
  followUpAnswers: z.array(RecordedAnswerSchema).max(9),
  followUpRounds: z.number().int().min(0).max(3),
  pendingQuestions: z.array(ClarifyingQuestionSchema).max(3),
  pendingBrief: BriefSchema.nullable(),
  status: z.enum(["started", "awaiting_answers", "review", "approved"]),
  updatedAt: z.string().datetime(),
}).superRefine((session, context) => {
  if (session.status === "awaiting_answers" && session.pendingQuestions.length === 0) {
    context.addIssue({
      code: "custom",
      message: "La entrevista debe tener repreguntas pendientes.",
      path: ["pendingQuestions"],
    });
  }

  if (
    (session.status === "review" || session.status === "approved") &&
    session.pendingBrief === null
  ) {
    context.addIssue({
      code: "custom",
      message: "El brief debe existir para revisarse o aprobarse.",
      path: ["pendingBrief"],
    });
  }
});

export const CreateProjectRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Escribe un nombre para el proyecto.")
    .max(100, "El nombre del proyecto no puede superar 100 caracteres."),
});

export const UpdateProjectRequestSchema = CreateProjectRequestSchema;

export const ProjectListResponseSchema = z.object({
  projects: z.array(ProjectListItemSchema),
});

export const AuthUsageResponseSchema = z.object({
  role: z.enum(["dueña", "invitado"]),
  usage: z.object({
    aiUsed: z.number().int().nonnegative(),
    aiLimit: z.number().int().nonnegative(),
    aiRemaining: z.number().int().nonnegative(),
    pagesUsed: z.number().int().nonnegative(),
    pagesLimit: z.number().int().nonnegative(),
    pagesRemaining: z.number().int().nonnegative(),
  }).nullable(),
});

export const CreateProjectResponseSchema = z.object({
  project: ProjectSchema,
});

export const ProjectDetailResponseSchema = z.object({
  project: ProjectSchema,
  intake: IntakeSessionSchema.nullable(),
  brief: BriefSchema.nullable(),
});

export const CompetitorInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "Escribe el nombre del competidor.").max(200),
  website: z.string().trim().url("Ingresa una URL válida.").max(2000),
});

export const CompetitorSchema = CompetitorInputSchema.extend({
  id: z.string().uuid(),
  canonicalWebsite: z.string().url().nullable(),
});

export const CachedPageSchema = z.object({
  competitorId: z.string().uuid(),
  url: z.string().url(),
  dimensions: z.array(z.string().trim().min(1).max(120)),
  fetchedAt: z.string().datetime(),
  characterCount: z.number().int().nonnegative(),
});

export const PageReviewCandidateSchema = z.object({
  url: z.string().url().max(2000),
  dimensions: z.array(z.string().trim().min(1).max(120)).max(20),
  selected: z.boolean(),
  source: z.enum(["Claude", "Manual", "Guardada"]),
});

export const PageReviewSchema = z.object({
  competitorId: z.string().uuid(),
  pages: z.array(PageReviewCandidateSchema).max(200),
  mapUrlCount: z.number().int().nonnegative().nullable(),
  acceptedUrlCount: z.number().int().nonnegative().nullable(),
  error: z.string().nullable(),
});

export const CompetitorsResponseSchema = z.object({
  competitors: z.array(CompetitorSchema).max(4),
  cachedPages: z.array(CachedPageSchema),
  pageReviews: z.array(PageReviewSchema).max(4).optional(),
  interviewCompetitorCount: z.number().int().nonnegative().optional(),
  interviewCompetitors: z.array(z.object({
    name: z.string(),
    website: z.string(),
  })).max(2500).optional(),
  interviewSuggestions: z.object({
    competitors: z.array(z.object({
      name: z.string(),
      website: z.string(),
    })).max(4),
    truncated: z.boolean(),
  }).nullable().optional(),
});

export const SuggestedCompetitorSchema = z.object({
  name: z.string().trim().min(1).max(200),
  website: z.string().url().max(2000),
  reason: z.string().trim().min(1).max(500),
  type: z.enum(["directo", "indirecto"]),
  sourceUrl: z.string().url().max(2000),
});

export const MAX_COMPETITOR_SUGGESTIONS = 8;

export const CompetitorSuggestionsResponseSchema = z.object({
  suggestions: z.array(SuggestedCompetitorSchema).max(MAX_COMPETITOR_SUGGESTIONS),
  discarded: z.number().int().nonnegative(),
  discardedDetails: z.array(z.object({
    name: z.string().max(200),
    reason: z.enum([
      "invalid_name", "invalid_website", "invalid_source", "source_not_found", "duplicate", "limit",
      "website_dns", "website_timeout", "website_unsafe", "website_not_found",
      "website_server_error", "website_redirect", "website_unreachable",
    ]),
  })).max(30),
});

export const SaveCompetitorsRequestSchema = z.object({
  competitors: z.array(CompetitorInputSchema).max(4),
  onlyIfUninitialized: z.boolean().optional(),
  confirmedSuggestions: z.boolean().optional(),
}).superRefine(({ competitors, confirmedSuggestions }, context) => {
  if (confirmedSuggestions && competitors.length < 3) {
    context.addIssue({
      code: "custom",
      message: "Elige entre 3 y 4 competidores antes de confirmar.",
      path: ["competitors"],
    });
  }
  const ids = competitors.flatMap((competitor) => competitor.id ? [competitor.id] : []);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({
      code: "custom",
      message: "No se puede repetir un competidor.",
      path: ["competitors"],
    });
  }
});

export const ResearchPageSchema = z.object({
  url: z.string().url().max(2000),
  dimensions: z.array(z.string().trim().min(1).max(120)).min(1).max(20),
});

export const ClaudePageProposalSchema = z.object({
  url: z.string().url().max(2000),
  dimensionIds: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
});

export const ClaudeCompetitorPagesSchema = z.object({
  competitorId: z.string().trim().min(1).max(200),
  pages: z.array(z.unknown()).max(50),
});

export const ClaudePageProposalsSchema = z.object({
  competitors: z.array(ClaudeCompetitorPagesSchema).max(4),
});

export const MapCompetitorResultSchema = z.object({
  competitorId: z.string().uuid(),
  canonicalWebsite: z.string().url(),
  mapUrlCount: z.number().int().nonnegative(),
  acceptedUrlCount: z.number().int().nonnegative(),
  pages: z.array(ResearchPageSchema).max(5),
  error: z.string().nullable(),
});

export const MapResearchResponseSchema = z.object({
  competitors: z.array(MapCompetitorResultSchema).max(4),
  pageReviews: z.array(PageReviewSchema).max(4).optional(),
});

export const ScrapePageRequestSchema = ResearchPageSchema.extend({
  competitorId: z.string().uuid(),
});

export const ScrapeResearchRequestSchema = z.object({
  pages: z.array(ScrapePageRequestSchema).min(1),
  refresh: z.boolean().default(false),
}).superRefine(({ pages }, context) => {
  const keys = pages.map((page) => `${page.competitorId}\n${page.url}`);
  if (new Set(keys).size !== keys.length) {
    context.addIssue({
      code: "custom",
      message: "No se puede seleccionar dos veces la misma página.",
      path: ["pages"],
    });
  }
});

export const ScrapePageResultSchema = z.object({
  competitorId: z.string().uuid(),
  url: z.string().url(),
  status: z.enum(["OK", "ERROR"]),
  cached: z.boolean(),
  characterCount: z.number().int().nonnegative(),
  shortContent: z.boolean(),
  cookieWall: z.boolean(),
  fetchedAt: z.string().datetime().nullable(),
  error: z.string().nullable(),
});

export const ScrapeResearchResponseSchema = z.object({
  results: z.array(ScrapePageResultSchema),
});

export const ClaudeExtractionCellSchema = z.object({
  dimensionId: z.string().trim().min(1).max(80),
  value: z.string().trim().max(5000),
  sourceUrl: z.string().trim().max(2000).nullable(),
  evidence: z.string().trim().max(20_000).nullable(),
  status: z.enum(["encontrado", "parcial", "no_encontrado"]),
});

export const ClaudeExtractionResponseSchema = z.object({
  cells: z.array(ClaudeExtractionCellSchema).max(20),
});

export function createClaudeExtractionCoverageSchema(
  dimensions: Array<{ id: string; name: string }>,
) {
  const expectedDimensions = new Set(
    dimensions.map((dimension) => dimension.id),
  );
  return ClaudeExtractionResponseSchema.superRefine(({ cells }, context) => {
    const counts = new Map<string, number>();
    for (const cell of cells) {
      const dimension = cell.dimensionId;
      counts.set(dimension, (counts.get(dimension) ?? 0) + 1);
      if (!expectedDimensions.has(dimension)) {
        context.addIssue({
          code: "custom",
          message: `El identificador "${cell.dimensionId}" no fue solicitado.`,
          path: ["cells"],
        });
      }
    }

    for (const dimension of dimensions) {
      const count = counts.get(dimension.id) ?? 0;
      if (count === 0) {
        context.addIssue({
          code: "custom",
          message: `Falta el identificador "${dimension.id}".`,
          path: ["cells"],
        });
      } else if (count > 1) {
        context.addIssue({
          code: "custom",
          message: `El identificador "${dimension.id}" aparece más de una vez.`,
          path: ["cells"],
        });
      }
    }
  });
}

export const CellStatusSchema = z.enum([
  "encontrado",
  "parcial",
  "no_encontrado",
  "evidencia_no_verificada",
]);

export const MatrixCellSchema = z.object({
  competitorId: z.string().uuid(),
  dimension: z.string().trim().min(1).max(120),
  value: z.string().max(5000),
  sourceUrl: z.string().url().nullable(),
  evidence: z.string().max(20_000).nullable(),
  status: CellStatusSchema,
  validationReason: z.string().max(500).nullable(),
  fetchedAt: z.string().datetime(),
  reviewedPages: z.array(
    z.object({
      url: z.string().url(),
      fetchedAt: z.string().datetime(),
    }),
  ),
});

export const MatrixResponseSchema = z.object({
  cells: z.array(MatrixCellSchema),
});

export const InsightCitationSchema = z.object({
  competitorId: z.string().uuid(),
  dimension: z.string().trim().min(1).max(120),
});

export const InsightItemSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  citations: z.array(InsightCitationSchema).min(1).max(20),
});

export const ClaudeInsightsSchema = z.object({
  answerability: z.object({
    status: z.enum(["sufficient", "insufficient"]),
    explanation: z.string().trim().min(1).max(2000),
    citations: z.array(InsightCitationSchema).max(20),
  }),
  findings: z.array(InsightItemSchema).max(20),
  gaps: z.array(InsightItemSchema).max(20),
  opportunities: z.array(InsightItemSchema).max(20),
});

export const ClaudeInsightCitationSchema = z.object({
  competitorId: z.string().trim().min(1).max(200),
  dimensionId: z.string().trim().min(1).max(80),
});

export const ClaudeInsightItemSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  citations: z.array(ClaudeInsightCitationSchema).min(1).max(20),
});

export const ClaudeInsightsModelSchema = z.object({
  answerability: z.unknown(),
  findings: z.array(z.unknown()).max(50),
  gaps: z.array(z.unknown()).max(50),
  opportunities: z.array(z.unknown()).max(50),
});

const InsightItemDisplaySchema = InsightItemSchema.extend({
  includesPartialEvidence: z.boolean(),
});

export const RejectedInsightSchema = z.object({
  section: z.enum([
    "answerability",
    "finding",
    "gap",
    "opportunity",
    "response",
  ]),
  text: z.string().max(2000),
  reason: z.string().min(1).max(500),
});

export const InsightsValidationSummarySchema = z.object({
  accepted: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
  issues: z.array(RejectedInsightSchema),
});

export const ProjectInsightsResponseSchema = z.object({
  insights: z
    .object({
      answerability: z.object({
        status: z.enum(["sufficient", "insufficient"]),
        explanation: z.string(),
        citations: z.array(InsightCitationSchema),
        includesPartialEvidence: z.boolean(),
      }),
      findings: z.array(InsightItemDisplaySchema),
      gaps: z.array(InsightItemDisplaySchema),
      opportunities: z.array(InsightItemDisplaySchema),
      generatedAt: z.string().datetime(),
    })
    .nullable(),
  validation: InsightsValidationSummarySchema.nullable(),
  manualReview: z.array(MatrixCellSchema),
  stale: z.boolean(),
});

export const IntakeResponseSchema = z.object({
  intake: IntakeSessionSchema,
});

export const BriefResponseSchema = z.object({
  brief: BriefSchema,
});

export const ApiErrorSchema = z.object({
  error: z.string(),
});

export type Project = z.infer<typeof ProjectSchema>;
export type ProjectListItem = z.infer<typeof ProjectListItemSchema>;
export type IntakeAnswers = z.infer<typeof IntakeAnswersSchema>;
export type FollowUpAnswerRequest = z.infer<typeof FollowUpAnswerRequestSchema>;
export type ClarifyingQuestion = z.infer<typeof ClarifyingQuestionSchema>;
export type Brief = z.infer<typeof BriefSchema>;
export type IntakeSession = z.infer<typeof IntakeSessionSchema>;
export type Competitor = z.infer<typeof CompetitorSchema>;
export type CompetitorInput = z.infer<typeof CompetitorInputSchema>;
export type ResearchPage = z.infer<typeof ResearchPageSchema>;
