// Declaraciones mínimas para compilar con tsc fuera de Deno (solo para la comprobación de tipos).
declare namespace Deno {
  const env: { get(k: string): string | undefined };
  function serve(handler: (req: Request) => Response | Promise<Response>): unknown;
}
