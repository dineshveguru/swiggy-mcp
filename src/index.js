import e from "express";
import session from "express-session";
import dotenv from "dotenv";
import { generatePKCE } from "./utils.js";

dotenv.config();

const app = e();

app.use(
  session({
    secret: "dinesh123",
    resave: false,
    saveUninitialized: true,
  }),
);

app.get("/", (req, res) => {
  res.send("Welcome to Swiggy MCP client");
});

app.get("/login", (req, res) => {
  const { codeVerifier, codeChallenge } = generatePKCE();
  req.session.codeVerifier = codeVerifier;
  const state = crypto.randomUUID();
  req.session.state = state;

  console.log("Verifier: ", codeVerifier);
  console.log("challenge: ", codeChallenge);
  console.log("state: ", state);

  res.send("generated PKCE Values");
});

app.listen(3000, () => {
  console.log("server running!");
});
