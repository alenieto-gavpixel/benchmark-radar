export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col px-6 py-16">
      <header>
        <p className="text-sm font-semibold uppercase tracking-[0.24em] text-emerald-700">
          Radar de competencia
        </p>
        <h1 className="mt-3 max-w-2xl text-4xl font-semibold tracking-tight text-zinc-950">
          Convierte informacion publica en decisiones comparables
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-8 text-zinc-600">
          Define tu pregunta de investigacion, compara entre tres y cuatro
          competidores y conserva una fuente verificable para cada dato.
        </p>
      </header>

      <section className="mt-12 grid gap-4 md:grid-cols-3">
        {[
          ["1", "Entrevista", "Aclara el producto, mercado y decision de negocio."],
          ["2", "Recoleccion", "Mapea y guarda paginas publicas relevantes."],
          ["3", "Comparacion", "Extrae datos, fuentes y hallazgos trazables."],
        ].map(([number, title, description]) => (
          <article key={number} className="rounded-2xl border border-zinc-200 p-5">
            <span className="text-sm font-bold text-emerald-700">{number}</span>
            <h2 className="mt-3 text-lg font-semibold">{title}</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-600">{description}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
