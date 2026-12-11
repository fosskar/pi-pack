# fetch

HTTP client tool for fetching web pages, PDFs, documentation, and APIs without shelling out to `curl`.

## Interface

- Tool: `fetch`
  - `url` (required): target URL
  - `method`: `GET` (default), `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`
  - `headers`: optional request headers
  - `body`: optional request body
  - `timeoutMs`: request timeout in milliseconds (default `30000`)
  - `maxBodyBytes`: download cap in bytes (default `20971520`)
  - `outputPath`: write raw bytes to disk instead of returning text
  - `textOnly`: strip HTML to text (auto-enabled for `text/html`; set `false` for raw HTML)
  - `readability`: extract main content as Markdown (default `true` for `GET`)

## Behavior

- Readable `GET` requests (no custom headers, `outputPath` unset, `textOnly !== false`, `readability !== false`) run through `pi-fetch-extract`:
  - `curl_cffi` with Chrome TLS/HTTP2 impersonation and `Accept: text/markdown, text/html;q=0.9, */*;q=0.8`
  - `trafilatura` for HTML-to-Markdown main-content extraction (preserving links, tables, and page title)
  - `pymupdf` for PDF-to-text extraction
- Falls back to Node `fetch` when `pi-fetch-extract` is not in `PATH`, or for non-`GET` methods, custom headers, raw HTML (`textOnly: false`), or binary downloads (`outputPath`).
- Truncates returned text at 100,000 characters.

## Requirements

- Optional: `pi-fetch-extract` in `PATH` (installed automatically by the Home Manager module when `fetch` is enabled).
