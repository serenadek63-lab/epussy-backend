const express = require("express");
const crypto = require("crypto");
const app = express();

// Rotate this in Render Environment Variables instead of hardcoding it.
// Kept here only as a fallback for local runs.
const SECRET = process.env.SECRET || "change-me-in-render-env";
const KEY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const LINKVERTISE_TOKEN = process.env.LINKVERTISE_TOKEN || "5978a08958025dcf276ba9631254cbaa24ef182924e37b85bdadfb6b60817bbf";

const keys = new Map();
const usedTokens = new Set();

// ============================================================
// 1. Root route — stops "Cannot GET /" if someone lands on root
//    (e.g. if Linkvertise Target URL is left at the domain root
//    instead of /api/linkvertise)
// ============================================================
app.get("/", (req, res) => {
    const hash = req.query.hash;
    if (hash) {
        // Forward to the linkvertise handler if hash is present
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
        const response = await fetch(`https://work.ink/_api/v2/token/isValid/${token}?deleteToken=1`);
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
        return res.status(500).send("Error contacting Work.ink");
    }
});

// ============================================================
// 4. Linkvertise Anti-Bypass hash validation -> key
//    REGISTERED BEFORE app.listen() so Express mounts it.
// ============================================================
app.get("/api/linkvertise", async (req, res) => {
    const hash = req.query.hash;
    if (!hash) return res.status(400).send("No hash provided");
    if (usedTokens.has(hash)) return res.status(400).send("Hash already used");
    
    if (!LINKVERTISE_TOKEN) {
        return res.status(500).send("LINKVERTISE_TOKEN not set in Render Environment");
    }
    
    try {
        const response = await fetch("https://publisher.linkvertise.com/api/v1/anti_bypass/check", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${LINKVERTISE_TOKEN}`
            },
            body: JSON.stringify({ hash: hash })
        });
        
        const data = await response.json();
        
        if (data.valid === true || data.success === true) {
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
        return res.status(400).send("Invalid or expired Linkvertise hash");
    } catch (err) {
        return res.status(500).send("Error contacting Linkvertise");
    }
});

// ============================================================
// 5. Listen — LAST. Any route registered after this is never
//    mounted and returns Cannot GET /<path>.
// ============================================================
app.listen(process.env.PORT || 3000, () => console.log("backend up"));
