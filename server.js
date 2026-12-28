app.get("/api/linkvertise", async (req, res) => {
    const hash = req.query.hash;
    console.log("LV HIT:", { hash, tokenSet: !!LINKVERTISE_TOKEN });

    if (!hash) return res.status(400).send("No hash provided");
    if (usedTokens.has(hash)) return res.status(400).send("Hash already used");
    if (!LINKVERTISE_TOKEN) {
        return res.status(500).send("LINKVERTISE_TOKEN not set");
    }

    // The documented Anti-Bypass endpoint: GET with hash and token
    // as query parameters. The old /anti_bypass/check and /verify
    // paths return 404 "Not Found!" on Linkvertise's API.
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
