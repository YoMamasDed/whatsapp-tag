# Open Floor

Shared idea board. Open Freecode preview and post an idea. D1 initializes on first request. Published storage starts separately. Posts and repeat votes are public to anyone with access. No sign-in or moderation. Use only for non-sensitive feedback.

Exact edits on a fresh copy, independent across files:
- **public/index.html**: change `<strong>Open Floor</strong>`, `<title>Open Floor</title>`, `<h1>What should we build next?</h1>`, `placeholder="Suggest an improvement"` or `<button>Post idea</button>`. Keep form/input, ol, #refresh and [role=status].
- **public/style.css**: `--paper: #f6f5ec;`, `--ink: #162f27;`, `--accent: #d2f58d;`, `--line: #cdd4c8;`.
- **public/app.js**: local row({ id, title, votes }) renders each idea. Empty text is `No ideas yet. Start the conversation.`. Keep user text in textContent.
- **worker.js** default export fetch(request, { DB }). GET /api/ideas returns the top 100, POST /api/ideas takes {"title":"..."}, POST /api/ideas/:id/vote increments votes. Each POST returns one row. D1 ideas(id INTEGER PRIMARY KEY, title TEXT, votes INTEGER DEFAULT 0). Keep the DB binding and manifests for UI work. Migrate existing tables for new columns.
