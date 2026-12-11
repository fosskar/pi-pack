# fetch

HTTP client tool for fetching web pages, documentation, and APIs without shelling out to `curl`.

## Interface

- Tool: `fetch`
  - `url` (required): target URL
  - `method`: `GET` (default), `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`
  - `headers`: optional request headers
  - `body`: optional request body
  - `timeoutMs`: request timeout in milliseconds (default `30000`)
  - `maxBodyBytes`: download cap in bytes (default `5242880`)
  - `outputPath`: write raw bytes to disk instead of returning text
  - `textOnly`: strip HTML to text (auto-enabled for `text/html`; set `false` for raw HTML)
  - `readability`: extract `<article>`/`<main>` and drop nav/header/footer chrome (default `true` for HTML)

## Behavior

- Sends `Accept: text/markdown, text/html;q=0.9, */*;q=0.8` on `GET` requests so sites that serve Markdown directly return it without HTML parsing.
- Retries `GET` requests that return `403`, `503`, or HTML `429` through `curl-impersonate` (`curl_chrome*` / `curl-impersonate`) when available in `PATH`.
- Truncates returned text at 100,000 characters.

## Requirements

- Optional: `curl-impersonate` in `PATH` for TLS/HTTP2 browser-fingerprint fallback (installed automatically by the Home Manager module when `fetch` is enabled).
