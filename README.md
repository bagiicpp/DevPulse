# DevPulse

DevPulse is a university project assessing **software-project health**. It uses Qlty CLI for code-quality metrics and findings, with GitHub development activity planned for a broader, explainable assessment.

DevPulse uses **Qlty CLI for on-demand code quality**: select a GitHub repository, capture its default-branch commit, scan supported source files on the backend, and inspect measured complexity and structural/duplication findings. No cloud analysis account or AI key is needed for this scan. The separate chat retains the dynamic LLM assignment flow.

## Current Application

- React, TypeScript, and Vite frontend with Tailwind v4 and Neutral shadcn components.
- An Express (Node.js/TypeScript) HTTP server exposing `POST /api/chat`, the Qlty trial endpoint `POST /api/analysis`, and the external-data endpoints `GET /api/activity`, `/api/downloads`, `/api/questions` and `/api/ict`, plus the Server-Sent Events stream `GET /api/events` fed by RabbitMQ.
- A separate Node.js gRPC AI service. The HTTP backend calls its gRPC client with repository context and a question; the service builds the dynamic prompt and deserializes and validates the provider's JSON response.
- Loading feedback, Sonner notifications for errors and confirmations, and preserved input for retry after failure.
- Lucide sidebar icons, accessible labels, and a header toggle on desktop and mobile.
- A standalone public homepage at `/`, with GitHub sign-up leading into the app at `/dashboard`.
- Warm paper colors, black pill controls, and spacious layouts following `DESIGN.md`, inspired by [Cosmos](https://www.cosmos.so/). The existing Geist font carries interface text; Noto Serif is reserved for DevPulse branding.
- Real GitHub OAuth sign-in, an Account page showing the verified profile, and sign-out.
- Settings with a browser-local default repository. Repository selection includes public and private repositories accessible through GitHub sign-in.
- Project Analysis runs pinned Qlty CLI 0.668.0, shows file metrics and source-linked code smells, supports filtering, cancellation/retry, and discloses scan exclusions and limits.

**Project Analysis downloads actual source at a fixed commit and runs Qlty locally in a separate quality worker process, reached over a named pipe.** The trial uses built-in metrics and code-smell analysis only. It does not run repository build scripts, tests, linter plugins, or dependency installers. It does not measure coverage, issue a quality-gate verdict, or infer overall project health from a single score. Source is not sent to an AI or cloud analysis service.

Chat retrieves file paths and README text from the default branch and injects them into each AI prompt. Chat does not receive scan results automatically or retrieve source-file contents, CI results, or quality metrics. Repository content is treated as untrusted data. Each request is independent; earlier messages are displayed locally but are not sent to the provider. Messages and reports are lost when leaving their page or refreshing it.

The current application runs an Express HTTP API and a Node.js gRPC AI service.

## External Data Sources

The Dashboard combines four external sources, each retrieved with a different technology. The backend caches each source in memory and fetches it again once its interval has passed; every card shows when its data was last refreshed.

| Technology | Source | Data | Refreshed | Endpoint | Builds on |
| --- | --- | --- | --- | --- | --- |
| REST (JSON) | GitHub API | Stars, forks, open issues, last 30 commits, last 10 Actions runs | every 10 min | `GET /api/activity?repository=owner/repo` | — |
| Web scraping (HTML) | pypistats.org | PyPI package downloads (last day/week/month) | every 6 h | `GET /api/downloads?package=name` | `n2/` |
| XML (Atom feed) | Stack Overflow | Recently active questions for a tag | every 1 h | `GET /api/questions?tag=name` | `n1/` |
| PC-Axis | SURS PX-Web, table 2971015S | Slovenian enterprises employing and training ICT specialists | every 24 h | `GET /api/ict` | `n3/` |

On the Dashboard you can watch repositories (add, edit, remove; saved in this browser), choose one, filter CI runs by status, filter commits by author, search questions, and filter the ICT statistics by indicator and region. PyPI downloads exist only for Python packages, and many small projects have no Stack Overflow tag; those cards then say so. npmjs.com was not used because it blocks automated clients. Developer ranking and employee productivity measurement are outside the project scope.

## Repository Structure

```text
.
├── backend/        # Express HTTP API, gRPC AI service and named-pipe quality worker (TypeScript, run directly by Node 24)
│   └── proto/      # AI service contract, loaded at runtime
├── frontend/       # React/TypeScript application
├── n0/             # Project proposal and architecture diagram
├── n1/             # XML processing assignment
├── n2/             # Web scraping assignment
├── n3/             # PC-Axis data visualization
├── docker-compose.yml
├── AGENTS.md       # Scope and implementation conventions
└── README.md
```

## Pages

| Route | Purpose |
| --- | --- |
| `/` | Public landing page, GitHub sign-up, login, and a short product introduction |
| `/dashboard` | Repository watchlist, live project-health data from the four external sources, and connection status |
| `/login` | GitHub sign-in, cancellation/error handling, and guest access |
| `/account` | Verified GitHub profile, session details, and sign-out |
| `/settings` | Save or clear the default repository for this browser |
| `/repositories` | Select a public/private repository or enter a public repository name |
| `/analysis` | Run the Qlty trial and inspect measured file complexity, code smells, duplication findings, and source links |
| `/chat` | Ask devy about a repository using the configured AI provider |

The default repository stays in this browser's local storage, including after sign-out. It is not synced to an account. Query parameters supplied by Repositories or Project Analysis take precedence over this default; preparing a question does not submit it automatically.

In chat, press **Enter** to send or **Shift+Enter** for a new line. Enter during IME composition does not submit. Devy's completed response appears word by word across the summary, findings, and recommendations, finishing within six seconds. Choose **Show full response** to skip the reveal; reduced-motion preferences show the full response immediately. This is a display animation after the gRPC response arrives, not provider token streaming. Failed requests keep the question available to retry.

The public homepage has no app sidebar. Its sign-up action starts the existing GitHub OAuth flow directly; after authorization, the server redirects to Dashboard. Signed-in visitors see **Open workspace** instead. The homepage uses a short CSS entrance sequence with stationary content for reduced-motion preferences. Guest access remains available through login and the homepage's AI chat link.

## Run with Docker

For a new setup, create `backend/.env` from the supplied template and configure GitHub sign-in below. AI credentials are needed only for chat. If `.env` already exists, add missing values without overwriting it:

```bash
cp backend/.env.example backend/.env
```

```dotenv
LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=your_openrouter_api_key
OPENROUTER_MODEL=nvidia/nemotron-3.5-super-vl:free
GITHUB_CLIENT_ID=your_github_client_id
GITHUB_CLIENT_SECRET=your_github_client_secret
APP_URL=http://localhost:5173
```

Keep the key on the server. `backend/.env` is excluded from Git and the backend Docker build context; Compose supplies it at runtime.

From the repository root:

```bash
docker compose up --build -d
```

Open **http://localhost:5173/analysis**. The backend image installs checksum-verified Qlty CLI 0.668.0 for Linux amd64/arm64 automatically; you do not run CLI commands for each repository. The backend runs as a non-root user with a 1 GiB memory limit, two CPUs, and a 128-process limit. The backend is available at `http://localhost:8080`. Browser requests use relative `/api` paths; the frontend container proxies them to `http://backend:8080`.

Compose also starts `ai` from the same Node image with `node src/ai-service.ts`. The HTTP backend connects to `ai:50051`; the gRPC port is available inside the Compose network and is not published to the host. Both Node processes read the existing environment file. AI provider calls run only in the `ai` process; GitHub retrieval and sessions stay in `backend`.

Vite uses port `5173` and exits if it is occupied. Free that port before starting the app. Frontend source changes reload automatically; rebuild both backend services after changing backend code: `docker compose up -d --build ai backend`.

To stop the containers:

```bash
docker compose down
```

## Run without Docker

Use Node.js 24 with npm. Configure `backend/.env` as above.

For the quality trial outside Docker, install Git and the [Qlty CLI 0.668.0 release](https://github.com/qltysh/qlty/releases/tag/v0.668.0). Keep `qlty` on `PATH`, or set `QLTY_BIN=/absolute/path/to/qlty` in `backend/.env`. The server checks the exact CLI version because this trial consumes Qlty's experimental JSON metric format. Docker is the recommended way to test the integration.

In one terminal, install backend dependencies and start the AI service from `backend/` so dotenv finds `.env`:

```bash
cd backend
npm ci
npm run ai
```

In a second terminal, start the quality worker (it serves the named pipe used by Project Analysis):

```bash
cd backend
npm run quality
```

Start RabbitMQ (used for analysis notifications; scans still work without it):

```bash
docker run -d --name devpulse-rabbitmq -p 5672:5672 -p 127.0.0.1:15672:15672 \
  -e RABBITMQ_DEFAULT_USER=devpulse -e RABBITMQ_DEFAULT_PASS=devpulse rabbitmq:4-management
```

In a third terminal, start the HTTP API:

```bash
cd backend
npm start
```

In a fourth terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173/analysis`. Vite proxies `/api` to `http://localhost:8080` for local development.

The local gRPC listener and client both default to `127.0.0.1:50051`. Set `AI_GRPC_LISTEN` on the AI service and `AI_GRPC_ADDRESS` on the HTTP API to change them. Compose supplies its own container addresses. Project Analysis and authentication remain available if the AI service is unavailable; chat returns a retryable error.

## AI Provider

OpenRouter is the default provider. Add `OPENROUTER_API_KEY` to `backend/.env`; create the key in [OpenRouter settings](https://openrouter.ai/settings/keys). The default model is `nvidia/nemotron-3.5-super-vl:free`, configurable through `OPENROUTER_MODEL`. Keep the key on the server.

Use public or nonconfidential repositories for this free-model trial. [NVIDIA's free-endpoint notice](https://openrouter.ai/nvidia/nemotron-3.5-super-vl:free) says sessions are logged for security and product improvement and asks users not to submit confidential or personal information. Private repository content needs a model/provider with suitable data-handling terms.

OpenRouter requests use [strict JSON Schema output](https://openrouter.ai/docs/guides/features/structured-outputs) and `provider.require_parameters=true`, so requests only use endpoints supporting the required parameters. Free-model availability and limits can change; an unavailable endpoint returns an error. There is no automatic switch to a paid model or another AI provider.

OpenRouter generation disables optional reasoning and limits output to 2,048 tokens for concise responses within the existing request timeout. The server rejects incomplete or invalid results instead of displaying them.

Gemini remains available for the original assignment flow. To use it, set `LLM_PROVIDER=gemini` and configure `GEMINI_API_KEY`. Supported provider values are `openrouter` and `gemini`; a missing key or unknown provider is a configuration error.

After changing AI environment variables, restart the local AI service or run `docker compose up -d --build ai`. Restarting the HTTP backend clears in-memory GitHub sessions. Both providers receive the same file-name/README context and return the same validated summary, findings, and recommendations.

## gRPC Assignment

Chat uses this request path:

```text
React → HTTP/JSON → Express API → gRPC/Protobuf → Node AI service → provider HTTPS API
```

[`backend/proto/ai.proto`](backend/proto/ai.proto) defines the unary `devpulse.ai.v1.AIService.Analyze` RPC. The request carries a question and typed repository context: repository name, branch/ref, file paths, README, and truncation flags. The response carries a summary, findings, and recommendations. Each protobuf field has a stable numeric identifier.

[`backend/src/ai.ts`](backend/src/ai.ts) loads the contract at runtime with `@grpc/proto-loader` (no generated code or `protoc` step), implements the server handler, and provides the HTTP backend's gRPC client. [`backend/src/llm.ts`](backend/src/llm.ts) contains prompt construction, provider HTTPS calls, and JSON deserialization and validation into the `ChatResponse` type. [`backend/src/ai-service.ts`](backend/src/ai-service.ts) and [`backend/src/server.ts`](backend/src/server.ts) are the two process entry points.

The HTTP API validates browser input and retrieves GitHub context before invoking the RPC. GitHub tokens and AI keys are not included in protobuf messages. The AI service validates the RPC input and caps received messages at 256 KiB. Repository context retains the existing 1,000-file, 64 KiB of paths, and 64 KiB README limits. The RPC has a 35-second deadline, bounded by any earlier caller deadline; the provider HTTP request keeps its 30-second timeout. Cancellation propagates through gRPC to the provider request. Responses are capped at 1 MiB. Provider failures return a generic gRPC `Internal` status; HTTP chat errors retain the existing `502` retry message.

Protobuf repeated fields are absent on the wire when empty; the loader's `defaults`/`arrays` options decode them as empty arrays, so the React response contract remains unchanged. There is no direct-provider fallback when gRPC is unavailable.

This coursework setup uses plaintext gRPC on loopback or the private Compose network. Add TLS and service authentication before exposing the service outside that environment.

For a course demo, start the Compose services and submit a question on `/chat`. Trace the request through `chatHandler` (`server.ts`) → gRPC `Analyze` client → `analyzeHandler` (`ai.ts`) → `askAI` (`llm.ts`), then inspect the structured response in React. Stop `ai` with `docker compose stop ai` and send another question to demonstrate the error path; restart it with `docker compose start ai` and retry. This implements one unary RPC; streaming is outside this assignment's current scope.

## Named Pipes Assignment

Project Analysis uses this request path:

```text
React → HTTP/JSON → Express API → named pipe (newline-delimited JSON) → quality worker → GitHub snapshot + Qlty CLI
```

[`backend/src/pipe.ts`](backend/src/pipe.ts) holds the pipe server and client, built on Node's `net` module with no extra dependency. On Windows the pipe is `\\.\pipe\devpulse-quality`. On Linux and macOS it is a Unix-domain socket (`$TMPDIR/devpulse-quality.sock`), the same mechanism .NET `NamedPipeServerStream` uses on those systems. Set `QUALITY_PIPE` on both processes to override the path. Compose shares `/run/devpulse/quality.sock` between the `backend` and `quality` containers through a named volume.

Each connection carries one request line and one reply line:

- Request: `{ "repository": "owner/name", "token": "<GitHub OAuth token or empty>", "user": "<GitHub login or empty>" }`
- Reply: `{ "status": 200, "report": QualityReport }` or `{ "status": 4xx/5xx, "message": "..." }`

Requests are capped at 16 Ki characters and replies at 2 Mi characters. The worker re-validates the repository name. [`backend/src/quality.ts`](backend/src/quality.ts) contains both sides: `qualityHandler` (Express, pipe client) and `scanRepository`/`serveQuality` (worker). [`backend/src/quality-worker.ts`](backend/src/quality-worker.ts) is the worker entry point.

Availability: if the worker is not running yet, the client retries the connection with backoff for about 5 seconds. After that, the API returns `503` ("Quality worker is not running"), which the page shows as a normal, retryable error. If the worker exits mid-scan, the API returns `502`. If the browser cancels the request or disconnects, the pipe connection closes and the worker aborts the scan. A stale socket file left by a crashed worker is removed on the next start.

Demo: run `docker compose stop quality` and start a scan to see the 503 message. Then run `docker compose start quality` and scan again.

## Event Bus Assignment (RabbitMQ)

Project Analysis sends a notification when a scan finishes, and you see it without refreshing the page:

```text
Click "Scan with Qlty" → Express API → named pipe → quality worker ──sendToQueue──► RabbitMQ queue "devpulse.events"
                                                                                          │ consume (prefetch 1, ack)
React (any app page): Sonner toast + Dashboard "Recent events" ◄── SSE GET /api/events ── Express API
```

- **Publisher:** the quality worker publishes after every scan, except cancelled ones. **Consumer:** the HTTP backend. They are separate processes and only share the queue.
- **Communication type:** a durable queue with persistent messages, read by one consumer with `prefetch(1)` and manual `ack`. Malformed messages are rejected without being requeued.
- **Message:** `{ "type": "analysis.finished" | "analysis.failed", "repository", "user", "at", "commit"?, "files"?, "findings"?, "message"? }`. Both sides validate it.
- **To the browser:** the backend forwards each consumed message to open `EventSource` connections (Server-Sent Events). A signed-in user only receives events for their own scans. Guest scans (public repositories only) go to everyone.
- [`backend/src/events.ts`](backend/src/events.ts) holds the publisher, the consumer and the SSE endpoint, built on `amqplib`. [`frontend/src/hooks/use-events.ts`](frontend/src/hooks/use-events.ts) receives the events.
- If RabbitMQ is down, scans still return their report. The worker logs that the event was dropped, and the backend retries its consumer every 5 seconds.

Demo: start Compose, open `/analysis`, start a scan, and go to `/dashboard`. When the scan ends, a toast appears and the event is added to **Recent events**. The RabbitMQ management UI at http://localhost:15672 (user/password `devpulse`, local coursework only) shows the `devpulse.events` queue and its consumer. To test the failure path, run `docker compose stop rabbitmq` and scan again, then `docker compose start rabbitmq`.

## GitHub Sign-In

Create a [GitHub OAuth app](https://github.com/settings/applications/new) with:

- **Homepage URL:** `http://localhost:5173`
- **Authorization callback URL:** `http://localhost:5173/api/auth/github/callback`
- **Wildcard matching:** off
- **Device flow:** off
- **Expire user access tokens:** on

Copy the app's client ID and generate a client secret. Put both in `backend/.env` as shown above; keep the existing AI provider key. See [GitHub's OAuth app registration guide](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app).

`APP_URL` defaults to `http://localhost:5173` and defines the callback origin. `PORT` is optional and defaults to `8080`; keep that default for the supplied Compose configuration. If environment variables change, recreate the backend with `docker compose up -d --force-recreate backend` (or restart a manually running backend).

Open `http://localhost:5173/login` and choose **Continue with GitHub**. DevPulse uses GitHub's [web application flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) with one-use state and PKCE. It requests the `repo` scope to read public and private repositories. This OAuth scope also grants write permissions; DevPulse only makes GET requests to the repository API. The access token stays in the server’s in-memory session and is never returned to the browser or included in AI prompts. Refresh tokens are not retained; when access expires, sign in again. **Existing users must sign out and sign in again to grant repository access.**

The browser receives an opaque, HttpOnly, SameSite=Lax session cookie. Sessions last up to eight hours (or until the GitHub token expires) and are kept in server memory, so restarting the backend signs users out. Cookies are Secure for HTTPS origins; HTTP is allowed only for local development. This implementation supports one backend instance and has no persistent account database. Browser preferences remain local to the device. AI chat remains available to guests.

Authentication endpoints:

- `GET /api/auth/session`: verified user or `null`, plus sign-in availability; responses are not cached.
- `GET /api/auth/github`: start sign-in.
- `GET /api/auth/github/callback`: validate state, exchange the code, verify identity, and return to Dashboard.
- `POST /api/auth/logout`: invalidate this session and clear its cookie. Requires an `Origin` header matching `APP_URL`; the browser supplies it automatically.

`GET /api/repositories?page=1` lists up to 100 accessible repositories per page, using GitHub’s [repository listing API](https://docs.github.com/en/rest/repos/repos#list-repositories-for-the-authenticated-user). It requires sign-in; the picker supports loading more pages. Private repositories may require organization approval. Guests can analyze public repositories using GitHub’s unauthenticated API limits. Signing out deletes the session and its token; it does not revoke the OAuth app’s authorization in GitHub.

## Chat API

The request requires an `owner/repository` name and a nonblank `question` string. The server trims both fields and limits the entire JSON body to **16 KiB**.

```bash
curl http://localhost:8080/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"repository":"owner/repository","question":"What should I check to improve CI reliability?"}'
```

Example response shape (illustrative guidance):

```json
{
  "summary": "CI reliability needs build history to assess.",
  "findings": ["No live CI data was provided."],
  "recommendations": ["Review recent failed workflow runs for recurring causes."]
}
```

A successful response always has a nonblank `summary` and `findings` and `recommendations` arrays of nonblank strings. Arrays may be empty. Provider requests time out after 30 seconds, and provider responses are limited to 1 MiB. The gRPC call has a 35-second deadline. GitHub requests time out after 10 seconds each. The browser request times out after 75 seconds to allow for repository retrieval and generation.

Context uses GitHub’s [recursive tree API](https://docs.github.com/en/rest/git/trees#get-a-tree) and [README API](https://docs.github.com/en/rest/repos/contents#get-a-repository-readme). Prompts include up to 1,000 file paths, at most 64 KiB of path text, and 64 KiB of README text. Truncation is passed to the model; it must state limitations. GitHub JSON responses are capped at 8 MiB. Retrieval failures stop generation rather than falling back to invented repository findings.

Errors return plain text: `400` for invalid JSON or missing input, `401` for expired GitHub access, `403` for an invalid request origin, `404` for inaccessible/missing repositories, `405` for unsupported methods, `413` for an oversized request, `503` for GitHub permission/rate-limit errors, and `502` for retrieval/provider failures, missing server credentials, or invalid AI output. Provider details stay on the server. Errors preserve the question so it can be edited and resent.

## Qlty trial API

`POST /api/analysis` accepts `{"repository":"owner/repository"}` (maximum 4 KiB). It verifies GitHub access with the existing server-side session, resolves the default branch to a commit SHA, downloads that commit's archive, extracts eligible source files into a temporary workspace, and runs Qlty. It scans GitHub's committed snapshot, not your local working tree. Public repositories work as a guest within GitHub's unauthenticated limits; sign in to avoid those lower limits and access private repositories.

The response is a typed `QualityReport` containing the repository/branch/SHA, Qlty version, completion time, elapsed download/scan time, files supplied/excluded, per-file measurements, normalized findings with commit-pinned source links, and limitations. Findings include all related source locations, so duplication can be inspected on both sides. Totals sum file measurements only; Qlty's directory rollups are excluded to avoid double-counting.

The backend runs these built-in commands using its own minimal `.qlty/qlty.toml`:

```text
qlty metrics --all --json --quiet --no-upgrade-check
qlty smells --all --include-tests --sarif --no-snippets --quiet --no-upgrade-check
```

Qlty's metrics JSON option is experimental, so this trial pins CLI 0.668.0 and verifies its version. Metrics include code lines, functions, Qlty complexity, and cyclomatic complexity. The UI ranks files by Qlty complexity and lets you filter code smells by the actual rule IDs. These are static indicators, not a health score or proof of correctness. Rule support varies by language; unsupported/ignored/unparseable files are omitted from metric totals and the supplied/analyzed file counts remain visible. Tests are included as source, but are not executed. Coverage and quality-gate status are not measured.

The scanner receives no backend credentials. Telemetry and update checks are disabled. Repository Qlty configuration, ignore files, Git metadata, symlinks/hardlinks, secret-like paths, generated/dependency directories, unsupported formats, and minified JavaScript are not used as scan input. No project builds, scripts, dependencies, linter plugins, or tests are run. The temporary snapshot is removed when the request finishes or is canceled. The backend's Git initialization uses no templates, global configuration, or system configuration. This is a bounded local trial, not a general-purpose hosted execution sandbox.

Limits are 32 MiB compressed archive, 128 MiB expanded archive, 20,000 archive entries, 512 KiB per source file, 2,000 source files, and 24 MiB of retained source. Reaching the retained-source/file-count limits produces an explicitly partial report. Oversized archives are rejected. Scanner stdout is capped at 4 MiB per command; stderr at 64 KiB. All findings are validated, but at most 200 are displayed; totals and truncation remain visible. No duplication percentage is inferred from finding counts because overlapping duplicated regions can otherwise be counted twice.

One scan runs at a time; another receives `429` with a retry message. The full request has a two-minute deadline, Qlty execution has a 60-second deadline, archive HTTP requests have 30-second timeouts, and the browser allows 150 seconds. Cancellation aborts the request and scanner. Input/origin errors use `400`/`403`, missing/inaccessible GitHub repositories `404`, missing scanner or GitHub rate limits `503`, unsupported/empty source sets `422`, retrieval/scanner/validation failures `502`, and scanner deadline expiry `504`. Errors preserve the repository selection for retry and do not fall back to AI-generated findings.

### Evaluation and licensing

Qlty CLI is DevPulse's current code-quality engine. The integration uses bounded source snapshots and its built-in structural rules; its limits remain visible in each report.

Qlty CLI uses the [Business Source License 1.1 with an additional use grant](https://github.com/qltysh/qlty/blob/v0.668.0/LICENSE.md). Non-production evaluation is permitted, but the grant restricts using it for a commercial code-quality service or AI coding service. Confirm licensing before turning this experiment into a commercial hosted service. The container includes the CLI's license at `/opt/qlty/LICENSE.md`.

## Checks and Demo

From `backend/`:

```bash
npm run check
npm test
```

`npm run check` type-checks the backend. `npm test` runs the event-validation and visibility tests, the named-pipe tests: a round trip, an oversized request, a late-starting server, an unavailable server and cancellation. Verify chat and Project Analysis through the running app.

From `frontend/`:

```bash
npm test
npm run lint
npm run build
```

Frontend tests use Node.js's built-in test runner and cover repository-name validation, saved preferences, report validation, missing/zero values, rule grouping, commit-pinned source links with escaped filenames, and ordered word reveal with preserved whitespace and Unicode.

To test the quality trial, open `/analysis`, sign in if needed, enter a repository, and choose **Scan with Qlty**. Inspect a finding's source links, compare file metrics, try rule filters, and check the scope/exclusions. Test cancellation/retry, a repository without eligible source files, and a failed request. Analysis does not require an AI key or cloud project mapping.

Authenticated live checks on 2026-11-10 used the real Qlty 0.668.0 binary and GitHub snapshots, with both AI keys disabled: `bagiicpp/Risbo` at `1aec3f3` supplied 70 source files, returned metrics for 69 files / 12,111 code lines / 426 functions, and reported 60 findings. `bagiicpp/DevPulse` at `deafb16` returned metrics for 41 files / 4,175 code lines / 157 functions and reported 25 findings. Neither scan hit the retained-source/file-count limits. These are observations from those commits under this scan policy, not guarantees about later versions or independently verified bugs.

Desktop and mobile browser checks rendered those recorded live reports and verified source links for both duplication copies, rule filters, the file table, zero/partial/invalid reports, failure/retry, cancellation, result focus, and horizontal overflow. The real CLI integration also passed inside the non-root backend container. Browser response fixtures and authenticated live backend checks were run separately; a full browser OAuth-to-live-scan flow was not tested.

For a live assignment demo, open `/chat`, enter a repository name and a question, and send it. Confirm the page renders a real AI summary and any findings and recommendations. Use a real public repository such as `octocat/Hello-World` and confirm the response uses its file names and README. Sign in again with repository access to test private repositories through `/repositories` → `/analysis`. Test a failed request and verify the question remains available to retry. Live requests require a valid server-side key and provider access and may incur charges when using a paid model.

## Assignments

### N0 – Project Proposal

Contains the initial DevPulse project description and architecture diagram.

**Files:**

- `Blagoja Vasilev.docx`
- `DevPulseDiagram.png`

### N1 – XML Data Processing

A standalone Python application that demonstrates:

- Reading and deserializing XML documents
- Connecting projects, CI runs, and quality reports through IDs
- Interactive filtering by test coverage and CI status
- Exporting filtered results to JSON and XML

The application uses simulated project, CI, and quality-report data from the original proposal.

**Run the application:**

```bash
cd n1
python main.py
```

The program displays an interactive menu for filtering projects. Results are printed to the console and automatically exported to `filtrirano.json` and `filtrirano.xml`.

### N2 – Web Scraping

A standalone Python parser that extracts repository information from a public GitHub webpage using **Requests** and **BeautifulSoup**.

The parser extracts:

- Repository name and URL
- Repository description
- Star count
- Fork count

The extracted data is saved to `repository.json` for potential use in the final DevPulse application.

**Run the parser:**

```bash
cd n2
uv venv
uv pip install requests beautifulsoup4
uv run python parser.py
```

### N3 – Open Data Visualization (PC-Axis)

A standalone web application that visualizes official Slovenian ICT employment and training statistics using **PC-Axis data from the Statistical Office of Slovenia (SURS)**.

The application demonstrates:

- Dynamically loading and parsing PC-Axis (`.px`) data
- Decoding Windows-1250 encoded statistical files
- Filtering statistics by ICT indicator and cohesion region
- Visualizing data from 2022 and 2024 using **Chart.js**
- Calculating absolute and percentage changes between years
- Updating charts and calculations dynamically when filters change

The dataset is obtained from the [Slovenian Open Data Portal (OPSI)](https://podatki.gov.si/dataset/surs2971015s).

**Technologies:** HTML, CSS, JavaScript, Chart.js

**Run the application:**

```bash
cd n3
python -m http.server 8000
```

Open `http://localhost:8000` in your browser.

The application loads the local `data/ict.px` file on startup and displays interactive ICT statistics.

## Technologies

- **Node.js / Express / TypeScript** – HTTP API and gRPC AI service
- **RabbitMQ / AMQP** – event bus for analysis notifications (`amqplib`), delivered to the browser with Server-Sent Events
- **gRPC / Protocol Buffers** – typed AI service contract and binary request/response serialization (`@grpc/grpc-js`, `@grpc/proto-loader`)
- **React / TypeScript / Vite** – current application frontend
- **Tailwind CSS / shadcn** – current UI styling and components
- **OpenRouter / Gemini API** – structured AI guidance
- **Python** – XML processing assignment
- **GitHub REST API** – repository selection, file paths, and README retrieval; activity and CI/CD data remain planned
- **Qlty CLI** – source-code metrics and structural/duplication findings
- **XML / JSON** – structured data formats
- **HTML / CSS / JavaScript** – interactive data visualization
- **Chart.js** – statistical charts
- **PC-Axis** – official statistical data format

## Status

DevPulse is currently being developed as a university project. Each assignment implements or demonstrates a specific part of the overall concept.
