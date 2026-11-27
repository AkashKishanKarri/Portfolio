// System-design views of each project: what runs where, how the pieces talk, and how a
// request actually moves through them. Nodes are laid out automatically into tiers.

export type Tier = "client" | "edge" | "compute" | "data" | "external";

export const TIERS: Record<Tier, { label: string; color: string }> = {
  client: { label: "Client", color: "#FFB547" },
  edge: { label: "Edge · hosting", color: "#C0A8FF" },
  compute: { label: "Compute", color: "#7AA7FF" },
  data: { label: "Storage", color: "#4CC38A" },
  external: { label: "Third-party", color: "#F2765F" },
};

export type SNode = { id: string; label: string; tech: string; tier: Tier; col?: number }; // col: 0–3 grid column
export type SLink = { from: string; to: string; proto: string; async?: boolean };
export type Step = { from: string; to: string; say: string };
export type Flow = { name: string; steps: Step[] };
export type Decision = { title: string; body: string };
export type System = { nodes: SNode[]; links: SLink[]; flows: Flow[]; decisions: Decision[] };

const pinn: System = {
  nodes: [
    { id: "browser", label: "Browser", tier: "client", tech: "React · KaTeX · Plotly", col: 0 },
    { id: "cli", label: "CLI", tier: "client", tech: "python -m pinnsolver", col: 3 },
    { id: "vercel", label: "Vercel", tier: "edge", tech: "static UI · /api rewrite", col: 0 },
    { id: "funnel", label: "Tailscale Funnel", tier: "edge", tech: "public HTTPS → home box", col: 1.5 },
    { id: "api", label: "FastAPI", tier: "compute", tech: "jobs API · 202 Accepted", col: 1 },
    { id: "pool", label: "Job pool", tier: "compute", tech: "ThreadPoolExecutor · bounded queue", col: 2 },
    { id: "solver", label: "Solver", tier: "compute", tech: "PyTorch float64 · Adam → L-BFGS", col: 3 },
    { id: "runs", label: "runs/<id>/", tier: "data", tech: "report.json · md · png", col: 2 },
    { id: "scipy", label: "SciPy references", tier: "data", tech: "IVP / BVP · finite differences", col: 3 },
  ],
  links: [
    { from: "browser", to: "vercel", proto: "HTTPS" },
    { from: "vercel", to: "funnel", proto: "rewrite /api/*" },
    { from: "funnel", to: "api", proto: "HTTP" },
    { from: "cli", to: "solver", proto: "in-process" },
    { from: "api", to: "pool", proto: "submit", async: true },
    { from: "pool", to: "solver", proto: "solve()" },
    { from: "solver", to: "scipy", proto: "reference" },
    { from: "solver", to: "runs", proto: "write" },
  ],
  flows: [
    {
      name: "Solve an equation",
      steps: [
        { from: "browser", to: "vercel", say: "POST /api/jobs with the equation, domain and conditions." },
        { from: "vercel", to: "funnel", say: "Vercel rewrites /api/* to the solver box: same origin, so no CORS." },
        { from: "funnel", to: "api", say: "The API validates the spec and answers 202 with a job id right away." },
        { from: "api", to: "pool", say: "The job joins a bounded queue; a full queue is refused instead of piling up." },
        { from: "pool", to: "solver", say: "A worker thread picks a strategy and trains the network." },
        { from: "solver", to: "scipy", say: "An independent reference solve is computed where one exists." },
        { from: "solver", to: "runs", say: "Residuals on fresh points decide pass or fail; the report is written to disk." },
        { from: "browser", to: "vercel", say: "The UI polls GET /api/jobs/{id} until the report is ready." },
      ],
    },
  ],
  decisions: [
    { title: "Async jobs, not a long request", body: "Training takes seconds to minutes. Returning 202 + polling keeps every HTTP call short and survives proxy timeouts." },
    { title: "Backpressure on a small box", body: "A capped thread pool and queue (and a points limit) keep peak memory under the machine's budget instead of OOM-ing under load." },
    { title: "Static front, heavy back", body: "The UI is a CDN-cached static build; only /api crosses to the GPU-less solver, so the site stays fast even when the solver sleeps." },
    { title: "Trust is a separate check", body: "Validation uses points the network never trained on, compared against SciPy. A failed check is reported, not hidden." },
  ],
};

const bharat: System = {
  nodes: [
    { id: "ui", label: "Browser UI", tier: "client", tech: "React 19 · MapLibre globe", col: 0 },
    { id: "worker", label: "Simulation worker", tier: "client", tech: "Web Worker · 200-member ensemble", col: 1.5 },
    { id: "cdn", label: "Vercel CDN", tier: "edge", tech: "static site · HTTP range requests", col: 0.5 },
    { id: "pipeline", label: "Python pipeline", tier: "compute", tech: "build time · 14 steps", col: 2 },
    { id: "packs", label: ".bwpk packs", tier: "data", tech: "H3 grids · river graph · typed arrays", col: 0 },
    { id: "tiles", label: "PMTiles", tier: "data", tech: "single-file vector tiles", col: 1 },
    { id: "open", label: "Open geodata", tier: "external", tech: "HydroRIVERS · GHS-POP · WorldClim · DEM", col: 2 },
  ],
  links: [
    { from: "ui", to: "cdn", proto: "HTTPS GET" },
    { from: "ui", to: "worker", proto: "postMessage" },
    { from: "cdn", to: "packs", proto: "serve" },
    { from: "cdn", to: "tiles", proto: "byte ranges" },
    { from: "open", to: "pipeline", proto: "download", async: true },
    { from: "pipeline", to: "packs", proto: "build", async: true },
    { from: "pipeline", to: "tiles", proto: "build", async: true },
  ],
  flows: [
    {
      name: "Remove a river",
      steps: [
        { from: "ui", to: "cdn", say: "The map asks for only the tile byte ranges in view, straight from one PMTiles file." },
        { from: "cdn", to: "packs", say: "The region's precomputed pack is fetched once and cached by the CDN and browser." },
        { from: "ui", to: "worker", say: "The scenario is posted to a Web Worker so the globe never drops a frame." },
        { from: "worker", to: "ui", say: "200 ensemble runs walk the river graph; yearly results stream back to the timeline." },
      ],
    },
    {
      name: "Build the data",
      steps: [
        { from: "open", to: "pipeline", say: "Open datasets are downloaded and reprojected onto an H3 hex grid." },
        { from: "pipeline", to: "packs", say: "Rivers, population and climate are packed into compact binary files." },
        { from: "pipeline", to: "tiles", say: "Basemap layers are baked into PMTiles, deployed as plain static files." },
      ],
    },
  ],
  decisions: [
    { title: "No servers at all", body: "Everything heavy is precomputed at build time. Runtime is static files + the visitor's CPU, so it costs nothing to run and can't go down under traffic." },
    { title: "Range requests over a tile server", body: "PMTiles lets the CDN serve map tiles as byte ranges of one file — no tile server, no database." },
    { title: "Simulation off the main thread", body: "An ensemble of 200 runs would freeze the UI; the worker keeps rendering at 60 fps." },
    { title: "State in the URL", body: "Every scenario is encoded in the URL, so sharing a result needs no backend." },
  ],
};

const bpmBrawl: System = {
  nodes: [
    { id: "ui", label: "React screens", tier: "client", tech: "picker · VS · results", col: 0 },
    { id: "engine", label: "engine.js", tier: "client", tech: "owns the clock · beat analysis", col: 1.5 },
    { id: "stage", label: "3D stage", tier: "client", tech: "React Three Fiber · bloom", col: 3 },
    { id: "cdn", label: "Vercel CDN", tier: "edge", tech: "static Vite build", col: 0 },
    { id: "audio", label: "Web Audio graph", tier: "compute", tech: "decode · pan P1 / P2 · analyse", col: 1.5 },
    { id: "rec", label: "MediaRecorder", tier: "data", tech: "the match as a mix", col: 2 },
    { id: "files", label: "Local files", tier: "data", tech: "drag in your own song", col: 0.5 },
    { id: "itunes", label: "iTunes Search API", tier: "external", tech: "search · 30 s previews", col: 3 },
  ],
  links: [
    { from: "ui", to: "cdn", proto: "HTTPS" },
    { from: "ui", to: "engine", proto: "useEngine hook" },
    { from: "engine", to: "itunes", proto: "fetch JSON" },
    { from: "engine", to: "audio", proto: "decodeAudioData" },
    { from: "files", to: "audio", proto: "ArrayBuffer" },
    { from: "engine", to: "stage", proto: "advance() / frame" },
    { from: "audio", to: "rec", proto: "MediaStream", async: true },
  ],
  flows: [
    {
      name: "Start a match",
      steps: [
        { from: "ui", to: "engine", say: "Each player picks a song from the hit list, a search, or a local file." },
        { from: "engine", to: "itunes", say: "Search hits iTunes for 30-second previews — no keys, no backend." },
        { from: "engine", to: "audio", say: "Both previews are decoded; BPM, bass weight and punch are measured once." },
        { from: "engine", to: "stage", say: "Every frame the engine advances combat and the 3D stage reads its state." },
        { from: "audio", to: "rec", say: "The mixed output is recorded so the match can be saved as audio." },
      ],
    },
  ],
  decisions: [
    { title: "One clock", body: "The game loop lives outside React; components only read state. Re-renders can never drift the beat." },
    { title: "Analyse once, play forever", body: "Beat and mass analysis happen on decode, so the per-frame cost is a lookup, not DSP." },
    { title: "Zero backend", body: "A public search API plus browser audio means the whole game is a static deploy." },
  ],
};

const gmun: System = {
  nodes: [
    { id: "delegate", label: "Delegate", tier: "client", tech: "register · pay · receipt", col: 0 },
    { id: "admin", label: "Admin", tier: "client", tech: "verify · edit · export", col: 2 },
    { id: "proxy", label: "proxy.ts", tier: "edge", tech: "guards /admin on Vercel", col: 2 },
    { id: "next", label: "Next.js server", tier: "compute", tech: "Server Actions · zod · dedupe", col: 1 },
    { id: "auth", label: "Supabase Auth", tier: "data", tech: "Google OAuth · admin_profiles", col: 3 },
    { id: "db", label: "Postgres", tier: "data", tech: "15 migrations · row-level security", col: 1 },
    { id: "storage", label: "Storage", tier: "data", tech: "photos · payment proofs", col: 0 },
    { id: "pay", label: "Payments", tier: "external", tech: "UPI QR · Razorpay · Cashfree", col: 2 },
  ],
  links: [
    { from: "delegate", to: "next", proto: "Server Action" },
    { from: "admin", to: "proxy", proto: "HTTPS" },
    { from: "proxy", to: "auth", proto: "session" },
    { from: "proxy", to: "next", proto: "allowed" },
    { from: "next", to: "db", proto: "SQL · RLS" },
    { from: "next", to: "storage", proto: "signed URL" },
    { from: "delegate", to: "storage", proto: "direct upload" },
    { from: "next", to: "pay", proto: "provider API" },
  ],
  flows: [
    {
      name: "Register a delegate",
      steps: [
        { from: "delegate", to: "next", say: "The wizard submits details; zod validates and duplicates are rejected server-side." },
        { from: "next", to: "storage", say: "The server issues one-time signed upload URLs for the photo and payment proof." },
        { from: "delegate", to: "storage", say: "Files go straight from the browser to Storage — never through a function." },
        { from: "next", to: "db", say: "The registration and file paths are saved; the delegate gets a printable receipt." },
      ],
    },
    {
      name: "Verify a payment",
      steps: [
        { from: "admin", to: "proxy", say: "Every /admin request passes the proxy first." },
        { from: "proxy", to: "auth", say: "The session must belong to a row in admin_profiles." },
        { from: "proxy", to: "next", say: "Only then does the admin action run." },
        { from: "next", to: "db", say: "Status flips to verified; RLS still checks the role at the database." },
      ],
    },
  ],
  decisions: [
    { title: "Uploads bypass the server", body: "Signed URLs keep big images off serverless functions (no body-size limits, no bandwidth bill) while the server still controls the path." },
    { title: "Security in two layers", body: "The proxy blocks unauthenticated routes; row-level security in Postgres is the last line if app code ever slips." },
    { title: "Payments behind an interface", body: "UPI QR, Razorpay and Cashfree share one provider interface, so switching gateways is a config change." },
  ],
};

const ideasprint: System = {
  nodes: [
    { id: "team", label: "Team lead", tier: "client", tech: "register · NOC · PPT", col: 0.5 },
    { id: "staff", label: "SPOC / Admin", tier: "client", tech: "scoped dashboards", col: 2.5 },
    { id: "proxy", label: "proxy.ts", tier: "edge", tech: "guards /dashboard on Vercel", col: 1.5 },
    { id: "next", label: "Next.js 16 server", tier: "compute", tech: "Server Actions · roles.ts", col: 1.5 },
    { id: "auth", label: "Supabase Auth", tier: "data", tech: "Google · GITAM domains only", col: 3 },
    { id: "db", label: "Postgres", tier: "data", tech: "register_team() RPC · 11 migrations", col: 1.5 },
    { id: "storage", label: "Storage", tier: "data", tech: "NOCs · decks · documents", col: 0 },
  ],
  links: [
    { from: "team", to: "proxy", proto: "HTTPS" },
    { from: "staff", to: "proxy", proto: "HTTPS" },
    { from: "proxy", to: "auth", proto: "session" },
    { from: "proxy", to: "next", proto: "allowed" },
    { from: "next", to: "db", proto: "RPC · one transaction" },
    { from: "next", to: "storage", proto: "uploads" },
  ],
  flows: [
    {
      name: "Register a team",
      steps: [
        { from: "team", to: "proxy", say: "The lead signs in with a GITAM Google account." },
        { from: "proxy", to: "auth", say: "Non-GITAM domains are turned away at sign-in." },
        { from: "proxy", to: "next", say: "The wizard's final submit hits a Server Action that validates the whole team." },
        { from: "next", to: "db", say: "One register_team() call creates team, profiles, members and IDs like VSP1001 atomically." },
      ],
    },
    {
      name: "SPOC reviews a team",
      steps: [
        { from: "staff", to: "proxy", say: "A SPOC opens their dashboard." },
        { from: "proxy", to: "next", say: "roles.ts scopes every query to the SPOC's own institution's teams." },
        { from: "next", to: "storage", say: "NOCs and decks are read from Storage for review." },
      ],
    },
  ],
  decisions: [
    { title: "Atomic registration", body: "Teams, profiles and member rows are created in one Postgres function, so a half-registered team can't exist and IDs never collide." },
    { title: "Role-scoped data", body: "Super Admin, SPOC and Lead see different slices of the same tables — scoping lives in one module, not scattered across pages." },
    { title: "Domain-locked auth", body: "Only GITAM accounts can sign in, which removes a whole class of spam registrations." },
  ],
};

const attendance: System = {
  nodes: [
    { id: "admin", label: "Admin", tier: "client", tech: "mark & edit attendance", col: 0 },
    { id: "member", label: "Member", tier: "client", tech: "own records", col: 1 },
    { id: "vercel", label: "Vercel", tier: "edge", tech: "React SPA", col: 0 },
    { id: "hf", label: "Hugging Face Space", tier: "edge", tech: "Docker container", col: 2 },
    { id: "api", label: "FastAPI", tier: "compute", tech: "/enroll · /recognize · CRUD", col: 2 },
    { id: "ml", label: "Face pipeline", tier: "compute", tech: "MTCNN detect → FaceNet embed", col: 0.6 },
    { id: "fs", label: "Firestore", tier: "data", tech: "members (embeddings) · attendance", col: 2 },
    { id: "auth", label: "Firebase Auth", tier: "data", tech: "roles", col: 0 },
    { id: "gh", label: "GitHub Actions", tier: "external", tech: "push → redeploy Space", col: 3 },
  ],
  links: [
    { from: "admin", to: "vercel", proto: "HTTPS" },
    { from: "member", to: "vercel", proto: "HTTPS" },
    { from: "vercel", to: "auth", proto: "Firebase SDK" },
    { from: "vercel", to: "hf", proto: "REST · multipart" },
    { from: "hf", to: "api", proto: "uvicorn" },
    { from: "api", to: "ml", proto: "embed" },
    { from: "api", to: "fs", proto: "Admin SDK" },
    { from: "gh", to: "hf", proto: "deploy", async: true },
  ],
  flows: [
    {
      name: "Mark attendance from a photo",
      steps: [
        { from: "admin", to: "vercel", say: "The admin uploads a class photo from the dashboard." },
        { from: "vercel", to: "hf", say: "POST /recognize/ with the image goes to the Docker Space." },
        { from: "hf", to: "api", say: "FastAPI receives the upload." },
        { from: "api", to: "ml", say: "MTCNN finds every face; FaceNet turns each into an embedding." },
        { from: "api", to: "fs", say: "Embeddings are matched by cosine similarity (> 0.75) and present members are saved." },
      ],
    },
  ],
  decisions: [
    { title: "Embeddings, not photos", body: "Members are stored as averaged face embeddings, so recognition is a vector comparison and no face images need to be kept." },
    { title: "Split hosting", body: "The UI sits on a CDN; the model needs a real container, so it lives on a Hugging Face Space with CI redeploys." },
    { title: "Strictness is a dial", body: "One similarity threshold trades false matches for misses, tuned for a classroom." },
  ],
};

const cxr: System = {
  nodes: [
    { id: "student", label: "Student", tier: "client", tech: "Three.js site · requests · quizzes", col: 0.5 },
    { id: "admin", label: "Admin", tier: "client", tech: "approve · issue · return", col: 2.5 },
    { id: "vercel", label: "Vercel", tier: "edge", tech: "Vite SPA", col: 1.5 },
    { id: "fn", label: "Cloud Function", tier: "compute", tech: "sendApprovalEmail · Nodemailer", col: 3 },
    { id: "fs", label: "Cloud Firestore", tier: "data", tech: "inventory · requests · rules", col: 1 },
    { id: "auth", label: "Firebase Auth", tier: "data", tech: "admin access", col: 2 },
    { id: "cloud", label: "Cloudinary", tier: "external", tech: "PDF & image uploads", col: 0 },
    { id: "mail", label: "SMTP", tier: "external", tech: "approval emails", col: 3 },
  ],
  links: [
    { from: "student", to: "vercel", proto: "HTTPS" },
    { from: "admin", to: "vercel", proto: "HTTPS" },
    { from: "vercel", to: "fs", proto: "real-time listeners" },
    { from: "vercel", to: "auth", proto: "SDK" },
    { from: "vercel", to: "fn", proto: "onCall" },
    { from: "fn", to: "mail", proto: "SMTP", async: true },
    { from: "vercel", to: "cloud", proto: "upload" },
  ],
  flows: [
    {
      name: "Borrow a headset",
      steps: [
        { from: "student", to: "vercel", say: "A student submits a request for a Quest 3." },
        { from: "vercel", to: "fs", say: "The request is written to Firestore; security rules check the shape." },
        { from: "admin", to: "vercel", say: "The admin dashboard updates live via a snapshot listener — no refresh." },
        { from: "vercel", to: "fn", say: "Approving calls a Cloud Function." },
        { from: "fn", to: "mail", say: "The function emails the student, keeping SMTP credentials off the client." },
      ],
    },
  ],
  decisions: [
    { title: "Real-time by default", body: "Firestore listeners push inventory changes to every open dashboard, so two admins never issue the same headset." },
    { title: "Secrets stay server-side", body: "The only server code is the email function — the one thing that needs credentials." },
  ],
};

const mdc: System = {
  nodes: [
    { id: "visitor", label: "Visitor", tier: "client", tech: "home · events · contact", col: 0 },
    { id: "organizer", label: "Organizer", tier: "client", tech: "post & remove events", col: 2 },
    { id: "vercel", label: "Vercel", tier: "edge", tech: "React + Framer Motion SPA", col: 1 },
    { id: "fs", label: "Firestore", tier: "data", tech: "events + images", col: 1 },
    { id: "auth", label: "Firebase Auth", tier: "data", tech: "organizer accounts", col: 2 },
    { id: "bundle", label: "tenureData.js", tier: "data", tech: "rosters in the bundle", col: 0 },
    { id: "gmail", label: "Gmail", tier: "external", tech: "pre-filled compose", col: 3 },
  ],
  links: [
    { from: "visitor", to: "vercel", proto: "HTTPS" },
    { from: "organizer", to: "vercel", proto: "HTTPS" },
    { from: "vercel", to: "fs", proto: "SDK read / write" },
    { from: "vercel", to: "auth", proto: "AuthContext" },
    { from: "vercel", to: "bundle", proto: "import" },
    { from: "visitor", to: "gmail", proto: "link" },
  ],
  flows: [
    {
      name: "Publish an event",
      steps: [
        { from: "organizer", to: "vercel", say: "An organizer opens the admin route." },
        { from: "vercel", to: "auth", say: "AuthContext redirects anyone not signed in." },
        { from: "vercel", to: "fs", say: "The event is written to Firestore." },
        { from: "visitor", to: "vercel", say: "Visitors see it on the next load of the events page." },
      ],
    },
  ],
  decisions: [
    { title: "Static where it can be", body: "Team rosters change once a year, so they ship in the bundle; only events, which change weekly, need a database." },
  ],
};

const prodvis: System = {
  nodes: [
    { id: "browser", label: "Browser", tier: "client", tech: "React 19 chat · skills sidebar", col: 1 },
    { id: "api", label: "Backend API", tier: "compute", tech: "POST /ask · /skills", col: 1 },
    { id: "skills", label: "Skill packages", tier: "data", tech: ".zip · enabled flag", col: 0.5 },
    { id: "llm", label: "Language model", tier: "external", tech: "paraphrase prompt", col: 2 },
  ],
  links: [
    { from: "browser", to: "api", proto: "fetch · chunked" },
    { from: "api", to: "skills", proto: "read / write" },
    { from: "api", to: "llm", proto: "prompt" },
  ],
  flows: [
    {
      name: "Paraphrase with a skill",
      steps: [
        { from: "browser", to: "api", say: "The prompt is POSTed to /ask." },
        { from: "api", to: "skills", say: "Enabled skill packages are loaded into the system prompt." },
        { from: "api", to: "llm", say: "The model generates the paraphrase." },
        { from: "api", to: "browser", say: "Tokens stream back as a chunked response and render as they arrive." },
      ],
    },
  ],
  decisions: [
    { title: "Stream, don't wait", body: "A chunked response shows the first words in under a second instead of after the whole answer." },
    { title: "Skills as data", body: "Behaviour is uploaded as packages and toggled at runtime — no redeploy to change what the model does." },
  ],
};

const shiftflow: System = {
  nodes: [
    { id: "page", label: "shift-scheduler.html", tier: "client", tech: "one file · zero dependencies", col: 1 },
    { id: "gen", label: "Generator", tier: "compute", tech: "rotation + off-days", col: 0 },
    { id: "val", label: "Validator", tier: "compute", tech: "9 / day · 1 off / week", col: 2 },
    { id: "csv", label: "roster.csv", tier: "data", tech: "Blob download", col: 1 },
  ],
  links: [
    { from: "page", to: "gen", proto: "inputs" },
    { from: "gen", to: "val", proto: "check" },
    { from: "page", to: "csv", proto: "export" },
  ],
  flows: [
    {
      name: "Make a roster",
      steps: [
        { from: "page", to: "gen", say: "Dates, team and shift labels go in." },
        { from: "gen", to: "val", say: "Every day is checked for coverage and every person for a weekly day off." },
        { from: "page", to: "csv", say: "The grid (with any manual edits) downloads as CSV." },
      ],
    },
  ],
  decisions: [
    { title: "No install, no server", body: "A single HTML file works offline, from email, on any machine a manager has." },
  ],
};

const vitalVault: System = {
  nodes: [
    { id: "lender", label: "Lender", tier: "client", tech: "list & manage items", col: 0.5 },
    { id: "renter", label: "Renter", tier: "client", tech: "browse & book", col: 2.5 },
    { id: "guard", label: "auth.js", tier: "compute", tech: "session guard", col: 1.5 },
    { id: "ls", label: "localStorage", tier: "data", tech: "users · items · notifications", col: 1.5 },
  ],
  links: [
    { from: "lender", to: "guard", proto: "page load" },
    { from: "renter", to: "guard", proto: "page load" },
    { from: "guard", to: "ls", proto: "read" },
    { from: "lender", to: "ls", proto: "write item" },
    { from: "renter", to: "ls", proto: "rent · notify" },
  ],
  flows: [
    {
      name: "Rent a calculator",
      steps: [
        { from: "renter", to: "guard", say: "auth.js bounces anyone without a session." },
        { from: "renter", to: "ls", say: "The booking and a notification for the lender are stored." },
        { from: "lender", to: "ls", say: "The lender sees the notification on their portal." },
      ],
    },
  ],
  decisions: [
    { title: "A prototype on purpose", body: "Browser storage made the flows testable in a day. Going multi-user means swapping localStorage for a hosted DB — the pages already talk to one storage layer." },
  ],
};

const grading: System = {
  nodes: [
    { id: "teacher", label: "Teacher", tier: "client", tech: "Swing desktop app", col: 1 },
    { id: "core", label: "GradingSystem", tier: "compute", tech: "mean · std dev · cut-offs", col: 1 },
    { id: "in", label: "Marks CSV", tier: "data", tech: "input sheet", col: 0 },
    { id: "out", label: "grades_output.csv", tier: "data", tech: "results", col: 2 },
  ],
  links: [
    { from: "teacher", to: "core", proto: "load" },
    { from: "in", to: "core", proto: "parse" },
    { from: "core", to: "out", proto: "save" },
  ],
  flows: [
    {
      name: "Grade a class",
      steps: [
        { from: "teacher", to: "core", say: "The teacher opens a marks sheet." },
        { from: "in", to: "core", say: "Rows become Student objects; class mean and deviation are computed." },
        { from: "core", to: "teacher", say: "Grades are assigned on the curve and charted." },
        { from: "core", to: "out", say: "Results are written back to CSV." },
      ],
    },
  ],
  decisions: [
    { title: "Relative, not absolute", body: "Cut-offs come from the class's own distribution, so a hard paper doesn't fail everyone." },
  ],
};

export const systems: Record<string, System> = {
  "pinn-solver": pinn,
  "bharat-without": bharat,
  "bpm-brawl": bpmBrawl,
  "gmun-platform": gmun,
  "ideasprint-portal": ideasprint,
  "attendance-system": attendance,
  "cxr-platform": cxr,
  "mdc-website": mdc,
  prodvis,
  shiftflow,
  "vital-vault": vitalVault,
  "relative-grading": grading,
};
