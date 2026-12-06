import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_SESSION_COOKIE,
  decideAuthRequest,
} from "@/lib/auth";

const SESSION_CONFIGURATION_MESSAGE =
  "La protección no está configurada. Define APP_PASSWORD y un SESSION_SECRET aleatorio de al menos 32 caracteres.";
const AUTHENTICATION_REQUIRED_MESSAGE =
  "Inicia sesión para continuar.";

export function proxy(request: NextRequest): Response {
  const decision = decideAuthRequest({
    pathname: request.nextUrl.pathname,
    sessionToken: request.cookies.get(AUTH_SESSION_COOKIE)?.value,
    environment: {
      APP_PASSWORD: process.env.APP_PASSWORD,
      SESSION_SECRET: process.env.SESSION_SECRET,
    },
  });

  if (decision === "allow") {
    return NextResponse.next();
  }
  if (decision === "redirect_to_home") {
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (decision === "redirect_to_login") {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (decision === "misconfigured") {
    return NextResponse.json(
      { error: SESSION_CONFIGURATION_MESSAGE },
      { status: 503 },
    );
  }
  return NextResponse.json(
    { error: AUTHENTICATION_REQUIRED_MESSAGE },
    { status: 401 },
  );
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)"],
};
