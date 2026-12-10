import { z } from "zod";
import { NextResponse } from "next/server";
import {
  AUTH_SESSION_COOKIE,
  AUTH_SESSION_TTL_SECONDS,
  checkPasswordAttempt,
  createSessionToken,
  getAuthConfigurationError,
  readRuntimeAuthEnvironment,
  resolveClientAddress,
} from "@/lib/auth";
import { loginAttemptStore } from "@/server/db";

const LoginRequestSchema = z.object({
  password: z.string().min(1).max(1024),
});

const AUTH_CONFIGURATION_MESSAGE =
  "La protección no está configurada. Define APP_PASSWORD y un SESSION_SECRET aleatorio de al menos 32 caracteres.";

export async function POST(request: Request): Promise<Response> {
  const environment = readRuntimeAuthEnvironment();
  if (getAuthConfigurationError(environment)) {
    return Response.json(
      { error: AUTH_CONFIGURATION_MESSAGE },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "El cuerpo de la solicitud no es JSON válido." },
      { status: 400 },
    );
  }

  const parsed = LoginRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Escribe la contraseña para continuar." },
      { status: 400 },
    );
  }

  const password = environment.APP_PASSWORD;
  const sessionSecret = environment.SESSION_SECRET;
  if (!password || !sessionSecret) {
    return Response.json(
      { error: AUTH_CONFIGURATION_MESSAGE },
      { status: 503 },
    );
  }

  const result = checkPasswordAttempt({
    candidate: parsed.data.password,
    expectedPassword: password,
    guestPassword: environment.GUEST_PASSWORD,
    address: resolveClientAddress(
      request.headers.get("x-forwarded-for"),
      process.env.NODE_ENV,
    ),
    sessionSecret,
    store: loginAttemptStore,
  });
  if (result === "rate_limited") {
    return Response.json(
      { error: "Demasiados intentos. Espera 15 minutos antes de volver a probar." },
      { status: 429 },
    );
  }
  if (result === "invalid_password") {
    return Response.json(
      { error: "La contraseña no es correcta." },
      { status: 401 },
    );
  }

  const role = result === "guest_authenticated" ? "invitado" : "dueña";
  const response = NextResponse.json({ authenticated: true, role });
  response.cookies.set(AUTH_SESSION_COOKIE, createSessionToken(
    sessionSecret, Date.now(), role, environment.GUEST_PASSWORD,
  ), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: AUTH_SESSION_TTL_SECONDS,
  });
  return response;
}
