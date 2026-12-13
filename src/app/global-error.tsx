"use client";

/**
 * Última barreira de erro: só é usada quando o próprio layout raiz falha.
 * Precisa declarar <html> e <body> porque substitui o layout.
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="pt-BR">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background: "#f4f7fb",
          color: "#0b1b33",
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
          padding: "24px",
        }}
      >
        <div
          style={{
            maxWidth: 420,
            width: "100%",
            background: "#fff",
            border: "1px solid #e2e8f0",
            borderRadius: 16,
            padding: 32,
            textAlign: "center",
          }}
        >
          <h1 style={{ margin: 0, fontSize: 20 }}>ManageOne está temporariamente indisponível</h1>
          <p style={{ marginTop: 10, fontSize: 14, lineHeight: 1.6, color: "#5b6b80" }}>
            Ocorreu uma falha ao carregar a aplicação. Seus dados não foram alterados. Tente novamente em
            instantes.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              marginTop: 20,
              height: 40,
              padding: "0 18px",
              borderRadius: 8,
              border: 0,
              background: "#10294d",
              color: "#fff",
              fontSize: 14,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            Tentar novamente
          </button>
        </div>
      </body>
    </html>
  );
}
