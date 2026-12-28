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
// 1. Root route — stops "Cannot GET /" if Linkvertise lands
//    on the root instead of /api/linkvertise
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
// 4. Linkvertise Anti-Bypass hash validation -> key
//    The working flow: GET the check endpoint with the hash,
//    pass the Anti-Bypass token in the Authorization header.
//    Logs the actual status + body so Render -> Logs shows
//    exactly what Linkvertise returned.
// ============================================================
app.get("/api/linkvertise", async (req, res) => {
    const hash = req.query.hash;
    console.log("LV HIT:", { hash, tokenSet: !!LINKVERTISE_TOKEN });

    if (!hash) return res.status(400).send("No hash provided");
    if (usedTokens.has(hash)) return res.status(400).send("Hash already used");
    if (!LINKVERTISE_TOKEN) {
        return res.status(500).send("LINKVERTISE_TOKEN not set in Render Environment");
    }

    try {
        // Linkvertise Anti-Bypass verification.
        // Per the publisher API: GET with hash query, token in
        // Authorization header. Some accounts accept the token
        // as a query param too — we send both to be safe.
        const url =
            "https://publisher.linkvertise.com/api/v1/anti_bypass/check" +
            "?hash=" + encodeURIComponent(hash) +
            "&token=" + encodeURIComponent(LINKVERTISE_TOKEN);

        const response = await fetch(url, {
            method: "GET",
            headers: {
                "Authorization": LINKVERTISE_TOKEN,
                "Accept": "application/json"
            }
        });

        const status = response.status;
        const text = await response.text();
        console.log("LV RESPONSE:", status, text);

        let data = null;
        try { data = JSON.parse(text); } catch (_) {}

        // Accept either the documented boolean or an HTTP 200
        // with a success flag.
        const ok =
            status === 200 &&
            data &&
            (data.valid === true ||
             data.success === true ||
             data.status === "ok" ||
             data.result === true);

        if (ok) {
            usedTokens.add(hash);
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

        return res
            .status(400)
            .send("Linkvertise rejected (status " + status + "): " + text);
    } catch (err) {
        console.log("LV FETCH ERROR:", err.message);
        return res
            .status(500)
            .send("Error contacting Linkvertise: " + err.message);
    }
});

// ============================================================
// 5. Listen — LAST. Routes registered after this never mount.
// ============================================================
app.listen(process.env.PORT || 3000, () => console.log("backend up"));
app.get("/api/linkvertise", async (req, res) => {
    const hash = req.query.hash;
    console.log("LV HIT:", { hash, tokenSet: !!LINKVERTISE_TOKEN });

    if (!hash) return res.status(400).send("No hash provided");
    if (usedTokens.has(hash)) return res.status(400).send("Hash already used");
    if (!LINKVERTISE_TOKEN) {
        return res.status(500).send("LINKVERTISE_TOKEN not set");
    }

    // Try multiple candidate endpoints — Linkvertise's anti-bypass
    // verification route is documented in their publisher PDF and
    // has changed shape between accounts. We log each attempt.
    const candidates = [
        // 1. The documented anti-bypass verification path
        {
            url: `https://publisher.linkvertise.com/api/v1/anti_bypass/verify?hash=${encodeURIComponent(hash)}`,
            method: "GET",
            headers: { "Authorization": LINKVERTISE_TOKEN }
        },
        // 2. Alternative with token as query param
        {
            url: `https://publisher.linkvertise.com/api/v1/anti_bypass/verify?hash=${encodeURIComponent(hash)}&token=${encodeURIComponent(LINKVERTISE_TOKEN)}`,
            method: "GET",
            headers: { "Accept": "application/json" }
        },
        // 3. The path you already tried (known 404 on some accounts)
        {
            url: `https://publisher.linkvertise.com/api/v1/anti_bypass/check?hash=${encodeURIComponent(hash)}`,
            method: "GET",
            headers: { "Authorization": LINKVERTISE_TOKEN }
        }
    ];

    for (const c of candidates) {
        try {
            const response = await fetch(c.url, { method: c.method, headers: c.headers });
            const text = await response.text();
            console.log("LV TRY:", c.method, c.url, "→", response.status, text.slice(0, 300));

            let data = null;
            try { data = JSON.parse(text); } catch (_) {}

            const ok = response.status === 200 && data &&
                (data.valid === true || data.success === true ||
                 data.status === "ok" || data.result === true);

            if (ok) {
                usedTokens.add(hash);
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
        } catch (err) {
            console.log("LV TRY ERROR:", c.url, err.message);
        }
    }

    return res.status(400).send("Linkvertise verification failed on all candidate endpoints — check Render Logs for LV TRY lines");
});
