import { NextResponse } from "next/server";
import {
  AUTH_SESSION_COOKIE,
} from "@/lib/auth";

export async function POST(): Promise<Response> {
  const response = NextResponse.json({ authenticated: false });
  response.cookies.set(AUTH_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
  return response;
}
