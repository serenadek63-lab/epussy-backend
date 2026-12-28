const express = require("express");
const crypto = require("crypto");
const app = express();

const SECRET = "epussy_secret_999";
const KEY_TTL_MS = 24 * 60 * 60 * 1000;

const keys = new Map();
const clicks = new Map();

app.get("/api/lootlabs/postback", (req, res) => {
    if (req.query.secret !== SECRET) return res.status(403).send("bad secret");
    const clickId = req.query.click_id || req.query.clickId || req.query.unique_id;
    if (!clickId) return res.status(400).send("no click_id");
    const key = crypto.randomBytes(8).toString("hex").toUpperCase();
    keys.set(key, { clickId, used: false, expiresAt: Date.now() + KEY_TTL_MS });
    clicks.set(clickId, key);
    res.send("ok");
});

app.get("/getkey", (req, res) => {
    const clickId = req.query.click_id;
    const key = clicks.get(clickId);
    if (!key) return res.send("<h2>Key is being generated. Refresh in 5s.</h2>");
    const entry = keys.get(key);
    const mins = Math.max(0, Math.floor((entry.expiresAt - Date.now()) / 60000));
    res.send(`<html><body style="background:#111;color:#fff;font-family:sans-serif;text-align:center;padding-top:80px">

    <h1>Your Key</h1> <h2 style="background:#222;padding:20px;border-radius:10px;display:inline-block">${key}</h2> <p>Expires in ~${mins} minutes.</p> <p style="color:#aaa">Expired? Complete tasks on the LootLabs link again to get a new key.</p> </body></html>`); });
app.get("/api/validate", (req, res) => {
    const key = req.query.key;
    if (!key) return res.json({ valid: false, reason: "no key" });
    const entry = keys.get(key);
    if (!entry) return res.json({ valid: false, reason: "unknown key" });
    if (Date.now() > entry.expiresAt) return res.json({ valid: false, reason: "expired" });
    entry.used = true;
    res.json({ valid: true, expiresAt: entry.expiresAt });
});

app.listen(process.env.PORT || 3000, () => console.log("backend up"));
