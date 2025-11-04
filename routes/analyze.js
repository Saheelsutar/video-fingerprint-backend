import express from "express";
import { findMatch } from "../services/matcher.js";

const router = express.Router();

router.post("/analyze", async (req, res) => {
  try {
    const { main_url, clip_url } = req.body;
    if (!main_url || !clip_url) {
      return res.status(400).json({ error: "main_url and clip_url are required" });
    }

    console.log("🎬 Processing videos...");
    const result = await findMatch(main_url, clip_url);

    return res.json({
      match_score: Number(result.match_score).toFixed(2),
      start: result.start,
      end: result.end,
    });
  } catch (err) {
    console.error("❌ Analyze route error:", err);
    res.status(500).json({ error: "Video analysis failed." });
  }
});

export default router;
