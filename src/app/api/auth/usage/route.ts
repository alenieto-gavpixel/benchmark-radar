import { getRequestRole } from "@/lib/auth";
import { getGuestUsageState } from "@/server/guest-usage";

export async function GET(request: Request): Promise<Response> {
  const role = getRequestRole(request);
  if (!role) {
    return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  }

  try {
    return Response.json({
      role,
      usage: role === "invitado" ? getGuestUsageState() : null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error inesperado.";
    return Response.json({ error: message }, { status: 503 });
  }
}
