import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import { imageHash } from "image-hash";

const FPS = 1;
const HASH_SIZE = 16;

// run command and return stdout (throws on non-zero)
function run(cmd) {
  return execSync(cmd, { stdio: "pipe", shell: true, maxBuffer: 20 * 1024 * 1024 }).toString();
}

// probe with ffprobe to check file validity (returns duration if ok)
function probeFile(file) {
  const safe = file.replace(/\\/g, "/");
  const cmd = `ffprobe -v error -show_entries format=duration -of csv=p=0 "${safe}"`;
  return run(cmd).trim();
}

// attempt to remux (copy) input to output — sometimes recovers missing indexing
function remuxFile(src, dst) {
  const safeSrc = src.replace(/\\/g, "/");
  const safeDst = dst.replace(/\\/g, "/");
  const cmd = `ffmpeg -hide_banner -loglevel error -y -i "${safeSrc}" -c copy "${safeDst}"`;
  run(cmd);
}

// extract frames with robust ffmpeg flags
function extractFramesCmd(input, outDir) {
  const safeIn = input.replace(/\\/g, "/");
  const safeOut = outDir.replace(/\\/g, "/");
  // -fflags +genpts and -err_detect ignore_err help with slightly broken files
  return `ffmpeg -hide_banner -loglevel error -y -fflags +genpts -err_detect ignore_err -i "${safeIn}" -an -vsync 0 -vf "fps=${FPS},scale=320:-1,format=yuv420p" "${safeOut}/frame_%03d.jpg"`;
}

export async function findMatch(mainPath, clipPath) {
  // ensure ffmpeg/ffprobe available
  try {
    execSync("ffmpeg -version", { stdio: "ignore", shell: true });
    execSync("ffprobe -version", { stdio: "ignore", shell: true });
  } catch {
    throw new Error("ffmpeg/ffprobe not found in PATH. Install FFmpeg and ensure `ffmpeg` and `ffprobe` are available.");
  }

  // safe paths and frame dirs
  const tempDir = path.resolve("temp");
  const mainFrames = path.join(tempDir, "main_frames");
  const clipFrames = path.join(tempDir, "clip_frames");
  fs.rmSync(mainFrames, { recursive: true, force: true });
  fs.rmSync(clipFrames, { recursive: true, force: true });
  fs.mkdirSync(mainFrames, { recursive: true });
  fs.mkdirSync(clipFrames, { recursive: true });

  // --- Probe with retries ---
  const tryProbe = (file, name) => {
    const maxAttempts = 5;
    const delayMs = 400;
    for (let i = 0; i < maxAttempts; i++) {
      try {
        const dur = probeFile(file);
        if (dur && !isNaN(Number(dur))) {
          console.log(`ℹ️ ${name} probed OK (duration ${dur}s)`);
          return true;
        }
      } catch (e) {
        console.log(`⚠️ probe attempt ${i + 1} failed for ${name}: ${e.message}`);
      }
      // small wait and retry
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
    }
    return false;
  };

  // try probing main and clip
  const mainOk = tryProbe(mainPath, "main");
  const clipOk = tryProbe(clipPath, "clip");

  // If probe failed, attempt remux -> new file and probe again
  if (!mainOk) {
    const remuxMain = path.join(tempDir, `main_remux_${Date.now()}.mp4`);
    console.log("🔧 Attempting remux for main...");
    try {
      remuxFile(mainPath, remuxMain);
      if (tryProbe(remuxMain, "main_remux")) {
        console.log("✅ Remux succeeded for main, switching to remuxed file");
        mainPath = remuxMain;
      } else {
        fs.unlinkSync(remuxMain);
        throw new Error("Remux did not produce a valid file");
      }
    } catch (e) {
      throw new Error("Main file is unreadable or corrupted (probe/remux failed).");
    }
  }

  if (!clipOk) {
    const remuxClip = path.join(tempDir, `clip_remux_${Date.now()}.mp4`);
    console.log("🔧 Attempting remux for clip...");
    try {
      remuxFile(clipPath, remuxClip);
      if (tryProbe(remuxClip, "clip_remux")) {
        console.log("✅ Remux succeeded for clip, switching to remuxed file");
        clipPath = remuxClip;
      } else {
        fs.unlinkSync(remuxClip);
        throw new Error("Remux did not produce a valid file");
      }
    } catch (e) {
      throw new Error("Clip file is unreadable or corrupted (probe/remux failed).");
    }
  }

  // --- Extract frames (now that files probe OK) ---
  try {
    console.log("🎞 Running ffmpeg extract (main)...");
    execSync(extractFramesCmd(mainPath, mainFrames), { stdio: "pipe", shell: true, maxBuffer: 20 * 1024 * 1024 });

    console.log("🎞 Running ffmpeg extract (clip)...");
    execSync(extractFramesCmd(clipPath, clipFrames), { stdio: "pipe", shell: true, maxBuffer: 20 * 1024 * 1024 });
  } catch (err) {
    console.error("❌ FFmpeg extraction failed (raw):", err.message);
    throw new Error("FFmpeg extraction error — unable to create frames.");
  }

  // --- Hash frames ---
  const mainHashes = await hashFrames(mainFrames);
  const clipHashes = await hashFrames(clipFrames);

  console.log(`🧠 ${mainHashes.length} main hashes, ${clipHashes.length} clip hashes`);

  if (!mainHashes.length || !clipHashes.length) {
    return { start: 0, end: 0, match_score: "0.00" };
  }

  const { startIdx, score } = slidingMatch(mainHashes, clipHashes);
  const matchScore = Number.isFinite(score) ? (score * 100).toFixed(2) : "0.00";
  console.log(`✅ Match score: ${matchScore}% (frames ${startIdx}–${startIdx + clipHashes.length})`);
  return { start: startIdx, end: startIdx + clipHashes.length, match_score: matchScore };
}

// ------------ helpers -------------
async function hashFrames(dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort();
  const hashes = [];
  for (const file of files) {
    const fp = path.join(dir, file);
    try {
      const h = await new Promise((resolve, reject) => {
        imageHash(fp, HASH_SIZE, true, (err, data) => {
          if (err) return reject(err);
          resolve(String(data).trim());
        });
      });
      hashes.push(h);
    } catch (e) {
      console.warn("⚠️ hash frame failed:", fp, e.message);
    }
  }
  return hashes;
}

function hamming(a, b) {
  const len = Math.min(a.length, b.length);
  let d = 0;
  for (let i = 0; i < len; i++) if (a[i] !== b[i]) d++;
  return d;
}

function slidingMatch(full, clip) {
  let best = 0;
  let idx = 0;
  if (full.length < clip.length) return { startIdx: 0, score: 0 };
  for (let i = 0; i <= full.length - clip.length; i++) {
    let total = 0;
    for (let j = 0; j < clip.length; j++) {
      const dist = hamming(full[i + j], clip[j]);
      total += 1 - dist / clip[j].length;
    }
    const avg = total / clip.length;
    if (avg > best) {
      best = avg;
      idx = i;
    }
  }
  return { startIdx: idx, score: best };
}
