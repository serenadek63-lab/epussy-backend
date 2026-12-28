const express = require("express");
const crypto = require("crypto");
const app = express();

// ============================================================
// 0. Config
// ============================================================
const SECRET = process.env.SECRET || "change-me-in-render-env";
const KEY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const LINKVERTISE_TOKEN =
    process.env.LINKVERTISE_TOKEN ||
    "5978a08958025dcf276ba9631254cbaa24ef182924e37b85bdadfb6b60817bbf";

const keys = new Map();
const usedTokens = new Set();

// ============================================================
// 1. Root route — forwards ?hash= to /api/linkvertise
// ============================================================
app.get("/", (req, res) => {
    const hash = req.query.hash;
    if (hash) {
        return res.redirect("/api/linkvertise?hash=" + encodeURIComponent(hash));
    }
    res.send(`
    <html><body style="background:#111;color:#fff;font-family:sans-serif;text-align:center;padding-top:80px">
    <h1>epussyhub backend</h1>
    <p style="color:#aaa">No hash provided. Start from the Linkvertise or Work.ink link.</p>
    <p style="color:#555;font-size:12px">Diagnostic: <a style="color:#a050ff" href="/api/linkvertise/status">/api/linkvertise/status</a></p>
    </body></html>
    `);
});

// ============================================================
// 2. Key validation — the hub calls this before running
// ============================================================
app.get("/api/validate", (req, res) => {
    const key = req.query.key;
    if (!key) return res.json({ valid: false, reason: "no key" });
    const entry = keys.get(key);
    if (!entry) return res.json({ valid: false, reason: "unknown key" });
    if (Date.now() > entry.expiresAt) return res.json({ valid: false, reason: "expired" });
    res.json({ valid: true, expiresAt: entry.expiresAt });
});

// ============================================================
// 3. Work.ink token validation -> key
// ============================================================
app.get("/api/workink", async (req, res) => {
    const token = req.query.token;
    if (!token) return res.status(400).send("No token provided");
    if (usedTokens.has(token)) return res.status(400).send("Token already used");

    try {
        const response = await fetch(
            `https://work.ink/_api/v2/token/isValid/${encodeURIComponent(token)}?deleteToken=1`
        );
        const data = await response.json();

        if (data.valid) {
            usedTokens.add(token);
            const key = crypto.randomBytes(8).toString("hex").toUpperCase();
            keys.set(key, { expiresAt: Date.now() + KEY_TTL_MS });

            return res.send(`
            <html><body style="background:#111;color:#fff;font-family:sans-serif;text-align:center;padding-top:80px">
            <h1>Your Key</h1>
            <h2 style="background:#222;padding:20px;border-radius:10px;display:inline-block">${key}</h2>
            <p style="color:#aaa">Paste this key into the script.</p>
            </body></html>
            `);
        }
        return res.status(400).send("Invalid or expired Work.ink token");
    } catch (err) {
        console.log("WORKINK FETCH ERROR:", err.message);
        return res.status(500).send("Error contacting Work.ink: " + err.message);
    }
});

// ============================================================
// 4. Diagnostic — probes Linkvertise publisher endpoints
//    without needing a real hash first
// ============================================================
app.get("/api/linkvertise/status", async (req, res) => {
    const results = [];

    const probes = [
        {
            name: "publisher GET /api/v1/antiBypass/validateHash",
            url: `https://publisher.linkvertise.com/api/v1/antiBypass/validateHash?token=${encodeURIComponent(LINKVERTISE_TOKEN)}&hash=test`,
            method: "GET"
        },
        {
            name: "publisher GET /api/v1/antiBypass/getKey",
            url: `https://publisher.linkvertise.com/api/v1/antiBypass/getKey?token=${encodeURIComponent(LINKVERTISE_TOKEN)}&hash=test`,
            method: "GET"
        },
        {
            name: "publisher GET /api/v1/antiBypass",
            url: `https://publisher.linkvertise.com/api/v1/antiBypass?token=${encodeURIComponent(LINKVERTISE_TOKEN)}&hash=test`,
            method: "GET"
        },
        {
            name: "publisher POST /api/v1/antiBypass/validateHash",
            url: "https://publisher.linkvertise.com/api/v1/antiBypass/validateHash",
            method: "POST",
            body: JSON.stringify({ token: LINKVERTISE_TOKEN, hash: "test" })
        },
        {
            name: "publisher POST /api/v1/antiBypass/getKey",
            url: "https://publisher.linkvertise.com/api/v1/antiBypass/getKey",
            method: "POST",
            body: JSON.stringify({ token: LINKVERTISE_TOKEN, hash: "test" })
        }
    ];

    for (const p of probes) {
        try {
            const opts = {
                method: p.method,
                headers: {
                    "Authorization": LINKVERTISE_TOKEN,
                    "Accept": "application/json"
                }
            };
            if (p.body) {
                opts.headers["Content-Type"] = "application/json";
                opts.body = p.body;
            }
            const r = await fetch(p.url, opts);
            const text = await r.text();
            console.log("STATUS PROBE:", p.name, "→", r.status, text.slice(0, 300));
            results.push({
                name: p.name,
                url: p.url,
                status: r.status,
                bodyPreview: text.slice(0, 400)
            });
        } catch (err) {
            console.log("STATUS PROBE ERROR:", p.name, err.message);
            results.push({ name: p.name, url: p.url, error: err.message });
        }
    }

    res.json({
        tokenSet: !!LINKVERTISE_TOKEN,
        tokenPrefix: LINKVERTISE_TOKEN.slice(0, 8) + "..." + LINKVERTISE_TOKEN.slice(-4),
        probes: results
    });
});

// ============================================================
// 5. Linkvertise Anti-Bypass verification -> key
//    Two-step publisher flow:
//      Step 1: validate the hash -> returns a temporary key id
//      Step 2: exchange the key id for a real key
//    Falls back across GET/POST shapes so whichever your
//    account serves is used.
// ============================================================
app.get("/api/linkvertise", async (req, res) => {
    const hash = req.query.hash;
    console.log("LV HIT:", { hash, tokenSet: !!LINKVERTISE_TOKEN });

    if (!hash) return res.status(400).send("No hash provided");
    if (usedTokens.has(hash)) return res.status(400).send("Hash already used");
    if (!LINKVERTISE_TOKEN) {
        return res.status(500).send("LINKVERTISE_TOKEN not set in Render Environment");
    }

    const attempts = [];

    // Step 1: validate the hash
    const validateCandidates = [
        {
            name: "validateHash GET (token + hash in query)",
            url: `https://publisher.linkvertise.com/api/v1/antiBypass/validateHash?token=${encodeURIComponent(LINKVERTISE_TOKEN)}&hash=${encodeURIComponent(hash)}`,
            method: "GET"
        },
        {
            name: "validateHash POST (token + hash in body)",
            url: "https://publisher.linkvertise.com/api/v1/antiBypass/validateHash",
            method: "POST",
            body: JSON.stringify({ token: LINKVERTISE_TOKEN, hash: hash })
        },
        {
            name: "validateHash GET (token header, hash query)",
            url: `https://publisher.linkvertise.com/api/v1/antiBypass/validateHash?hash=${encodeURIComponent(hash)}`,
            method: "GET",
            headers: { "Authorization": LINKVERTISE_TOKEN }
        }
    ];

    for (const c of validateCandidates) {
        try {
            const opts = {
                method: c.method,
                headers: Object.assign(
                    { "Accept": "application/json" },
                    c.headers || {}
                )
            };
            if (c.body) {
                opts.headers["Content-Type"] = "application/json";
                opts.body = c.body;
            }
            const response = await fetch(c.url, opts);
            const status = response.status;
            const text = await response.text();
            console.log("LV VALIDATE:", c.name, "→", status, text.slice(0, 300));

            let data = null;
            try { data = JSON.parse(text); } catch (_) {}

            attempts.push({ step: "validate", name: c.name, status, preview: text.slice(0, 200) });

            const validHash =
                status === 200 && data &&
                (data.success === true || data.valid === true || data.status === "ok") &&
                (data.key || data.tempKey || data.id || data.token);

            if (validHash) {
                const tempKey = data.key || data.tempKey || data.id || data.token;

                // Step 2: exchange the temp key for a real key
                const keyCandidates = [
                    {
                        name: "getKey GET (token + key in query)",
                        url: `https://publisher.linkvertise.com/api/v1/antiBypass/getKey?token=${encodeURIComponent(LINKVERTISE_TOKEN)}&key=${encodeURIComponent(tempKey)}`,
                        method: "GET"
                    },
                    {
                        name: "getKey POST (token + key in body)",
                        url: "https://publisher.linkvertise.com/api/v1/antiBypass/getKey",
                        method: "POST",
                        body: JSON.stringify({ token: LINKVERTISE_TOKEN, key: tempKey })
                    }
                ];

                for (const kc of keyCandidates) {
                    try {
                        const kOpts = {
                            method: kc.method,
                            headers: Object.assign(
                                { "Accept": "application/json" },
                                kc.headers || {}
                            )
                        };
                        if (kc.body) {
                            kOpts.headers["Content-Type"] = "application/json";
                            kOpts.body = kc.body;
                        }
                        const kRes = await fetch(kc.url, kOpts);
                        const kStatus = kRes.status;
                        const kText = await kRes.text();
                        console.log("LV GETKEY:", kc.name, "→", kStatus, kText.slice(0, 300));
                        attempts.push({ step: "getKey", name: kc.name, status: kStatus, preview: kText.slice(0, 200) });

                        let kData = null;
                        try { kData = JSON.parse(kText); } catch (_) {}

                        const finalKey =
                            kStatus === 200 && kData &&
                            (kData.key || kData.antiBypassKey || kData.data || kData.value);

                        if (finalKey) {
                            usedTokens.add(hash);
                            const key = crypto.randomBytes(8).toString("hex").toUpperCase();
                            keys.set(key, { expiresAt: Date.now() + KEY_TTL_MS });

                            return res.send(`
                            <html><body style="background:#111;color:#fff;font-family:sans-serif;text-align:center;padding-top:80px">
                            <h1>Your Key</h1>
                            <h2 style="background:#222;padding:20px;border-radius:10px;display:inline-block">${key}</h2>
                            <p style="color:#aaa">Paste this key into the script.</p>
                            <p style="color:#555;font-size:11px">Verified via: ${c.name} → ${kc.name}</p>
                            </body></html>
                            `);
                        }
                    } catch (kErr) {
                        console.log("LV GETKEY ERROR:", kc.name, kErr.message);
                        attempts.push({ step: "getKey", name: kc.name, error: kErr.message });
                    }
                }
            }
        } catch (err) {
            console.log("LV VALIDATE ERROR:", c.name, err.message);
            attempts.push({ step: "validate", name: c.name, error: err.message });
        }
    }

    return res.status(400).send(
        "Linkvertise verification failed on all candidates.\n\n" +
        "Attempts:\n" +
        attempts.map(a => `- [${a.step}] ${a.name}: ${a.status || a.error} ${a.preview || ""}`).join("\n") +
        "\n\nCheck Render Logs for full LV lines."
    );
});

// ============================================================
// 6. Listen — LAST
// ============================================================
app.listen(process.env.PORT || 3000, () => console.log("backend up"));
