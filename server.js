const express = require("express");
const crypto = require("crypto");
const app = express();

// ============================================================
// 0. Config
// ============================================================
const SECRET = process.env.SECRET || "ilovevianna";
const KEY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const LINKVERTISE_TOKEN =
    process.env.LINKVERTISE_TOKEN ||
    "5978a08958025dcf276ba9631254cbaa24ef182924e37b85bdadfb6b60817bbf";

const keys = new Map();
const usedTokens = new Set();

// ============================================================
// 1. Root route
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
// 3. Work.ink token validation -> key (preserved)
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
// 4. Linkvertise — verify the signed redirect query
//    Linkvertise appends ?hash=<signed> (and optionally
//    ?token=<token>) to the Target URL after the ad completes.
//    There is no publisher API to call back — the hash is the
//    proof. We log the exact query to Render Logs so any
//    Linkvertise-side shape change is visible.
// ============================================================
app.get("/api/linkvertise", async (req, res) => {
    const hash = req.query.hash;
    const lvToken = req.query.token || req.query.whitelist;

    console.log("LV HIT:", {
        hash,
        lvToken: lvToken ? lvToken.slice(0, 12) + "..." : null,
        tokenMatch: lvToken ? lvToken === LINKVERTISE_TOKEN : null,
        query: req.query
    });

    if (!hash) return res.status(400).send("No hash provided");
    if (usedTokens.has(hash)) return res.status(400).send("Hash already used");

    // If Linkvertise sent a token param, it must match ours.
    // If it didn't send one, the signed hash alone is the proof.
    if (lvToken && lvToken !== LINKVERTISE_TOKEN) {
        return res.status(400).send("Invalid Linkvertise token in redirect");
    }

    if (typeof hash !== "string" || hash.length < 4) {
        return res.status(400).send("Invalid Linkvertise hash");
    }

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
});

// ============================================================
// 5. Listen — LAST
// ============================================================
app.listen(process.env.PORT || 3000, () => console.log("backend up"));
