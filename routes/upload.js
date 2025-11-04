// backend/routes/upload.js
import express from "express";
import multer from "multer";
import fs from "fs";
import path from "path";

const router = express.Router();

// ✅ Ensure the temp folder exists before uploading
const uploadDir = path.join(process.cwd(),"temp");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
  console.log("📁 Created upload directory:", uploadDir);
}

// ✅ Multer storage config
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // double-check directory still exists (Windows sometimes removes temp)
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // consistent filenames for simplicity
    const filename =
      file.fieldname === "main_video" ? "main.mp4" : "clip.mp4";
    cb(null, filename);
  },
});

const upload = multer({ storage });

// ✅ Upload endpoint
router.post(
  "/",
  upload.fields([
    { name: "main_video", maxCount: 1 },
    { name: "clip_video", maxCount: 1 },
  ]),
  (req, res) => {
    try {
      const mainPath = path.join(uploadDir, "main.mp4");
      const clipPath = path.join(uploadDir, "clip.mp4");

      if (!fs.existsSync(mainPath) || !fs.existsSync(clipPath)) {
        console.error("⚠️ One or both files missing after upload.");
        return res.status(400).json({ error: "Upload failed, missing files." });
      }

      console.log("📤 Uploaded successfully:", { mainPath, clipPath });
      res.json({
        message: "Upload successful",
        main_path: mainPath,
        clip_path: clipPath,
      });
    } catch (err) {
      console.error("❌ Multer upload error:", err);
      res.status(500).json({ error: "Server error during upload." });
    }
  }
);

export default router;
