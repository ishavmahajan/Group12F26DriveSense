import express from "express";

const app = express();

app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ message: "Backend is working!" });
});

app.listen(3000, () => {
  console.log("Backend running at http://localhost:3000");
});