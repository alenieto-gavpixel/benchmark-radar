export async function register() {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.NEXT_RUNTIME !== "nodejs"
  ) {
    return;
  }

  const { readRuntimeAuthEnvironment } = await import("./lib/auth");
  const environment = readRuntimeAuthEnvironment();
  console.info(
    `APP_PASSWORD cargada: ${Array.from(environment.APP_PASSWORD ?? "").length} caracteres`,
  );
  console.info(
    `GUEST_PASSWORD cargada: ${Array.from(environment.GUEST_PASSWORD ?? "").length} caracteres`,
  );
  console.info(
    `SESSION_SECRET cargada: ${Array.from(environment.SESSION_SECRET ?? "").length} caracteres`,
  );
}
