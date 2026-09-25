import Script from "next/script";
import { headers } from "next/headers";

export const metadata = { title: "API reference" };
export const dynamic = "force-dynamic";

const SWAGGER_VERSION = "5.17.14";

/** Swagger UI over the auto-generated OpenAPI document (/api/v1/openapi.json). */
export default function DocsPage() {
  const nonce = headers().get("x-nonce") ?? undefined;
  return (
    <>
      <link
        rel="stylesheet"
        href={`https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_VERSION}/swagger-ui.css`}
      />
      <div id="swagger-ui" />
      <Script
        src={`https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_VERSION}/swagger-ui-bundle.js`}
        strategy="afterInteractive"
        nonce={nonce}
      />
      <Script id="swagger-init" strategy="afterInteractive" nonce={nonce}>
        {`(function init(){ if(!window.SwaggerUIBundle){ return setTimeout(init, 50); }
          window.SwaggerUIBundle({ url: "/api/v1/openapi.json", dom_id: "#swagger-ui", deepLinking: true, persistAuthorization: false }); })();`}
      </Script>
    </>
  );
}
