const express = require("express");
const crypto = require("crypto");
const app = express();

// Your secret to protect the validate endpoint
const SECRET = "ilovevianna";
const KEY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const keys = new Map();
const usedTokens = new Set();

// Endpoint 1: Script validates a key
app.get("/api/validate", (req, res) => {
    const key = req.query.key;
    if (!key) return res.json({ valid: false, reason: "no key" });
    const entry = keys.get(key);
    if (!entry) return res.json({ valid: false, reason: "unknown key" });
    if (Date.now() > entry.expiresAt) return res.json({ valid: false, reason: "expired" });
    res.json({ valid: true, expiresAt: entry.expiresAt });
});

// Endpoint 2: Validate a Work.ink token and generate a key
app.get("/api/workink", async (req, res) => {
    const token = req.query.token;
    if (!token) return res.status(400).send("No token provided");
    if (usedTokens.has(token)) return res.status(400).send("Token already used");

    try {
        // Call Work.ink API to verify token
        const response = await fetch(`https://work.ink/_api/v2/token/isValid/${token}?deleteToken=1`);
        const data = await response.json();

        if (data.valid) {
            usedTokens.add(token);
            const key = crypto.randomBytes(8).toString("hex").toUpperCase();
            keys.set(key, { expiresAt: Date.now() + KEY_TTL_MS });

            // Show key to user
            return res.send(`
            <html><body style="background:#111;color:#fff;font-family:sans-serif;text-align:center;padding-top:80px">
            <h1>Your Key</h1>
            <h2 style="background:#222;padding:20px;border-radius:10px;display:inline-block">${key}</h2>
            <p style="color:#aaa">Paste this key into the script.</p>
            </body></html>
            `);
        } else {
            return res.status(400).send("Invalid or expired Work.ink token");
        }
    } catch (err) {
        return res.status(500).send("Error contacting Work.ink");
    }
});

app.listen(process.env.PORT || 3000, () => console.log("backend up"));
