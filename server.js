const express = require("express");
const crypto = require("crypto");
const app = express();

const SECRET = process.env.SECRET || "change-me-in-render-env";
const KEY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const LINKVERTISE_TOKEN =
    process.env.LINKVERTISE_TOKEN ||
    "5978a08958025dcf276ba9631254cbaa24ef182924e37b85bdadfb6b60817bbf";

const keys = new Map();
const usedTokens = new Set();

// Root route — stops "Cannot GET /"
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

// Key validation
app.get("/api/validate", (req, res) => {
    const key = req.query.key;
    if (!key) return res.json({ valid: false, reason: "no key" });
    const entry = keys.get(key);
    if (!entry) return res.json({ valid: false, reason: "unknown key" });
    if (Date.now() > entry.expiresAt) return res.json({ valid: false, reason: "expired" });
    res.json({ valid: true, expiresAt: entry.expiresAt });
});

// Work.ink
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

// Linkvertise Anti-Bypass verification — CORRECTED PATH
app.get("/api/linkvertise", async (req, res) => {
    const hash = req.query.hash;
    console.log("LV HIT:", { hash, tokenSet: !!LINKVERTISE_TOKEN });

    if (!hash) return res.status(400).send("No hash provided");
    if (usedTokens.has(hash)) return res.status(400).send("Hash already used");
    if (!LINKVERTISE_TOKEN) {
        return res.status(500).send("LINKVERTISE_TOKEN not set");
    }

    // The documented Anti-Bypass path is /api/v1/anti_bypass
    // with the hash and token as query parameters.
    const url = `https://publisher.linkvertise.com/api/v1/anti_bypass?hash=${encodeURIComponent(hash)}&token=${encodeURIComponent(LINKVERTISE_TOKEN)}`;

    try {
        const response = await fetch(url, {
            method: "GET",
            headers: { "Accept": "application/json" }
        });

        const status = response.status;
        const text = await response.text();
        console.log("LV RESPONSE:", status, text);

        let data = null;
        try { data = JSON.parse(text); } catch (_) {}

        const ok = status === 200 && data &&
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

        return res.status(400).send("Linkvertise rejected (status " + status + "): " + text);
    } catch (err) {
        console.log("LV FETCH ERROR:", err.message);
        return res.status(500).send("Error contacting Linkvertise: " + err.message);
    }
});

app.listen(process.env.PORT || 3000, () => console.log("backend up"));
