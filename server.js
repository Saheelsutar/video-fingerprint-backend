import express from "express";
import cors from "cors";
import bodyParser from "body-parser";
import uploadRouter from "./routes/upload.js";
import analyzeRouter from "./routes/analyze.js";

const app = express();

app.use(cors({ origin: "http://localhost:3000" }));
app.use(bodyParser.json());

app.use("/api/upload", uploadRouter);
app.use("/api", analyzeRouter);

app.listen(8001, () =>
  console.log("🚀 Server running on http://localhost:8001")
);
