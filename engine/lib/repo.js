"use strict";
const REPO = process.env.GITHUB_REPO || "lenvartica/TREVIX-MD",
  REPO_URL = REPO ? `https://github.com/${REPO}` : "";
module.exports = Object.freeze({ REPO, REPO_URL, FORK_URL: `${REPO_URL}/fork`, STAR_URL: REPO_URL });
