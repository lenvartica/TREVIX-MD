"use strict";
const { UserError } = require("./util");

/** Server operator numbers. Empty means nobody: a paired user is only the owner of their own bot. */
function hostNumbers() {
  return `${process.env.HOST_ADMINS || ""},${process.env.OWNER_JIDS || ""}`
    .split(",")
    .map((entry) => entry.split("@")[0].replace(/\D/g, ""))
    .filter(Boolean);
}
function isHost(e) {
  const hosts = hostNumbers();
  return [e.senderNum, ...(e.senderIds || [])].some((id) => hosts.includes(id));
}
function requireHost(e) {
  if (!isHost(e))
    throw new UserError(
      "🔧 This is a server-level command. It works for the server operator only (set OWNER_JIDS on the server to your number).",
    );
}
module.exports = { isHost, requireHost };
